'use client';

/**
 * TASK 2-d2 (F) — POLICY ACKNOWLEDGEMENT (BRD 4.11).
 *
 * Employee picker (or ?employeeId=). Compliance-category tasks table
 * (task, status, due, evidence/notes) with actions:
 *   Read          → link to /policies-handbook
 *   Acknowledge   → PATCH completed with evidenceNote
 *                   "Acknowledged policy version <version>" where the version
 *                   comes from the task's kra / trainingModule / notes (BRD:
 *                   acknowledge only the exact version the employee viewed).
 *   Clarification → notes append + task moved back to in_progress (PUT).
 *
 * HR filter: pending / overdue. Banner: "Acknowledge only the exact policy
 * version the employee viewed; re-ack per policy rule." Summary cards:
 * assigned, acknowledged, pending, questions/open.
 */
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import toast from 'react-hot-toast';
import {
  ArrowLeft, BookOpen, CheckCircle2, ExternalLink, Loader2, MessageSquare,
  RefreshCw, ShieldCheck,
} from 'lucide-react';
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { EmployeePicker, getAuthHeaders, fmtDate } from '@/components/onboarding/employee-picker';

const DONE_SET = ['completed', 'waived', 'skipped'];
const OPEN_STATUSES = ['pending', 'in_progress', 'submitted', 'blocked'];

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
  kra?: string | null;
  trainingModule?: string | null;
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

function isOverdue(t: Task): boolean {
  return Boolean(t.dueDate) && new Date(t.dueDate as string).getTime() < Date.now() && !DONE_SET.includes(t.status);
}

/** Extract a policy version hint from kra / trainingModule / notes. */
function versionOf(t: Task): string {
  const text = `${t.kra || ''} ${t.trainingModule || ''} ${t.notes || ''}`;
  const m = text.match(/v\d+(\.\d+)*/i);
  return m ? m[0] : 'version unspecified';
}

type FilterKey = '' | 'pending' | 'overdue';

function PoliciesInner() {
  const searchParams = useSearchParams();
  const [employeeId, setEmployeeId] = useState('');
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterKey>('');

  /* clarification dialog */
  const [clarTask, setClarTask] = useState<Task | null>(null);
  const [clarQuestion, setClarQuestion] = useState('');
  const [clarBusy, setClarBusy] = useState(false);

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
      /* compliance tasks: the category filter + a client-side name guard */
      const res = await fetch(`/api/onboarding?employeeId=${encodeURIComponent(employeeId)}&category=compliance&limit=200`, { headers: getAuthHeaders() });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load policy tasks');
      const all: Task[] = (json.tasks || []) as Task[];
      setTasks(all.filter(t => t.category === 'compliance'));
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to load policy tasks';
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
    const assigned = tasks.length;
    const acknowledged = tasks.filter(t => t.status === 'completed').length;
    const pending = tasks.filter(t => OPEN_STATUSES.includes(t.status) && !isOverdue(t)).length;
    const open = tasks.filter(t => /question|clarif/i.test(`${t.notes || ''} ${t.evidenceNote || ''}`) || t.status === 'blocked').length;
    return { assigned, acknowledged, pending, open };
  }, [tasks]);

  const filtered = useMemo(() => {
    if (filter === 'pending') return tasks.filter(t => OPEN_STATUSES.includes(t.status));
    if (filter === 'overdue') return tasks.filter(isOverdue);
    return tasks;
  }, [tasks, filter]);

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

  const acknowledge = (t: Task) => {
    patchTask(t, { status: 'completed', evidenceNote: `Acknowledged policy ${versionOf(t)}` }, 'Policy acknowledged — version recorded');
  };

  const submitClarification = async () => {
    if (!clarTask) return;
    if (!clarQuestion.trim()) { toast.error('Write the clarification question — it is appended to the task notes'); return; }
    try {
      setClarBusy(true);
      const appended = `${clarTask.notes ? `${clarTask.notes} | ` : ''}[${new Date().toISOString().slice(0, 10)}] Question raised: ${clarQuestion.trim()}`;
      const res = await fetch(`/api/onboarding/${clarTask.id}`, {
        method: 'PUT',
        headers: getAuthHeaders(),
        body: JSON.stringify({ notes: appended, status: 'in_progress' }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to record clarification');
      toast.success('Clarification recorded — task moved back to in progress');
      setClarTask(null);
      setClarQuestion('');
      load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to record clarification');
    } finally {
      setClarBusy(false);
    }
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
              <h1 className="text-lg font-bold tracking-tight">Policy Acknowledgement</h1>
              <p className="mt-0.5 text-sm text-emerald-100">Track compliance reads, questions and per-version acknowledgements</p>
            </div>
          </div>
          <Link href="/policies-handbook" className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-3 py-2 text-xs font-semibold hover:bg-white/25">
            <BookOpen className="h-3.5 w-3.5" /> Open policies handbook
          </Link>
        </div>
      </div>

      {/* Version banner */}
      <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
        <ShieldCheck className="mt-0.5 h-4 w-4 flex-shrink-0 text-amber-600" />
        <p className="text-sm font-medium text-amber-800">
          Acknowledge only the exact policy version the employee viewed; re-acknowledge per policy rule when a new version is published.
        </p>
      </div>

      {/* Employee picker + HR filters */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Employee</span>
        <EmployeePicker value={employeeId} onPick={e => setEmployeeId(e ? e.id : '')} />
        {employeeId && <Link href={`/onboarding/employees/${employeeId}?tab=policies`} className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline"><ExternalLink className="h-3 w-3" /> Profile</Link>}
        <div className="ml-auto flex items-center gap-1.5">
          <button onClick={() => setFilter('')} className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold ${filter === '' ? 'bg-emerald-600 text-white' : 'border border-slate-200 text-slate-600 hover:bg-slate-50'}`}>All</button>
          <button onClick={() => setFilter('pending')} className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold ${filter === 'pending' ? 'bg-emerald-600 text-white' : 'border border-slate-200 text-slate-600 hover:bg-slate-50'}`}>Pending</button>
          <button onClick={() => setFilter('overdue')} className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold ${filter === 'overdue' ? 'bg-rose-600 text-white' : 'border border-rose-200 text-rose-600 hover:bg-rose-50'}`}>Overdue</button>
          <button onClick={load} disabled={!employeeId} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50">
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} /> Refresh
          </button>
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
          <ShieldCheck className="mx-auto mb-2 h-8 w-8 text-slate-300" />
          <p className="text-sm font-medium text-slate-600">Select an employee</p>
          <p className="mt-1 text-xs text-slate-400">Pick a new hire to track their policy acknowledgements.</p>
        </div>
      ) : (
        <>
          {/* Summary cards */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              { label: 'Assigned', value: summary.assigned, cls: 'text-slate-700', icon: ShieldCheck },
              { label: 'Acknowledged', value: summary.acknowledged, cls: 'text-emerald-700', icon: CheckCircle2 },
              { label: 'Pending', value: summary.pending, cls: 'text-amber-700', icon: RefreshCw },
              { label: 'Questions / open', value: summary.open, cls: 'text-sky-700', icon: MessageSquare },
            ].map(c => (
              <div key={c.label} className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-medium text-slate-500">{c.label}</p>
                  <c.icon className={`h-4 w-4 ${c.cls}`} />
                </div>
                <p className={`mt-1 text-2xl font-bold ${c.cls}`}>{c.value}</p>
              </div>
            ))}
          </div>

          {/* Compliance tasks table */}
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
            <table className="min-w-full divide-y divide-slate-100 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-3">Policy task</th>
                  <th className="px-3 py-3">Version</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3">Due</th>
                  <th className="px-3 py-3">Evidence / notes</th>
                  <th className="px-3 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  Array.from({ length: 4 }).map((_, i) => (
                    <tr key={`sk-${i}`} className="animate-pulse">
                      <td className="px-3 py-3"><div className="h-4 w-44 rounded bg-slate-100" /></td>
                      <td className="px-3 py-3"><div className="h-4 w-14 rounded bg-slate-100" /></td>
                      <td className="px-3 py-3"><div className="h-4 w-20 rounded bg-slate-100" /></td>
                      <td className="px-3 py-3"><div className="h-4 w-16 rounded bg-slate-100" /></td>
                      <td className="px-3 py-3"><div className="h-4 w-32 rounded bg-slate-100" /></td>
                      <td className="px-3 py-3"><div className="h-4 w-40 rounded bg-slate-100" /></td>
                    </tr>
                  ))
                ) : error && !tasks.length ? (
                  <tr><td colSpan={6} className="px-4 py-10 text-center text-sm text-slate-400">Could not load policy tasks — retry above.</td></tr>
                ) : !tasks.length ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center">
                      <ShieldCheck className="mx-auto mb-2 h-8 w-8 text-slate-300" />
                      <p className="text-sm font-medium text-slate-600">No compliance tasks</p>
                      <p className="mt-1 text-xs text-slate-400">Policy acknowledgement tasks appear once an onboarding template with compliance items is applied.</p>
                    </td>
                  </tr>
                ) : !filtered.length ? (
                  <tr><td colSpan={6} className="px-4 py-10 text-center text-sm text-slate-400">No tasks match the current filter.</td></tr>
                ) : filtered.map(t => {
                  const st = statusChip(t.status);
                  const overdue = isOverdue(t);
                  return (
                    <tr key={t.id} className="hover:bg-emerald-50/30">
                      <td className="px-3 py-3">
                        <div className="font-semibold text-slate-800">{t.task}</div>
                        {t.notes && <div className="mt-0.5 max-w-[240px] truncate text-xs text-slate-400" title={t.notes}>{t.notes}</div>}
                      </td>
                      <td className="px-3 py-3 font-mono text-xs text-slate-600">{versionOf(t)}</td>
                      <td className="px-3 py-3">
                        <span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${st.cls}`}>{st.label}</span>
                        {overdue && <span className="ml-1 rounded-full bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 ring-1 ring-rose-200">Overdue</span>}
                      </td>
                      <td className="px-3 py-3 text-xs text-slate-600">{fmtDate(t.dueDate)}</td>
                      <td className="px-3 py-3 max-w-[200px] truncate text-xs text-slate-500" title={t.evidenceNote || t.notes || ''}>{t.evidenceNote || t.notes || <span className="text-slate-300">—</span>}</td>
                      <td className="px-3 py-3">
                        <div className="flex flex-wrap items-center justify-end gap-1">
                          <Link href="/policies-handbook" title="Read the policy in the handbook"
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50">
                            <BookOpen className="h-3 w-3" /> Read
                          </Link>
                          {!DONE_SET.includes(t.status) && (
                            <>
                              <button onClick={() => acknowledge(t)} disabled={busyId === t.id}
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
                                <CheckCircle2 className="h-3 w-3" /> Acknowledge
                              </button>
                              {t.status !== 'in_progress' && (
                                <button onClick={() => { setClarTask(t); setClarQuestion(''); }} disabled={busyId === t.id}
                                  className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2 py-1 text-[11px] font-semibold text-sky-700 hover:bg-sky-100 disabled:opacity-50">
                                  <MessageSquare className="h-3 w-3" /> Clarification
                                </button>
                              )}
                            </>
                          )}
                          {DONE_SET.includes(t.status) && <span className="text-[11px] text-slate-400">Acknowledged</span>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* Clarification dialog */}
      <Dialog open={!!clarTask} onOpenChange={o => { if (!o) setClarTask(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Record clarification question — {clarTask?.task}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-slate-500">
            The question is appended to the task notes (attributed and dated) and the task moves back to <span className="font-semibold">in_progress</span> so HR can answer before acknowledgement.
          </p>
          <textarea value={clarQuestion} onChange={e => setClarQuestion(e.target.value)} rows={3} placeholder="e.g. Does the hybrid policy apply during the notice period?"
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-400 focus:outline-none" />
          <DialogFooter>
            <button onClick={() => setClarTask(null)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
            <button onClick={submitClarification} disabled={clarBusy || !clarQuestion.trim()}
              className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-5 py-2 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-50">
              {clarBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <MessageSquare className="h-4 w-4" />} Record &amp; reopen
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function OnboardingPoliciesPage() {
  return (
    <Suspense fallback={
      <div className="flex min-h-[40vh] items-center justify-center gap-2 text-sm text-slate-400">
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-slate-300 border-t-emerald-500" /> Loading policy acknowledgements…
      </div>
    }>
      <PoliciesInner />
    </Suspense>
  );
}
