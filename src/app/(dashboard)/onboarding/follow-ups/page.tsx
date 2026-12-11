'use client';

/**
 * TASK 2-d2 (G) — ONBOARDING FOLLOW-UPS (BRD 4.14).
 *
 * Employee picker (or ?employeeId=). Follow-up timeline: Day 1/7/15/30/60/90
 * check-in tasks with derived state chips:
 *   Complete (status completed) · Due (past due date) · Scheduled (due within
 *   7 days) · Upcoming (further out). The original due date is retained and
 *   each reschedule renders as a timeline entry (rescheduleHistory).
 *
 * Actions: complete (PATCH complete) · reschedule (dialog: new date + mandatory
 * reason) · record feedback (dialog) · add milestone (POST day picker
 * 1/7/15/30/60/90 — idempotent).
 *
 * Review actions panel: employee feedback (record-feedback on the selected
 * check-in), manager review (task note via PUT), create support task
 * (POST /api/onboarding { employeeId, task: 'Support: …', category 'general' }).
 *
 * Probation note: "Check-in results do not automatically decide probation."
 */
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import toast from 'react-hot-toast';
import {
  CalendarPlus, Clock, ExternalLink, Flag,
  Loader2, MessageSquare, RefreshCw, ShieldAlert,
} from 'lucide-react';
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { EmployeePicker, getAuthHeaders, fmtDate } from '@/components/onboarding/employee-picker';

const VALID_DAYS = [1, 7, 15, 30, 60, 90];

interface RescheduleEntry {
  from?: string | null;
  to?: string | null;
  reason?: string;
  by?: string;
  at?: string;
}

interface FollowUpTask {
  id: string;
  task: string;
  category: string;
  status: string;
  priority?: string | null;
  dueDate: string | null;
  originalDueDate: string | null;
  completedDate?: string | null;
  notes: string | null;
  ownerRole?: string | null;
  assignedBy?: string | null;
  evidenceNote?: string | null;
  rescheduleHistory: RescheduleEntry[];
}

interface FollowUpEmployee {
  id: string;
  employeeId: string;
  name: string;
  dateOfJoining: string | null;
}

type MilestoneState = 'complete' | 'due' | 'scheduled' | 'upcoming';

function milestoneState(t: FollowUpTask): { key: MilestoneState; label: string; cls: string } {
  if (t.status === 'completed' || t.status === 'waived' || t.status === 'skipped') {
    return { key: 'complete', label: 'Complete', cls: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' };
  }
  if (t.status === 'blocked') return { key: 'due', label: 'Blocked', cls: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200' };
  const due = t.dueDate ? new Date(t.dueDate).getTime() : null;
  const now = Date.now();
  if (due && due < now) return { key: 'due', label: 'Due (overdue)', cls: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200' };
  if (t.status === 'in_progress' || t.status === 'submitted') return { key: 'scheduled', label: 'Scheduled', cls: 'bg-cyan-50 text-cyan-700 ring-1 ring-cyan-200' };
  if (due && due - now <= 7 * 24 * 60 * 60 * 1000) return { key: 'scheduled', label: 'Scheduled', cls: 'bg-cyan-50 text-cyan-700 ring-1 ring-cyan-200' };
  return { key: 'upcoming', label: 'Upcoming', cls: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200' };
}

function prettify(value?: string | null) {
  return value ? value.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()) : 'General';
}

function FollowUpsInner() {
  const searchParams = useSearchParams();
  const [employeeId, setEmployeeId] = useState('');
  const [employee, setEmployee] = useState<FollowUpEmployee | null>(null);
  const [tasks, setTasks] = useState<FollowUpTask[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  /* add milestone */
  const [addDay, setAddDay] = useState<number | null>(null);

  /* reschedule dialog */
  const [resTask, setResTask] = useState<FollowUpTask | null>(null);
  const [resDate, setResDate] = useState('');
  const [resReason, setResReason] = useState('');
  const [resBusy, setResBusy] = useState(false);

  /* feedback dialog */
  const [fbTask, setFbTask] = useState<FollowUpTask | null>(null);
  const [fbText, setFbText] = useState('');
  const [fbBusy, setFbBusy] = useState(false);

  /* review panel */
  const [panelTaskId, setPanelTaskId] = useState('');
  const [panelFeedback, setPanelFeedback] = useState('');
  const [panelBusy, setPanelBusy] = useState(false);
  const [supportBusy, setSupportBusy] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => {
      const fromUrl = searchParams.get('employeeId');
      if (fromUrl) setEmployeeId(fromUrl);
    }, 0); // deferred — avoids sync setState in effect
    return () => clearTimeout(t);
  }, [searchParams]);

  const load = useCallback(async () => {
    if (!employeeId) { setTasks([]); setEmployee(null); setLoading(false); return; }
    setRefreshing(true);
    setError(null);
    try {
      const res = await fetch(`/api/onboarding/follow-ups?employeeId=${encodeURIComponent(employeeId)}`, { headers: getAuthHeaders() });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load follow-ups');
      setTasks((json.tasks || []) as FollowUpTask[]);
      setEmployee((json.employee || null) as FollowUpEmployee | null);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to load follow-ups';
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [employeeId]);

  useEffect(() => {
    const t = setTimeout(() => {
      setLoading(true);
      load();
    }, 0); // deferred — avoids sync setState in effect
    return () => clearTimeout(t);
  }, [load]);

  const patch = async (body: Record<string, unknown>, msg: string, taskId?: string) => {
    try {
      if (taskId) setBusyId(taskId);
      const res = await fetch('/api/onboarding/follow-ups', { method: 'PATCH', headers: getAuthHeaders(), body: JSON.stringify(body) });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Action failed');
      toast.success(json.message || msg);
      load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Action failed');
    } finally {
      setBusyId(null);
    }
  };

  /* ── Add milestone (idempotent) ── */
  const addMilestone = async (day: number) => {
    if (!employeeId) { toast.error('Select an employee first'); return; }
    try {
      setAddDay(day);
      const res = await fetch('/api/onboarding/follow-ups', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ employeeId, day }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to schedule milestone');
      toast.success(json.created === false ? `Already scheduled — ${json.message || `Day ${day} check-in exists`}` : `Scheduled: Day ${day} check-in`);
      load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to schedule milestone');
    } finally {
      setAddDay(null);
    }
  };

  /* ── Reschedule ── */
  const submitReschedule = async () => {
    if (!resTask) return;
    if (!resDate) { toast.error('Pick the new due date'); return; }
    if (!resReason.trim()) { toast.error('A reason is mandatory to reschedule — the original date is retained'); return; }
    setResBusy(true);
    await patch({ taskId: resTask.id, action: 'reschedule', newDueDate: resDate, reason: resReason.trim() }, 'Follow-up rescheduled', resTask.id);
    setResBusy(false);
    setResTask(null); setResDate(''); setResReason('');
  };

  /* ── Feedback ── */
  const submitFeedback = async () => {
    if (!fbTask) return;
    if (!fbText.trim()) { toast.error('Write the feedback first'); return; }
    setFbBusy(true);
    await patch({ taskId: fbTask.id, action: 'record-feedback', feedback: fbText.trim() }, 'Feedback recorded', fbTask.id);
    setFbBusy(false);
    setFbTask(null); setFbText('');
  };

  /* ── Review panel: employee feedback ── */
  const submitPanelFeedback = async () => {
    const t = tasks.find(x => x.id === panelTaskId);
    if (!t) { toast.error('Select a check-in task'); return; }
    if (!panelFeedback.trim()) { toast.error('Write the feedback first'); return; }
    await patch({ taskId: t.id, action: 'record-feedback', feedback: panelFeedback.trim() }, 'Feedback recorded', t.id);
    setPanelFeedback('');
  };

  /* ── Review panel: manager review note ── */
  const submitManagerReview = async () => {
    const t = tasks.find(x => x.id === panelTaskId);
    if (!t) { toast.error('Select a check-in task'); return; }
    if (!panelFeedback.trim()) { toast.error('Write the manager review note first'); return; }
    try {
      setPanelBusy(true);
      const appended = `${t.notes ? `${t.notes} | ` : ''}[${new Date().toISOString().slice(0, 10)}] Manager review: ${panelFeedback.trim()}`;
      const res = await fetch(`/api/onboarding/${t.id}`, {
        method: 'PUT',
        headers: getAuthHeaders(),
        body: JSON.stringify({ notes: appended }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to record manager review');
      toast.success('Manager review recorded on the task');
      setPanelFeedback('');
      load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to record manager review');
    } finally {
      setPanelBusy(false);
    }
  };

  /* ── Review panel: create support task ── */
  const createSupportTask = async () => {
    if (!employeeId) { toast.error('Select an employee first'); return; }
    if (!panelFeedback.trim()) { toast.error('Describe the support needed (taken from the feedback)'); return; }
    try {
      setSupportBusy(true);
      const res = await fetch('/api/onboarding', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          employeeId,
          task: `Support: ${panelFeedback.trim()}`,
          category: 'general',
          notes: 'Created from the onboarding follow-ups review panel',
          priority: 'medium',
          assignedBy: 'Follow-ups screen',
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to create support task');
      toast.success('Support task created from feedback');
      setPanelFeedback('');
      load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to create support task');
    } finally {
      setSupportBusy(false);
    }
  };

  const counts = useMemo(() => ({
    due: tasks.filter(t => milestoneState(t).key === 'due').length,
    complete: tasks.filter(t => milestoneState(t).key === 'complete').length,
    scheduled: tasks.filter(t => milestoneState(t).key === 'scheduled').length,
    upcoming: tasks.filter(t => milestoneState(t).key === 'upcoming').length,
  }), [tasks]);

  return (
    <div className="min-h-screen w-full min-w-0 max-w-full space-y-6 overflow-x-hidden bg-[#f4f7fb] p-4 text-[#102a43] md:p-8">
      {/* Header */}
      <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col justify-between gap-5 p-5 sm:flex-row sm:items-center md:p-7">
          <div><p className="mb-1 flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-cyan-700"><Clock className="h-4 w-4"/>Employee care</p><h1 className="text-2xl font-bold tracking-tight text-slate-900 md:text-3xl">Onboarding Follow-ups</h1><p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">Plan check-ins, capture feedback, and keep each new hire’s first weeks on track.</p></div>
          <button onClick={() => void load()} disabled={refreshing || !employeeId} className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />Refresh</button>
        </div>
      </div>

      {/* Probation note */}
      <div className="flex items-start gap-3 rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3.5">
        <ShieldAlert className="mt-0.5 h-5 w-5 flex-shrink-0 text-sky-600" />
        <div><p className="text-sm font-semibold text-sky-900">A note about probation</p><p className="mt-0.5 text-xs leading-5 text-sky-800">Check-in results help guide support; probation confirmation remains a separate HR decision.</p></div>
      </div>

      {/* Employee picker + add milestone */}
      <div className="grid gap-4 xl:grid-cols-[minmax(260px,0.8fr)_minmax(0,1.6fr)]">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><p className="text-sm font-bold text-slate-900">Choose an employee</p><p className="mt-1 text-xs text-slate-500">Select a new hire to view their check-ins.</p><div className="mt-3"><EmployeePicker value={employeeId} onPick={e => setEmployeeId(e ? e.id : '')} /></div>{employeeId && <Link href={`/onboarding/employees/${employeeId}`} className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 hover:underline"><ExternalLink className="h-3.5 w-3.5" />Open employee profile</Link>}</div>
        <div className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><div className="flex flex-wrap items-start justify-between gap-2"><div><p className="text-sm font-bold text-slate-900">Add a check-in milestone</p><p className="mt-1 text-xs text-slate-500">Choose a standard point in the new hire’s journey.</p></div><span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-500">{employeeId ? 'Ready to schedule' : 'Select an employee first'}</span></div><div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 2xl:grid-cols-5">{VALID_DAYS.map(day => <button key={day} onClick={() => addMilestone(day)} disabled={addDay !== null || !employeeId} className="inline-flex min-h-10 min-w-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-sky-100 bg-sky-50 px-2 text-xs font-semibold text-sky-800 transition hover:border-sky-300 hover:bg-sky-100 disabled:cursor-not-allowed disabled:opacity-45">{addDay === day ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CalendarPlus className="h-3.5 w-3.5" />}Day {day}</button>)}</div></div>
      </div>

      {/* Error banner */}
      {error && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3">
          <span className="text-sm font-medium text-rose-700">{error}</span>
          <button onClick={load} className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700">Retry</button>
        </div>
      )}

      {!employeeId && !loading ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-4 py-14 text-center shadow-sm">
          <span className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-cyan-50 text-cyan-700"><Clock className="h-6 w-6" /></span>
          <p className="text-base font-bold text-slate-800">Your follow-up timeline starts here</p>
          <p className="mt-1 text-sm text-slate-500">Choose an employee above to review check-ins, record feedback, and reschedule milestones.</p>
        </div>
      ) : (
        <>
          <div className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-4 shadow-sm sm:flex-row sm:items-center">
            <div><p className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">Follow-up plan for</p><p className="mt-1 text-lg font-bold text-slate-900">{employee?.name || employee?.firstName || 'Selected employee'}</p></div>
            <span className={`inline-flex w-fit items-center gap-2 rounded-full px-3 py-1.5 text-xs font-semibold ${counts.due ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-700'}`}><span className={`h-2 w-2 rounded-full ${counts.due ? 'bg-amber-500' : 'bg-emerald-500'}`}/>{counts.due ? `${counts.due} needs attention` : 'On track'} · {counts.due + counts.scheduled + counts.upcoming} open</span>
          </div>
          {/* Milestone stats */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              { label: 'Overdue (Due)', value: counts.due, cls: 'text-rose-700' },
              { label: 'Complete', value: counts.complete, cls: 'text-emerald-700' },
              { label: 'Scheduled', value: counts.scheduled, cls: 'text-cyan-700' },
              { label: 'Upcoming', value: counts.upcoming, cls: 'text-slate-700' },
            ].map(c => (
              <div key={c.label} className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white px-4 py-3.5 shadow-sm">
                <div><p className="text-xs font-semibold text-slate-500">{c.label}</p><p className="mt-1 text-2xl font-bold text-slate-900">{c.value}</p></div>
                <span className={`h-2.5 w-2.5 rounded-full ${c.label.startsWith('Overdue') ? 'bg-rose-500' : c.label === 'Complete' ? 'bg-emerald-500' : c.label === 'Scheduled' ? 'bg-cyan-500' : 'bg-slate-400'}`}/>
              </div>
            ))}
          </div>

          {/* Follow-up timeline */}
          <div className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm md:p-6">
            <div className="mb-5 flex flex-wrap items-end justify-between gap-2"><div><p className="text-xs font-bold uppercase tracking-[0.14em] text-cyan-700">Check-ins &amp; milestones</p><h2 className="mt-1 text-xl font-bold text-slate-900">Follow-up timeline</h2><p className="mt-1 text-sm text-slate-500">Review each conversation and take the next action.</p></div><span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600">{tasks.length} milestones</span></div>
            <div className="relative ml-2 border-l-2 border-slate-200 pl-6 sm:ml-3 sm:pl-7">
              {loading ? <div className="space-y-8 py-4">{[1, 2, 3].map(i => <div key={i} className="h-16 animate-pulse rounded-lg bg-slate-50" />)}</div> : error && !tasks.length ? <p className="py-10 text-center text-sm text-slate-500">Could not load follow-ups — retry above.</p> : !tasks.length ? <div className="py-10 text-center"><Clock className="mx-auto mb-2 h-8 w-8 text-slate-300"/><p className="text-sm font-medium text-slate-600">No check-in milestones yet</p><p className="mt-1 text-xs text-slate-400">Add a milestone above to start the follow-up timeline.</p></div> : <div className="space-y-5 py-2">
                {tasks.map(t => {
                  const ms = milestoneState(t);
                  const history: RescheduleEntry[] = Array.isArray(t.rescheduleHistory) ? t.rescheduleHistory : [];
                  const dot = ms.key === 'complete' ? 'bg-emerald-500' : ms.key === 'due' ? 'bg-rose-500' : ms.key === 'upcoming' ? 'bg-amber-500' : 'bg-blue-600';
                  return <article key={t.id} className="relative min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
                    <span className={`absolute -left-[34px] top-5 h-4 w-4 rounded-full ring-4 ring-white ${dot}`} />
                    <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_250px] xl:items-center xl:gap-6">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-3"><h3 className="break-words text-base font-bold text-slate-900">{t.task}</h3><span className={`inline-flex w-fit rounded-full px-2.5 py-1 text-[11px] font-semibold ${ms.key === 'complete' ? 'bg-emerald-50 text-emerald-700' : ms.key === 'due' ? 'bg-rose-50 text-rose-700' : ms.key === 'scheduled' ? 'bg-blue-50 text-blue-700' : 'bg-slate-100 text-slate-600'}`}>{ms.label}</span></div>
                        <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                          <div className="min-w-0 rounded-xl bg-slate-50 px-3 py-2.5"><p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Due date</p><p className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-slate-700"><Clock className="h-3.5 w-3.5 shrink-0 text-slate-400"/><span className="truncate">{fmtDate(t.dueDate) || 'Date not set'}</span></p>{t.originalDueDate && t.originalDueDate !== t.dueDate && <p className="mt-1 text-[11px] text-slate-500">Originally {fmtDate(t.originalDueDate)}</p>}</div>
                          <div className="min-w-0 rounded-xl bg-slate-50 px-3 py-2.5"><p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Category</p><p className="mt-1 truncate text-sm font-semibold text-slate-700">{prettify(t.category)}</p></div>
                          <div className="min-w-0 rounded-xl bg-slate-50 px-3 py-2.5"><p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Owner</p><p className="mt-1 truncate text-sm font-semibold text-slate-700">{t.ownerRole ? prettify(t.ownerRole) : 'Unassigned'}</p></div>
                        </div>
                        {t.notes && <p className="mt-3 rounded-xl border border-slate-100 bg-white px-3 py-2 text-sm leading-5 text-slate-600">{t.notes}</p>}
                        {history.length > 0 && <p className="mt-2 text-xs leading-5 text-slate-400">Reschedule history: {history.map(h => `${fmtDate(h.from)} → ${fmtDate(h.to)} (${h.reason || 'reason not provided'})`).join(' · ')}</p>}
                      </div>
                      <div className="min-w-0 border-t border-slate-100 pt-3 xl:border-l xl:border-t-0 xl:pl-5 xl:pt-0"><p className="mb-2 text-[10px] font-bold uppercase tracking-wide text-slate-400">Next actions</p><div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-1">
                        {ms.key !== 'complete' && <button onClick={() => patch({ taskId: t.id, action: 'complete' }, 'Follow-up completed', t.id)} disabled={busyId === t.id} className="inline-flex min-h-10 items-center justify-center whitespace-nowrap rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white disabled:opacity-50">Complete</button>}
                        <button onClick={() => { setResTask(t); setResDate(''); setResReason(''); }} disabled={busyId === t.id} className="inline-flex min-h-10 items-center justify-center whitespace-nowrap rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Reschedule</button>
                        <button onClick={() => { setFbTask(t); setFbText(''); }} disabled={busyId === t.id} className="inline-flex min-h-10 items-center justify-center whitespace-nowrap rounded-lg border border-cyan-100 bg-cyan-50 px-3 text-xs font-semibold text-cyan-800 hover:bg-cyan-100 disabled:opacity-50">Feedback</button>
                      </div></div>
                    </div>
                  </article>;
                })}
              </div>}
            </div>
          </div>

          {/* Review actions panel */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm md:p-6">
            <div className="mb-4"><p className="text-xs font-bold uppercase tracking-[0.14em] text-emerald-700">Capture the conversation</p><h2 className="mt-1 text-lg font-bold text-slate-900">Feedback &amp; support</h2><p className="mt-1 text-sm text-slate-500">Save feedback to the check-in or create a separate support task.</p></div>
            <div className="grid gap-3 xl:grid-cols-[minmax(220px,0.75fr)_minmax(0,1.25fr)]">
              <div>
                <label className="text-xs font-semibold text-slate-500">Check-in task</label>
                <select value={panelTaskId} onChange={e => setPanelTaskId(e.target.value)}
                  className="mt-1 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm">
                  <option value="">Select a check-in…</option>
                  {tasks.map(t => <option key={t.id} value={t.id}>{t.task} — {fmtDate(t.dueDate)}</option>)}
                </select>
              </div>
              <div className="min-w-0">
                <label className="text-xs font-semibold text-slate-500">Feedback, review note or support needed</label>
                <textarea value={panelFeedback} onChange={e => setPanelFeedback(e.target.value)} rows={3}
                  placeholder="e.g. Settling in well; needs help with payroll portal"
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm focus:border-emerald-400 focus:outline-none" />
              </div>
              <div className="grid gap-2 lg:grid-cols-3 xl:col-span-2">
                <button onClick={submitPanelFeedback} disabled={panelBusy || !panelTaskId || !panelFeedback.trim()}
                  className="inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-sky-600 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-700 disabled:opacity-50">
                  <MessageSquare className="h-3.5 w-3.5" /> Employee feedback
                </button>
                <button onClick={submitManagerReview} disabled={panelBusy || !panelTaskId || !panelFeedback.trim()}
                  className="inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-cyan-600 px-3 py-2 text-xs font-semibold text-white hover:bg-cyan-700 disabled:opacity-50">
                  <Flag className="h-3.5 w-3.5" /> Manager review
                </button>
                <button onClick={createSupportTask} disabled={supportBusy || !employeeId || !panelFeedback.trim()}
                  className="inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
                  <CalendarPlus className="h-3.5 w-3.5" /> Create support task
                </button>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Reschedule dialog */}
      <Dialog open={!!resTask} onOpenChange={o => { if (!o) setResTask(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reschedule — {resTask?.task}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-slate-500">
            A reason is mandatory. The original due date is retained and the reschedule is appended to the task&apos;s history timeline.
          </p>
          <div className="grid grid-cols-1 gap-3">
            <div>
              <label className="text-xs font-semibold text-slate-500">New due date</label>
              <input type="date" value={resDate} onChange={e => setResDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-500">Reason (mandatory)</label>
              <textarea value={resReason} onChange={e => setResReason(e.target.value)} rows={2} placeholder="e.g. Employee on leave — moved to next week"
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-400 focus:outline-none" />
            </div>
          </div>
          <DialogFooter>
            <button onClick={() => setResTask(null)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
            <button onClick={submitReschedule} disabled={resBusy || !resDate || !resReason.trim()}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
              {resBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarPlus className="h-4 w-4" />} Reschedule
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Feedback dialog */}
      <Dialog open={!!fbTask} onOpenChange={o => { if (!o) setFbTask(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Record feedback — {fbTask?.task}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-slate-500">Feedback is stamped with the author and time, then appended to the check-in notes.</p>
          <textarea value={fbText} onChange={e => setFbText(e.target.value)} rows={3} placeholder="e.g. Comfortable with the team; requested extra IDE setup help"
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-400 focus:outline-none" />
          <DialogFooter>
            <button onClick={() => setFbTask(null)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
            <button onClick={submitFeedback} disabled={fbBusy || !fbText.trim()}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
              {fbBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <MessageSquare className="h-4 w-4" />} Record
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function OnboardingFollowUpsPage() {
  return (
    <Suspense fallback={
      <div className="flex min-h-[40vh] items-center justify-center gap-2 text-sm text-slate-400">
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-slate-300 border-t-emerald-500" /> Loading follow-ups…
      </div>
    }>
      <FollowUpsInner />
    </Suspense>
  );
}
