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
import {
  FiCalendar, FiClock, FiUserCheck, FiStar, FiSearch, FiChevronRight,
  FiRefreshCw, FiAlertCircle, FiCheckCircle, FiFileText, FiArrowRight,
  FiUsers, FiClipboard, FiVideo, FiInfo,
} from 'react-icons/fi';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/store/authStore';
import { BackButton } from '@/components/hrms/BackButton';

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

const HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin', 'recruiter', 'recruiter_admin'];

/* ── Design tokens (match the app's recruitment design language) ── */
const CARD_CLS = 'rounded-xl border border-slate-200 bg-white shadow-sm';
const KPI_NUM = 'text-[22px] font-extrabold text-slate-900 leading-none';
const COL_HEAD = 'flex items-center justify-between gap-2 mb-3';
const BTN_PRI = 'inline-flex items-center justify-center gap-1.5 h-[30px] px-3 rounded-[8px] bg-green-600 text-white text-[11px] font-bold hover:bg-green-700 transition disabled:opacity-50 shrink-0';
const BTN_SOFT = 'inline-flex items-center justify-center gap-1.5 h-[26px] px-2.5 rounded-[7px] border border-slate-300 bg-white text-slate-600 text-[10.5px] font-bold hover:bg-slate-50 hover:border-slate-400 transition disabled:opacity-50 shrink-0';
const INPUT_CLS = 'h-[32px] w-full rounded-[7px] border border-slate-300 bg-white px-2.5 text-[11.5px] text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-green-500 focus:ring-2 focus:ring-green-500/15';

const fmtDate = (d?: string | null) => d ? new Date(d).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }) : '—';
const fmtTime = (t?: string | null) => t ? (t.length <= 5 ? `${t}${Number(t.split(':')[0]) < 12 ? ' AM' : ' PM'}` : t) : '';

export default function InterviewManagementPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuthStore();
  const isAdmin = HR_ROLES.includes(user?.role || '');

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
  useEffect(() => { if (searchParams?.get('refresh') === '1') fetchAll(); }, [searchParams, fetchAll]);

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
      i.status === 'completed' && !(i as any).finalFeedback && !i.hrDecision);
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

  /* ═══ Render ═══ */
  return (
    <div className="min-w-0 flex-1">
      <style dangerouslySetInnerHTML={{ __html: `
        .im-col{display:flex;flex-direction:column;gap:0;min-width:0;}
        .im-card{border:1px solid #e2e8f0;border-radius:12px;background:#fff;box-shadow:0 1px 2px rgba(15,23,42,.05);padding:12px;transition:border-color .15s;}
        .im-card:hover{border-color:#86efac;}
        .im-pcount{display:inline-flex;align-items:center;justify-content:center;min-width:22px;height:22px;border-radius:11px;background:#f0fdf4;color:#15803d;font-size:11px;font-weight:800;border:1px solid #bbf7d0;}
        .im-kpi{flex:1 1 200px;}
      ` }} />

      {/* Header */}
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="mb-1 flex items-center gap-2 text-[11px] font-semibold text-slate-400">
            <BackButton fallback="/recruitment" /> Recruitment <FiChevronRight className="h-3 w-3" /> Interview Management
          </div>
          <h1 className="text-xl font-extrabold tracking-tight text-slate-900">Interview Management</h1>
          <p className="mt-1 text-[12px] text-slate-500">See every candidate’s hiring stage and the next action for your team.</p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => fetchAll()} className={BTN_SOFT} title="Reload the board">
            <FiRefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
          <button onClick={() => openSchedule(cols.r1[0]?.applicationId || cols.next[0]?.applicationId || '')} className={BTN_PRI} title="Open the full Schedule Interview page">
            <FiCalendar className="h-3.5 w-3.5" /> Schedule interview
          </button>
        </div>
      </div>

      {/* KPI row */}
      <div className="mb-5 flex flex-wrap gap-3">
        {[
          { label: 'Total interviews', sub: 'Across all candidates', value: kpis.total, icon: <FiCalendar className="h-4 w-4" />, tone: 'text-slate-700 bg-slate-100' },
          { label: 'Awaiting panel', sub: 'Invites need a response', value: kpis.awaiting, icon: <FiUserCheck className="h-4 w-4" />, tone: 'text-amber-700 bg-amber-50' },
          { label: 'Feedbacks due', sub: 'Panel feedback outstanding', value: kpis.feedback, icon: <FiStar className="h-4 w-4" />, tone: 'text-blue-700 bg-blue-50' },
          { label: 'Decisions pending', sub: 'Completed rounds to review', value: kpis.decisions, icon: <FiClipboard className="h-4 w-4" />, tone: 'text-green-700 bg-green-50' },
        ].map(k => (
          <div key={k.label} className={`${CARD_CLS} im-kpi p-4`}>
            <div className="flex items-center justify-between">
              <span className={`inline-flex h-8 w-8 items-center justify-center rounded-lg ${k.tone}`}>{k.icon}</span>
              <span className={KPI_NUM}>{k.value}</span>
            </div>
            <p className="mt-2.5 text-[12px] font-bold text-slate-800">{k.label}</p>
            <p className="text-[10.5px] text-slate-400">{k.sub}</p>
          </div>
        ))}
      </div>

      {/* Hiring pipeline */}
      <div className="mb-6">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[14px] font-extrabold text-slate-900">Hiring pipeline</h2>
            <p className="text-[11px] text-slate-500">Move through the board to spot who needs scheduling, follow-up, or a decision.</p>
          </div>
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="⌕ Search candidates" className={`${INPUT_CLS} !w-64`} aria-label="Search candidates" />
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-4">
          {/* Column 1 — Round 1 ready */}
          <PipelineColumn title="Round 1 ready" sub="Shortlisted and ready" count={cols.r1.length}>
            {cols.r1.map(c => (
              <CandidateCard key={c.applicationId} c={c} badge={`${c.department || '—'} · ${c.totalRounds ? `${c.totalRounds} rounds` : 'Plan on file'}`}
                onProfile={() => openProfile(c.applicationId)}
                action={{ label: 'Schedule R1 →', onClick: () => openSchedule(c.applicationId) }} />
            ))}
          </PipelineColumn>

          {/* Column 2 — Next round ready */}
          <PipelineColumn title="Next round ready" sub="Previous round complete" count={cols.next.length}>
            {cols.next.map(c => (
              <CandidateCard key={c.applicationId} c={c} badge={`R${c.lastRound} done · R${c.nextRound} next`}
                onProfile={() => openProfile(c.applicationId)}
                action={{ label: `Schedule R${c.nextRound} →`, onClick: () => openSchedule(c.applicationId) }} />
            ))}
          </PipelineColumn>

          {/* Column 3 — Interview scheduled */}
          <PipelineColumn title="Interview scheduled" sub="Panel or feedback in progress" count={cols.scheduled.length}>
            {cols.scheduled.map(i => {
              const accepted = (i.panelMembers || []).filter(p => p.confirmationStatus === 'accepted').length;
              const pending = (i.panelMembers || []).filter(p => p.confirmationStatus === 'pending').length;
              return (
                <div key={i.id} className="im-card">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-[12px] font-bold text-slate-800">{i.candidateName}</p>
                      <p className="truncate text-[10.5px] text-slate-500">{i.jobTitle} · {fmtDate(i.date)} · {fmtTime(i.time)}</p>
                    </div>
                    <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[9px] font-bold ${pending > 0 ? 'border-amber-200 bg-amber-50 text-amber-700' : 'border-green-200 bg-green-50 text-green-700'}`}>
                      {pending > 0 ? `${pending} pending` : 'Panel accepted'}
                    </span>
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold text-slate-400">{i.type} · R{i.round}{i.planTotal ? ` of ${i.planTotal}` : ''} · {accepted} accepted</span>
                    <div className="flex gap-1.5">
                      <button className={BTN_SOFT} onClick={() => openProfile(i.jobApplicationId)}>View profile ↗</button>
                      <button className={BTN_SOFT} onClick={() => router.push(`/interviews/${i.id}/reschedule`)} title="HR reschedule: cancel with a reason, then book a fresh slot">Reschedule</button>
                    </div>
                  </div>
                </div>
              );
            })}
          </PipelineColumn>

          {/* Column 4 — All rounds done */}
          <PipelineColumn title="All rounds done" sub="HR decision needed" count={cols.done.length}>
            {cols.done.map(c => (
              <CandidateCard key={c.applicationId} c={c} badge={`${c.totalRounds ? `${c.totalRounds} of ${c.totalRounds}` : 'All'} rounds · Feedback received`}
                onProfile={() => openProfile(c.applicationId)}
                action={{ label: 'Record decision →', onClick: () => router.push(`/interviews/decision/${c.applicationId}`) }} />
            ))}
          </PipelineColumn>
        </div>
      </div>

      {/* Needs HR attention */}
      <div className="mb-6 grid grid-cols-1 gap-4 lg:grid-cols-3">
        {[
          { title: 'Panel responses needed', desc: 'Check pending confirmations before the candidate is emailed.', items: kpis.awaiting, label: 'Review panel →', go: () => { setSearch(''); fetchAll(); } },
          { title: 'Feedback outstanding', desc: 'One or more accepted panel members have not submitted feedback.', items: kpis.feedback, label: 'View feedback →', go: () => { setSearch(''); fetchAll(); } },
          { title: 'HR decisions', desc: 'All planned rounds are complete.', items: kpis.decisions, label: 'Review decisions →', go: () => router.push('/interviews?refresh=1') },
        ].map(a => (
          <div key={a.title} className={`${CARD_CLS} border-l-4 border-l-amber-400 p-4`}>
            <div className="flex items-center justify-between">
              <h3 className="text-[12px] font-extrabold text-slate-800">{a.title}</h3>
              <span className="im-pcount !bg-amber-50 !text-amber-700 !border-amber-200">{a.items}</span>
            </div>
            <p className="mt-1 text-[10.5px] leading-relaxed text-slate-500">{a.desc}</p>
            <button onClick={a.go} className="mt-2.5 inline-flex items-center gap-1 text-[11px] font-bold text-green-700 hover:underline">{a.label} <FiArrowRight className="h-3 w-3" /></button>
          </div>
        ))}
      </div>

      {/* Scheduling queue */}
      <div className={CARD_CLS}>
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
          <div>
            <h3 className="text-[13px] font-extrabold text-slate-900">Scheduling queue</h3>
            <p className="text-[11px] text-slate-500">Ready for the next round.</p>
          </div>
          <span className="im-pcount">{schedulingQueue.length} candidates</span>
        </div>
        <div className="divide-y divide-slate-50">
          {schedulingQueue.length === 0 ? (
            <p className="px-4 py-6 text-center text-[11.5px] text-slate-400">Nothing waiting — the board is clear.</p>
          ) : schedulingQueue.map(x => (
            <div key={x.appId + x.round} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
              <div className="min-w-0">
                <p className="text-[12px] font-bold text-slate-800">{x.name} <span className="font-medium text-slate-400">· {x.job}</span></p>
                <p className="text-[10px] text-slate-400">{x.round} · {x.dept} department</p>
              </div>
              <button className={BTN_PRI} onClick={() => openSchedule(x.appId)}>Schedule →</button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ── Pipeline column shell ── */
function PipelineColumn({ title, sub, count, children }: { title: string; sub: string; count: number; children: React.ReactNode }) {
  return (
    <div className="im-col">
      <div className={COL_HEAD}>
        <div>
          <p className="text-[12px] font-extrabold text-slate-800">{title}</p>
          <p className="text-[10px] text-slate-400">{sub}</p>
        </div>
        <span className="im-pcount">{count}</span>
      </div>
      <div className="flex flex-col gap-2.5">
        {count === 0 && <p className="rounded-lg border border-dashed border-slate-200 px-3 py-5 text-center text-[10.5px] text-slate-400">No one here right now.</p>}
        {children}
      </div>
    </div>
  );
}

/* ── Candidate card used in pipeline columns ── */
function CandidateCard({ c, badge, action, onProfile }: {
  c: PipelineCandidate;
  badge: string;
  action: { label: string; onClick: () => void };
  onProfile: () => void;
}) {
  const initials = c.candidateName.split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase();
  return (
    <div className="im-card">
      <div className="flex items-start gap-2.5">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-green-500 to-teal-600 text-[11px] font-extrabold text-white">{initials}</span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[12px] font-bold text-slate-800">{c.candidateName}</p>
          <p className="truncate text-[10.5px] text-slate-500">{c.jobTitle} · {c.candidateEmail}</p>
        </div>
      </div>
      <p className="mt-2 text-[10px] font-semibold text-slate-400">{badge}</p>
      <div className="mt-2.5 flex items-center gap-1.5">
        <button className={BTN_SOFT} onClick={onProfile} title="Open the full-width candidate profile">View profile ↗</button>
        <button className={BTN_PRI} onClick={action.onClick} title={action.label}>{action.label}</button>
      </div>
    </div>
  );
}
