'use client';

/* ═══════════════════════════════════════════════════════════════════════════
   Schedule Interview — FULL-PAGE sub-tab (4 steps in 2 columns).

   Department is AUTO-SELECTED from the candidate's job posting and shown
   read-only; the panel list is the employees of that department (their
   availability — including WHICH interview blocks them — is checked live).

   2025 redesign (HR feedback — "the card is confusing and congested, and the
   candidate list can't be closed"):
     • The candidate picker dropdown now closes 4 ways — the ✕ in its header,
       the chevron on the search box, the Esc key, or a click anywhere outside.
     • The selected-candidate card is a clean labeled card (avatar + name +
       email, then simple rows: Applied for / Status / Department / Round,
       then a compact interview-plan strip) — SAME fields, calmer layout.
     • Numbered stepper with connectors; shorter helper texts; no duplicate
       back button (the page already renders one above the breadcrumb).

   Same fields as before — nothing added, nothing removed.

   Endpoints (unchanged):
     GET  /api/recruitment?limit=200              applicants (via job postings)
     GET  /api/interviews/panel-availability      availability + conflicts
     POST /api/interviews                         schedule (round auto-computed)
   ═══════════════════════════════════════════════════════════════════════════ */

import { Fragment, useEffect, useRef, useState, useCallback } from 'react';
import Image from 'next/image';
import { FiCalendar, FiClock, FiSearch, FiCheck, FiVideo, FiMapPin, FiX, FiChevronDown } from 'react-icons/fi';
import toast from 'react-hot-toast';

function getAuthHeaders() {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

interface InterviewLite {
  id: string;
  jobApplicationId: string;
  status: string;
  round?: number | null;
  type: string;
  date: string;
  time: string | null;
}

interface Applicant {
  id: string;
  candidateName: string;
  candidateEmail: string;
  status: string;
  jobPostingId: string;
  jobPosting?: {
    id: string;
    title: string;
    interviewPlan?: string | null;
    department?: { id: string; name: string } | null;
  } | null;
}

interface PanelEmployee {
  id: string;
  userId: string;
  name: string;
  email: string;
  designation: string;
  department: string;
  role: string;
  availability: string;
  reason: string;
  conflictTime: string;
}

const TYPE_LABELS: Record<string, string> = {
  technical: 'Technical', hr: 'HR', managerial: 'Managerial', cultural: 'Cultural',
  final: 'Final', offline_panel: 'Panel', ai: 'AI', portfolio: 'Portfolio Review',
};

const INPUT_CLS = 'h-[36px] w-full rounded-[8px] border border-slate-300 bg-white px-3 text-[12.5px] text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-green-500 focus:ring-2 focus:ring-green-500/15';
const LABEL_CLS = 'block text-[10.5px] font-extrabold uppercase tracking-[0.5px] text-slate-500 mb-1';
const BTN_PRI = 'inline-flex items-center justify-center gap-1.5 h-[36px] px-4 rounded-[9px] bg-green-600 text-white text-[12.5px] font-bold hover:bg-green-700 transition disabled:opacity-50 disabled:cursor-not-allowed shrink-0';
const BTN_GHOST = 'inline-flex items-center justify-center gap-1.5 h-[36px] px-3.5 rounded-[9px] bg-white border border-slate-300 text-slate-600 text-[12.5px] font-bold hover:bg-slate-50 transition shrink-0';
const AVAIL_CLS: Record<string, string> = {
  Available: 'bg-green-50 text-green-700 border-green-200',
  Busy: 'bg-amber-50 text-amber-700 border-amber-200',
  'On Leave': 'bg-red-50 text-red-600 border-red-200',
  Tentative: 'bg-green-50 text-green-700 border-green-200',
  'No Date Set': 'bg-slate-100 text-slate-500 border-slate-200',
};

/** Two-letter avatar initials ("Priya Sharma" → "PS"). */
function initials(name?: string | null): string {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/);
  const first = parts[0]?.[0] || '';
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] || '') : '';
  return (first + last).toUpperCase() || '?';
}

/** Consistent application-status chip colors (used in the list AND the card). */
function statusCls(s?: string): string {
  if (s === 'interview') return 'border-purple-200 bg-purple-50 text-purple-700';
  if (s === 'shortlisted') return 'border-amber-200 bg-amber-50 text-amber-700';
  if (s === 'hired' || s === 'offered') return 'border-green-200 bg-green-50 text-green-700';
  if (s === 'rejected') return 'border-red-200 bg-red-50 text-red-600';
  return 'border-slate-200 bg-slate-50 text-slate-500';
}

/** Parse a job posting's interviewPlan JSON into round labels. */
function parsePlan(plan?: string | null): string[] {
  if (!plan) return [];
  try {
    const v = JSON.parse(plan);
    if (!Array.isArray(v)) return [];
    return v.map((entry: unknown, i: number) => {
      if (typeof entry === 'string') return entry;
      if (entry && typeof entry === 'object') {
        const o = entry as Record<string, unknown>;
        const t = (o.type as string) || (o.title as string) || (o.name as string);
        if (t) return TYPE_LABELS[t] || t;
      }
      return `Round ${i + 1}`;
    });
  } catch { return []; }
}

const STEP_CIRCLE = 'w-[22px] h-[22px] rounded-full flex items-center justify-center text-[11px] font-extrabold shrink-0';

export default function ScheduleScreen({
  interviews, onScheduled, onBack, prefillApplicationId,
}: {
  /** Current interview list — used for the plan rail (completed rounds) and the same-slot conflict check. */
  interviews: InterviewLite[];
  onScheduled: () => void;
  onBack: () => void;
  /** ISSUE-4: application id arriving from the Hiring Pipeline chip — pre-selects
      this candidate once the applicant list finishes loading. */
  prefillApplicationId?: string | null;
}) {
  /* ── data ── */
  const [applicants, setApplicants] = useState<Applicant[]>([]);
  const [panelMembers, setPanelMembers] = useState<PanelEmployee[]>([]);

  /* ── selection / form ── */
  const [applicantSearch, setApplicantSearch] = useState('');
  const [showApplicantDropdown, setShowApplicantDropdown] = useState(false);
  const [selectedAppId, setSelectedAppId] = useState('');
  const [panelSearch, setPanelSearch] = useState('');
  const [selectedPanelIds, setSelectedPanelIds] = useState<string[]>([]);
  const [form, setForm] = useState({
    type: 'technical', date: '', time: '10:00', duration: 60, mode: 'online',
    location: '', meetingUrl: '', confirmationDeadline: '', feedbackDeadline: '',
    instructions: '',
  });
  const [loadingPanel, setLoadingPanel] = useState(false);
  const [scheduling, setScheduling] = useState(false);

  const searchWrapRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const selectedApp = applicants.find(a => a.id === selectedAppId) || null;
  const plan = parsePlan(selectedApp?.jobPosting?.interviewPlan);
  const planTotal = plan.length;

  /* ── DEPARTMENT: auto-selected from the job, read-only ── */
  const selectedAppDept = selectedApp?.jobPosting?.department?.id || '';
  const selectedAppDeptName = selectedApp?.jobPosting?.department?.name || '';

  /* Completed rounds for the selected candidate (for the plan strip). */
  const candidateInterviews = selectedAppId
    ? interviews.filter(i => i.jobApplicationId === selectedAppId)
    : [];
  const doneRounds = candidateInterviews
    .filter(i => i.status === 'completed')
    .map(i => Number(i.round || 0));
  const activeInterview = candidateInterviews.find(i => i.status === 'scheduled');
  const autoRound = Math.max(0, ...doneRounds) + 1;

  /* ── fetchers ── */
  const fetchApplicants = useCallback(async () => {
    try {
      const res = await fetch('/api/recruitment?limit=200', { headers: getAuthHeaders() });
      if (res.ok) {
        const data = await res.json();
        const jobs = data.jobPostings || [];
        const allApps: Applicant[] = [];
        for (const job of jobs) {
          for (const app of job.applications || []) {
            allApps.push({
              ...app,
              jobPosting: { id: job.id, title: job.title, interviewPlan: job.interviewPlan, department: job.department },
              jobPostingId: job.id,
            });
          }
        }
        setApplicants(allApps);
      }
    } catch { /* dropdown just stays empty */ }
  }, []);

  const fetchPanelAvailability = useCallback(async () => {
    if (!selectedAppDept) { setPanelMembers([]); return; }
    setLoadingPanel(true);
    try {
      const params = new URLSearchParams({
        departmentId: selectedAppDept,
        duration: String(form.duration || 60),
        interviewType: form.type,
      });
      if (form.date) {
        params.set('date', form.date);
        if (form.time) params.set('time', form.time);
      }
      const res = await fetch(`/api/interviews/panel-availability?${params}`, { headers: getAuthHeaders() });
      if (res.ok) {
        const data = await res.json();
        setPanelMembers(data.employees || []);
      }
    } catch { /* non-fatal */ }
    finally { setLoadingPanel(false); }
  }, [selectedAppDept, form.date, form.time, form.duration, form.type]);

  useEffect(() => {
    queueMicrotask(() => fetchApplicants());
  }, [fetchApplicants]);

  useEffect(() => {
    if (selectedAppDept) queueMicrotask(() => fetchPanelAvailability());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedAppDept, form.date, form.time, form.duration, form.type]);

  /* ── CLOSE the candidate dropdown: click outside or Esc ──
     (HR could not dismiss the list once it opened — this was the #1 complaint.) */
  useEffect(() => {
    if (!showApplicantDropdown) return;
    const onPointerDown = (e: MouseEvent) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target as Node)) {
        setShowApplicantDropdown(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowApplicantDropdown(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [showApplicantDropdown]);

  const handleSelectApplicant = (appId: string) => {
    setSelectedAppId(appId);
    setShowApplicantDropdown(false);
    setApplicantSearch('');
    setSelectedPanelIds([]);
    const app = applicants.find(a => a.id === appId);
    // Default the type to the job's plan next round when available.
    const nextIdx = Math.max(0, ...interviews.filter(i => i.jobApplicationId === appId && i.status === 'completed').map(i => Number(i.round || 0)));
    const planLabels = parsePlan(app?.jobPosting?.interviewPlan);
    if (planLabels[nextIdx]) {
      const match = Object.entries(TYPE_LABELS).find(([, lab]) => lab === planLabels[nextIdx]);
      if (match) setForm(f => ({ ...f, type: match[0] }));
    }
  };

  /* ISSUE-4: pipeline prefill — once applicants are loaded, auto-select the
     candidate the HR clicked in the Hiring Pipeline chip. Runs once per prefill.
     Declared after handleSelectApplicant so the closure is stable; state updates
     are queued via queueMicrotask (repo convention — no sync setState in effects). */
  const [prefilledAppId, setPrefilledAppId] = useState('');
  useEffect(() => {
    if (!prefillApplicationId || prefilledAppId === prefillApplicationId) return;
    if (applicants.length === 0) return; // wait for the list to arrive
    if (!applicants.some(a => a.id === prefillApplicationId)) return;
    queueMicrotask(() => {
      handleSelectApplicant(prefillApplicationId);
      setPrefilledAppId(prefillApplicationId);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefillApplicationId, applicants]);

  /* ── live validation (mirrors the API's post-submit guards, shown pre-submit) ── */
  const selectedDate = form.date ? new Date(form.date) : null;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const pastDate = selectedDate ? selectedDate < today : false;
  const sameSlotConflict = selectedApp && form.date
    ? interviews.some(i => i.jobApplicationId === selectedApp.id && i.status === 'scheduled'
        && new Date(i.date).toDateString() === new Date(form.date).toDateString())
    : false;
  const unavailableSelected = selectedPanelIds.filter(uid => {
    const m = panelMembers.find(p => p.userId === uid);
    return m && (m.availability === 'Busy' || m.availability === 'On Leave');
  });

  /* ── submit ── */
  const handleSchedule = async () => {
    if (!selectedAppId) { toast.error('Please select a candidate'); return; }
    if (!form.date) { toast.error('Date is required'); return; }
    if (pastDate) { toast.error('Interview date cannot be in the past'); return; }
    if (!selectedAppDept) { toast.error('This candidate\'s job has no department — panel availability cannot be checked'); return; }
    // Stage guard (mirrors the API's APPLICATION_NOT_INTERVIEW_READY rule):
    // interviews can only be booked for candidates already in the Interview
    // stage. Tell HR exactly where to make the move instead of a late 409.
    if (selectedApp && selectedApp.status !== 'interview') {
      toast.error(`This candidate is in ${(selectedApp.status || 'an ineligible').replace(/_/g, ' ')} status — move them to Interview first: Recruitment → Find Candidates → "Move to Interview".`, { duration: 7000 });
      return;
    }
    if (selectedPanelIds.length === 0) { toast.error('Select at least one panel member'); return; }
    if (unavailableSelected.length > 0) {
      const names = unavailableSelected.map(uid => panelMembers.find(p => p.userId === uid)?.name).join(', ');
      toast.error(`Cannot select unavailable members: ${names}`);
      return;
    }
    setScheduling(true);
    try {
      const res = await fetch('/api/interviews', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          jobApplicationId: selectedAppId,
          type: form.type,
          date: form.date,
          time: form.time,
          duration: Number(form.duration) || 60,
          mode: form.mode,
          location: form.location || undefined,
          meetingUrl: form.meetingUrl || undefined,
          panelMemberIds: selectedPanelIds,
          confirmationDeadline: form.confirmationDeadline || undefined,
          feedbackDeadline: form.feedbackDeadline || undefined,
          instructions: form.instructions || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to schedule interview');
      toast.success(`Interview scheduled — Round ${data.round || autoRound}. Panel notified; the candidate is emailed once every interviewer accepts.`);
      onScheduled();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to schedule interview');
    } finally {
      setScheduling(false);
    }
  };

  const filteredPanel = panelMembers.filter(m =>
    !panelSearch || m.name.toLowerCase().includes(panelSearch.toLowerCase()) || m.email.toLowerCase().includes(panelSearch.toLowerCase())
  );

  const filteredApplicants = applicants
    .filter(a => {
      const s = applicantSearch.trim().toLowerCase();
      return !s || (a.candidateName || '').toLowerCase().includes(s) || (a.candidateEmail || '').toLowerCase().includes(s);
    })
    .slice(0, 40);

  const stepDone: Record<string, boolean> = {
    candidate: !!selectedAppId,
    panel: selectedPanelIds.length > 0,
    schedule: !!form.date && !pastDate,
  };

  const STEPS = [
    { key: 'candidate', n: 1, label: 'Candidate' },
    { key: 'panel', n: 2, label: 'Panel' },
    { key: 'schedule', n: 3, label: 'Schedule' },
    { key: 'details', n: 4, label: 'Details' },
  ];

  return (
    <div className="flex flex-col gap-3" style={{ minHeight: 'calc(100vh - 8rem)' }}>
      {/* header — with 3D scheduling art (2026-12 brief) */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[19px] font-bold text-slate-900 tracking-tight">Schedule Interview</h1>
          <p className="text-[12px] text-slate-500 mt-0.5">
            Department and round are automatic — panel availability is checked live before you book.
          </p>
        </div>
        <Image src="/images/interviews/iv-schedule.png" alt="Scheduling an interview on a calendar" width={72} height={72} className="hidden h-[72px] w-[72px] flex-none rounded-2xl object-cover shadow-md shadow-emerald-900/10 sm:block" />
      </div>

      {/* stepper — 1 Candidate → 2 Panel → 3 Schedule → 4 Details */}
      <div className="flex items-center gap-2 pt-0.5">
        {STEPS.map((s, i) => {
          const done = !!stepDone[s.key];
          const prevDone = i === 0 || !!stepDone[STEPS[i - 1].key];
          return (
            <Fragment key={s.key}>
              {i > 0 && <span className={`h-[2px] flex-1 min-w-2 rounded-full ${prevDone ? 'bg-green-400' : 'bg-slate-200'}`} />}
              <div className="flex items-center gap-1.5 shrink-0">
                <span className={`${STEP_CIRCLE} ${done ? 'bg-green-600 text-white' : 'border border-slate-200 bg-slate-50 text-slate-400'}`}>
                  {done ? <FiCheck className="w-3 h-3" /> : s.n}
                </span>
                <span className={`text-[11px] font-extrabold tracking-wide ${done ? 'text-green-700' : 'text-slate-400'}`}>{s.label}</span>
              </div>
            </Fragment>
          );
        })}
      </div>

      {/* body — two columns */}
      <div className="grid gap-3 lg:grid-cols-2 flex-1 items-start">
        {/* ── LEFT column: candidate + panel ── */}
        <div className="flex flex-col gap-3">
          {/* 1 · candidate */}
          <section className="rounded-xl border border-slate-200 bg-white shadow-sm p-4">
            <div className="flex items-center gap-2.5 mb-3">
              <span className={`${STEP_CIRCLE} ${stepDone.candidate ? 'bg-green-600 text-white' : 'bg-slate-200 text-slate-500'}`}>
                {stepDone.candidate ? <FiCheck className="w-3 h-3" /> : '1'}
              </span>
              <h3 className="text-[13px] font-extrabold text-slate-800">Candidate</h3>
            </div>

            {selectedApp ? (
              /* ── SELECTED — one clean card, same fields as before ── */
              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                {/* identity */}
                <div className="flex items-center gap-3 px-4 py-3.5">
                  <div className="w-11 h-11 rounded-full bg-green-50 border border-green-200 text-green-700 flex items-center justify-center text-[15px] font-extrabold shrink-0">
                    {initials(selectedApp.candidateName)}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-[15px] font-extrabold text-slate-900 truncate leading-tight">{selectedApp.candidateName}</p>
                    <p className="text-[11.5px] text-slate-500 truncate mt-0.5">{selectedApp.candidateEmail}</p>
                  </div>
                  <button
                    onClick={() => { setSelectedAppId(''); setSelectedPanelIds([]); setApplicantSearch(''); setShowApplicantDropdown(true); }}
                    className="shrink-0 h-[30px] px-3 rounded-[8px] border border-slate-200 bg-white text-[11px] font-bold text-slate-600 hover:border-slate-300 hover:bg-slate-50 transition"
                  >
                    Change
                  </button>
                </div>

                {/* labeled rows — the same info, one fact per row */}
                <div className="border-t border-slate-100 divide-y divide-slate-100">
                  <div className="grid grid-cols-[108px_1fr] items-center gap-3 px-4 py-2.5">
                    <span className="text-[10.5px] font-extrabold uppercase tracking-[0.5px] text-slate-400">Applied for</span>
                    <span className="text-[12.5px] font-bold text-slate-800 truncate">{selectedApp.jobPosting?.title || '—'}</span>
                  </div>
                  <div className="grid grid-cols-[108px_1fr] items-center gap-3 px-4 py-2.5">
                    <span className="text-[10.5px] font-extrabold uppercase tracking-[0.5px] text-slate-400">Status</span>
                    <span className="flex items-center gap-2 min-w-0 flex-wrap">
                      <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide ${statusCls(selectedApp.status)}`}>
                        {(selectedApp.status || 'unknown').replace(/_/g, ' ')}
                      </span>
                      {activeInterview && <span className="text-[10.5px] font-bold text-amber-700">has a scheduled interview</span>}
                    </span>
                  </div>
                  <div className="grid grid-cols-[108px_1fr] items-center gap-3 px-4 py-2.5">
                    <span className="text-[10.5px] font-extrabold uppercase tracking-[0.5px] text-slate-400">Department</span>
                    <span className="min-w-0">
                      <span className="flex items-center gap-2">
                        <span className={`text-[12.5px] font-bold truncate ${selectedAppDept ? 'text-slate-800' : 'text-slate-400'}`}>
                          {selectedAppDept ? selectedAppDeptName || 'Selected' : 'No department on this job'}
                        </span>
                        {selectedAppDept && (
                          <span className="shrink-0 inline-flex items-center gap-1 rounded-md border border-green-200 bg-green-50 px-1.5 py-0.5 text-[9px] font-extrabold text-green-700 tracking-wide">
                            <FiCheck className="w-2.5 h-2.5" /> AUTO
                          </span>
                        )}
                      </span>
                      <span className="block text-[10px] text-slate-400 mt-0.5">From the job — the panel below comes from this department.</span>
                    </span>
                  </div>
                  <div className="grid grid-cols-[108px_1fr] items-center gap-3 px-4 py-2.5">
                    <span className="text-[10.5px] font-extrabold uppercase tracking-[0.5px] text-slate-400">Round</span>
                    <span className="text-[12.5px] font-bold text-slate-800">
                      Round {autoRound}{planTotal > 0 ? ` of ${planTotal}` : ''} <span className="text-slate-400 font-semibold">· automatic</span>
                    </span>
                  </div>
                </div>

                {/* interview plan — compact chips instead of tiles */}
                {planTotal > 0 && (
                  <div className="px-4 py-3 bg-slate-50/70 border-t border-slate-100">
                    <p className="text-[10px] font-extrabold uppercase tracking-[0.6px] text-slate-400 mb-2">Interview plan</p>
                    <div className="flex gap-1.5 flex-wrap">
                      {plan.map((label, idx) => {
                        const r = idx + 1;
                        const done = doneRounds.includes(r);
                        const next = r === autoRound;
                        return (
                          <span
                            key={idx}
                            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10.5px] font-bold transition
                              ${done ? 'border-green-200 bg-green-50 text-green-700'
                                : next ? 'border-green-500 bg-white text-green-700 ring-1 ring-green-500/20'
                                : 'border-slate-200 bg-white text-slate-400'}`}
                          >
                            {done
                              ? <FiCheck className="w-3 h-3" />
                              : <span className={`w-3.5 h-3.5 rounded-full flex items-center justify-center text-[8px] font-extrabold ${next ? 'bg-green-600 text-white' : 'bg-slate-200 text-slate-500'}`}>{r}</span>}
                            {label}
                            {next && <span className="rounded bg-green-600 px-1 py-px text-[8px] font-extrabold tracking-wide text-white">NEXT</span>}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                )}
                {planTotal === 0 && (
                  <p className="px-4 py-2.5 bg-slate-50/70 border-t border-slate-100 text-[10.5px] text-slate-400">
                    No interview plan on this job — the round number is computed automatically.
                  </p>
                )}
              </div>
            ) : (
              /* ── SEARCH — dropdown now closes via ✕ / chevron / Esc / click-outside ── */
              <div ref={searchWrapRef} className="relative">
                <FiSearch className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  value={applicantSearch}
                  onChange={e => { setApplicantSearch(e.target.value); setShowApplicantDropdown(true); }}
                  onFocus={() => setShowApplicantDropdown(true)}
                  /* onClick too: after closing via Esc the input keeps focus, so a
                     fresh click would never re-fire onFocus — the list must reopen. */
                  onClick={() => setShowApplicantDropdown(true)}
                  placeholder="Search candidate by name or email…"
                  className={INPUT_CLS + ' pl-9 pr-[64px]'}
                />
                <span className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
                  {applicantSearch && (
                    <button
                      type="button"
                      onClick={() => { setApplicantSearch(''); searchInputRef.current?.focus(); }}
                      aria-label="Clear search"
                      className="w-7 h-7 rounded-md flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
                    >
                      <FiX className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setShowApplicantDropdown(v => !v);
                      if (!showApplicantDropdown) searchInputRef.current?.focus();
                    }}
                    aria-label={showApplicantDropdown ? 'Close candidate list' : 'Open candidate list'}
                    title={showApplicantDropdown ? 'Close list' : 'Open list'}
                    className="w-7 h-7 rounded-md flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
                  >
                    <FiChevronDown className={`w-4 h-4 transition-transform ${showApplicantDropdown ? 'rotate-180' : ''}`} />
                  </button>
                </span>

                {showApplicantDropdown && (
                  <div className="absolute z-20 left-0 right-0 mt-1.5 rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden">
                    <div className="flex items-center justify-between px-3.5 py-2 border-b border-slate-100 bg-slate-50/70">
                      <span className="text-[10.5px] font-extrabold uppercase tracking-[0.6px] text-slate-500">
                        {applicants.length === 0
                          ? 'Candidates'
                          : `${filteredApplicants.length} of ${applicants.length} candidates`}
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowApplicantDropdown(false)}
                        aria-label="Close candidate list"
                        className="w-6 h-6 rounded-md flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition"
                      >
                        <FiX className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="max-h-64 overflow-y-auto">
                      {filteredApplicants.map(a => (
                        <button
                          key={a.id}
                          onClick={() => handleSelectApplicant(a.id)}
                          className="w-full flex items-center gap-3 text-left px-3.5 py-2.5 hover:bg-green-50 border-b border-slate-100 last:border-0 transition"
                        >
                          <span className="w-8 h-8 rounded-full bg-slate-100 text-slate-500 flex items-center justify-center text-[11px] font-extrabold shrink-0">
                            {initials(a.candidateName)}
                          </span>
                          <span className="flex-1 min-w-0">
                            <span className="flex items-center gap-2">
                              <span className="text-[12.5px] font-bold text-slate-800 truncate">{a.candidateName}</span>
                              {a.status && (
                                <span className={`shrink-0 rounded-full border px-1.5 py-px text-[9px] font-extrabold uppercase tracking-wide ${statusCls(a.status)}`}>
                                  {a.status.replace(/_/g, ' ')}
                                </span>
                              )}
                            </span>
                            <span className="block text-[10.5px] text-slate-400 truncate mt-0.5">
                              {a.candidateEmail} · {a.jobPosting?.title || '—'}{a.status && a.status !== 'interview' ? ' — move to Interview from Find Candidates to schedule' : ''}
                            </span>
                          </span>
                        </button>
                      ))}
                      {applicants.length > 0 && filteredApplicants.length === 0 && (
                        <p className="px-3.5 py-5 text-[12px] text-slate-400 text-center">No candidates match “{applicantSearch}”.</p>
                      )}
                      {applicants.length === 0 && <p className="px-3.5 py-5 text-[12px] text-slate-400 text-center">Loading candidates…</p>}
                    </div>
                  </div>
                )}
              </div>
            )}
            {!selectedApp && (
              <p className="text-[10.5px] text-slate-400 mt-2 ml-0.5">
                Pick a candidate — department, round and plan come from the job automatically. Close the list with ✕, Esc or a click outside.
              </p>
            )}

            {/* STAGE WARNING — interviews can only be booked from the Interview stage */}
            {selectedApp && selectedApp.status !== 'interview' && (
              <div className="mt-3 flex items-start gap-2.5 rounded-[10px] border border-amber-200 bg-amber-50 px-3.5 py-2.5">
                <span className="mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-amber-500 text-[10px] font-extrabold text-white">!</span>
                <p className="text-[11.5px] font-semibold text-amber-800 leading-relaxed">
                  This candidate is in <b>{(selectedApp.status || 'an ineligible').replace(/_/g, ' ')}</b> status — interviews can only be scheduled after moving them to the Interview stage.
                  Go to <b>Recruitment → Find Candidates</b> and use <b>“Move to Interview”</b>, then come back here to book the slot.
                </p>
              </div>
            )}
          </section>

          {/* 2 · panel */}
          <section className="rounded-xl border border-slate-200 bg-white shadow-sm p-4">
            <div className="flex items-center gap-2.5 mb-1">
              <span className={`${STEP_CIRCLE} ${stepDone.panel ? 'bg-green-600 text-white' : 'bg-slate-200 text-slate-500'}`}>
                {stepDone.panel ? <FiCheck className="w-3 h-3" /> : '2'}
              </span>
              <h3 className="text-[13px] font-extrabold text-slate-800">Panel</h3>
              <span className="ml-auto text-[11px] font-bold text-green-700">
                {selectedPanelIds.length} selected{panelMembers.length > 0 ? ` · ${panelMembers.filter(m => m.availability === 'Available').length}/${panelMembers.length} available` : ''}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 mb-3 ml-[32px]">
              {selectedAppDept
                ? <>Employees of <b className="text-slate-600">{selectedAppDeptName}</b> — busy members show the exact interview that blocks them.</>
                : 'Availability is checked live against the interview calendar.'}
            </p>

            {!selectedApp && (
              <div className="rounded-[10px] border border-dashed border-slate-200 bg-slate-50/50 px-4 py-7 text-center">
                <FiSearch className="w-5 h-5 text-slate-300 mx-auto mb-2" />
                <p className="text-[12px] text-slate-400">Pick a candidate above — the panel list comes from the job&apos;s department automatically.</p>
              </div>
            )}
            {selectedApp && (
              <>
                <div className="relative mb-2.5">
                  <FiSearch className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
                  <input value={panelSearch} onChange={e => setPanelSearch(e.target.value)} placeholder="Search employees…" className={INPUT_CLS + ' pl-9'} />
                </div>
                {loadingPanel && <p className="text-[12px] text-slate-400 py-3 text-center">Checking availability…</p>}
                {!loadingPanel && filteredPanel.length === 0 && (
                  <p className="text-[12px] text-slate-400 py-3 text-center">
                    No employees found in <b>{selectedAppDeptName || 'this department'}</b>. Add employees to this department and they will appear here automatically.
                  </p>
                )}
                <div className="max-h-[420px] overflow-y-auto pr-0.5">
                  {filteredPanel.map(m => {
                    const busy = m.availability === 'Busy' || m.availability === 'On Leave';
                    const checked = selectedPanelIds.includes(m.userId);
                    return (
                      <div key={m.userId} className={`rounded-[10px] border px-3 py-2.5 mb-2 transition ${busy ? 'border-amber-200 bg-amber-50' : checked ? 'border-green-300 bg-green-50' : 'border-slate-200 bg-white hover:border-green-300'}`}>
                        <button
                          onClick={() => {
                            if (busy) { toast.error(`${m.name} is ${m.availability} — ${m.reason || 'unavailable at this slot'}`); return; }
                            setSelectedPanelIds(checked ? selectedPanelIds.filter(id => id !== m.userId) : [...selectedPanelIds, m.userId]);
                          }}
                          className="w-full flex items-center gap-3 text-left"
                        >
                          <span className={`w-[18px] h-[18px] rounded-[5px] border flex items-center justify-center shrink-0 ${checked ? 'bg-green-600 border-green-600 text-white' : 'border-slate-300 bg-white'}`}>
                            {checked && <FiCheck className="w-3 h-3" />}
                          </span>
                          <span className="flex-1 min-w-0">
                            <span className="block text-[12.5px] font-bold text-slate-800 truncate">{m.name}</span>
                            <span className="block text-[10.5px] text-slate-400 truncate">{m.designation} · {m.email}</span>
                          </span>
                          <span className={`inline-flex rounded-[6px] border px-2 py-0.5 text-[10px] font-extrabold shrink-0 ${AVAIL_CLS[m.availability] || 'bg-slate-100 text-slate-500 border-slate-200'}`}>
                            {m.availability}{m.availability === 'Busy' && m.conflictTime ? ` · ${m.conflictTime}` : ''}
                          </span>
                        </button>
                        {/* FULL conflict info — HR sees exactly which interview blocks this employee */}
                        {busy && m.reason && (
                          <div className="mt-2 ml-[30px] rounded-[8px] border border-amber-200 bg-amber-50/80 px-2.5 py-1.5 text-[10.5px] text-amber-800 leading-relaxed">
                            <b>Already booked{m.conflictTime ? ` (${m.conflictTime})` : ''}:</b> {m.reason} — pick another time or another panel member; HR cannot double-book.
                          </div>
                        )}
                        {!busy && m.availability === 'No Date Set' && (
                          <div className="mt-2 ml-[30px] text-[10px] text-slate-400">Pick a date to check live availability.</div>
                        )}
                        {!busy && m.availability === 'Tentative' && m.reason && (
                          <div className="mt-2 ml-[30px] text-[10.5px] text-green-700">{m.reason}</div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </section>
        </div>

        {/* ── RIGHT column: schedule + details ── */}
        <div className="flex flex-col gap-3">
          {/* 3 · schedule */}
          <section className="rounded-xl border border-slate-200 bg-white shadow-sm p-4">
            <div className="flex items-center gap-2.5 mb-1">
              <span className={`${STEP_CIRCLE} ${stepDone.schedule ? 'bg-green-600 text-white' : 'bg-slate-200 text-slate-500'}`}>
                {stepDone.schedule ? <FiCheck className="w-3 h-3" /> : '3'}
              </span>
              <h3 className="text-[13px] font-extrabold text-slate-800">Schedule</h3>
              <span className="ml-auto text-[11px] font-bold text-slate-400">Round {autoRound}{planTotal > 0 ? ` of ${planTotal}` : ''} — automatic</span>
            </div>
            <p className={`text-[11px] mb-3 ml-[32px] ${sameSlotConflict ? 'text-amber-700 font-bold' : 'text-slate-400'}`}>
              {sameSlotConflict
                ? 'This candidate already has a scheduled interview on this date — the API will reject a same-slot duplicate.'
                : 'Candidate has no other scheduled interview on this day.'}
            </p>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={LABEL_CLS}>Date <span className="text-red-500">*</span></label>
                <input type="date" value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} className={INPUT_CLS + (pastDate ? ' border-red-400' : '')} />
              </div>
              <div>
                <label className={LABEL_CLS}>Time <span className="text-red-500">*</span></label>
                <input type="time" value={form.time} onChange={e => setForm({ ...form, time: e.target.value })} className={INPUT_CLS} />
              </div>
              <div>
                <label className={LABEL_CLS}>Duration</label>
                <select value={form.duration} onChange={e => setForm({ ...form, duration: Number(e.target.value) })} className={INPUT_CLS}>
                  {[30, 45, 60, 90].map(d => <option key={d} value={d}>{d} min</option>)}
                </select>
              </div>
              <div>
                <label className={LABEL_CLS}>Mode</label>
                <select value={form.mode} onChange={e => setForm({ ...form, mode: e.target.value })} className={INPUT_CLS}>
                  <option value="online">Video</option>
                  <option value="onsite">Onsite</option>
                  <option value="phone">Phone</option>
                </select>
              </div>
              <div className="col-span-2">
                <label className={LABEL_CLS}>{form.mode === 'onsite' ? 'Location' : 'Meeting link'}</label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400">
                    {form.mode === 'onsite' ? <FiMapPin className="w-3.5 h-3.5" /> : <FiVideo className="w-3.5 h-3.5" />}
                  </span>
                  <input
                    value={form.mode === 'onsite' ? form.location : form.meetingUrl}
                    onChange={e => setForm(form.mode === 'onsite' ? { ...form, location: e.target.value } : { ...form, meetingUrl: e.target.value })}
                    placeholder={form.mode === 'onsite' ? 'e.g. Bengaluru HQ, Floor 4' : 'https://meet.google.com/…'}
                    className={INPUT_CLS + ' pl-8'}
                  />
                </div>
              </div>
              <div>
                <label className={LABEL_CLS}>Panel confirm by</label>
                <input type="datetime-local" value={form.confirmationDeadline} onChange={e => setForm({ ...form, confirmationDeadline: e.target.value })} className={INPUT_CLS} />
              </div>
              <div>
                <label className={LABEL_CLS}>Feedback due by</label>
                <input type="datetime-local" value={form.feedbackDeadline} onChange={e => setForm({ ...form, feedbackDeadline: e.target.value })} className={INPUT_CLS} />
              </div>
            </div>
          </section>

          {/* 4 · details */}
          <section className="rounded-xl border border-slate-200 bg-white shadow-sm p-4">
            <div className="flex items-center gap-2.5 mb-3">
              <span className={`${STEP_CIRCLE} bg-slate-200 text-slate-500`}>4</span>
              <h3 className="text-[13px] font-extrabold text-slate-800">Details for the panel</h3>
            </div>
            <label className={LABEL_CLS}>Instructions from HR</label>
            <textarea
              rows={4}
              value={form.instructions}
              onChange={e => setForm({ ...form, instructions: e.target.value })}
              placeholder="Anything specific the panel should probe…"
              className="w-full rounded-[8px] border border-slate-300 bg-white px-3 py-2 text-[12.5px] text-slate-800 outline-none resize-none focus:border-green-500 focus:ring-2 focus:ring-green-500/15"
            />
            <div className="mt-3 rounded-[10px] border border-green-200 bg-green-50 px-3 py-2.5 text-[11px] text-green-800 leading-relaxed">
              <b>What happens after you schedule:</b> every selected panel member is invited to accept. The candidate is emailed only after <b>all</b> interviewers accept — until then the interview shows &quot;Panel acceptance pending X of Y&quot; on the Interview Management screen.
            </div>
          </section>

          {/* live validation + submit */}
          <div className="rounded-xl border border-slate-200 bg-white shadow-sm p-4 flex flex-col gap-2.5">
            {pastDate ? (
              <p className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11.5px] font-semibold text-red-600">
                <FiClock className="w-4 h-4 shrink-0" /> Date is in the past — pick a future date.
              </p>
            ) : !selectedAppId ? (
              <p className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11.5px] font-semibold text-slate-500">
                <FiCalendar className="w-4 h-4 shrink-0" /> Pick a candidate to begin.
              </p>
            ) : sameSlotConflict ? (
              <p className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11.5px] font-semibold text-amber-700">
                <FiClock className="w-4 h-4 shrink-0" /> Candidate already has an interview on this date — complete or cancel it first.
              </p>
            ) : (
              <p className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-[11.5px] font-semibold text-green-700">
                <FiCheck className="w-4 h-4 shrink-0" />
                No conflicts — candidate is free{panelMembers.length > 0 && `, ${panelMembers.filter(m => selectedPanelIds.includes(m.userId) && m.availability === 'Available').length} of ${selectedPanelIds.length} selected panel available`}.
                {unavailableSelected.length > 0 && <span className="text-amber-700">Remove busy members before scheduling.</span>}
              </p>
            )}
            <div className="flex gap-2 justify-end">
              <button onClick={onBack} className={BTN_GHOST}>Cancel</button>
              <button onClick={handleSchedule} disabled={scheduling} className={BTN_PRI}>
                <FiCalendar className="w-4 h-4" /> {scheduling ? 'Scheduling…' : 'Schedule Interview'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
