'use client';

/* ═══════════════════════════════════════════════════════════════════════════
   Schedule Interview — ZAI-Handoff full-page scheduling flow (2026-12).

   Per schedule-interview.html — a full route in the existing shell with a
   4-step rail (1 Candidate · 2 Panel · 3 Schedule · 4 Details) and the
   "Before you schedule" rules rail:

     • Department and round are AUTO from the candidate's job + interview plan.
     • Only candidates in the Interview stage can be scheduled.
     • Panel members load from the job's department; availability is checked
       against the chosen date/time (leave, interview conflicts, weekend) and
       busy members cannot be selected.
     • At least one available panel member is required.
     • Past dates and same-date duplicate interviews for the candidate are
       blocked.
     • The candidate is notified only AFTER every selected panel member
       accepts (server-side rule, unchanged).

   Endpoints (unchanged):
     GET  /api/recruitment?limit=200                     applicants + plans
     GET  /api/interviews/panel-availability?…           dept panel availability
     GET  /api/interviews?limit=100                      completed/scheduled rounds
     POST /api/interviews                                schedule (all validation)
   ═══════════════════════════════════════════════════════════════════════════ */

import { useEffect, useState, useCallback } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  FiCalendar, FiClock, FiUsers, FiFileText, FiAlertCircle, FiCheckCircle,
  FiChevronRight, FiCheck, FiUser,
} from 'react-icons/fi';
import toast from 'react-hot-toast';
import { BackButton } from '@/components/hrms/BackButton';

function getAuthHeaders() {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

/* ── types ── */
interface Applicant {
  id: string; candidateName: string | null; candidateEmail: string | null;
  status: string; appliedDate?: string;
  jobPostingId: string;
  jobPosting: { id: string; title: string; interviewPlan?: string | null; department?: { id: string; name: string } | null };
}

interface PanelEmployee {
  id: string; userId: string; name: string; email: string; designation: string;
  department: string; role: string;
  availability: 'Available' | 'Busy' | 'On Leave' | 'Tentative' | 'No Date Set';
  reason: string; conflictTime: string;
}

interface ExistingInterview {
  id: string; jobApplicationId: string; date: string; status: string; round?: number | null;
}

const CARD_CLS = 'rounded-xl border border-slate-200 bg-white shadow-sm';
const INPUT = 'h-[34px] w-full rounded-[8px] border border-slate-300 bg-white px-2.5 text-[12px] text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-green-500 focus:ring-2 focus:ring-green-500/15';
const TEXTAREA = 'w-full rounded-[8px] border border-slate-300 bg-white px-2.5 py-2 text-[12px] text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-green-500 focus:ring-2 focus:ring-green-500/15';
const BTN_PRI = 'inline-flex items-center justify-center gap-1.5 h-[34px] px-4 rounded-[8px] bg-green-600 text-white text-[12px] font-bold hover:bg-green-700 transition disabled:opacity-50';
const BTN_GHOST = 'inline-flex items-center justify-center gap-1.5 h-[34px] px-3.5 rounded-[8px] border border-slate-300 bg-white text-slate-600 text-[12px] font-bold hover:bg-slate-50 transition disabled:opacity-50';

const parsePlan = (raw?: string | null): Array<{ name: string; type: string }> => {
  if (!raw) return [];
  try { const p = typeof raw === 'string' ? JSON.parse(raw) : raw; return Array.isArray(p) ? p : []; }
  catch { return []; }
};

const fmtDate = (d?: string | null) => d ? new Date(d).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }) : '—';

const AVAIL_BADGE: Record<string, string> = {
  Available: 'border-green-200 bg-green-50 text-green-700',
  Busy: 'border-red-200 bg-red-50 text-red-600',
  'On Leave': 'border-amber-200 bg-amber-50 text-amber-700',
  Tentative: 'border-blue-200 bg-blue-50 text-blue-700',
  'No Date Set': 'border-slate-200 bg-slate-100 text-slate-500',
};

export default function ScheduleInterviewPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const prefillId = searchParams?.get('application') || searchParams?.get('candidate') || '';

  /* ── data ── */
  const [applicants, setApplicants] = useState<Applicant[]>([]);
  const [interviews, setInterviews] = useState<ExistingInterview[]>([]);
  const [panel, setPanel] = useState<PanelEmployee[]>([]);
  const [panelLoading, setPanelLoading] = useState(false);
  const [loading, setLoading] = useState(true);

  /* ── form ── */
  const [search, setSearch] = useState('');
  const [selectedAppId, setSelectedAppId] = useState('');
  const [selectedPanelIds, setSelectedPanelIds] = useState<string[]>([]);
  const [form, setForm] = useState({
    date: '', time: '10:00', duration: 60, mode: 'online',
    location: '', meetingUrl: '', confirmationDeadline: '', feedbackDeadline: '', instructions: '',
  });
  const [scheduling, setScheduling] = useState(false);

  /* ═══ load applicants + existing interviews ═══ */
  const loadApplicants = useCallback(async () => {
    try {
      const [rj, ri] = await Promise.all([
        fetch('/api/recruitment?limit=200', { headers: getAuthHeaders() }),
        fetch('/api/interviews?limit=100', { headers: getAuthHeaders() }),
      ]);
      if (rj.ok) {
        const data = await rj.json();
        const all: Applicant[] = [];
        for (const job of data.jobPostings || []) {
          for (const app of job.applications || []) {
            all.push({
              ...app,
              jobPostingId: job.id,
              jobPosting: { id: job.id, title: job.title, interviewPlan: job.interviewPlan, department: job.department },
            });
          }
        }
        setApplicants(all);
      }
      if (ri.ok) { const d = await ri.json(); setInterviews(d.data || []); }
    } catch { toast.error('Failed to load candidates'); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { queueMicrotask(() => loadApplicants()); }, [loadApplicants]);

  /* Prefill from the pipeline/board deep link (?application=<id>) */
  useEffect(() => {
    if (prefillId && applicants.length > 0 && !selectedAppId) {
      const a = applicants.find(x => x.id === prefillId);
      if (a) setSelectedAppId(prefillId);
    }
  }, [prefillId, applicants, selectedAppId]);

  /* ═══ auto: department + round from the job/plan ═══ */
  const selectedApp = applicants.find(a => a.id === selectedAppId) || null;
  const plan = parsePlan(selectedApp?.jobPosting?.interviewPlan);
  const dept = selectedApp?.jobPosting?.department || null;
  const doneRounds = selectedAppId
    ? interviews.filter(i => i.jobApplicationId === selectedAppId && i.status === 'completed').map(i => Number(i.round || 0))
    : [];
  const autoRound = Math.max(0, ...doneRounds) + 1;
  const planRound = plan[autoRound - 1] || null;
  const roundType = planRound?.type || 'technical';

  /* Same-date duplicate guard (server enforces too — mirror it here) */
  const sameDateInterview = selectedAppId && form.date
    ? interviews.find(i => i.jobApplicationId === selectedAppId && i.status !== 'cancelled' && i.date?.slice(0, 10) === form.date)
    : null;

  /* Past-date guard */
  const pastDate = form.date ? new Date(form.date + 'T23:59:59') < new Date() : false;

  /* ═══ panel availability — from the job's department, checked vs date/time ═══ */
  const fetchPanel = useCallback(async () => {
    if (!dept?.id) { setPanel([]); return; }
    setPanelLoading(true);
    try {
      const p = new URLSearchParams({ departmentId: dept.id });
      if (form.date) { p.set('date', form.date); p.set('time', form.time); p.set('duration', String(form.duration)); p.set('interviewType', roundType); }
      const res = await fetch(`/api/interviews/panel-availability?${p}`, { headers: getAuthHeaders() });
      if (res.ok) { const d = await res.json(); setPanel(d.employees || []); }
    } catch { /* keep old list */ }
    finally { setPanelLoading(false); }
  }, [dept?.id, form.date, form.time, form.duration, roundType]);

  useEffect(() => {
    if (selectedAppId) queueMicrotask(() => fetchPanel());
    else setPanel([]);
  }, [selectedAppId, fetchPanel]);

  /* Drop selections of members who turned busy/leave on the last check */
  useEffect(() => {
    if (panel.length === 0) return;
    setSelectedPanelIds(prev => prev.filter(uid => {
      const m = panel.find(x => x.userId === uid);
      return m && m.availability !== 'Busy' && m.availability !== 'On Leave';
    }));
  }, [panel]);

  /* ═══ eligibility: Interview stage only ═══ */
  const eligible = applicants.filter(a => a.status === 'interview');
  const filtered = eligible.filter(a => {
    const q = search.trim().toLowerCase();
    return !q || (a.candidateName || '').toLowerCase().includes(q) || (a.candidateEmail || '').toLowerCase().includes(q) || (a.jobPosting?.title || '').toLowerCase().includes(q);
  });

  const busySelected = selectedPanelIds
    .map(uid => panel.find(p => p.userId === uid))
    .filter(m => m && (m.availability === 'Busy' || m.availability === 'On Leave')) as PanelEmployee[];
  const availableSelected = selectedPanelIds.filter(uid => {
    const m = panel.find(p => p.userId === uid);
    return m && m.availability !== 'Busy' && m.availability !== 'On Leave';
  });

  /* ═══ step rail ═══ */
  const steps = [
    { key: 'candidate', label: 'Candidate', done: !!selectedAppId },
    { key: 'panel', label: 'Panel', done: availableSelected.length > 0 },
    { key: 'schedule', label: 'Schedule', done: !!form.date && !pastDate && !sameDateInterview },
    { key: 'details', label: 'Details', done: true },
  ];

  /* ═══ submit ═══ */
  const submit = async () => {
    if (!selectedAppId) { toast.error('Select a candidate first'); return; }
    if (!dept?.id) { toast.error('This candidate’s job has no department — panel availability cannot be checked'); return; }
    if (selectedApp && selectedApp.status !== 'interview') {
      toast.error(`This candidate is in ${(selectedApp.status || 'an ineligible').replace(/_/g, ' ')} status — move them to the Interview stage first (Recruitment → Find Candidates).`, { duration: 7000 });
      return;
    }
    if (!form.date) { toast.error('Pick a date'); return; }
    if (pastDate) { toast.error('Interview date cannot be in the past'); return; }
    if (sameDateInterview) { toast.error(`This candidate already has an interview on ${fmtDate(sameDateInterview.date)} — two interviews cannot share a date`); return; }
    if (availableSelected.length === 0) { toast.error('Select at least one available panel member'); return; }
    setScheduling(true);
    try {
      const res = await fetch('/api/interviews', {
        method: 'POST', headers: getAuthHeaders(),
        body: JSON.stringify({
          jobApplicationId: selectedAppId,
          type: roundType,
          date: form.date, time: form.time, duration: Number(form.duration) || 60,
          mode: form.mode, location: form.location || undefined, meetingUrl: form.meetingUrl || undefined,
          panelMemberIds: availableSelected,
          confirmationDeadline: form.confirmationDeadline || undefined,
          feedbackDeadline: form.feedbackDeadline || undefined,
          instructions: form.instructions || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to schedule interview');
      toast.success(`Interview scheduled — Round ${data.round || autoRound}. Panel invited; the candidate is emailed once every interviewer accepts.`);
      router.push('/interviews?refresh=1');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to schedule interview');
    } finally { setScheduling(false); }
  };

  return (
    <div className="min-w-0 flex-1">
      {/* header */}
      <div className="mb-4">
        <div className="mb-1 flex items-center gap-2 text-[11px] font-semibold text-slate-400">
          <BackButton fallback="/interviews" /> Recruitment <FiChevronRight className="h-3 w-3" /> Interview Management <FiChevronRight className="h-3 w-3" /> Schedule Interview
        </div>
        <h1 className="text-xl font-extrabold tracking-tight text-slate-900">Schedule interview</h1>
        <p className="mt-1 text-[12px] text-slate-500">Choose the candidate, panel, and time. Department and round come from the job automatically.</p>
      </div>

      {/* step rail */}
      <div className="mb-5 flex flex-wrap items-center gap-2">
        {steps.map((s, i) => (
          <div key={s.key} className="flex items-center gap-2">
            <span className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-extrabold ${s.done ? 'bg-green-600 text-white' : 'border border-slate-300 bg-white text-slate-400'}`}>
              {s.done ? <FiCheck className="h-3 w-3" /> : i + 1}
            </span>
            <span className={`text-[11.5px] font-bold ${s.done ? 'text-slate-800' : 'text-slate-400'}`}>{s.label}</span>
            {i < steps.length - 1 && <span className="mx-1 h-px w-8 bg-slate-200" />}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        {/* ═══ left: the flow ═══ */}
        <div className="min-w-0 space-y-5">
          {/* 1 · CANDIDATE */}
          <section className={CARD_CLS}>
            <header className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-3">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-green-600 text-[11px] font-extrabold text-white"><FiUser className="h-3 w-3" /></span>
              <h2 className="text-[13px] font-extrabold text-slate-900">1 · Candidate</h2>
              <span className="ml-auto text-[10.5px] font-semibold text-slate-400">Only candidates in the Interview stage</span>
            </header>
            <div className="p-4">
              {selectedApp ? (
                <div className="rounded-xl border border-green-200 bg-green-50/60 p-3.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-[13px] font-extrabold text-slate-900">{selectedApp.candidateName}</p>
                      <p className="text-[11.5px] text-slate-500">{selectedApp.candidateEmail} · {selectedApp.jobPosting?.title}</p>
                    </div>
                    <button className={BTN_GHOST} onClick={() => { setSelectedAppId(''); setSelectedPanelIds([]); }}>Change</button>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {[
                      { l: 'Application status', v: 'Interview', cls: 'text-green-700' },
                      { l: 'Department', v: `${dept?.name || '—'} · AUTO`, cls: '' },
                      { l: 'Next round', v: `Round ${autoRound}${plan.length ? ` of ${plan.length}` : ''} · AUTO`, cls: '' },
                      { l: 'Round type', v: planRound?.name || roundType, cls: '' },
                    ].map(x => (
                      <div key={x.l} className="rounded-lg border border-slate-200 bg-white px-2.5 py-2">
                        <p className="text-[9px] font-extrabold uppercase tracking-wide text-slate-400">{x.l}</p>
                        <p className={`text-[11.5px] font-bold capitalize ${x.cls}`}>{x.v}</p>
                      </div>
                    ))}
                  </div>
                  <button className="mt-2.5 text-[11px] font-bold text-green-700 hover:underline" onClick={() => router.push(`/interviews/candidate/${encodeURIComponent(selectedAppId)}`)}>
                    View full candidate profile →
                  </button>
                </div>
              ) : (
                <>
                  <input value={search} onChange={e => setSearch(e.target.value)} className={INPUT} placeholder="⌕ Search Interview-stage candidates…" aria-label="Search candidates" />
                  <div className="mt-3 max-h-64 space-y-1.5 overflow-y-auto">
                    {loading && <p className="py-4 text-center text-[11.5px] text-slate-400">Loading candidates…</p>}
                    {!loading && filtered.length === 0 && (
                      <div className="rounded-lg border border-dashed border-slate-200 px-3 py-5 text-center">
                        <p className="text-[11.5px] font-semibold text-slate-500">No candidates are in the Interview stage.</p>
                        <p className="text-[10.5px] text-slate-400">Move shortlisted candidates from Recruitment → Find Candidates first.</p>
                      </div>
                    )}
                    {filtered.map(a => (
                      <button key={a.id} onClick={() => setSelectedAppId(a.id)}
                        className="flex w-full items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2 text-left hover:border-green-300 hover:bg-green-50/40 transition">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-green-500 to-teal-600 text-[10px] font-extrabold text-white">
                          {(a.candidateName || '?').split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase()}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[12px] font-bold text-slate-800">{a.candidateName}</p>
                          <p className="truncate text-[10.5px] text-slate-500">{a.jobPosting?.title} · {a.candidateEmail}</p>
                        </div>
                        <span className="shrink-0 rounded-full border border-green-200 bg-green-50 px-2 py-0.5 text-[9px] font-bold text-green-700">Interview</span>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          </section>

          {/* 2 · PANEL */}
          {selectedApp && (
            <section className={CARD_CLS}>
              <header className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-3">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-green-600 text-[11px] font-extrabold text-white"><FiUsers className="h-3 w-3" /></span>
                <h2 className="text-[13px] font-extrabold text-slate-900">2 · Panel members</h2>
                <span className="ml-auto text-[10.5px] font-semibold text-slate-400">
                  From {dept?.name || 'the job department'} · {availableSelected.length} selected
                </span>
              </header>
              <div className="p-4">
                <p className="mb-3 text-[11px] text-slate-500">Panel members are loaded from the candidate’s job department. Availability checks against the date and time in step 3.</p>
                <div className="space-y-1.5">
                  {panelLoading && <p className="py-3 text-center text-[11.5px] text-slate-400">Checking availability…</p>}
                  {!panelLoading && panel.length === 0 && <p className="py-3 text-center text-[11.5px] text-slate-400">No employees found in this department.</p>}
                  {panel.map(m => {
                    const selectable = m.availability !== 'Busy' && m.availability !== 'On Leave';
                    const checked = selectedPanelIds.includes(m.userId);
                    return (
                      <button key={m.userId} disabled={!selectable}
                        onClick={() => setSelectedPanelIds(prev => checked ? prev.filter(x => x !== m.userId) : [...prev, m.userId])}
                        className={`flex w-full items-center gap-3 rounded-lg border px-3 py-2 text-left transition ${checked ? 'border-green-400 bg-green-50/70' : selectable ? 'border-slate-200 bg-white hover:border-green-300' : 'border-red-100 bg-red-50/40 opacity-80'}`}>
                        <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${checked ? 'border-green-600 bg-green-600 text-white' : 'border-slate-300 bg-white'}`}>
                          {checked && <FiCheck className="h-2.5 w-2.5" />}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[12px] font-bold text-slate-800">{m.name}</p>
                          <p className="truncate text-[10px] text-slate-400">{m.email} · {m.designation}</p>
                        </div>
                        <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[9.5px] font-bold ${AVAIL_BADGE[m.availability] || AVAIL_BADGE['No Date Set']}`} title={m.reason}>
                          {m.availability}{m.conflictTime ? ` ${m.conflictTime}` : ''}
                        </span>
                      </button>
                    );
                  })}
                </div>
                {selectedPanelIds.length > 0 && (
                  <p className={`mt-2.5 text-[11px] font-semibold ${availableSelected.length > 0 ? 'text-green-700' : 'text-red-600'}`}>
                    {selectedPanelIds.length} selected · at least 1 available panel member is required
                    {busySelected.length > 0 && ` — ${busySelected.length} busy ${busySelected.length === 1 ? 'member was' : 'members were'} dropped automatically`}
                  </p>
                )}
              </div>
            </section>
          )}

          {/* 3 · SCHEDULE */}
          {selectedApp && (
            <section className={CARD_CLS}>
              <header className="flex items-center gap-2 border-b border-slate-100 px-4 py-3">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-green-600 text-[11px] font-extrabold text-white"><FiCalendar className="h-3 w-3" /></span>
                <h2 className="text-[13px] font-extrabold text-slate-900">3 · Schedule</h2>
              </header>
              <div className="p-4">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <label className="col-span-2 sm:col-span-1">
                    <span className="mb-1 block text-[10px] font-extrabold uppercase tracking-wide text-slate-400">Date *</span>
                    <input type="date" min={new Date().toISOString().slice(0, 10)} value={form.date} onChange={e => setForm(f => ({ ...f, date: e.target.value }))} className={INPUT} />
                  </label>
                  <label className="col-span-2 sm:col-span-1">
                    <span className="mb-1 block text-[10px] font-extrabold uppercase tracking-wide text-slate-400">Time *</span>
                    <input type="time" value={form.time} onChange={e => setForm(f => ({ ...f, time: e.target.value }))} className={INPUT} />
                  </label>
                  <label>
                    <span className="mb-1 block text-[10px] font-extrabold uppercase tracking-wide text-slate-400">Duration</span>
                    <select value={form.duration} onChange={e => setForm(f => ({ ...f, duration: Number(e.target.value) }))} className={INPUT}>
                      {[30, 45, 60, 90].map(d => <option key={d} value={d}>{d} minutes</option>)}
                    </select>
                  </label>
                  <label>
                    <span className="mb-1 block text-[10px] font-extrabold uppercase tracking-wide text-slate-400">Mode</span>
                    <select value={form.mode} onChange={e => setForm(f => ({ ...f, mode: e.target.value }))} className={INPUT}>
                      <option value="online">Video</option>
                      <option value="onsite">Onsite</option>
                      <option value="phone">Phone</option>
                    </select>
                  </label>
                </div>
                {form.mode === 'online' && (
                  <label className="mt-3 block">
                    <span className="mb-1 block text-[10px] font-extrabold uppercase tracking-wide text-slate-400">Meeting link</span>
                    <input value={form.meetingUrl} onChange={e => setForm(f => ({ ...f, meetingUrl: e.target.value }))} placeholder="https://meet.google.com/…" className={INPUT} />
                  </label>
                )}
                {form.mode === 'onsite' && (
                  <label className="mt-3 block">
                    <span className="mb-1 block text-[10px] font-extrabold uppercase tracking-wide text-slate-400">Location</span>
                    <input value={form.location} onChange={e => setForm(f => ({ ...f, location: e.target.value }))} placeholder="Office / floor / room" className={INPUT} />
                  </label>
                )}
                {/* live validation banner */}
                <div className={`mt-3 rounded-lg border px-3 py-2 text-[11.5px] font-semibold ${sameDateInterview || pastDate ? 'border-red-200 bg-red-50 text-red-700' : availableSelected.length > 0 && form.date ? 'border-green-200 bg-green-50 text-green-700' : 'border-amber-200 bg-amber-50 text-amber-700'}`}>
                  {pastDate ? <><FiAlertCircle className="mr-1 inline" /> Past dates are blocked.</>
                    : sameDateInterview ? <><FiAlertCircle className="mr-1 inline" /> This candidate already has an interview on {fmtDate(sameDateInterview.date)} — two interviews cannot share a date.</>
                    : availableSelected.length > 0 && form.date ? <><FiCheckCircle className="mr-1 inline" /> No same-date interview conflict for this candidate. {availableSelected.length} selected panel member{availableSelected.length > 1 ? 's are' : ' is'} available.</>
                    : <><FiAlertCircle className="mr-1 inline" /> Pick a date, then check panel availability above.</>}
                </div>
              </div>
            </section>
          )}

          {/* 4 · DETAILS */}
          {selectedApp && (
            <section className={CARD_CLS}>
              <header className="flex items-center gap-2 border-b border-slate-100 px-4 py-3">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-green-600 text-[11px] font-extrabold text-white"><FiFileText className="h-3 w-3" /></span>
                <h2 className="text-[13px] font-extrabold text-slate-900">4 · Details for the panel</h2>
              </header>
              <div className="p-4">
                <label className="block">
                  <span className="mb-1 block text-[10px] font-extrabold uppercase tracking-wide text-slate-400">Instructions from HR</span>
                  <textarea rows={3} value={form.instructions} onChange={e => setForm(f => ({ ...f, instructions: e.target.value }))} className={TEXTAREA} placeholder="Share guidance the interviewers should use while preparing…" />
                </label>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label>
                    <span className="mb-1 block text-[10px] font-extrabold uppercase tracking-wide text-slate-400">Panel confirm by</span>
                    <input type="date" value={form.confirmationDeadline} onChange={e => setForm(f => ({ ...f, confirmationDeadline: e.target.value }))} className={INPUT} />
                  </label>
                  <label>
                    <span className="mb-1 block text-[10px] font-extrabold uppercase tracking-wide text-slate-400">Feedback due by</span>
                    <input type="date" value={form.feedbackDeadline} onChange={e => setForm(f => ({ ...f, feedbackDeadline: e.target.value }))} className={INPUT} />
                  </label>
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button className={BTN_GHOST} onClick={() => router.push('/interviews')}>Cancel</button>
                  <button className={BTN_PRI} onClick={submit} disabled={scheduling || !selectedAppId || availableSelected.length === 0 || !form.date || pastDate || !!sameDateInterview}>
                    {scheduling ? 'Scheduling…' : 'Schedule Interview'}
                  </button>
                </div>
                <p className="mt-2 text-[10.5px] text-slate-400">The interview type and round are set automatically from the job’s interview plan.</p>
              </div>
            </section>
          )}
        </div>

        {/* ═══ right: before you schedule rules rail ═══ */}
        <aside className="space-y-4 xl:sticky xl:top-4 xl:self-start">
          <div className={CARD_CLS}>
            <div className="border-b border-slate-100 px-4 py-3">
              <h3 className="text-[13px] font-extrabold text-slate-900">Before you schedule</h3>
            </div>
            <div className="divide-y divide-slate-50">
              {[
                { t: 'Candidate eligibility', d: 'Only candidates already moved to the Interview stage can be scheduled. Move shortlisted candidates from Find Candidates first.' },
                { t: 'Panel acceptance', d: 'Every selected interviewer gets an invite. The candidate is emailed the schedule only after all panel members accept.' },
                { t: 'Automatic details', d: 'Department and round are read from the candidate’s job and interview plan — no manual override.' },
              ].map(x => (
                <div key={x.t} className="px-4 py-3">
                  <p className="text-[11.5px] font-extrabold text-slate-800">{x.t}</p>
                  <p className="mt-0.5 text-[10.5px] leading-relaxed text-slate-500">{x.d}</p>
                </div>
              ))}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
