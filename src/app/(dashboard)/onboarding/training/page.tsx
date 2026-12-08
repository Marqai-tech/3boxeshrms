'use client';

/**
 * TASK 2-d2 (E) — INDUCTION & TRAINING (BRD 4.10).
 *
 * Employee picker (or ?employeeId=). Training tasks table (task,
 * trainingModule, category, status, due) with task-engine actions:
 *   Start (PATCH in_progress) · Record attendance/assessment (PATCH submitted
 *   with a score note as evidenceNote) · Complete (PATCH completed).
 *
 * Content-not-configured rule (BRD): a training task with an EMPTY
 * trainingModule cannot be completed — the row shows a "Content not
 * configured" chip and the Complete action is disabled with a tooltip.
 *
 * Enrollment link "Open Learning catalog" → /learning.
 * Summary: completed / pending / failed-retry counts (a task counts as
 * failed-retry when it is blocked or its notes/evidence mention a retry).
 */
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import toast from 'react-hot-toast';
import {
  ArrowLeft, BookOpen, CheckCircle2, ExternalLink, GraduationCap,
  Loader2, PlayCircle, RefreshCw, RotateCcw,
} from 'lucide-react';
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { EmployeePicker, getAuthHeaders, fmtDate } from '@/components/onboarding/employee-picker';

const DONE_SET = ['completed', 'waived', 'skipped'];

interface Task {
  id: string;
  employeeId: string;
  task: string;
  category: string;
  status: string;
  dueDate: string | null;
  notes?: string | null;
  priority?: string | null;
  ownerRole?: string | null;
  evidenceNote?: string | null;
  trainingModule?: string | null;
  kra?: string | null;
  completedDate?: string | null;
}

function statusChip(status: string) {
  const map: Record<string, { label: string; cls: string }> = {
    pending: { label: 'Pending', cls: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200' },
    in_progress: { label: 'In Progress', cls: 'bg-cyan-50 text-cyan-700 ring-1 ring-cyan-200' },
    submitted: { label: 'Submitted', cls: 'bg-violet-50 text-violet-700 ring-1 ring-violet-200' },
    completed: { label: 'Completed', cls: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' },
    blocked: { label: 'Blocked', cls: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200' },
    waived: { label: 'Waived', cls: 'bg-slate-100 text-slate-500 ring-1 ring-slate-200' },
    skipped: { label: 'Skipped', cls: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200' },
  };
  return map[status] || { label: status, cls: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200' };
}

function isFailedRetry(t: Task): boolean {
  if (t.status === 'blocked') return true;
  const text = `${t.notes || ''} ${t.evidenceNote || ''}`.toLowerCase();
  return /retry|re-?attempt|failed/.test(text);
}

function TrainingInner() {
  const searchParams = useSearchParams();
  const [employeeId, setEmployeeId] = useState('');
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  /* assessment/attendance dialog (score note) */
  const [scoreTask, setScoreTask] = useState<Task | null>(null);
  const [score, setScore] = useState('');
  const [scoreBusy, setScoreBusy] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => {
      const fromUrl = searchParams.get('employeeId');
      if (fromUrl) setEmployeeId(fromUrl);
    }, 0); // deferred — avoids sync setState in effect
    return () => clearTimeout(t);
  }, [searchParams]);

  const load = useCallback(async () => {
    if (!employeeId) { setTasks([]); setLoading(false); return; }
    setRefreshing(true);
    setError(null);
    try {
      const res = await fetch(`/api/onboarding?employeeId=${encodeURIComponent(employeeId)}&limit=200`, { headers: getAuthHeaders() });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load onboarding tasks');
      const all: Task[] = (json.tasks || []) as Task[];
      setTasks(all.filter(t => t.category === 'training'));
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to load onboarding tasks';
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

  const summary = useMemo(() => {
    const completed = tasks.filter(t => t.status === 'completed').length;
    const pending = tasks.filter(t => !DONE_SET.includes(t.status) && !isFailedRetry(t)).length;
    const failedRetry = tasks.filter(t => !DONE_SET.includes(t.status) && isFailedRetry(t)).length;
    return { completed, pending, failedRetry };
  }, [tasks]);

  const patchTask = async (t: Task, body: Record<string, unknown>, msg: string) => {
    try {
      setBusyId(t.id);
      const res = await fetch(`/api/onboarding/${t.id}`, { method: 'PATCH', headers: getAuthHeaders(), body: JSON.stringify(body) });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Action failed');
      toast.success(msg);
      load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Action failed');
    } finally {
      setBusyId(null);
    }
  };

  const submitScore = async () => {
    if (!scoreTask) return;
    if (!score.trim()) { toast.error('Record the attendance / assessment score as evidence'); return; }
    await patchTask(scoreTask, { status: 'submitted', evidenceNote: score.trim() }, 'Attendance / assessment recorded — submitted for approval');
    setScoreTask(null);
    setScore('');
  };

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
              <h1 className="text-lg font-bold tracking-tight">Induction &amp; Training</h1>
              <p className="mt-0.5 text-sm text-emerald-100">Training modules, attendance, assessments and enrollment</p>
            </div>
          </div>
          <Link href="/learning" className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-3 py-2 text-xs font-semibold hover:bg-white/25">
            <BookOpen className="h-3.5 w-3.5" /> Open Learning catalog
          </Link>
        </div>
      </div>

      {/* Employee picker */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Employee</span>
        <EmployeePicker value={employeeId} onPick={e => setEmployeeId(e ? e.id : '')} />
        {employeeId && <Link href={`/onboarding/employees/${employeeId}?tab=training`} className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline"><ExternalLink className="h-3 w-3" /> Profile</Link>}
        <button onClick={load} disabled={!employeeId} className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50">
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} /> Refresh
        </button>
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
          <GraduationCap className="mx-auto mb-2 h-8 w-8 text-slate-300" />
          <p className="text-sm font-medium text-slate-600">Select an employee</p>
          <p className="mt-1 text-xs text-slate-400">Pick a new hire to review their induction and training tasks.</p>
        </div>
      ) : (
        <>
          {/* Summary cards */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-slate-500">Completed</p>
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              </div>
              <p className="mt-1 text-2xl font-bold text-emerald-700">{summary.completed}</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-slate-500">Pending</p>
                <GraduationCap className="h-4 w-4 text-amber-600" />
              </div>
              <p className="mt-1 text-2xl font-bold text-amber-700">{summary.pending}</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-slate-500">Failed / retry</p>
                <RotateCcw className="h-4 w-4 text-rose-600" />
              </div>
              <p className="mt-1 text-2xl font-bold text-rose-700">{summary.failedRetry}</p>
              <p className="text-[11px] text-slate-400">blocked or notes record a retry</p>
            </div>
          </div>

          {/* Training tasks table */}
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
            <table className="min-w-full divide-y divide-slate-100 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-3">Training task</th>
                  <th className="px-3 py-3">Module</th>
                  <th className="px-3 py-3">Category</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3">Due</th>
                  <th className="px-3 py-3">Evidence</th>
                  <th className="px-3 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  Array.from({ length: 4 }).map((_, i) => (
                    <tr key={`sk-${i}`} className="animate-pulse">
                      <td className="px-3 py-3"><div className="h-4 w-44 rounded bg-slate-100" /></td>
                      <td className="px-3 py-3"><div className="h-4 w-24 rounded bg-slate-100" /></td>
                      <td className="px-3 py-3"><div className="h-4 w-16 rounded bg-slate-100" /></td>
                      <td className="px-3 py-3"><div className="h-4 w-20 rounded bg-slate-100" /></td>
                      <td className="px-3 py-3"><div className="h-4 w-16 rounded bg-slate-100" /></td>
                      <td className="px-3 py-3"><div className="h-4 w-28 rounded bg-slate-100" /></td>
                      <td className="px-3 py-3"><div className="h-4 w-32 rounded bg-slate-100" /></td>
                    </tr>
                  ))
                ) : error && !tasks.length ? (
                  <tr><td colSpan={7} className="px-4 py-10 text-center text-sm text-slate-400">Could not load training tasks — retry above.</td></tr>
                ) : !tasks.length ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center">
                      <GraduationCap className="mx-auto mb-2 h-8 w-8 text-slate-300" />
                      <p className="text-sm font-medium text-slate-600">No training tasks</p>
                      <p className="mt-1 text-xs text-slate-400">Induction modules appear here once an onboarding template with training is applied.</p>
                    </td>
                  </tr>
                ) : tasks.map(t => {
                  const st = statusChip(t.status);
                  const notConfigured = !String(t.trainingModule || '').trim();
                  const failed = !DONE_SET.includes(t.status) && isFailedRetry(t);
                  return (
                    <tr key={t.id} className="hover:bg-emerald-50/30">
                      <td className="px-3 py-3">
                        <div className="font-semibold text-slate-800">{t.task}</div>
                        {failed && <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 ring-1 ring-rose-200"><RotateCcw className="h-2.5 w-2.5" /> Failed — retry</span>}
                      </td>
                      <td className="px-3 py-3">
                        {notConfigured ? (
                          <span className="inline-block rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500 ring-1 ring-slate-200" title="No learning module linked — assign one in Learning or edit the task">
                            Content not configured
                          </span>
                        ) : (
                          <span className="text-xs font-medium text-slate-600">{t.trainingModule}</span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-xs text-slate-500">{t.category}</td>
                      <td className="px-3 py-3"><span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${st.cls}`}>{st.label}</span></td>
                      <td className="px-3 py-3 text-xs text-slate-600">{fmtDate(t.dueDate)}</td>
                      <td className="px-3 py-3 max-w-[180px] truncate text-xs text-slate-500" title={t.evidenceNote || ''}>{t.evidenceNote || <span className="text-slate-300">—</span>}</td>
                      <td className="px-3 py-3">
                        <div className="flex flex-wrap items-center justify-end gap-1">
                          {DONE_SET.includes(t.status) ? (
                            <span className="text-[11px] text-slate-400">Done</span>
                          ) : notConfigured ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-400" title="Content not configured — an empty course cannot be completed">
                              Complete disabled
                            </span>
                          ) : (
                            <>
                              {t.status === 'pending' && (
                                <button onClick={() => patchTask(t, { status: 'in_progress' }, 'Training started')} disabled={busyId === t.id}
                                  className="inline-flex items-center gap-1 rounded-lg bg-cyan-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-cyan-700 disabled:opacity-50">
                                  <PlayCircle className="h-3 w-3" /> Start
                                </button>
                              )}
                              <button onClick={() => { setScoreTask(t); setScore(''); }} disabled={busyId === t.id}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50">
                                Record score
                              </button>
                              {t.status !== 'pending' && (
                                <button onClick={() => patchTask(t, { status: 'completed' }, 'Training completed')} disabled={busyId === t.id}
                                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
                                  <CheckCircle2 className="h-3 w-3" /> Complete
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Learning catalog link */}
          <Link href="/learning" className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 hover:underline">
            <BookOpen className="h-3.5 w-3.5" /> Open Learning catalog — enroll the employee in modules
          </Link>
        </>
      )}

      {/* Attendance / assessment dialog */}
      <Dialog open={!!scoreTask} onOpenChange={o => { if (!o) setScoreTask(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Record attendance / assessment — {scoreTask?.task}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-slate-500">Record the attendance and assessment score as the evidence note (e.g. &quot;Attended full session — assessment 82/100&quot;). The task is submitted for approval.</p>
          <textarea value={score} onChange={e => setScore(e.target.value)} rows={3} placeholder="e.g. Attended day-1 induction — assessment score 85/100"
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-400 focus:outline-none" />
          <DialogFooter>
            <button onClick={() => setScoreTask(null)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
            <button onClick={submitScore} disabled={scoreBusy || !score.trim()}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
              {scoreBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Record &amp; submit
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function OnboardingTrainingPage() {
  return (
    <Suspense fallback={
      <div className="flex min-h-[40vh] items-center justify-center gap-2 text-sm text-slate-400">
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-slate-300 border-t-emerald-500" /> Loading training…
      </div>
    }>
      <TrainingInner />
    </Suspense>
  );
}
