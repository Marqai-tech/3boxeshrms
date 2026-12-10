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
import {
  FiCalendar, FiClock, FiUserCheck, FiStar, FiCheckCircle, FiRefreshCw,
  FiVideo, FiChevronRight, FiUsers,
} from 'react-icons/fi';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/store/authStore';
import { BackButton } from '@/components/hrms/BackButton';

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

const CARD_CLS = 'rounded-xl border border-slate-200 bg-white shadow-sm';
const BTN_PRI = 'inline-flex items-center justify-center gap-1.5 h-[30px] px-3 rounded-[8px] bg-green-600 text-white text-[11px] font-bold hover:bg-green-700 transition disabled:opacity-50 shrink-0';
const BTN_SOFT = 'inline-flex items-center justify-center gap-1.5 h-[26px] px-2.5 rounded-[7px] border border-slate-300 bg-white text-slate-600 text-[10.5px] font-bold hover:bg-slate-50 hover:border-slate-400 transition disabled:opacity-50 shrink-0';
const KPI_NUM = 'text-[22px] font-extrabold text-slate-900 leading-none';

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
  const { user } = useAuthStore();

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
    <div className="min-w-0 flex-1">
      {/* Header */}
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="mb-1 flex items-center gap-2 text-[11px] font-semibold text-slate-400">
            <BackButton fallback="/recruitment" /> Recruitment <FiChevronRight className="h-3 w-3" /> My Interviews
          </div>
          <h1 className="text-xl font-extrabold tracking-tight text-slate-900">My Interviews</h1>
          <p className="mt-1 text-[12px] text-slate-500">Your week at a glance, plus the interview actions waiting on you.</p>
        </div>
        <button onClick={() => fetchMine()} className={BTN_SOFT} title="Reload your interviews">
          <FiRefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {/* KPI strip */}
      <div className="mb-5 flex flex-wrap gap-3">
        {[
          { label: 'Today', sub: kpis.today ? `Next interview at ${fmtTime(kpis.todayList[0]?.time)}` : 'No interviews today', value: kpis.today, icon: <FiCalendar className="h-4 w-4" />, tone: 'text-slate-700 bg-slate-100' },
          { label: 'Awaiting my reply', sub: 'Panel invites', value: kpis.awaiting, icon: <FiUserCheck className="h-4 w-4" />, tone: 'text-amber-700 bg-amber-50' },
          { label: 'Feedbacks due', sub: 'For a completed interview', value: kpis.feedback, icon: <FiStar className="h-4 w-4" />, tone: 'text-blue-700 bg-blue-50' },
          { label: 'Completed', sub: 'All time', value: kpis.completed, icon: <FiCheckCircle className="h-4 w-4" />, tone: 'text-green-700 bg-green-50' },
        ].map(k => (
          <div key={k.label} className={`${CARD_CLS} flex-1 p-4`} style={{ minWidth: 200 }}>
            <div className="flex items-center justify-between">
              <span className={`inline-flex h-8 w-8 items-center justify-center rounded-lg ${k.tone}`}>{k.icon}</span>
              <span className={KPI_NUM}>{k.value}</span>
            </div>
            <p className="mt-2.5 text-[12px] font-bold text-slate-800">{k.label}</p>
            <p className="text-[10.5px] text-slate-400">{k.sub}</p>
          </div>
        ))}
      </div>

      {/* Week strip */}
      <div className="mb-5 grid grid-cols-7 gap-2">
        {weekDays.map(d => (
          <button key={d.iso} onClick={() => setSelectedDay(d.iso)}
            className={`rounded-xl border p-2.5 text-center transition ${d.iso === selectedDay ? 'border-green-400 bg-green-50 shadow-sm' : 'border-slate-200 bg-white hover:border-green-200'}`}>
            <p className="text-[10px] font-bold uppercase text-slate-400">{d.label}</p>
            <p className={`mt-1 text-[16px] font-extrabold ${d.isToday ? 'text-green-700' : 'text-slate-700'}`}>{d.num}</p>
            <p className="text-[9.5px] font-semibold text-slate-400">{d.count ? `${d.count} interview${d.count > 1 ? 's' : ''}` : '—'}</p>
          </button>
        ))}
      </div>

      {/* Day agenda */}
      <div className="mb-6">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-[14px] font-extrabold text-slate-900">{dayLabel}</h2>
          <span className="text-[11px] font-semibold text-slate-400">{dayInterviews.length} interview{dayInterviews.length === 1 ? '' : 's'}</span>
        </div>
        <div className={`${CARD_CLS} p-4`}>
          {dayInterviews.length === 0 ? (
            <p className="py-6 text-center text-[11.5px] text-slate-400">No interviews scheduled for this day.</p>
          ) : dayInterviews.map(i => {
            const me = myRow(i);
            return (
              <div key={i.id} className="mb-3 flex flex-wrap gap-4 rounded-xl border border-slate-100 bg-slate-50/60 p-3.5 last:mb-0">
                <div className="min-w-[86px]">
                  <p className="text-[15px] font-extrabold text-green-700">{fmtTime(i.time)}</p>
                  <p className="text-[10px] font-semibold text-slate-400">{i.duration || 60} min · {i.mode || 'Video'}</p>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[12.5px] font-bold text-slate-900">{i.candidateName} — {i.type} R{i.round}{i.planTotal ? ` of ${i.planTotal}` : ''}</p>
                  <p className="text-[11px] text-slate-500">{i.jobTitle} · Focus: {(i.instructions || 'as per the interview plan').slice(0, 80)}</p>
                  <p className="mt-1 text-[10.5px] font-semibold text-slate-400">
                    <FiUsers className="mr-1 inline h-3 w-3" />Panel: {(i.panelMembers || []).map(p => p.name).join(', ')} · You {me?.confirmationStatus || '—'}
                  </p>
                </div>
                <div className="flex flex-wrap items-start gap-1.5">
                  <button className={BTN_SOFT} onClick={() => router.push(`/interviews/candidate/${i.jobApplicationId}`)}>View full profile →</button>
                  {i.meetingUrl && (
                    <a href={i.meetingUrl} target="_blank" rel="noreferrer" className={BTN_PRI}>
                      <FiVideo className="h-3.5 w-3.5" /> Join interview
                    </a>
                  )}
                  {i.status === 'completed' && me?.confirmationStatus === 'accepted' && !me?.hasFeedback && (
                    <button className={BTN_PRI} onClick={() => router.push(`/my-interviews/feedback/${i.id}`)}>Open feedback form →</button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* My action list */}
      <div className={CARD_CLS}>
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
          <div>
            <h3 className="text-[13px] font-extrabold text-slate-900">My action list</h3>
            <p className="text-[11px] text-slate-500">Only your own panel replies and feedback.</p>
          </div>
          <span className="inline-flex items-center justify-center rounded-full border border-green-200 bg-green-50 px-2.5 py-0.5 text-[11px] font-extrabold text-green-700">
            {kpis.awaiting + kpis.feedback} actions
          </span>
        </div>
        <div className="divide-y divide-slate-50">
          {kpis.awaiting + kpis.feedback === 0 && (
            <p className="px-4 py-6 text-center text-[11.5px] text-slate-400">All caught up — nothing waiting on you.</p>
          )}
          {kpis.awaitingList.map(i => (
            <div key={i.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <div className="min-w-0">
                <p className="text-[12px] font-bold text-slate-800">{i.candidateName} · {i.type} R{i.round} <span className="ml-1 rounded-full bg-amber-50 px-2 py-0.5 text-[9px] font-bold text-amber-700">Reply needed</span></p>
                <p className="text-[10.5px] text-slate-500">{i.jobTitle} · {fmtDate(i.date)} · {fmtTime(i.time)}</p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button className={BTN_PRI} onClick={() => respond(i.id, 'accept')}>Accept invite</button>
                <button className={BTN_SOFT} onClick={() => { const r = window.prompt('Decline reason (required):') || ''; respond(i.id, 'decline', r); }}>Decline</button>
                <button className={BTN_SOFT} onClick={() => router.push(`/interviews/${i.id}/request-time`)}>Request new time</button>
              </div>
            </div>
          ))}
          {kpis.feedbackList.map(i => (
            <div key={i.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <div className="min-w-0">
                <p className="text-[12px] font-bold text-slate-800">{i.candidateName} · {i.type} R{i.round} <span className="ml-1 rounded-full bg-blue-50 px-2 py-0.5 text-[9px] font-bold text-blue-700">Feedback due</span></p>
                <p className="text-[10.5px] text-slate-500">Completed {fmtDate(i.date)}</p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button className={BTN_PRI} onClick={() => router.push(`/my-interviews/feedback/${i.id}`)}>Open feedback form →</button>
                <button className={BTN_SOFT} onClick={() => router.push(`/interviews/candidate/${i.jobApplicationId}`)}>View profile →</button>
              </div>
            </div>
          ))}
        </div>
        <p className="border-t border-slate-100 px-4 py-2.5 text-[10px] text-slate-400">
          A reason is required when you decline or ask to reschedule. Feedback includes a rating, recommendation, and written notes.
        </p>
      </div>
    </div>
  );
}
