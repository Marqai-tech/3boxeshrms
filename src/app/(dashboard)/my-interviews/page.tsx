'use client';

/* ═══════════════════════════════════════════════════════════════════════════
   My Interviews — ZAI-Handoff mock implementation (2026-12).

   Separate full-page route (kept from the sidebar) inside the existing shell.
   Layout per my-interviews.html:
     KPI strip (Today / Awaiting my reply / Feedbacks due / Completed)
     → Week strip (Mon–Sun with interview counts)
     → Day agenda (selected day's interviews with join links)
     → My action list (panel replies + feedback due — only YOUR actions)

   All destinations are full-page routes (no modals/drawers/in-card forms):
     Request new time → /interviews/[id]/request-time (reason required)
     Feedback form    → /my-interviews/feedback/[id]
     Candidate profile → /interviews/candidate/[id]

   Endpoints (unchanged):
     GET  /api/interviews?scope=mine            my panel assignments
     POST /api/interviews/[id]/accept-decline   accept / decline / request_reschedule
   ═══════════════════════════════════════════════════════════════════════════ */

import { useEffect, useState, useCallback, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { FiRefreshCw } from 'react-icons/fi';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/store/authStore';
import { BackButton } from '@/components/hrms/BackButton';
import '../interviews/interview-mocks.css';

function getAuthHeaders() {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

interface PanelMember {
  id: string; userId: string; name: string; email: string; designation: string;
  confirmationStatus: 'pending' | 'accepted' | 'declined' | 'requested_reschedule';
  reason?: string | null; hasFeedback?: boolean;
  feedbackRating?: number | null; feedbackRecommendation?: string | null;
}

interface MyInterview {
  id: string; jobApplicationId: string; type: string; date: string; time: string | null;
  duration: number | null; location: string | null; meetingUrl: string | null;
  status: string; candidateName: string | null; candidateEmail: string | null;
  jobTitle: string | null; round?: number | null; planTotal?: number | null; mode?: string | null;
  panelMembers?: PanelMember[]; instructions?: string | null;
}

const fmtDate = (d?: string | null) => d ? new Date(d).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }) : '—';
const fmtTime = (t?: string | null) => {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  const ampm = h < 12 ? 'AM' : 'PM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m || 0).padStart(2, '0')} ${ampm}`;
};

export default function MyInterviewsPage() {
  const router = useRouter();
  const { user, permissions } = useAuthStore();
  const permissionAdmin = ['super_admin', 'tenant_admin', 'ceo', 'admin'].includes(user?.role || '');
  const pagePermissions = useMemo(() => permissions.recruitment || {}, [permissions.recruitment]);
  const pageMatrixConfigured = pagePermissions._pageMatrixConfigured === true;
  const canPage = useCallback((action: string) => !pageMatrixConfigured || permissionAdmin || pagePermissions[`page:my_interviews:${action}`] === true, [pageMatrixConfigured, permissionAdmin, pagePermissions]);

  const [mine, setMine] = useState<MyInterview[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedDay, setSelectedDay] = useState<string>(new Date().toISOString().slice(0, 10));

  const fetchMine = useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch('/api/interviews?scope=mine&limit=100', { headers: getAuthHeaders() });
      if (res.ok) { const d = await res.json(); setMine(d.data || []); }
      else toast.error('Failed to load your interviews');
    } catch { toast.error('Failed to load your interviews'); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { queueMicrotask(() => fetchMine()); }, [fetchMine]);

  /* My panel row for a given interview */
  const myRow = useCallback((i: MyInterview): PanelMember | undefined =>
    (i.panelMembers || []).find(p => p.email === user?.email || p.userId === user?.id),
    [user]);

  /* ═══ KPIs + action lists ═══ */
  const today = new Date().toISOString().slice(0, 10);
  const kpis = useMemo(() => {
    const todayList = mine
      .filter(i => i.date?.slice(0, 10) === today && ['scheduled', 'rescheduled'].includes(i.status))
      .sort((a, b) => (a.time || '').localeCompare(b.time || ''));
    const awaitingList = mine.filter(i => i.status === 'scheduled' && myRow(i)?.confirmationStatus === 'pending');
    const feedbackList = mine.filter(i => i.status === 'completed' && myRow(i)?.confirmationStatus === 'accepted' && !myRow(i)?.hasFeedback);
    const completed = mine.filter(i => i.status === 'completed');
    return { today: todayList.length, awaiting: awaitingList.length, feedback: feedbackList.length, completed: completed.length,
      todayList, awaitingList, feedbackList };
  }, [mine, today, myRow]);

  /* ═══ Week strip — Mon..Sun of the current week ═══ */
  const weekDays = useMemo(() => {
    const now = new Date();
    const monday = new Date(now); monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(monday); d.setDate(monday.getDate() + i);
      const iso = d.toISOString().slice(0, 10);
      const onDay = mine.filter(x => x.date?.slice(0, 10) === iso && ['scheduled', 'rescheduled'].includes(x.status));
      return { iso, label: d.toLocaleDateString('en-IN', { weekday: 'short' }), num: d.getDate(), count: onDay.length, isToday: iso === today };
    });
  }, [mine, today]);

  const dayInterviews = useMemo(() => mine
    .filter(i => i.date?.slice(0, 10) === selectedDay && ['scheduled', 'rescheduled'].includes(i.status))
    .sort((a, b) => (a.time || '').localeCompare(b.time || '')), [mine, selectedDay]);

  const dayLabel = new Date(selectedDay).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });
  const calendarHours = [9, 10, 11, 12, 13, 14];

  /* Respond (accept/decline) — reschedule requests go through the request-time page */
  const respond = async (interviewId: string, action: 'accept' | 'decline', reason?: string) => {
    if (action === 'decline' && !(reason || '').trim()) { toast.error('A reason is required when declining'); return; }
    try {
      const res = await fetch(`/api/interviews/${interviewId}/accept-decline`, {
        method: 'POST', headers: getAuthHeaders(),
        body: JSON.stringify({ action, reason: reason || undefined, userId: user?.id }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Action failed');
      toast.success(action === 'accept' ? 'Interview accepted' : 'Interview declined');
      fetchMine();
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Action failed'); }
  };

  return (
    <div className="interview-mock route-content">
      {/* Header */}
      <div className="top"><span><BackButton fallback="/recruitment" /> Recruitment &nbsp;›&nbsp; My Interviews</span><span className="sample">LIVE DATA</span></div>
      <div className="head">
        <div>
          <h1>My Interviews</h1>
          <p>Your week at a glance, plus the interview actions waiting on you.</p>
        </div>
        <button onClick={() => fetchMine()} className="button" title="Reload your interviews"><FiRefreshCw className={loading ? 'animate-spin' : ''} /> Refresh</button>
      </div>
      <nav className="tabs"><a href="/interviews">Interview Management</a><a className="on" href="/my-interviews">My Interviews</a></nav>

      {/* KPI strip */}
      <div className="metrics">
        {[
          { label: 'Today', sub: kpis.today ? `Next interview at ${fmtTime(kpis.todayList[0]?.time)}` : 'No interviews today', value: kpis.today },
          { label: 'Awaiting my reply', sub: 'Panel invites', value: kpis.awaiting },
          { label: 'Feedbacks due', sub: 'For a completed interview', value: kpis.feedback },
          { label: 'Completed', sub: 'All time', value: kpis.completed },
        ].map(k => (
          <article key={k.label} className={`metric ${k.label === 'Today' || k.label === 'Awaiting my reply' ? 'attn' : k.label === 'Feedbacks due' ? 'purp' : 'green'}`}>
            <small>{k.label}</small><b>{k.value}</b><em>{k.sub}</em>
          </article>
        ))}
      </div>

      {/* Week strip */}
      <div className="weekstrip">
        {weekDays.map(d => (
          <button key={d.iso} onClick={() => setSelectedDay(d.iso)}
            className={`day ${d.iso === selectedDay ? 'active' : ''}`}>
            <small>{d.label}</small><b>{d.num}</b><em>{d.count ? `${d.count} interview${d.count > 1 ? 's' : ''}` : '—'}</em>
          </button>
        ))}
      </div>

      {/* Day agenda */}
      <div className="attentiongrid">
        <section className="block">
          <div className="blockhead"><div><h2>{dayLabel}</h2><p>Your scheduled interviews for this day.</p></div><span className="pill green">{dayInterviews.length} interviews</span></div>
          {dayInterviews.length === 0 ? <p className="taskrow">No interviews scheduled for this day.</p> : (
            <div className="calendargrid">
              <div>{calendarHours.map(hour => <div className="calhour" key={hour}>{`${hour % 12 || 12}:00 ${hour < 12 ? 'AM' : 'PM'}`}</div>)}</div>
              <div>{calendarHours.map(hour => {
                const events = dayInterviews.filter(i => Number((i.time || '09:00').split(':')[0]) === hour);
                return <div className="calcell" key={hour}>{events.map(i => {
                  const me = myRow(i);
                  return <div className="cal-event" key={i.id}>
                    <b>{fmtTime(i.time)} · {i.candidateName} — {i.type} R{i.round}</b>
                    <small>{i.jobTitle} · {i.mode || 'Video'} · {i.duration || 60} min · You {me?.confirmationStatus || '—'}</small>
                    <div className="calendar-actions">{canPage('view') && <button onClick={() => router.push(`/interviews/candidate/${i.jobApplicationId}`)}>View profile</button>}{i.meetingUrl && <a href={i.meetingUrl} target="_blank" rel="noreferrer">Join interview</a>}</div>
                  </div>;
                })}</div>;
              })}</div>
            </div>
          )}
          {dayInterviews.map(i => <div className="attention" key={`detail-${i.id}`}><div><b>{i.candidateName} · {i.jobTitle}</b><small>Round {i.round} of {i.planTotal || '—'} · Panel: {(i.panelMembers || []).map(p => p.name).join(', ')}</small></div>{canPage('submit') && i.status === 'completed' && myRow(i)?.confirmationStatus === 'accepted' && !myRow(i)?.hasFeedback && <button onClick={() => router.push(`/my-interviews/feedback/${i.id}`)}>Open feedback →</button>}</div>)}
        </section>

      {/* My action list */}
      <section className="block">
        <div className="blockhead"><div><h2>My action list</h2><p>Only your own panel replies and feedback.</p></div>
          <span className="pill green">
            {kpis.awaiting + kpis.feedback} actions
          </span>
        </div>
        <div className="dayactions">
          {kpis.awaiting + kpis.feedback === 0 && (
            <p className="taskrow">All caught up — nothing waiting on you.</p>
          )}
          {canPage('submit') && kpis.awaitingList.map(i => (
            <article key={i.id} className="actioncard">
              <div className="atop"><b>{i.candidateName} · {i.type} R{i.round}</b><span className="pill amber">Reply needed</span></div>
              <p>{i.jobTitle} · {fmtDate(i.date)} · {fmtTime(i.time)}</p>
              <div className="buttons">
                <button onClick={() => respond(i.id, 'accept')}>Accept invite</button>
                <button className="alt" onClick={() => { const r = window.prompt('Decline reason (required):') || ''; respond(i.id, 'decline', r); }}>Decline</button>
                <button className="alt" onClick={() => router.push(`/interviews/${i.id}/request-time`)}>Request new time</button>
              </div>
            </article>
          ))}
          {canPage('submit') && kpis.feedbackList.map(i => (
            <article key={i.id} className="actioncard">
              <div className="atop"><b>{i.candidateName} · {i.type} R{i.round}</b><span className="pill purple">Feedback due</span></div>
              <p>Completed {fmtDate(i.date)}</p>
              <div className="buttons">
                <button onClick={() => router.push(`/my-interviews/feedback/${i.id}`)}>Open feedback form →</button>
                <button className="alt" onClick={() => router.push(`/interviews/candidate/${i.jobApplicationId}`)}>View profile →</button>
              </div>
            </article>
          ))}
        </div>
        <p className="sidefoot">
          A reason is required when you decline or ask to reschedule. Feedback includes a rating, recommendation, and written notes.
        </p>
      </section></div>
    </div>
  );
}
