'use client';

/* ═══════════════════════════════════════════════════════════════════════════
   Interview Management — ZAI-Handoff mock implementation (2026-12).

   Full-page route inside the existing HRMS shell (no second sidebar, no
   modals/drawers/in-card expansion — every destination below is its own
   route in the main workspace):

     • /interviews                        this board (KPIs + pipeline columns)
     • /interviews/candidate/[id]         full-width candidate profile
     • /interviews/candidate/[id]/resume   resume-only page (View Resume click)
     • /schedule-interview?application=…   full scheduling flow (4 steps)
     • /interviews/[id]/reschedule        HR: cancel (reason) → fresh schedule
     • /interviews/feedback/[id]           HR consolidated round feedback
     • /interviews/decision/[id]           HR hiring decision
     • /my-interviews                     panel member view (separate route)

   Board layout per interview-management.html:
     KPI row (Total interviews / Awaiting panel / Feedbacks due / Decisions
     pending) → Hiring pipeline (Round 1 ready · Next round ready · Interview
     scheduled · All rounds done) → Needs HR attention → Scheduling queue.

   Endpoints (unchanged, real data):
     GET   /api/interviews?limit=100        list w/ panel members + feedback flags
     GET   /api/interviews/pipeline         buckets per round readiness
     PATCH /api/interviews                  mark_completed / hr_decision
     POST  /api/interviews                  schedule (validation server-side)
   ═══════════════════════════════════════════════════════════════════════════ */

import { useEffect, useState, useCallback, useMemo } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { FiCalendar, FiRefreshCw } from 'react-icons/fi';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/store/authStore';
import { BackButton } from '@/components/hrms/BackButton';
import { prefetchInterviewSchedulingData } from '@/lib/interview-scheduling-data';
import './interview-mocks.css';

function getAuthHeaders() {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

/* ── Types ── */
interface PanelMember {
  id: string;
  userId: string;
  name: string;
  email: string;
  designation: string;
  confirmationStatus: 'pending' | 'accepted' | 'declined' | 'requested_reschedule';
  reason?: string | null;
  hasFeedback?: boolean;
  feedbackRating?: number | null;
  feedbackRecommendation?: string | null;
}

interface Interview {
  id: string;
  jobApplicationId: string;
  type: string;
  date: string;
  time: string | null;
  duration: number | null;
  location: string | null;
  meetingUrl: string | null;
  status: string;
  candidateName: string | null;
  candidateEmail: string | null;
  jobTitle: string | null;
  panelMembers?: PanelMember[];
  hrDecision?: string | null;
  round?: number | null;
  planTotal?: number | null;
  mode?: string | null;
  finalFeedback?: string | null;
  cancelReason?: string | null;
}

interface PipelineCandidate {
  applicationId: string;
  candidateName: string;
  candidateEmail: string;
  jobTitle: string;
  department?: string | null;
  appStatus?: string;
  lastRound: number;
  lastRoundType?: string | null;
  totalRounds?: number | null;
  nextRound?: number;
  isFinal?: boolean;
}

interface PipelineResponse {
  round1Ready: PipelineCandidate[];
  nextRoundReady: Array<{ nextRound: number; isFinal: boolean; candidates: PipelineCandidate[] }>;
  inProgress: PipelineCandidate[];
  decisionPending: PipelineCandidate[];
  totals?: { round1: number; nextRound: number; inProgress: number; decisionPending: number };
}

/* ── Design tokens (match the app's recruitment design language) ── */
const fmtDate = (d?: string | null) => d ? new Date(d).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }) : '—';
const fmtTime = (t?: string | null) => t ? (t.length <= 5 ? `${t}${Number(t.split(':')[0]) < 12 ? ' AM' : ' PM'}` : t) : '';

export default function InterviewManagementPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, permissions } = useAuthStore();
  const permissionAdmin = ['super_admin', 'tenant_admin', 'ceo', 'admin'].includes(user?.role || '');
  const pagePermissions = useMemo(() => permissions.recruitment || {}, [permissions.recruitment]);
  const pageMatrixConfigured = pagePermissions._pageMatrixConfigured === true;
  const canPage = useCallback((action: string) => !pageMatrixConfigured || permissionAdmin || pagePermissions[`page:interviews:${action}`] === true, [pageMatrixConfigured, permissionAdmin, pagePermissions]);

  const [interviews, setInterviews] = useState<Interview[]>([]);
  const [pipeline, setPipeline] = useState<PipelineResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  /* ═══ Data loading — real endpoints only ═══ */
  const fetchAll = useCallback(async () => {
    try {
      setLoading(true);
      const [li, pl] = await Promise.all([
        fetch('/api/interviews?limit=100', { headers: getAuthHeaders() }),
        fetch('/api/interviews/pipeline', { headers: getAuthHeaders() }),
      ]);
      if (li.ok) { const d = await li.json(); setInterviews(d.data || []); }
      if (pl.ok) setPipeline(await pl.json());
    } catch {
      toast.error('Failed to load interview data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { queueMicrotask(() => fetchAll()); }, [fetchAll]);
  useEffect(() => { if (searchParams?.get('refresh') === '1') queueMicrotask(() => fetchAll()); }, [searchParams, fetchAll]);

  /* ═══ KPI row — computed from the real interview list ═══ */
  const live = useMemo(() => interviews.filter(i => !['cancelled', 'rejected'].includes(i.status)), [interviews]);
  const kpis = useMemo(() => {
    const awaitingPanel = live.filter(i =>
      i.status === 'scheduled' && (i.panelMembers || []).length > 0 &&
      (i.panelMembers || []).some(p => p.confirmationStatus === 'pending'));
    const feedbacksDue = live.filter(i =>
      i.status === 'completed' && (i.panelMembers || []).length > 0 &&
      (i.panelMembers || []).some(p => p.confirmationStatus === 'accepted' && !p.hasFeedback));
    const decisionsPending = live.filter(i =>
      i.status === 'completed' && !i.finalFeedback && !i.hrDecision);
    return { total: live.length, awaiting: awaitingPanel.length, feedback: feedbacksDue.length, decisions: decisionsPending.length };
  }, [live]);

  /* ═══ Pipeline columns from the pipeline API buckets ═══ */
  const cols = useMemo(() => {
    const q = search.trim().toLowerCase();
    const match = (c: PipelineCandidate) => !q || `${c.candidateName} ${c.jobTitle} ${c.candidateEmail}`.toLowerCase().includes(q);
    const scheduled = live.filter(i => i.status === 'scheduled' || i.status === 'rescheduled');
    return {
      r1: (pipeline?.round1Ready || []).filter(match),
      next: (pipeline?.nextRoundReady || []).flatMap(b => b.candidates.map(c => ({ ...c, nextRound: b.nextRound, isFinal: b.isFinal }))).filter(match),
      scheduled: scheduled.filter(i => !q || `${i.candidateName} ${i.jobTitle}`.toLowerCase().includes(q)),
      done: (pipeline?.decisionPending || []).filter(match),
    };
  }, [pipeline, search, live]);

  const schedulingQueue = useMemo(() => {
    const q = search.trim().toLowerCase();
    const all = [
      ...cols.r1.map(c => ({ name: c.candidateName, job: c.jobTitle, dept: c.department || '—', round: 'Round 1', appId: c.applicationId })),
      ...cols.next.map(c => ({ name: c.candidateName, job: c.jobTitle, dept: c.department || '—', round: `Round ${c.nextRound}`, appId: c.applicationId })),
    ];
    return q ? all.filter(x => `${x.name} ${x.job}`.toLowerCase().includes(q)) : all;
  }, [cols, search]);

  /* Card opener: the candidate profile is a full-page route (not a drawer) */
  const openProfile = (applicationId: string) => router.push(`/interviews/candidate/${encodeURIComponent(applicationId)}`);
  const openSchedule = (applicationId: string) => router.push(`/schedule-interview?application=${encodeURIComponent(applicationId)}`);
  const prefetchSchedule = (applicationId: string) => {
    router.prefetch(`/schedule-interview?application=${encodeURIComponent(applicationId)}`);
    prefetchInterviewSchedulingData();
  };

  /* ═══ Render ═══ */
  return (
    <div className="interview-mock route-content">
      {/* Header */}
      <div className="top"><span><BackButton fallback="/recruitment" /> Recruitment &nbsp;›&nbsp; Interview Management</span><span className="sample">LIVE DATA</span></div>
      <div className="head">
        <div>
          <h1>Interview Management</h1>
          <p>See every candidate’s hiring stage and the next action for your team.</p>
        </div>
        <div className="head-actions">
          <button onClick={() => fetchAll()} className="button" title="Reload the board"><FiRefreshCw className={loading ? 'animate-spin' : ''} /> Refresh</button>
          {canPage('create') && <button onPointerEnter={() => prefetchSchedule(cols.r1[0]?.applicationId || cols.next[0]?.applicationId || '')} onFocus={() => prefetchSchedule(cols.r1[0]?.applicationId || cols.next[0]?.applicationId || '')} onClick={() => openSchedule(cols.r1[0]?.applicationId || cols.next[0]?.applicationId || '')} className="button primary" title="Open the full Schedule Interview page"><FiCalendar /> Schedule interview</button>}
        </div>
      </div>

      {/* KPI row */}
      <div className="metrics">
        {[
          { label: 'Total interviews', sub: 'Across all candidates', value: kpis.total },
          { label: 'Awaiting panel', sub: 'Invites need a response', value: kpis.awaiting },
          { label: 'Feedbacks due', sub: 'Panel feedback outstanding', value: kpis.feedback },
          { label: 'Decisions pending', sub: 'Completed rounds to review', value: kpis.decisions },
        ].map(k => (
          <article key={k.label} className={`metric ${k.label === 'Awaiting panel' ? 'attn' : k.label === 'Feedbacks due' ? 'purp' : k.label === 'Decisions pending' ? 'green' : ''}`}>
            <small>{k.label}</small><b>{k.value}</b><em>{k.sub}</em>
          </article>
        ))}
      </div>

      {/* Hiring pipeline */}
      <div className="mb-6">
        <div className="boardintro">
          <div>
            <h2>Hiring pipeline</h2>
            <p>Move through the board to spot who needs scheduling, follow-up, or a decision.</p>
          </div>
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="⌕  Search candidates" className="mock-search" aria-label="Search candidates" />
        </div>
        <div className="board">
          {/* Column 1 — Round 1 ready */}
          <PipelineColumn tone="one" title="Round 1 ready" sub="Shortlisted and ready" count={cols.r1.length}>
            {cols.r1.map(c => (
              <CandidateCard key={c.applicationId} c={c} canView={canPage('view')} canAct={canPage('create')} badge={`${c.department || '—'} · ${c.totalRounds ? `${c.totalRounds} rounds` : 'Plan on file'}`}
                onProfile={() => openProfile(c.applicationId)}
                onActionIntent={() => prefetchSchedule(c.applicationId)}
                action={{ label: 'Schedule R1 →', onClick: () => openSchedule(c.applicationId) }} />
            ))}
          </PipelineColumn>

          {/* Column 2 — Next round ready */}
          <PipelineColumn tone="two" title="Next round ready" sub="Previous round complete" count={cols.next.length}>
            {cols.next.map(c => (
              <CandidateCard key={c.applicationId} c={c} canView={canPage('view')} canAct={canPage('create')} badge={`R${c.lastRound} done · R${c.nextRound} next`}
                onProfile={() => openProfile(c.applicationId)}
                onActionIntent={() => prefetchSchedule(c.applicationId)}
                action={{ label: `Schedule R${c.nextRound} →`, onClick: () => openSchedule(c.applicationId) }} />
            ))}
          </PipelineColumn>

          {/* Column 3 — Interview scheduled */}
          <PipelineColumn tone="three" title="Interview scheduled" sub="Panel or feedback in progress" count={cols.scheduled.length}>
            {cols.scheduled.map(i => {
              const accepted = (i.panelMembers || []).filter(p => p.confirmationStatus === 'accepted').length;
              const pending = (i.panelMembers || []).filter(p => p.confirmationStatus === 'pending').length;
              return (
                <div key={i.id} className="boardcard scheduled-card">
                  <div className="scheduled-card-heading">
                    <div className="min-w-0">
                      <h3>{i.candidateName}</h3>
                      <p>{i.jobTitle} · {fmtDate(i.date)} · {fmtTime(i.time)}</p>
                    </div>
                    <span className={`pill ${pending > 0 ? 'amber' : 'green'}`}>
                      {pending > 0 ? `${pending} pending` : 'Panel accepted'}
                    </span>
                  </div>
                  <div className="scheduled-card-meta">
                    <span>{i.type} · Round {i.round}{i.planTotal ? ` of ${i.planTotal}` : ''}</span>
                    <span>{accepted} panel accepted{pending ? ` · ${pending} awaiting` : ''}</span>
                  </div>
                  <div className="scheduled-card-actions">
                    {canPage('view') && <button className="scheduled-view" onClick={() => openProfile(i.jobApplicationId)}>View profile <span aria-hidden="true">↗</span></button>}
                    {canPage('edit') && <button className="scheduled-reschedule" onClick={() => router.push(`/interviews/${i.id}/reschedule`)} title="Cancel the current slot with a reason, then schedule a new time"><FiCalendar /> Reschedule interview</button>}
                  </div>
                </div>
              );
            })}
          </PipelineColumn>

          {/* Column 4 — All rounds done */}
          <PipelineColumn tone="four" title="All rounds done" sub="HR decision needed" count={cols.done.length}>
            {cols.done.map(c => (
              <CandidateCard key={c.applicationId} c={c} canView={canPage('view')} canAct={canPage('approve')} badge={`${c.totalRounds ? `${c.totalRounds} of ${c.totalRounds}` : 'All'} rounds · Feedback received`}
                onProfile={() => openProfile(c.applicationId)}
                action={{ label: 'Record decision →', onClick: () => router.push(`/interviews/decision/${c.applicationId}`) }} />
            ))}
          </PipelineColumn>
        </div>
      </div>

      {/* Needs HR attention */}
      <div className="attentiongrid">
        <section className="block">
          <div className="blockhead"><div><h2>Needs HR attention</h2><p>Items that may need a follow-up today.</p></div><span className="subtle">{kpis.awaiting + kpis.feedback + kpis.decisions} open items</span></div>
          {[
            { title: `Panel responses needed · ${kpis.awaiting} interviews`, desc: 'Check pending confirmations before the candidate is emailed.', label: 'Review panel →', go: () => { setSearch(''); fetchAll(); } },
            { title: `Feedback outstanding · ${kpis.feedback} interviews`, desc: 'One or more accepted panel members have not submitted feedback.', label: 'View feedback →', go: () => { setSearch(''); fetchAll(); } },
            { title: `HR decisions · ${kpis.decisions} candidates`, desc: 'All planned rounds are complete.', label: 'Review decisions →', go: () => router.push('/interviews?refresh=1') },
          ].map(a => <div className="taskrow" key={a.title}><div><b>{a.title}</b><small>{a.desc}</small></div><button onClick={a.go}>{a.label}</button></div>)}
        </section>
        {/* Scheduling queue */}
        <section className="block">
        <div className="blockhead"><div><h2>Scheduling queue</h2><p>Ready for the next round.</p></div><span className="subtle">{schedulingQueue.length} candidates</span></div>
        <div>
          {schedulingQueue.length === 0 ? (
            <p className="taskrow">Nothing waiting — the board is clear.</p>
          ) : schedulingQueue.map(x => (
            <div key={x.appId + x.round} className="taskrow">
              <div className="min-w-0">
                <b>{x.name} · {x.job}</b>
                <small>{x.round} · {x.dept} department</small>
              </div>
              {canPage('create') && <button onPointerEnter={() => prefetchSchedule(x.appId)} onFocus={() => prefetchSchedule(x.appId)} onClick={() => openSchedule(x.appId)}>Schedule →</button>}
            </div>
          ))}
        </div>
        </section>
      </div>
    </div>
  );
}

/* ── Pipeline column shell ── */
function PipelineColumn({ title, sub, count, children, tone }: { title: string; sub: string; count: number; children: React.ReactNode; tone: string }) {
  return (
    <div className={`lane ${tone}`}>
      <div className="lanehead">
        <div><b>{title}</b><small>{sub}</small></div>
        <span>{count}</span>
      </div>
      <div>
        {count === 0 && <p className="boardcard">No one here right now.</p>}
        {children}
      </div>
    </div>
  );
}

/* ── Candidate card used in pipeline columns ── */
function CandidateCard({ c, badge, action, onProfile, onActionIntent, canView = true, canAct = true }: {
  c: PipelineCandidate;
  badge: string;
  action: { label: string; onClick: () => void };
  onProfile: () => void;
  onActionIntent?: () => void;
  canView?: boolean;
  canAct?: boolean;
}) {
  const initials = c.candidateName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase();

  return (
    <article className="candidate-card">
      <div className="candidate-card-top">
        <span className="candidate-stage">Shortlisted</span>
        <span className="candidate-plan">{c.totalRounds ? `${c.totalRounds} round${c.totalRounds === 1 ? '' : 's'}` : 'Plan on file'}</span>
      </div>
      <div className="candidate-identity">
        <span className="candidate-avatar" aria-hidden="true">{initials || 'C'}</span>
        <div className="candidate-nameblock">
          <h3>{c.candidateName}</h3>
          <p className="candidate-role">{c.jobTitle}</p>
          <p className="candidate-email" title={c.candidateEmail}>{c.candidateEmail}</p>
        </div>
      </div>
      <div className="candidate-info">
        <span><small>Department</small><b>{c.department || 'Recruitment'}</b></span>
        <span><small>Interview plan</small><b>{badge}</b></span>
      </div>
      <div className="candidate-actions">
        {canView && <button className="candidate-view" onClick={onProfile} title="Open the full-width candidate profile">View profile <span aria-hidden="true">↗</span></button>}
        {canAct && <button className="candidate-schedule" onPointerEnter={onActionIntent} onFocus={onActionIntent} onClick={action.onClick} title={action.label}>{action.label}</button>}
      </div>
    </article>
  );
}
