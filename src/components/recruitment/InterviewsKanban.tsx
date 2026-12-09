'use client';

/* ═══════════════════════════════════════════════════════════════════════════
   InterviewsKanban — the Kanban Pipeline view of Interview Management.

   Design source: interview_mgmt_v2.html mock, direction ② "Kanban Pipeline"
   ONLY (no Cockpit Split, no Command Center). One card per candidate round,
   green card background on every stage, actions that move the card forward.

   Styling matches the recruitment module screens (Post Jobs / Find
   Candidates): Inter font (app default), slate palette, text-[13px] body,
   rounded-xl cards, green-600 primary buttons.

   Data: the parent page's GET /api/interviews?limit=100 rows. Columns are the
   real Interview statuses mapped to pipeline lanes:

     Round 1 Ready … from the parent's pipeline candidates (screened apps)
     Scheduled        status scheduled|rescheduled
     Completed        status completed (feedback pending / done)
     Decision         completed + hrDecision pending
     Decided          hrDecision recorded (offer/reject/hold)

   Actions reuse the parent's handlers: openSchedule (schedule screen),
   openCandidate (My Profile screen), markCompleted, hrDecision — all real
   API-backed, no sample data buttons anywhere.
   ═══════════════════════════════════════════════════════════════════════════ */

import { useMemo, useState } from 'react';
import {
  FiCalendar, FiVideo, FiMapPin, FiUser, FiFileText,
  FiSearch, FiChevronDown, FiXCircle, FiLoader,
  FiStar, FiArrowRight, FiPauseCircle, FiUserCheck,
} from 'react-icons/fi';

/* ── shape of one interview row (subset of the parent's Interview type) ── */
export interface KanbanInterview {
  id: string;
  jobApplicationId: string;
  type: string;
  date: string;
  time: string | null;
  status: string;
  candidateName: string | null;
  candidateEmail: string | null;
  jobTitle: string | null;
  round?: number | null;
  planTotal?: number | null;
  mode?: string | null;
  hrDecision?: string | null;
  panelMembers?: Array<{ id: string; name: string; designation?: string | null; confirmationStatus?: string | null; hasFeedback?: boolean }>;
}

/* ── ready-for-round candidates from the parent's pipeline strip ── */
export interface KanbanReadyCandidate {
  applicationId: string;
  candidateName: string;
  candidateEmail?: string | null;
  jobTitle?: string | null;
  round: number;
  planTotal?: number | null;
}

interface KanbanProps {
  interviews: KanbanInterview[];
  readyCandidates: KanbanReadyCandidate[];
  isAdmin: boolean;
  loading: boolean;
  onOpenSchedule: (c: KanbanReadyCandidate) => void;
  onOpenCandidate: (interviewId: string) => void;
  onDecide: (interviewId: string, decision: 'Offer' | 'Reject' | 'Hold') => Promise<void> | void;
  actionLoading: string | null;
}

/* ── design tokens (Find-Candidates / Post-Jobs family) ── */
const CHIP = 'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold whitespace-nowrap';
const AVATAR_COLORS = [
  'from-green-500 to-emerald-600', 'from-cyan-500 to-green-600', 'from-violet-500 to-green-600',
  'from-amber-500 to-orange-600', 'from-green-500 to-teal-600', 'from-rose-500 to-red-600',
];
function initials(name?: string | null): string {
  return (name || '?').split(' ').filter(Boolean).map(w => w[0]).slice(0, 2).join('').toUpperCase() || '?';
}
function avatarColor(seed?: string | null): string {
  const s = seed || '';
  let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}
function fmtDay(iso?: string | null): string {
  if (!iso) return 'TBD';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return 'TBD';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

const TYPE_LABELS: Record<string, string> = {
  technical: 'Technical', hr: 'HR', managerial: 'Managerial', cultural: 'Cultural',
  final: 'Final', offline_panel: 'Panel', ai: 'AI', portfolio: 'Portfolio',
};

/* ── lane model: everything green — headers + card chips stay on the single
   emerald scale (user requirement: one green colour for every card) ── */
const LANES = [
  { key: 'ready', label: 'Round 1 Ready', hint: 'Screened — schedule the first interview' },
  { key: 'scheduled', label: 'Interview Scheduled', hint: 'On the calendar — mark attendance after it happens' },
  { key: 'completed', label: 'Feedback', hint: 'Interview done — panel submits the round feedback' },
  { key: 'decided', label: 'Decision', hint: 'HR records the outcome' },
] as const;

export default function InterviewsKanban({
  interviews, readyCandidates, isAdmin, loading,
  onOpenSchedule, onOpenCandidate, onDecide, actionLoading,
}: KanbanProps) {
  const [q, setQ] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);

  const needle = q.trim().toLowerCase();
  const matches = (s: string) => !needle || s.toLowerCase().includes(needle);

  /* ── bucket the rows ── */
  const buckets = useMemo(() => {
    const ready = readyCandidates.filter(c => matches(`${c.candidateName} ${c.jobTitle || ''} ${c.candidateEmail || ''}`));
    const scheduled = interviews.filter(i =>
      (i.status === 'scheduled' || i.status === 'rescheduled') &&
      matches(`${i.candidateName} ${i.jobTitle || ''} ${i.candidateEmail || ''} ${i.type}`));
    const completed = interviews.filter(i =>
      i.status === 'completed' && !i.hrDecision &&
      matches(`${i.candidateName} ${i.jobTitle || ''} ${i.candidateEmail || ''} ${i.type}`));
    const decided = interviews.filter(i =>
      i.hrDecision &&
      matches(`${i.candidateName} ${i.jobTitle || ''} ${i.candidateEmail || ''} ${i.type}`));
    return { ready, scheduled, completed, decided };
  }, [interviews, readyCandidates, needle]);

  const counts: Record<string, number> = {
    ready: buckets.ready.length,
    scheduled: buckets.scheduled.length,
    completed: buckets.completed.length,
    decided: buckets.decided.length,
  };

  const total = interviews.length + readyCandidates.length;

  return (
    <div className="space-y-4">
      {/* ── head (typography: same as Post Jobs' "Jobs to post" head) ── */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-xl font-bold tracking-tight text-slate-900">Interview pipeline</h2>
          <p className="mt-1 text-[13px] text-slate-500">
            One green card per candidate round — from the first interview to the final decision.
          </p>
        </div>
        {/* search — same filter styling as the Find Candidates screen */}
        <div className="relative">
          <FiSearch className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
          <input
            value={q}
            onChange={e => setQ(e.target.value)}
            placeholder="Search name, job or type"
            aria-label="Search candidates"
            className="h-[34px] w-[240px] rounded-[8px] border border-slate-300 bg-white pl-8 pr-3 text-[12px] text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-green-500 focus:ring-2 focus:ring-green-500/15"
          />
        </div>
      </div>

      {/* ── lane strip (jump chips) ── */}
      <div className="flex flex-wrap gap-2">
        {LANES.map(L => (
          <span key={L.key} className={`${CHIP} border border-green-200 bg-green-50 text-green-700`}>
            {L.label}<b className="ml-1 text-green-800">{counts[L.key]}</b>
          </span>
        ))}
        <span className={`${CHIP} border border-slate-200 bg-white text-slate-500`}>
          {total} rows · live data
        </span>
      </div>

      {/* ── board ── */}
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-3 items-start">
        {loading ? (
          <div className="lg:col-span-4 flex flex-col gap-3">
            {Array.from({ length: 4 }).map((_, i) => <div key={i} className="h-32 animate-pulse rounded-xl bg-white" />)}
          </div>
        ) : (
          <>
            {/* lane 1 — Round 1 Ready */}
            <Lane label={LANES[0].label} hint={LANES[0].hint} n={counts.ready}>
              {buckets.ready.map(c => (
                <GreenCard key={c.applicationId} title={c.candidateName} sub={`${c.jobTitle || 'Application'} · Round ${c.round}${c.planTotal ? ` of ${c.planTotal}` : ''}`}>
                  <CardFoot>
                    {isAdmin && (
                      <button
                        onClick={() => onOpenSchedule(c)}
                        className="inline-flex items-center gap-1.5 rounded-[8px] bg-green-600 px-3 py-1.5 text-[11px] font-bold text-white shadow-sm transition hover:bg-green-700"
                      >
                        <FiCalendar className="h-3.5 w-3.5" />Schedule Round {c.round}
                      </button>
                    )}
                    <span className="text-[10.5px] text-slate-400">Screened application</span>
                  </CardFoot>
                </GreenCard>
              ))}
              <EmptyCard n={counts.ready} label="No candidates are waiting for a first interview" />
            </Lane>

            {/* lane 2 — Scheduled */}
            <Lane label={LANES[1].label} hint={LANES[1].hint} n={counts.scheduled}>
              {buckets.scheduled.map(i => (
                <GreenCard
                  key={i.id}
                  title={i.candidateName || 'Candidate'}
                  sub={`${i.jobTitle || 'Interview'} · Round ${i.round ?? '?'}${i.planTotal ? ` of ${i.planTotal}` : ''} · ${TYPE_LABELS[i.type] || i.type}`}
                >
                  <CardMeta>
                    <span className={`${CHIP} bg-green-100 text-green-800`}><FiCalendar className="h-3 w-3" />{fmtDay(i.date)}{i.time ? ` · ${i.time.slice(0, 5)}` : ''}</span>
                    <span className={`${CHIP} bg-green-50 text-green-700`}><FiVideo className="h-3 w-3" />{i.status === 'rescheduled' ? 'Rescheduled' : 'Scheduled'}</span>
                    {i.mode && <span className={`${CHIP} bg-slate-100 text-slate-600`}><FiMapPin className="h-3 w-3" />{i.mode}</span>}
                  </CardMeta>
                  <PanelRow n={i.panelMembers?.length || 0} />
                  <CardFoot>
                    <button
                      onClick={() => onOpenCandidate(i.id)}
                      className="inline-flex items-center gap-1.5 rounded-[8px] border border-green-200 bg-white px-3 py-1.5 text-[11px] font-bold text-green-800 transition hover:bg-green-50"
                    >
                      <FiUser className="h-3.5 w-3.5" />My Profile
                    </button>
                    <span className="text-[10.5px] text-slate-400">Panel marks attendance in My Interviews</span>
                  </CardFoot>
                </GreenCard>
              ))}
              <EmptyCard n={counts.scheduled} label="Nothing on the calendar right now" />
            </Lane>

            {/* lane 3 — Feedback (completed, no decision yet) */}
            <Lane label={LANES[2].label} hint={LANES[2].hint} n={counts.completed}>
              {buckets.completed.map(i => {
                const allFb = (i.panelMembers || []).length > 0 && (i.panelMembers || []).every(p => p.hasFeedback);
                return (
                  <GreenCard
                    key={i.id}
                    title={i.candidateName || 'Candidate'}
                    sub={`${i.jobTitle || 'Interview'} · Round ${i.round ?? '?'} · ${TYPE_LABELS[i.type] || i.type}`}
                  >
                    <CardMeta>
                      <span className={`${CHIP} ${allFb ? 'bg-green-600 text-white' : 'bg-green-50 text-green-700'}`}>
                        <FiStar className="h-3 w-3" />{allFb ? 'All feedback in' : 'Feedback pending'}
                      </span>
                    </CardMeta>
                    <CardFoot>
                      <button
                        onClick={() => onOpenCandidate(i.id)}
                        className="inline-flex items-center gap-1.5 rounded-[8px] border border-green-200 bg-white px-3 py-1.5 text-[11px] font-bold text-green-800 transition hover:bg-green-50"
                      >
                        <FiUser className="h-3.5 w-3.5" />My Profile
                      </button>
                      {isAdmin && (
                        <DecideButtons id={i.id} onDecide={onDecide} actionLoading={actionLoading} />
                      )}
                    </CardFoot>
                  </GreenCard>
                );
              })}
              <EmptyCard n={counts.completed} label="No rounds awaiting a decision" />
            </Lane>

            {/* lane 4 — Decision (hrDecision recorded) */}
            <Lane label={LANES[3].label} hint={LANES[3].hint} n={counts.decided}>
              {buckets.decided.map(i => {
                const d = (i.hrDecision || '').toLowerCase();
                const icon = d === 'offer' ? <FiUserCheck className="h-3 w-3" /> : d === 'reject' ? <FiXCircle className="h-3 w-3" /> : <FiPauseCircle className="h-3 w-3" />;
                return (
                  <GreenCard
                    key={i.id}
                    title={i.candidateName || 'Candidate'}
                    sub={`${i.jobTitle || 'Interview'} · Round ${i.round ?? '?'} · ${TYPE_LABELS[i.type] || i.type}`}
                  >
                    <CardMeta>
                      <span className={`${CHIP} ${d === 'offer' ? 'bg-green-600 text-white' : d === 'reject' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-700'}`}>
                        {icon}{d === 'offer' ? 'Offer extended' : d === 'reject' ? 'Rejected' : 'On hold'}
                      </span>
                    </CardMeta>
                    <CardFoot>
                      <button
                        onClick={() => onOpenCandidate(i.id)}
                        className="inline-flex items-center gap-1.5 rounded-[8px] border border-green-200 bg-white px-3 py-1.5 text-[11px] font-bold text-green-800 transition hover:bg-green-50"
                      >
                        <FiFileText className="h-3.5 w-3.5" />My Profile
                      </button>
                    </CardFoot>
                  </GreenCard>
                );
              })}
              <EmptyCard n={counts.decided} label="No decisions recorded yet" />
            </Lane>
          </>
        )}
      </div>
    </div>
  );
}

/* ─────────── small pieces (Post-Jobs styling family) ─────────── */

function Lane({ label, hint, n, children }: { label: string; hint: string; n: number; children: React.ReactNode }) {
  return (
    <section className="rounded-xl flex flex-col min-w-0" aria-label={label}>
      <header className="rounded-[10px] bg-gradient-to-br from-green-600 to-emerald-600 px-3.5 py-2.5 text-white shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[13px] font-bold tracking-tight">{label}</h3>
          <span className="rounded-md bg-white/25 px-2 py-0.5 text-[11px] font-extrabold">{n}</span>
        </div>
        <p className="mt-0.5 text-[10.5px] leading-snug text-green-50/90">{hint}</p>
      </header>
      <div className="mt-2 flex flex-col gap-2.5">{children}</div>
    </section>
  );
}

function GreenCard({ title, sub, children }: { title: string; sub: string; children: React.ReactNode }) {
  const [exp, setExp] = useState(false);
  return (
    <article className="rounded-xl border border-green-300/70 bg-gradient-to-br from-white via-green-50 to-emerald-100 p-3 shadow-sm">
      <div className="flex items-center gap-2.5">
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br ${avatarColor(title)} text-[12px] font-extrabold text-white`}>
          {initials(title)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-bold text-slate-900">{title}</p>
          <p className="truncate text-[10.5px] text-slate-500">{sub}</p>
        </div>
        <button
          onClick={() => setExp(!exp)}
          aria-expanded={exp}
          className="shrink-0 rounded-md p-1 text-slate-400 transition hover:bg-white hover:text-green-700"
          title="Details"
        >
          <FiChevronDown className={`h-4 w-4 transition-transform ${exp ? 'rotate-180' : ''}`} />
        </button>
      </div>
      {exp && <div className="mt-2.5 flex flex-col gap-2 rounded-lg border border-green-200/70 bg-white/70 p-2.5">{children}</div>}
    </article>
  );
}

function CardFoot({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap items-center gap-1.5 pt-1">{children}</div>;
}

function CardMeta({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap items-center gap-1.5">{children}</div>;
}

function PanelRow({ n }: { n: number }) {
  if (!n) return null;
  return (
    <div className="flex items-center gap-1.5 text-[10.5px] text-slate-500">
      <FiUser className="h-3 w-3 text-slate-400" />
      <span>{n} panel member{n > 1 ? 's' : ''}</span>
    </div>
  );
}

function EmptyCard({ n, label }: { n: number; label: string }) {
  if (n > 0) return null;
  return (
    <div className="rounded-xl border border-dashed border-slate-300 bg-white/50 px-3 py-5 text-center">
      <p className="text-[11.5px] text-slate-400">{label}</p>
    </div>
  );
}

function DecideButtons({ id, onDecide, actionLoading }: { id: string; onDecide: KanbanProps['onDecide']; actionLoading: string | null }) {
  const [open, setOpen] = useState(false);
  const busy = actionLoading === id;
  return (
    <div className="relative">
      <button
        onClick={() => setOpen(!open)}
        disabled={busy}
        className="inline-flex items-center gap-1.5 rounded-[8px] bg-green-600 px-3 py-1.5 text-[11px] font-bold text-white shadow-sm transition hover:bg-green-700 disabled:opacity-50"
      >
        {busy ? <FiLoader className="h-3.5 w-3.5 animate-spin" /> : <FiArrowRight className="h-3.5 w-3.5" />}Decision
      </button>
      {open && (
        <div className="absolute right-0 top-[34px] z-10 w-36 rounded-xl border border-slate-200 bg-white p-1 shadow-lg">
          {(['Offer', 'Reject', 'Hold'] as const).map(d => (
            <button
              key={d}
              onClick={async () => { setOpen(false); await onDecide(id, d); }}
              className="flex w-full items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11.5px] font-semibold text-slate-700 transition hover:bg-green-50 hover:text-green-800"
            >
              {d === 'Offer' ? <FiUserCheck className="h-3.5 w-3.5" /> : d === 'Reject' ? <FiXCircle className="h-3.5 w-3.5" /> : <FiPauseCircle className="h-3.5 w-3.5" />}
              {d === 'Offer' ? 'Extend offer' : d === 'Reject' ? 'Reject' : 'Hold'}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
