'use client';

/* ═══════════════════════════════════════════════════════════════════════════
   Interview Management — redesigned in the Find-Candidates design language
   (one-screen dense table + KPI filter cards + inline expand, no modals
   except the Schedule Interview slide-over drawer, see ScheduleDrawer.tsx).

   Rows are GROUPED by candidate (job application): one row per candidate with
   a rounds progress pill (R1 ✓ R2 ✓ R3 ●); expanding stacks every round with
   its full detail — schedule, panel, feedback, and HR decision per round.

   Data flow is unchanged — same endpoints as before:
     GET  /api/interviews?limit=100          list (with panel members)
     GET  /api/interviews/[id]/feedback      full feedback detail
     PATCH /api/interviews                   mark_completed / hr_decision
     POST  /api/interviews/[id]/replace-panel
   ═══════════════════════════════════════════════════════════════════════════ */

import { useEffect, useState, useCallback, Fragment, useMemo } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ProcessSteps } from '@/components/hrms/process-steps';
import {
  FiCalendar, FiClock, FiVideo, FiMapPin, FiUser, FiStar, FiCheck, FiX,
  FiAlertCircle, FiSearch, FiChevronDown, FiXCircle,
  FiCheckCircle, FiRefreshCw, FiUserPlus, FiFileText,
} from 'react-icons/fi';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/store/authStore';
import { BackButton } from '@/components/hrms/BackButton';
import ScheduleScreen from './ScheduleScreen';
import InterviewsKanban from '@/components/recruitment/InterviewsKanban';
/* The full-screen candidate profile lives at /interviews/candidate/[id]
   (opened in place of the old cramped side drawer — Back button returns here). */
/* The panel-member view — rendered as the "My Interviews" tab inside this
   Interview Management screen (same component the /my-interviews route uses). */
import MyInterviewsPage from '../my-interviews/page';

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
  respondedAt?: string | null;
  hasFeedback?: boolean;
  feedbackRating?: number | null;
  feedbackRecommendation?: string | null;
}

interface FeedbackDetail {
  id: string;
  userId: string;
  memberName?: string;
  memberEmail?: string;
  technicalSkills?: string | null;
  communication?: string | null;
  experience?: string | null;
  problemSolving?: string | null;
  roleSuitability?: string | null;
  culturalFit?: string | null;
  strengths?: string | null;
  concerns?: string | null;
  rating: number;
  recommendation: string;
  comments?: string | null;
  customFields?: Array<{ name: string; value: string }> | null;
  submittedAt: string;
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
  hrDecisionReason?: string | null;
  round?: number | null;
  planTotal?: number | null;
  mode?: string | null;
  instructions?: string | null;
  evaluationAreas?: string | null; // JSON-encoded string array
  panelLeadId?: string | null;
  confirmationDeadline?: string | null;
  feedbackDeadline?: string | null;
  cancelReason?: string | null;
  createdAt?: string | null;
}

/* ── Access ── */
const HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin', 'recruiter', 'recruiter_admin'];

/* ── Design tokens (Find-Candidates style) ── */
const FILTER_CLS = 'h-[30px] rounded-[7px] border border-slate-300 bg-white px-2 text-[11.5px] text-slate-800 outline-none transition focus:border-green-500 focus:ring-2 focus:ring-green-500/15';
const INPUT_CLS = 'h-[32px] w-full rounded-[7px] border border-slate-300 bg-white px-2.5 text-[11.5px] text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-green-500 focus:ring-2 focus:ring-green-500/15 disabled:bg-slate-50 disabled:text-slate-400';
const CARD_CLS = 'rounded-xl border border-slate-200 bg-white shadow-sm';
const BTN_PRI = 'inline-flex items-center justify-center gap-1.5 h-[30px] px-3 rounded-[8px] bg-green-600 text-white text-[11px] font-bold hover:bg-green-700 transition disabled:opacity-50 disabled:cursor-not-allowed shrink-0';
const BTN_GHOST = 'inline-flex items-center justify-center gap-1.5 h-[30px] px-3 rounded-[8px] bg-white border border-slate-300 text-slate-600 text-[11px] font-bold hover:bg-slate-50 transition disabled:opacity-50 disabled:cursor-not-allowed shrink-0';
const BTN_SOFT_RED = 'inline-flex items-center justify-center gap-1.5 h-[30px] px-3 rounded-[8px] bg-red-50 border border-red-200 text-red-600 text-[11px] font-bold hover:bg-red-100 transition disabled:opacity-50 shrink-0';
const SECTION_TITLE = 'text-[9.5px] font-extrabold uppercase tracking-[0.6px] text-slate-400 mb-2 flex items-center gap-1.5';

/* ── Display metadata ── */
const STATUS_META: Record<string, { label: string; badge: string; border: string }> = {
  scheduled: { label: 'Scheduled', badge: 'bg-amber-50 text-amber-700 border-amber-200', border: 'border-l-amber-400' },
  completed: { label: 'Completed', badge: 'bg-green-50 text-green-700 border-green-200', border: 'border-l-green-500' },
  cancelled: { label: 'Cancelled', badge: 'bg-red-50 text-red-700 border-red-200', border: 'border-l-red-400' },
  rescheduled: { label: 'Rescheduled', badge: 'bg-amber-50 text-amber-700 border-amber-200', border: 'border-l-amber-400' },
};

const TYPE_LABELS: Record<string, string> = {
  technical: 'Technical', hr: 'HR', managerial: 'Managerial', cultural: 'Cultural',
  final: 'Final', offline_panel: 'Panel', ai: 'AI', portfolio: 'Portfolio Review',
};

const MODE_LABELS: Record<string, string> = { online: 'Video', onsite: 'Onsite', phone: 'Phone' };

const CONFIRM_META: Record<string, { label: string; cls: string }> = {
  pending: { label: 'Pending', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  accepted: { label: 'Accepted', cls: 'bg-green-50 text-green-700 border-green-200' },
  declined: { label: 'Declined', cls: 'bg-red-50 text-red-700 border-red-200' },
  requested_reschedule: { label: 'Reschedule Req.', cls: 'bg-green-50 text-green-700 border-green-200' },
};

const REC_META: Record<string, { label: string; cls: string }> = {
  strong_hire: { label: 'Strong Hire', cls: 'bg-green-50 text-green-700 border-green-200' },
  hire: { label: 'Hire', cls: 'bg-green-50 text-green-700 border-green-200' },
  hold: { label: 'Hold', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  next_round: { label: 'Next Round', cls: 'bg-green-50 text-green-700 border-green-200' },
  reject: { label: 'Reject', cls: 'bg-red-50 text-red-700 border-red-200' },
};

const DECISION_LABELS: Record<string, string> = {
  next_round: 'Next Round', schedule_another: 'Schedule Another', shortlist: 'Shortlist',
  hold: 'Hold', reject: 'Reject', offer: 'Offer',
};

/* ── Helpers ── */
const AVATAR_COLORS = [
  'from-emerald-400 to-green-600', 'from-teal-400 to-green-600', 'from-amber-500 to-orange-600',
  'from-green-500 to-emerald-600', 'from-rose-500 to-red-600', 'from-green-500 to-green-600',
  'from-green-500 to-emerald-600', 'from-green-500 to-emerald-600',
];
function initials(name?: string | null): string {
  return (name || '?').split(' ').filter(Boolean).map(w => w[0]).slice(0, 2).join('').toUpperCase() || '?';
}
function avatarColor(seed?: string | null): string {
  // Null-safe by design: panel-member names can be null/undefined when the
  // backing User row has no name AND no email (orphaned account) — a null seed
  // here used to crash the whole page with "Cannot read properties of null".
  const s = seed || '';
  let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}
function fmtDate(iso?: string | null): string {
  if (!iso) return 'TBD';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return 'TBD';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}
function fmtWeekday(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
}
/** Human "when" chip: Today / Tomorrow / in Nd / Nd ago. */
function whenChip(iso?: string | null, time?: string | null): { label: string; cls: string } | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return null;
  if (time) { const [h, m] = time.split(':').map(Number); if (!isNaN(h)) d.setHours(h, m || 0, 0, 0); }
  const now = new Date();
  const startOfDay = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((startOfDay(d) - startOfDay(now)) / 86400000);
  if (diffDays === 0) return { label: 'today', cls: 'bg-amber-50 text-amber-700 border-amber-200' };
  if (diffDays === 1) return { label: 'in 1 day', cls: 'bg-amber-50 text-amber-700 border-amber-200' };
  if (diffDays > 1 && diffDays <= 7) return { label: `in ${diffDays}d`, cls: 'bg-slate-50 text-slate-600 border-slate-200' };
  if (diffDays === -1) return { label: 'yesterday', cls: 'bg-slate-50 text-slate-500 border-slate-200' };
  if (diffDays < -1) return { label: `${-diffDays}d ago`, cls: 'bg-slate-50 text-slate-500 border-slate-200' };
  return null;
}
function parseEvalAreas(raw?: string | null): string[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter(x => typeof x === 'string' && x.trim()) : [];
  } catch { return []; }
}
function typeLabel(t: string): string { return TYPE_LABELS[t] || (t ? t.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()) : 'Interview'); }

/* ── Candidate grouping: one row per candidate-application, every round inside ──
   The table groups interviews by jobApplicationId (a candidate's pipeline for one
   job), so "where is this candidate?" is answered by one row + one click. */
interface CandidateGroup {
  key: string;                     // jobApplicationId (falls back to interview id)
  candidateName: string;
  candidateEmail: string;
  jobTitle: string;
  ivs: Interview[];                // rounds — round asc, then date asc
  totalRounds: number;             // max(planTotal, highest round seen)
  doneCount: number;               // completed rounds
  scheduledCount: number;
  next: Interview | null;          // earliest upcoming scheduled interview
  lastActivity: number;            // max createdAt/date — drives 'newest' sort
  pendingDecisions: number;        // completed rounds without an HR decision
  latestDecision: string | null;   // most recent round that has a decision
}

/** Interview date+time as a sortable timestamp (0 when undatable). */
function ivTime(iv: Interview): number {
  const d = new Date(iv.date || 0);
  if (isNaN(d.getTime())) return 0;
  if (iv.time) { const [h, m] = iv.time.split(':').map(Number); if (!isNaN(h)) d.setHours(h, m || 0, 0, 0); }
  return d.getTime();
}

function buildGroups(list: Interview[]): CandidateGroup[] {
  const map = new Map<string, CandidateGroup>();
  for (const iv of list) {
    const key = iv.jobApplicationId || iv.id;
    let g = map.get(key);
    if (!g) {
      g = {
        key, candidateName: iv.candidateName || 'Unknown candidate', candidateEmail: iv.candidateEmail || '',
        jobTitle: iv.jobTitle || '—', ivs: [], totalRounds: 1, doneCount: 0, scheduledCount: 0,
        next: null, lastActivity: 0, pendingDecisions: 0, latestDecision: null,
      };
      map.set(key, g);
    }
    g.ivs.push(iv);
  }
  for (const g of map.values()) {
    // null/absent rounds sort last; within a round, earliest date first
    g.ivs.sort((a, b) => (Number(a.round || 999) - Number(b.round || 999)) || (ivTime(a) - ivTime(b)));
    g.totalRounds = Math.max(g.ivs.reduce((m, iv) => Math.max(m, Number(iv.planTotal || 0), Number(iv.round || 0)), 0), 1);
    g.doneCount = g.ivs.filter(iv => iv.status === 'completed').length;
    g.scheduledCount = g.ivs.filter(iv => iv.status === 'scheduled').length;
    g.lastActivity = g.ivs.reduce((m, iv) => Math.max(m, new Date(iv.createdAt || iv.date || 0).getTime() || 0), 0);
    const upcoming = g.ivs
      .filter(iv => iv.status === 'scheduled' && iv.date && !isNaN(new Date(iv.date).getTime()))
      .sort((a, b) => ivTime(a) - ivTime(b));
    g.next = upcoming[0] || null;
    g.pendingDecisions = g.ivs.filter(iv => iv.status === 'completed' && !iv.hrDecision).length;
    const withDecision = g.ivs.filter(iv => iv.hrDecision);
    g.latestDecision = withDecision.length ? withDecision[withDecision.length - 1].hrDecision! : null;
  }
  return Array.from(map.values());
}

/** Round-cell state for the progress pill: done > active > cancelled > todo. */
function roundState(g: CandidateGroup, r: number): 'done' | 'active' | 'cancelled' | 'todo' {
  const at = g.ivs.filter(iv => Number(iv.round || 0) === r);
  if (at.length === 0) return 'todo';
  if (at.some(iv => iv.status === 'completed')) return 'done';
  if (at.some(iv => iv.status === 'scheduled')) return 'active';
  if (at.every(iv => iv.status === 'cancelled')) return 'cancelled';
  return 'todo'; // rescheduled / unknown → treated as not-yet
}

/* ═══════════ ISSUE-4: Hiring Pipeline helpers ═══════════ */

const PIPELINE_TONES: Record<string, { ring: string; count: string; bar: string }> = {
  teal: { ring: 'border-green-200', count: 'bg-green-50 text-green-700', bar: 'bg-green-500' },
  sky: { ring: 'border-green-200', count: 'bg-green-50 text-green-700', bar: 'bg-green-500' },
  violet: { ring: 'border-violet-200', count: 'bg-violet-50 text-violet-700', bar: 'bg-violet-500' },
  amber: { ring: 'border-amber-200', count: 'bg-amber-50 text-amber-700', bar: 'bg-amber-500' },
  rose: { ring: 'border-rose-200', count: 'bg-rose-50 text-rose-700', bar: 'bg-rose-400' },
};

function PipelineBucket({ id, title, subtitle, count, tone, isOpen, onToggle, children }: {
  id: string;
  title: string;
  subtitle: string;
  count: number;
  tone: keyof typeof PIPELINE_TONES;
  isOpen: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  const t = PIPELINE_TONES[tone] || PIPELINE_TONES.teal;
  const clickable = count > 0;
  return (
    <div className={`rounded-xl border ${t.ring} bg-white overflow-hidden self-start`}>
      <button
        onClick={clickable ? onToggle : undefined}
        disabled={!clickable}
        aria-expanded={isOpen}
        className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left ${clickable ? 'hover:bg-slate-50 transition' : 'cursor-default'}`}
      >
        <span className="flex items-center gap-2 min-w-0">
          <span className={`w-1 h-6 rounded-full shrink-0 ${t.bar}`} aria-hidden />
          <span className="min-w-0">
            <span className="block text-[11.5px] font-extrabold text-slate-700 truncate">{title}</span>
            <span className="block text-[10px] text-slate-400 truncate">{subtitle}</span>
          </span>
        </span>
        <span className="flex items-center gap-1.5 shrink-0">
          <span className={`min-w-[22px] h-[22px] px-1.5 rounded-full ${count > 0 ? t.count : 'bg-slate-100 text-slate-400'} text-[11px] font-extrabold inline-flex items-center justify-center`}>{count}</span>
          {clickable && <FiChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${isOpen ? 'rotate-180' : ''}`} />}
        </span>
      </button>
      {isOpen && count > 0 && (
        <div className="px-2 pb-2 pt-1 space-y-1.5 max-h-72 overflow-y-auto border-t border-slate-100">
          {children}
        </div>
      )}
    </div>
  );
}

function PipelineCandidateChip({ c, onSchedule, onOpenProfile }: {
  c: { applicationId: string; candidateName: string; jobTitle: string; lastRound: number; planTotal: number; appStatus?: string; lastRoundType?: string | null };
  onSchedule?: () => void;
  onOpenProfile?: () => void;
}) {
  const lastLabel = c.lastRound > 0 ? `R${c.lastRound} done` : (c.appStatus === 'shortlisted' ? 'Shortlisted' : c.appStatus === 'screening' ? 'Screened' : 'New');
  return (
    <div
      className={`flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 ${onOpenProfile ? 'cursor-pointer hover:border-green-300 hover:shadow-sm transition' : ''}`}
      onClick={onOpenProfile}
      title={onOpenProfile ? `Open ${c.candidateName}'s profile` : undefined}
    >
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-bold text-slate-700 truncate leading-tight">{c.candidateName}</p>
        <p className="text-[9.5px] text-slate-400 truncate leading-tight">{c.jobTitle} · {lastLabel}{c.lastRoundType ? ` (${c.lastRoundType})` : ''}</p>
      </div>
      {onOpenProfile && (
        <button
          onClick={(e) => { e.stopPropagation(); onOpenProfile(); }}
          className="shrink-0 inline-flex items-center gap-1 h-[24px] px-2 rounded-[6px] border border-slate-200 text-slate-600 text-[10px] font-bold hover:bg-slate-50 transition"
          title={`Open ${c.candidateName}'s candidate profile`}
        >
          Profile
        </button>
      )}
      {onSchedule && (
        <button
          onClick={(e) => { e.stopPropagation(); onSchedule(); }}
          className="shrink-0 inline-flex items-center gap-1 h-[24px] px-2 rounded-[6px] bg-green-600 text-white text-[10px] font-bold hover:bg-green-700 transition"
          title={`Schedule the next interview for ${c.candidateName}`}
        >
          <FiCalendar className="w-3 h-3" /> Schedule
        </button>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   Component
   ═══════════════════════════════════════════════════════════════════════════ */
export default function InterviewsPage() {
  const { user } = useAuthStore();
  const isAdmin = HR_ROLES.includes(user?.role || '');

  /* ── data ── */
  const [interviews, setInterviews] = useState<Interview[]>([]);
  const [loading, setLoading] = useState(true);

  /* ── filters ── */
  const [kpiFilter, setKpiFilter] = useState('all');
  const [q, setQ] = useState('');
  const [jobFilter, setJobFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [roundFilter, setRoundFilter] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [sort, setSort] = useState('soonest');

  /* ── inline expand (replaces the feedback modal) — one candidate group at a time ── */
  const [expandedGroupId, setExpandedGroupId] = useState<string | null>(null);
  const [feedbackByInterview, setFeedbackByInterview] = useState<Record<string, FeedbackDetail[]>>({});
  const [loadingFeedbackId, setLoadingFeedbackId] = useState<string | null>(null);

  /* ── inline decision composer (replaces the decision modal) ── */
  const [decisionDraft, setDecisionDraft] = useState<{
    interviewId: string; decision: string; reason: string;
    nextDate: string; nextTime: string; nextDuration: number;
    nextLocation: string; nextMeetingUrl: string; nextPanelMemberIds: string[];
    sendHoldEmail: boolean;
  } | null>(null);

  /* ── inline replace-panel (uses the existing replace-panel endpoint) ── */
  const [replaceDraft, setReplaceDraft] = useState<{ interviewId: string; oldUserId: string; oldName: string; newUserId: string; reason: string } | null>(null);
  const [panelCandidates, setPanelCandidates] = useState<Array<{ id: string; name: string; email: string; designation: string }>>([]);

  /* ── NEW LOCKED-3: HR final feedback composer (goes to the candidate) ── */
  const [finalFeedbackDraft, setFinalFeedbackDraft] = useState<{ interviewId: string; decision: string; feedback: string } | null>(null);

  /* ── schedule sub-tab: the Schedule Interview screen is a SUB-TAB of this
     page (a full-width page with room for panel conflict details), not a
     right-side drawer/modal.

     Tab model (per user request): the scheduled-interviews LIST is the main
     screen (no tab of its own — it IS the screen); only two inner tabs
     exist — My Interviews (panel-member view, everyone) and Schedule
     Interview (HR only). The active tab is mirrored into ?tab= so the
     browser Back button from a full-screen page returns to the same tab. ── */
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlTab = searchParams?.get('tab');
  const [chosenTab, setChosenTab] = useState<'list' | 'mine' | 'schedule' | null>(
    urlTab === 'mine' ? 'mine' : urlTab === 'schedule' ? 'schedule' : null
  );
  /* Landing tab is DERIVED at render (no setState-in-effect): once the user
     role hydrates from the auth store, non-admins land on "My Interviews";
     until then the HR list is shown (same as the previous behaviour). */
  const pageTab = chosenTab ?? (user?.role ? (isAdmin ? 'list' : 'mine') : 'list');
  /* Switch tab AND mirror it into the URL (replace, not push — the tab switch
     itself is not a history entry) so Back from a candidate profile page
     returns to the exact tab the user was on. */
  const setPageTab = (tab: 'list' | 'mine' | 'schedule') => {
    setChosenTab(tab);
    router.replace(tab === 'list' ? '/interviews' : `/interviews?tab=${tab}`);
  };
  /* Keep the tab in sync when the URL ?tab= changes externally (e.g. the
     sidebar link re-navigates to /interviews while already on /interviews?tab=mine).
     queueMicrotask per the repo convention — no synchronous setState in the
     effect body. */
  useEffect(() => {
    queueMicrotask(() => {
      if (urlTab === 'mine') setChosenTab('mine');
      else if (urlTab === 'schedule') setChosenTab('schedule');
      else setChosenTab(null);
    });
  }, [urlTab]);

  const [actionLoading, setActionLoading] = useState<string | null>(null);

  /* ═══════════ data loading ═══════════ */

  const fetchInterviews = useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch('/api/interviews?limit=100', { headers: getAuthHeaders() });
      if (res.ok) {
        const data = await res.json();
        setInterviews(data.data || []);
      } else {
        toast.error('Failed to load interviews');
      }
    } catch {
      toast.error('Failed to load interviews');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isAdmin) queueMicrotask(() => fetchInterviews());
  }, [isAdmin, fetchInterviews]);

  /* ── ISSUE-4: hiring pipeline — who is ready for which interview round ── */
  interface PipelineCandidate {
    applicationId: string;
    candidateName: string;
    candidateEmail: string;
    jobTitle: string;
    appStatus?: string;
    lastRound: number;
    lastRoundType?: string | null;
    lastCompletedAt?: string | null;
    planTotal: number;
  }
  const [pipeline, setPipeline] = useState<{
    round1Ready: PipelineCandidate[];
    nextRoundReady: Array<{ nextRound: number; isFinal: boolean; candidates: PipelineCandidate[] }>;
    inProgress: PipelineCandidate[];
    decisionPending: PipelineCandidate[];
  } | null>(null);
  const [pipelineLoading, setPipelineLoading] = useState(false);
  const [openPipelineBucket, setOpenPipelineBucket] = useState<string | null>(null);
  const [prefillAppId, setPrefillAppId] = useState<string | null>(null);

  const fetchPipeline = useCallback(async () => {
    setPipelineLoading(true);
    try {
      const res = await fetch('/api/interviews/pipeline', { headers: getAuthHeaders() });
      if (res.ok) setPipeline(await res.json());
    } catch { /* non-fatal — the pipeline strip just stays hidden */ }
    finally { setPipelineLoading(false); }
  }, []);

  useEffect(() => {
    if (isAdmin) queueMicrotask(() => fetchPipeline());
  }, [isAdmin, fetchPipeline]);

  /* Pipeline chip → Schedule Interview with that candidate pre-selected. */
  const scheduleFromPipeline = (appId: string) => {
    setPrefillAppId(appId);
    setPageTab('schedule');
  };

  /* Panel-replacement candidate list (all tenant employees with a User account). */
  const fetchPanelCandidates = useCallback(async () => {
    if (panelCandidates.length > 0) return;
    try {
      const res = await fetch('/api/employees?limit=200', { headers: getAuthHeaders() });
      if (res.ok) {
        const data = await res.json();
        const rawList: Array<Record<string, unknown>> = (data.employees || data.data || []) as Array<Record<string, unknown>>;
        const list = rawList
          .map((e) => {
            const userId = (e.userId as string) || '';
            const name = `${(e.firstName as string) || ''} ${(e.lastName as string) || ''}`.trim() || (e.name as string) || (e.email as string) || '';
            const desigObj = e.designation as { id?: string; title?: string } | string | null | undefined;
            let designation = '—';
            if (typeof desigObj === 'string') designation = desigObj;
            else if (desigObj && typeof desigObj === 'object' && desigObj.title) designation = desigObj.title;
            return { id: userId, name, email: (e.email as string) || '', designation };
          })
          .filter((u) => u.id && u.email);
        if (list.length > 0) setPanelCandidates(list);
      }
    } catch { /* non-fatal */ }
  }, [panelCandidates.length]);

  /* Fetch the full feedback detail when a row is expanded. */
  const fetchFeedback = useCallback(async (interviewId: string) => {
    if (feedbackByInterview[interviewId]) return;
    setLoadingFeedbackId(interviewId);
    try {
      const res = await fetch(`/api/interviews/${interviewId}/feedback`, { headers: getAuthHeaders() });
      if (res.ok) {
        const data = await res.json();
        setFeedbackByInterview(prev => ({ ...prev, [interviewId]: data.feedback || [] }));
      }
    } catch { /* non-fatal — chips still render from panel member summary */ }
    finally { setLoadingFeedbackId(null); }
  }, [feedbackByInterview]);

  const toggleGroup = (g: CandidateGroup) => {
    if (expandedGroupId === g.key) {
      setExpandedGroupId(null);
    } else {
      setExpandedGroupId(g.key);
      setDecisionDraft(null);
      setReplaceDraft(null);
      // pull full feedback detail for every round of this candidate
      g.ivs.forEach(iv => queueMicrotask(() => fetchFeedback(iv.id)));
    }
  };

  /* Open the FULL-SCREEN candidate profile (with resume) for a whole candidate
     group — any interview of the group resolves to the same job application.
     Back button on that page returns to this screen. */
  const openProfileForGroup = (g: CandidateGroup) => {
    const iv = g.next || g.ivs[0];
    if (!iv) return;
    router.push(`/interviews/candidate/${iv.id}`);
  };

  /* ═══════════ actions ═══════════ */

  /* NOTE: HR no longer marks interviews completed from this screen (user
     requirement) — the INTERVIEWER does it from My Interviews ("Mark
     Completed") and HR is notified instantly, and a round also completes
     automatically when its panel feedback comes in. The status below updates
     itself; HR keeps Cancel / Reschedule for exceptions. */

  /* NEW LOCKED-2: nudge panel member(s) who haven't submitted feedback yet. */
  const handleSendFeedbackReminder = async (interviewId: string, userId?: string) => {
    setActionLoading(interviewId + '-remind');
    try {
      const res = await fetch('/api/interviews', {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ id: interviewId, action: 'send_feedback_reminder', ...(userId ? { userId } : {}) }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed');
      toast.success(data.message || 'Reminder sent');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed');
    } finally { setActionLoading(null); }
  };

  /* NEW LOCKED-3: HR writes the consolidated ROUND feedback + decision.
     It is stored on the interview (one entry per round) and delivered to the
     candidate (portal + email) once every panel member of that round has
     submitted their feedback. */
  const handleSendFinalFeedback = async () => {
    if (!finalFeedbackDraft) return;
    if (!finalFeedbackDraft.feedback.trim()) { toast.error('Write the final feedback first'); return; }
    setActionLoading(finalFeedbackDraft.interviewId + '-final');
    try {
      const res = await fetch('/api/interviews', {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ id: finalFeedbackDraft.interviewId, action: 'final_feedback', finalFeedback: finalFeedbackDraft.feedback, finalDecision: finalFeedbackDraft.decision }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed');
      toast.success('Round feedback sent to the candidate (portal + email)');
      setFinalFeedbackDraft(null);
      fetchInterviews();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed');
    } finally { setActionLoading(null); }
  };

  /* NEW LOCKED-4: reschedule is two explicit steps — CANCEL first, then
     schedule the fresh slot (drawer opens right after the cancel). */
  const handleCancelForReschedule = async (interviewId: string) => {
    const reason = prompt('Reschedule: first CANCEL the current interview, then schedule the new slot.\nCancellation reason (visible to panel + candidate):', 'Rescheduled by HR');
    if (reason === null) return;
    if (!reason.trim()) { toast.error('A cancellation reason is required'); return; }
    if (!confirm('Cancel this interview now? The candidate and panel will be informed. The schedule drawer opens next so you can book the new slot.')) return;
    setActionLoading(interviewId + '-cancel');
    try {
      const res = await fetch('/api/interviews', {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ id: interviewId, action: 'cancel', cancelReason: reason }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed');
      toast.success('Interview cancelled. Now schedule the new slot.');
      fetchInterviews();
      setPageTab('schedule');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed');
    } finally { setActionLoading(null); }
  };

  /* HR final decision — inline composer. */
  const openDecisionDraft = (interview: Interview, decision: string) => {
    setDecisionDraft({
      interviewId: interview.id, decision, reason: '',
      nextDate: '', nextTime: '10:00', nextDuration: 60,
      nextLocation: '', nextMeetingUrl: '', nextPanelMemberIds: [], sendHoldEmail: true,
      // nextType intentionally omitted — the round TYPE comes automatically
      // from the job's interview plan (server-side), same as the Schedule
      // Interview screen. HR asked for the Type field to be removed.
    });
  };

  const handleHrDecision = async () => {
    if (!decisionDraft) return;
    if ((decisionDraft.decision === 'next_round' || decisionDraft.decision === 'schedule_another') && !decisionDraft.nextDate) {
      toast.error('Please pick a date for the next interview round');
      return;
    }
    setActionLoading(decisionDraft.interviewId + '-decision');
    try {
      const payload: Record<string, unknown> = {
        id: decisionDraft.interviewId,
        action: 'hr_decision',
        decision: decisionDraft.decision,
        reason: decisionDraft.reason || undefined,
      };
      if (decisionDraft.decision === 'next_round' || decisionDraft.decision === 'schedule_another') {
        payload.nextRound = {
          date: decisionDraft.nextDate,
          time: decisionDraft.nextTime || undefined,
          duration: decisionDraft.nextDuration || 60,
          // type omitted — derived from the job's interview plan server-side
          location: decisionDraft.nextLocation || undefined,
          meetingUrl: decisionDraft.nextMeetingUrl || undefined,
          panelMemberIds: decisionDraft.nextPanelMemberIds,
        };
      }
      if (decisionDraft.decision === 'hold') payload.sendHoldEmail = decisionDraft.sendHoldEmail;

      const res = await fetch('/api/interviews', { method: 'PATCH', headers: getAuthHeaders(), body: JSON.stringify(payload) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed');

      // Surface the full result so HR knows if the email actually went out.
      const label = DECISION_LABELS[decisionDraft.decision] || decisionDraft.decision;
      let msg = `Decision recorded: ${label}. Candidate stage: ${data.newAppStatus || '-'}.`;
      if (data.newInterviewId) msg += ' New interview created.';
      if (data.newOfferId) msg += ' Draft offer created.';
      if (data.emailSent === false) {
        msg += ` Candidate email NOT sent${data.emailError ? ` — ${data.emailError}` : ''}.`;
        toast.error(msg);
      } else {
        msg += ' Candidate email sent.';
        toast.success(msg);
      }
      setDecisionDraft(null);
      fetchInterviews();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed');
    } finally { setActionLoading(null); }
  };

  /* Replace a declined panel member — existing endpoint. */
  const handleReplacePanel = async () => {
    if (!replaceDraft) return;
    if (!replaceDraft.newUserId) { toast.error('Pick a replacement panel member'); return; }
    if (!replaceDraft.reason.trim()) { toast.error('A reason is required'); return; }
    setActionLoading(replaceDraft.interviewId + '-replace');
    try {
      const res = await fetch(`/api/interviews/${replaceDraft.interviewId}/replace-panel`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          action: 'replace',
          oldUserId: replaceDraft.oldUserId,
          newUserId: replaceDraft.newUserId,
          reason: replaceDraft.reason,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed');
      toast.success(`${replaceDraft.oldName} replaced. The new panel member has been notified.`);
      setReplaceDraft(null);
      fetchInterviews();
      setFeedbackByInterview({});
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed');
    } finally { setActionLoading(null); }
  };

  /* ═══════════ RENDER ═══════════ */

  /* ── My Interviews sub-tab — available to EVERYONE (panel-member view).
     Non-admin users (plain employees / interviewers) land here directly —
     they have no business seeing the HR-wide list. ── */
  if (pageTab === 'mine') {
    return (
      <div className="space-y-4">
        <div>
          <BackButton fallbackHref="/recruitment" />
        </div>
        {/* breadcrumb + header — Interview Management umbrella */}
        <div className="-mt-2 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-xl font-bold text-slate-900">Interview Management</h2>
            <nav aria-label="Breadcrumb" className="mt-1 flex items-center gap-1.5 text-sm text-slate-500">
              <span>Recruitment</span><span className="text-slate-400">/</span>
              <span className="font-medium text-slate-700">Interview Management</span><span className="text-slate-400">/</span>
              <span className="font-medium text-slate-700">My Interviews</span>
            </nav>
            <p className="mt-1 text-sm text-slate-500">Your panel assignments — confirm, prepare, review the candidate profile, and submit feedback.</p>
          </div>
          {/* sub-tab switch: the scheduled-interviews list IS this main screen
              (no tab of its own) — only My Interviews and Schedule Interview
              are inner tabs */}
          <div className="inline-flex rounded-[9px] border border-slate-300 bg-white p-0.5 shrink-0">
            <button
              onClick={() => setPageTab('mine')}
              className={`h-10 px-4 rounded-[7px] text-sm font-semibold inline-flex items-center gap-1.5 transition ${pageTab === 'mine' ? 'bg-green-600 text-white' : 'text-slate-600 hover:bg-slate-50'}`}
            >
              <FiVideo className="w-4 h-4" /> My Interviews
            </button>
            {isAdmin && (
              <button
                onClick={() => setPageTab('schedule')}
                className={`h-10 px-4 rounded-[7px] text-sm font-semibold inline-flex items-center gap-1.5 transition ${pageTab === 'schedule' ? 'bg-green-600 text-white' : 'text-slate-600 hover:bg-slate-50'}`}
              >
                <FiCalendar className="w-4 h-4" /> Schedule Interview
              </button>
            )}
          </div>
        </div>
        <MyInterviewsPage embedded />
      </div>
    );
  }

  /* ── Schedule Interview sub-tab ── */
  if (pageTab === 'schedule') {
    return (
      <div className="space-y-4">
        <div>
          <BackButton onClick={() => setPageTab('list')} fallbackHref="/interviews" label="Back to Interviews" />
        </div>
        <div className="flex items-center gap-1.5 text-sm text-slate-500">
          <span>Recruitment</span><span className="text-slate-400">/</span>
          <button onClick={() => setPageTab('list')} className="transition hover:text-green-600">Interview Management</button>
          <span className="text-slate-400">/</span>
          <span className="font-medium text-slate-700">Schedule Interview</span>
        </div>
        <ScheduleScreen
          interviews={interviews}
          prefillApplicationId={prefillAppId}
          onScheduled={() => { fetchInterviews(); queueMicrotask(() => fetchPipeline()); setPageTab('list'); }}
          onBack={() => setPageTab('list')}
        />
      </div>
    );
  }

  /* ── Access gate ── */
  if (!isAdmin) {
    return (
      <div className="max-w-2xl mx-auto py-16 px-4 text-center">
        <FiAlertCircle className="w-12 h-12 text-slate-300 mx-auto mb-3" />
        <h2 className="text-lg font-semibold text-slate-800 mb-2">Access restricted</h2>
        <p className="text-sm text-slate-500">
          The Interview Management page is only available to HR / Admin roles.
          If you are a panel member, please use{' '}
          <a href="/my-interviews" className="text-green-700 font-semibold hover:underline">My Interviews</a>.
        </p>
      </div>
    );
  }

  /* ── Derived: KPIs ── */
  const panel = (i: Interview) => i.panelMembers || [];
  const hasPendingPanel = (i: Interview) => panel(i).some(p => p.confirmationStatus === 'pending');
  const hasMissingFeedback = (i: Interview) => i.status === 'completed' && panel(i).some(p => p.confirmationStatus === 'accepted' && !p.hasFeedback);

  const kpis = {
    total: interviews.length,
    scheduled: interviews.filter(i => i.status === 'scheduled').length,
    awaitingPanel: interviews.filter(i => i.status === 'scheduled' && hasPendingPanel(i)).length,
    feedbacksDue: interviews.filter(hasMissingFeedback).length,
    decisionsPending: interviews.filter(i => i.status === 'completed' && !i.hrDecision).length,
  };

  const kpiCards = [
    { key: 'all', label: 'Total', value: kpis.total, icon: FiCalendar, tone: 'text-slate-600', ring: 'bg-slate-100' },
    { key: 'scheduled', label: 'Scheduled', value: kpis.scheduled, icon: FiClock, tone: 'text-amber-600', ring: 'bg-amber-50' },
    { key: 'awaiting_panel', label: 'Awaiting Panel', value: kpis.awaitingPanel, icon: FiUserPlus, tone: 'text-green-600', ring: 'bg-green-50' },
    { key: 'feedbacks_due', label: 'Feedbacks Due', value: kpis.feedbacksDue, icon: FiStar, tone: 'text-violet-600', ring: 'bg-violet-50' },
    { key: 'decisions_pending', label: 'Decisions Pending', value: kpis.decisionsPending, icon: FiCheckCircle, tone: 'text-green-600', ring: 'bg-green-50' },
  ];

  /* ── Derived: filter list ── */
  const jobOptions = Array.from(new Set(interviews.map(i => i.jobTitle).filter(Boolean))) as string[];
  const typeOptions = Array.from(new Set(interviews.map(i => i.type).filter(Boolean)));
  const roundOptions = Array.from(new Set(interviews.map(i => String(i.round || 1)))).sort((a, b) => Number(a) - Number(b));

  /* ── Derived: filtered rows ── */
  const startOfToday = new Date(); startOfToday.setHours(0, 0, 0, 0);
  const endOfWeek = new Date(startOfToday); endOfWeek.setDate(endOfWeek.getDate() + 7);
  const endOfNextWeek = new Date(startOfToday); endOfNextWeek.setDate(endOfNextWeek.getDate() + 14);

  /* Interview-level predicate shared by KPI cards, filters, and search. */
  const matches = (i: Interview): boolean => {
    if (kpiFilter === 'scheduled' && i.status !== 'scheduled') return false;
    if (kpiFilter === 'awaiting_panel' && !(i.status === 'scheduled' && hasPendingPanel(i))) return false;
    if (kpiFilter === 'feedbacks_due' && !hasMissingFeedback(i)) return false;
    if (kpiFilter === 'decisions_pending' && !(i.status === 'completed' && !i.hrDecision)) return false;

    if (jobFilter && i.jobTitle !== jobFilter) return false;
    if (typeFilter && i.type !== typeFilter) return false;
    if (roundFilter && String(i.round || 1) !== roundFilter) return false;

    if (dateFilter) {
      const d = new Date(i.date);
      if (dateFilter === 'today' && d < startOfToday) return false;
      if (dateFilter === 'this_week' && (d < startOfToday || d > endOfWeek)) return false;
      if (dateFilter === 'next_week' && (d < endOfWeek || d > endOfNextWeek)) return false;
      if (dateFilter === 'past' && d >= startOfToday) return false;
    }

    if (q) {
      const s = q.toLowerCase();
      const inPanel = panel(i).some(p => (p.name || '').toLowerCase().includes(s));
      if (
        !(i.candidateName || '').toLowerCase().includes(s) &&
        !(i.candidateEmail || '').toLowerCase().includes(s) &&
        !(i.jobTitle || '').toLowerCase().includes(s) &&
        !inPanel
      ) return false;
    }
    return true;
  };

  /* ── Candidate groups: a group is shown when ANY of its rounds matches the
     filters, and expanding it always shows ALL of its rounds (full context —
     the user asked for "everything about this candidate in one place"). ── */
  const allGroups = buildGroups(interviews);
  const visibleGroups = allGroups.filter(g => g.ivs.some(matches));
  const filteredInterviews = interviews.filter(matches);

  const nextTs = (g: CandidateGroup) => (g.next ? ivTime(g.next) : Infinity);
  const feedbackRank = (g: CandidateGroup) => (g.ivs.some(hasMissingFeedback) ? 0 : 1);
  const sortedGroups = [...visibleGroups].sort((a, b) => {
    if (sort === 'newest') return b.lastActivity - a.lastActivity;
    if (sort === 'feedback_due') {
      const ra = feedbackRank(a), rb = feedbackRank(b);
      if (ra !== rb) return ra - rb;
      return nextTs(a) - nextTs(b);
    }
    // soonest — next upcoming interview first, ties by most recent activity
    if (nextTs(a) !== nextTs(b)) return nextTs(a) - nextTs(b);
    return b.lastActivity - a.lastActivity;
  });

  const hasActiveFilters = q || jobFilter || typeFilter || roundFilter || dateFilter || kpiFilter !== 'all';
  const clearFilters = () => {
    setQ(''); setJobFilter(''); setTypeFilter(''); setRoundFilter('');
    setDateFilter(''); setKpiFilter('all'); setSort('soonest');
  };

  /* ── Kanban feed: the board needs the ready-for-round candidates from the
     pipeline strip (round1Ready + every nextRoundReady bucket + inProgress)
     and the interview rows themselves. Derived per render, no extra state. ── */
  const readyCandidates = useMemo(() => {
    if (!pipeline) return [] as Array<{
      applicationId: string; candidateName: string; candidateEmail: string | null;
      jobTitle: string | null; round: number; planTotal: number | null;
    }>;
    const out: Array<{
      applicationId: string; candidateName: string; candidateEmail: string | null;
      jobTitle: string | null; round: number; planTotal: number | null;
    }> = [];
    pipeline.round1Ready.forEach(c => out.push({
      applicationId: c.applicationId, candidateName: c.candidateName,
      candidateEmail: c.candidateEmail || null, jobTitle: c.jobTitle || null,
      round: 1, planTotal: c.planTotal ?? null,
    }));
    pipeline.nextRoundReady.forEach(b => b.candidates.forEach(c => out.push({
      applicationId: c.applicationId, candidateName: c.candidateName,
      candidateEmail: c.candidateEmail || null, jobTitle: c.jobTitle || null,
      round: b.nextRound, planTotal: c.planTotal ?? null,
    })));
    pipeline.inProgress.forEach(c => out.push({
      applicationId: c.applicationId, candidateName: c.candidateName,
      candidateEmail: c.candidateEmail || null, jobTitle: c.jobTitle || null,
      round: Math.max(1, c.lastRound), planTotal: c.planTotal ?? null,
    }));
    return out;
  }, [pipeline]);

  return (
    /* Main-page scrolling: no fixed viewport height, no inner scroll —
       the whole screen grows naturally and the page scrolls (user requirement).
       Horizontal scroll is kept only for the wide table itself. */
    <div className="space-y-4">
      {/* back button — required on every screen */}
      <div>
        <BackButton fallbackHref="/recruitment" />
      </div>

      {/* breadcrumb + header — Employee-module typography */}
      <div className="-mt-2 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-xl font-bold text-slate-900">Interview Management</h2>
          <nav aria-label="Breadcrumb" className="mt-1 flex items-center gap-1.5 text-sm text-slate-500">
            <span>Recruitment</span><span className="text-slate-400">/</span>
            <span className="font-medium text-slate-700">Interview Management</span>
          </nav>
          <p className="mt-1 text-sm text-slate-500">Schedule, track and act on every candidate interview — in one clean view.</p>
        </div>
        {/* sub-tab switch: the scheduled-interviews list IS this main screen
            (no tab of its own) — only My Interviews and Schedule Interview
            are inner tabs */}
        <div className="inline-flex rounded-[9px] border border-slate-300 bg-white p-0.5 shrink-0">
          <button
            onClick={() => setPageTab('mine')}
            className={`h-10 px-4 rounded-[7px] text-sm font-semibold inline-flex items-center gap-1.5 transition ${pageTab === 'mine' ? 'bg-green-600 text-white' : 'text-slate-600 hover:bg-slate-50'}`}
          >
            <FiVideo className="w-4 h-4" /> My Interviews
          </button>
          <button
            onClick={() => setPageTab('schedule')}
            className={`h-10 px-4 rounded-[7px] text-sm font-semibold inline-flex items-center gap-1.5 transition ${pageTab === 'schedule' ? 'bg-green-600 text-white' : 'text-slate-600 hover:bg-slate-50'}`}
          >
            <FiCalendar className="w-4 h-4" /> Schedule Interview
          </button>
        </div>
      </div>

      {/* ── Kanban Pipeline board (the approved interview_mgmt_v2 mock,
          direction ② only — no Cockpit Split, no Command Center). Green
          cards on every lane, Post-Jobs typography, real /api/interviews
          + /api/interviews/pipeline data, My Profile opens the full-screen
          candidate profile with the resume, My Interviews is the second
          tab, Schedule Interview the third. No sample-data buttons. ── */}
      <InterviewsKanban
        interviews={filteredInterviews}
        readyCandidates={readyCandidates}
        isAdmin={isAdmin}
        loading={loading || (pipelineLoading && !pipeline)}
        onOpenSchedule={(c) => scheduleFromPipeline(c.applicationId)}
        onOpenCandidate={(id) => router.push(`/interviews/candidate/${id}`)}
        onDecide={(id, decision) => {
          const iv = interviews.find(i => i.id === id);
          if (iv) openDecisionDraft(iv, decision === 'Offer' ? 'offer' : decision === 'Reject' ? 'reject' : 'hold');
        }}
        actionLoading={actionLoading}
      />
    </div>
  );
}

