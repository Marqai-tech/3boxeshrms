'use client';

/**
 * TASK 2-d2 (G) — ONBOARDING FOLLOW-UPS (BRD 4.14).
 *
 * Employee picker (or ?employeeId=). Milestones table: Day 1/7/15/30/60/90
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
  ArrowLeft, CalendarPlus, CheckCircle2, Clock, ExternalLink, Flag,
  History, Loader2, MessageSquare, RefreshCw, ShieldAlert,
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
    await patch({ taskId: resTask.id, action: 'reschedule', newDueDate: resDate, reason: resReason.trim() }, 'Follow-up rescheduled', resTask.id);
    setResTask(null); setResDate(''); setResReason('');
  };

  /* ── Feedback ── */
  const submitFeedback = async () => {
    if (!fbTask) return;
    if (!fbText.trim()) { toast.error('Write the feedback first'); return; }
    await patch({ taskId: fbTask.id, action: 'record-feedback', feedback: fbText.trim() }, 'Feedback recorded', fbTask.id);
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
    <div className="space-y-4">
      {/* Header */}
      <div className="rounded-xl bg-gradient-to-r from-emerald-600 via-emerald-600 to-teal-500 px-5 py-4 text-white shadow">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link href="/onboarding" className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-3 py-2 text-xs font-semibold hover:bg-white/25">
              <ArrowLeft className="h-3.5 w-3.5" /> Dashboard
            </Link>
            <div>
              <h1 className="text-lg font-bold tracking-tight">Onboarding Follow-ups</h1>
              <p className="mt-0.5 text-sm text-emerald-100">Day 1 / 7 / 15 / 30 / 60 / 90 check-ins — feedback, reschedules and support</p>
            </div>
          </div>
          <button onClick={load} disabled={!employeeId} className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-3 py-2 text-xs font-semibold hover:bg-white/25 disabled:opacity-50">
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      {/* Probation note */}
      <div className="flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3">
        <ShieldAlert className="mt-0.5 h-4 w-4 flex-shrink-0 text-sky-600" />
        <p className="text-sm font-medium text-sky-800">
          Check-in results do not automatically decide probation — probation confirmation is a separate HR decision.
        </p>
      </div>

      {/* Employee picker + add milestone */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Employee</span>
        <EmployeePicker value={employeeId} onPick={e => setEmployeeId(e ? e.id : '')} />
        {employeeId && <Link href={`/onboarding/employees/${employeeId}`} className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline"><ExternalLink className="h-3 w-3" /> Profile</Link>}
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Add milestone</span>
          {VALID_DAYS.map(day => (
            <button key={day} onClick={() => addMilestone(day)} disabled={addDay !== null || !employeeId}
              className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-2 py-1.5 text-[11px] font-semibold text-white hover:bg-sky-700 disabled:opacity-50">
              {addDay === day ? <Loader2 className="h-3 w-3 animate-spin" /> : <CalendarPlus className="h-3 w-3" />} Day {day}
            </button>
          ))}
        </div>
      </div>

      {/* Error banner */}
      {error && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3">
          <span className="text-sm font-medium text-rose-700">{error}</span>
          <button onClick={load} className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700">Retry</button>
        </div>
      )}

      {!employeeId && !loading ? (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-14 text-center shadow-sm">
          <Clock className="mx-auto mb-2 h-8 w-8 text-slate-300" />
          <p className="text-sm font-medium text-slate-600">Select an employee</p>
          <p className="mt-1 text-xs text-slate-400">Pick a new hire to review their check-in milestones, feedback and reschedules.</p>
        </div>
      ) : (
        <>
          {/* Milestone stats */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              { label: 'Overdue (Due)', value: counts.due, cls: 'text-rose-700' },
              { label: 'Complete', value: counts.complete, cls: 'text-emerald-700' },
              { label: 'Scheduled', value: counts.scheduled, cls: 'text-cyan-700' },
              { label: 'Upcoming', value: counts.upcoming, cls: 'text-slate-700' },
            ].map(c => (
              <div key={c.label} className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
                <p className="text-xs font-medium text-slate-500">{c.label}</p>
                <p className={`mt-1 text-2xl font-bold ${c.cls}`}>{c.value}</p>
              </div>
            ))}
          </div>

          {/* Milestones table */}
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
            <table className="min-w-full divide-y divide-slate-100 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-3">Milestone</th>
                  <th className="px-3 py-3">State</th>
                  <th className="px-3 py-3">Due (original retained)</th>
                  <th className="px-3 py-3">Reschedule history</th>
                  <th className="px-3 py-3">Notes / feedback</th>
                  <th className="px-3 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  Array.from({ length: 4 }).map((_, i) => (
                    <tr key={`sk-${i}`} className="animate-pulse">
                      <td className="px-3 py-3"><div className="h-4 w-36 rounded bg-slate-100" /></td>
                      <td className="px-3 py-3"><div className="h-4 w-20 rounded bg-slate-100" /></td>
                      <td className="px-3 py-3"><div className="h-4 w-36 rounded bg-slate-100" /></td>
                      <td className="px-3 py-3"><div className="h-4 w-40 rounded bg-slate-100" /></td>
                      <td className="px-3 py-3"><div className="h-4 w-32 rounded bg-slate-100" /></td>
                      <td className="px-3 py-3"><div className="h-4 w-44 rounded bg-slate-100" /></td>
                    </tr>
                  ))
                ) : error && !tasks.length ? (
                  <tr><td colSpan={6} className="px-4 py-10 text-center text-sm text-slate-400">Could not load follow-ups — retry above.</td></tr>
                ) : !tasks.length ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center">
                      <Clock className="mx-auto mb-2 h-8 w-8 text-slate-300" />
                      <p className="text-sm font-medium text-slate-600">No check-in milestones yet</p>
                      <p className="mt-1 text-xs text-slate-400">Add Day 1/7/15/30/60/90 milestones above — duplicates are skipped automatically.</p>
                    </td>
                  </tr>
                ) : tasks.map(t => {
                  const ms = milestoneState(t);
                  const history: RescheduleEntry[] = Array.isArray(t.rescheduleHistory) ? t.rescheduleHistory : [];
                  return (
                    <tr key={t.id} className="hover:bg-emerald-50/30">
                      <td className="px-3 py-3">
                        <div className="font-semibold text-slate-800">{t.task}</div>
                        <div className="mt-0.5 text-[11px] text-slate-400">{t.category}{t.ownerRole ? ` · owner ${t.ownerRole}` : ''}</div>
                      </td>
                      <td className="px-3 py-3">
                        <span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${ms.cls}`}>{ms.label}</span>
                        {ms.key === 'due' && t.status !== 'completed' && (
                          <span className="mt-1 block rounded-full bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 ring-1 ring-rose-200 w-max">Overdue</span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-xs text-slate-600">
                        {fmtDate(t.dueDate)}
                        {t.originalDueDate && t.originalDueDate !== t.dueDate && (
                          <span className="mt-0.5 block text-[10px] text-slate-400">original: {fmtDate(t.originalDueDate)}</span>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        {history.length === 0 ? (
                          <span className="text-xs text-slate-300">—</span>
                        ) : (
                          <ul className="space-y-1">
                            {history.map((h, i) => (
                              <li key={i} className="flex items-start gap-1.5 text-[11px] text-slate-500">
                                <History className="mt-0.5 h-3 w-3 flex-shrink-0 text-slate-300" />
                                <span>
                                  {fmtDate(h.from)} → {fmtDate(h.to)} — <span className="font-medium text-slate-600">{h.reason || 'no reason'}</span>
                                  {h.by && <span className="text-slate-400"> ({h.by})</span>}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                      <td className="px-3 py-3 max-w-[200px]">
                        {t.notes ? (
                          <p className="whitespace-pre-line text-xs text-slate-500 line-clamp-3" title={t.notes}>{t.notes}</p>
                        ) : (
                          <span className="text-xs text-slate-300">—</span>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex flex-wrap items-center justify-end gap-1">
                          {ms.key !== 'complete' && (
                            <>
                              <button onClick={() => patch({ taskId: t.id, action: 'complete' }, 'Follow-up completed', t.id)} disabled={busyId === t.id}
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
                                <CheckCircle2 className="h-3 w-3" /> Complete
                              </button>
                              <button onClick={() => { setResTask(t); setResDate(''); setResReason(''); }} disabled={busyId === t.id}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50">
                                <CalendarPlus className="h-3 w-3" /> Reschedule
                              </button>
                              <button onClick={() => { setFbTask(t); setFbText(''); }} disabled={busyId === t.id}
                                className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2 py-1 text-[11px] font-semibold text-sky-700 hover:bg-sky-100 disabled:opacity-50">
                                <MessageSquare className="h-3 w-3" /> Feedback
                              </button>
                            </>
                          )}
                          {ms.key === 'complete' && (
                            <button onClick={() => { setFbTask(t); setFbText(''); }} disabled={busyId === t.id}
                              className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2 py-1 text-[11px] font-semibold text-sky-700 hover:bg-sky-100 disabled:opacity-50">
                              <MessageSquare className="h-3 w-3" /> Record feedback
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Review actions panel */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-sm font-semibold text-slate-700">Review actions</p>
            <p className="mt-0.5 text-xs text-slate-400">Feedback, manager reviews and support tasks — all recorded against the selected check-in.</p>
            <div className="mt-3 flex flex-wrap items-end gap-3">
              <div className="min-w-[220px]">
                <label className="text-xs font-semibold text-slate-500">Check-in task</label>
                <select value={panelTaskId} onChange={e => setPanelTaskId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm">
                  <option value="">Select a check-in…</option>
                  {tasks.map(t => <option key={t.id} value={t.id}>{t.task} — {fmtDate(t.dueDate)}</option>)}
                </select>
              </div>
              <div className="min-w-[260px] flex-1">
                <label className="text-xs font-semibold text-slate-500">Feedback / review note / support description</label>
                <textarea value={panelFeedback} onChange={e => setPanelFeedback(e.target.value)} rows={2}
                  placeholder="e.g. Settling in well; needs help with payroll portal"
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-400 focus:outline-none" />
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button onClick={submitPanelFeedback} disabled={panelBusy || !panelTaskId || !panelFeedback.trim()}
                  className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-700 disabled:opacity-50">
                  <MessageSquare className="h-3.5 w-3.5" /> Employee feedback
                </button>
                <button onClick={submitManagerReview} disabled={panelBusy || !panelTaskId || !panelFeedback.trim()}
                  className="inline-flex items-center gap-1 rounded-lg bg-cyan-600 px-3 py-2 text-xs font-semibold text-white hover:bg-cyan-700 disabled:opacity-50">
                  <Flag className="h-3.5 w-3.5" /> Manager review
                </button>
                <button onClick={createSupportTask} disabled={supportBusy || !employeeId || !panelFeedback.trim()}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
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
