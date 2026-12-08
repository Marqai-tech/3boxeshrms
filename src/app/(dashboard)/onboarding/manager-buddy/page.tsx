'use client';

/**
 * TASK 2-d2 (D) — MANAGER & BUDDY PLAN (BRD 4.9).
 *
 * Employee picker (or ?employeeId=). Two plan sections driven by the shared
 * task engine:
 *   Manager plan  — introduction + project_allocation tasks (welcome/role
 *                   context, team introduction, initial objectives, 1:1
 *                   check-ins) with schedule (create) / complete actions.
 *   Buddy plan    — buddy_setup tasks (first meeting, feedback) with the same
 *                   actions, plus buddy name display and assign-buddy dialog
 *                   (PATCH /api/onboarding/employees/{id} action:'assign-buddy').
 *
 * Manager review submit = complete the selected task with a note
 * (PATCH completed + evidenceNote). Follow-up check-ins quick-add
 * (POST /api/onboarding/follow-ups { employeeId, day: 1|7|15|30 } — idempotent).
 *
 * Scope banner: "Manager scope is limited to reports; buddy sees support
 * tasks only." Server role rules still apply; 403s are surfaced verbatim.
 */
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import toast from 'react-hot-toast';
import {
  ArrowLeft, BellRing, CalendarPlus, CheckCircle2, ClipboardList,
  ExternalLink, HeartHandshake, Loader2, Plus, RefreshCw, UserCheck,
} from 'lucide-react';
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { useAuthStore } from '@/store/authStore';
import {
  EmployeePicker, getAuthHeaders, fmtDate, useOnboardingEmployees,
  type OnboardingEmployee,
} from '@/components/onboarding/employee-picker';

const HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin', 'hrhead'];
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
  mentorEmployeeId?: string | null;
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

function PlanTaskTable({ list, plan, loading, isManagerial, busyId, patchTask, setReviewTask }: {
  list: Task[];
  plan: 'manager' | 'buddy';
  loading: boolean;
  isManagerial: boolean;
  busyId: string | null;
  patchTask: (t: Task, body: Record<string, unknown>, msg: string) => Promise<void>;
  setReviewTask: (t: Task) => void;
}) {
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
      <table className="min-w-full divide-y divide-slate-100 text-sm">
        <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-3 py-3">Task</th>
            <th className="px-3 py-3">Status</th>
            <th className="px-3 py-3">Due</th>
            <th className="px-3 py-3">Note / evidence</th>
            <th className="px-3 py-3 text-right">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {loading ? (
            Array.from({ length: 3 }).map((_, i) => (
              <tr key={`sk-${plan}-${i}`} className="animate-pulse">
                <td className="px-3 py-3"><div className="h-4 w-44 rounded bg-slate-100" /></td>
                <td className="px-3 py-3"><div className="h-4 w-20 rounded bg-slate-100" /></td>
                <td className="px-3 py-3"><div className="h-4 w-16 rounded bg-slate-100" /></td>
                <td className="px-3 py-3"><div className="h-4 w-32 rounded bg-slate-100" /></td>
                <td className="px-3 py-3"><div className="h-4 w-32 rounded bg-slate-100" /></td>
              </tr>
            ))
          ) : !list.length ? (
            <tr>
              <td colSpan={5} className="px-4 py-8 text-center">
                <ClipboardList className="mx-auto mb-2 h-7 w-7 text-slate-300" />
                <p className="text-sm font-medium text-slate-600">No {plan === 'manager' ? 'introduction / project allocation' : 'buddy'} tasks yet</p>
                <p className="mt-1 text-xs text-slate-400">Use Schedule task to add the first one.</p>
              </td>
            </tr>
          ) : list.map(t => {
            const st = statusChip(t.status);
            return (
              <tr key={t.id} className="hover:bg-emerald-50/30">
                <td className="px-3 py-3">
                  <div className="font-semibold text-slate-800">{t.task}</div>
                  <div className="mt-0.5 text-[11px] text-slate-400">{t.category}{t.ownerRole ? ` · owner ${t.ownerRole}` : ''}</div>
                </td>
                <td className="px-3 py-3"><span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${st.cls}`}>{st.label}</span></td>
                <td className="px-3 py-3 text-xs text-slate-600">{fmtDate(t.dueDate)}</td>
                <td className="px-3 py-3 max-w-[200px] truncate text-xs text-slate-500" title={t.evidenceNote || t.notes || ''}>{t.evidenceNote || t.notes || <span className="text-slate-300">—</span>}</td>
                <td className="px-3 py-3">
                  <div className="flex flex-wrap items-center justify-end gap-1">
                    {DONE_SET.includes(t.status) ? (
                      <span className="text-[11px] text-slate-400">Done</span>
                    ) : isManagerial ? (
                      <>
                        {t.status === 'pending' && (
                          <button onClick={() => patchTask(t, { status: 'in_progress' }, 'Task started')} disabled={busyId === t.id}
                            className="inline-flex items-center gap-1 rounded-lg bg-cyan-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-cyan-700 disabled:opacity-50">
                            Start
                          </button>
                        )}
                        <button onClick={() => setReviewTask(t)} disabled={busyId === t.id}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
                          <CheckCircle2 className="h-3 w-3" /> {plan === 'manager' ? 'Review & complete' : 'Complete'}
                        </button>
                      </>
                    ) : (
                      <span className="text-[11px] text-slate-300">No actions</span>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ManagerBuddyInner() {
  const searchParams = useSearchParams();
  const { user } = useAuthStore();
  const isManagerial = HR_ROLES.includes(user?.role || '') || user?.role === 'manager';

  const [employeeId, setEmployeeId] = useState('');
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  /* buddy name from the roster */
  const roster = useOnboardingEmployees();
  const empRow = useMemo(() => roster.list.find(e => e.id === employeeId) || null, [roster.list, employeeId]);

  /* dialogs */
  const [scheduleOpen, setScheduleOpen] = useState<{ plan: 'manager' | 'buddy' } | null>(null);
  const [schedForm, setSchedForm] = useState({ task: '', dueDate: '' });
  const [schedBusy, setSchedBusy] = useState(false);

  const [reviewTask, setReviewTask] = useState<Task | null>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [reviewBusy, setReviewBusy] = useState(false);

  const [buddyOpen, setBuddyOpen] = useState(false);
  const [buddySearch, setBuddySearch] = useState('');
  const [buddyPick, setBuddyPick] = useState('');
  const [buddyBusy, setBuddyBusy] = useState(false);

  const [quickDay, setQuickDay] = useState<number | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      const fromUrl = searchParams.get('employeeId');
      if (fromUrl) setEmployeeId(fromUrl);
    }, 0); // deferred — avoids sync setState in effect
    return () => clearTimeout(t);
  }, [searchParams]);

  /* Roster is needed for the buddy name + assign dialog — load on employee pick */
  useEffect(() => {
    if (employeeId && !roster.loaded && !roster.loading) roster.load();
  }, [employeeId, roster.loaded, roster.loading, roster.load]);

  const load = useCallback(async () => {
    if (!employeeId) { setTasks([]); setLoading(false); return; }
    setRefreshing(true);
    setError(null);
    try {
      const res = await fetch(`/api/onboarding?employeeId=${encodeURIComponent(employeeId)}&limit=200`, { headers: getAuthHeaders() });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load onboarding tasks');
      const all: Task[] = (json.tasks || []) as Task[];
      setTasks(all.filter(t => ['introduction', 'project_allocation', 'buddy_setup', 'follow_up'].includes(t.category)));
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

  const managerTasks = useMemo(() => tasks.filter(t => ['introduction', 'project_allocation'].includes(t.category)), [tasks]);
  const buddyTasks = useMemo(() => tasks.filter(t => t.category === 'buddy_setup'), [tasks]);
  const followUpTasks = useMemo(() => tasks.filter(t => t.category === 'follow_up'), [tasks]);

  /* ── Actions ── */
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

  const submitSchedule = async () => {
    if (!scheduleOpen || !employeeId) return;
    if (!schedForm.task.trim()) { toast.error('Task name is required'); return; }
    try {
      setSchedBusy(true);
      const res = await fetch('/api/onboarding', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          employeeId,
          task: schedForm.task.trim(),
          category: scheduleOpen.plan === 'manager' ? 'introduction' : 'buddy_setup',
          dueDate: schedForm.dueDate || undefined,
          assignedBy: user?.name || 'Manager plan',
          priority: 'medium',
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to schedule task');
      toast.success('Task scheduled');
      setScheduleOpen(null);
      setSchedForm({ task: '', dueDate: '' });
      load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to schedule task');
    } finally {
      setSchedBusy(false);
    }
  };

  const submitReview = async () => {
    if (!reviewTask) return;
    if (!reviewNote.trim()) { toast.error('A review note is required'); return; }
    await patchTask(reviewTask, { status: 'completed', evidenceNote: reviewNote.trim() }, 'Manager review submitted');
    setReviewTask(null);
    setReviewNote('');
  };

  const submitBuddy = async () => {
    if (!employeeId || !buddyPick) { toast.error('Pick an employee to assign as buddy'); return; }
    try {
      setBuddyBusy(true);
      const res = await fetch(`/api/onboarding/employees/${employeeId}`, {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ action: 'assign-buddy', buddyEmployeeId: buddyPick }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to assign buddy');
      toast.success(json.message || 'Buddy assigned');
      setBuddyOpen(false);
      setBuddyPick('');
      roster.load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to assign buddy');
    } finally {
      setBuddyBusy(false);
    }
  };

  const quickAddCheckin = async (day: number) => {
    if (!employeeId) { toast.error('Select an employee first'); return; }
    try {
      setQuickDay(day);
      const res = await fetch('/api/onboarding/follow-ups', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ employeeId, day }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to schedule check-in');
      toast.success(json.message || `Day ${day} check-in scheduled`);
      load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to schedule check-in');
    } finally {
      setQuickDay(null);
    }
  };

  const buddyCandidates = roster.list.filter(e => e.id !== employeeId);
  const filteredBuddy = buddySearch.trim().toLowerCase()
    ? buddyCandidates.filter(e => [e.name, e.employeeId].some(v => String(v || '').toLowerCase().includes(buddySearch.trim().toLowerCase())))
    : buddyCandidates;

  const planStats = (list: Task[]) => {
    const done = list.filter(t => t.status === 'completed').length;
    return `${done}/${list.length} done`;
  };

  const taskTableProps = { loading, isManagerial, busyId, patchTask, setReviewTask };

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
              <h1 className="text-lg font-bold tracking-tight">Manager &amp; Buddy Plan</h1>
              <p className="mt-0.5 text-sm text-emerald-100">Role context, objectives, 1:1 check-ins and buddy support tasks</p>
            </div>
          </div>
          <button onClick={load} disabled={!employeeId} className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-3 py-2 text-xs font-semibold hover:bg-white/25 disabled:opacity-50">
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      {/* Scope banner */}
      <div className="flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3">
        <UserCheck className="mt-0.5 h-4 w-4 flex-shrink-0 text-sky-600" />
        <p className="text-sm font-medium text-sky-800">Manager scope is limited to reports; buddy sees support tasks only.</p>
      </div>

      {/* Employee picker */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Employee</span>
        <EmployeePicker value={employeeId} onPick={(e: OnboardingEmployee | null) => setEmployeeId(e ? e.id : '')} />
        {employeeId && <Link href={`/onboarding/employees/${employeeId}`} className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline"><ExternalLink className="h-3 w-3" /> Profile</Link>}
        {empRow && (
          <span className="text-xs text-slate-500">
            Manager: <span className="font-semibold text-slate-600">{empRow.manager || '—'}</span>
            {' · '}Buddy: <span className="font-semibold text-slate-600">{empRow.buddy || '—'}</span>
          </span>
        )}
        {employeeId && isManagerial && (
          <button onClick={() => setBuddyOpen(true)}
            className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100">
            <UserCheck className="h-3.5 w-3.5" /> Assign buddy
          </button>
        )}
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
          <HeartHandshake className="mx-auto mb-2 h-8 w-8 text-slate-300" />
          <p className="text-sm font-medium text-slate-600">Select an employee</p>
          <p className="mt-1 text-xs text-slate-400">Pick a new hire to manage their manager plan and buddy plan.</p>
        </div>
      ) : (
        <>
          {/* Manager plan */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-800">Manager plan <span className="ml-1 text-xs font-medium text-slate-400">{planStats(managerTasks)} — welcome &amp; role context, team introduction, initial objectives, 1:1 check-ins</span></h2>
            </div>
            {isManagerial && (
              <button onClick={() => setScheduleOpen({ plan: 'manager' })}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100">
                <Plus className="h-3.5 w-3.5" /> Schedule task
              </button>
            )}
          </div>
          <PlanTaskTable list={managerTasks} plan="manager" {...taskTableProps} />

          {/* Buddy plan */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <div>
              <h2 className="text-sm font-bold text-slate-800">Buddy plan <span className="ml-1 text-xs font-medium text-slate-400">{planStats(buddyTasks)} — first meeting, feedback and support tasks</span></h2>
            </div>
            <div className="flex items-center gap-2">
              {isManagerial && (
                <>
                  <button onClick={() => setBuddyOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50">
                    <UserCheck className="h-3.5 w-3.5" /> Assign buddy
                  </button>
                  <button onClick={() => setScheduleOpen({ plan: 'buddy' })}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100">
                    <Plus className="h-3.5 w-3.5" /> Schedule task
                  </button>
                </>
              )}
            </div>
          </div>
          <PlanTaskTable list={buddyTasks} plan="buddy" {...taskTableProps} />

          {/* Follow-up check-ins quick add */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-slate-700">Follow-up check-ins <span className="text-xs font-normal text-slate-400">({followUpTasks.length} scheduled, idempotent)</span></p>
                <p className="mt-0.5 text-xs text-slate-400">Quick-add standard day milestones — existing tasks are returned as-is (no duplicates).</p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {[1, 7, 15, 30].map(day => (
                  <button key={day} onClick={() => quickAddCheckin(day)} disabled={quickDay !== null || !employeeId}
                    className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-sky-700 disabled:opacity-50">
                    {quickDay === day ? <Loader2 className="h-3 w-3 animate-spin" /> : <CalendarPlus className="h-3 w-3" />} Day {day}
                  </button>
                ))}
                <Link href={`/onboarding/follow-ups?employeeId=${employeeId || ''}`} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-50">
                  <BellRing className="h-3 w-3" /> Open follow-ups
                </Link>
              </div>
            </div>
            {followUpTasks.length > 0 && (
              <ul className="mt-3 grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                {followUpTasks.map(t => (
                  <li key={t.id} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs">
                    <span className="truncate font-medium text-slate-700">{t.task}</span>
                    <span className="flex items-center gap-1.5">
                      <span className="text-[10px] text-slate-400">{fmtDate(t.dueDate)}</span>
                      <span className={`inline-block rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${statusChip(t.status).cls}`}>{statusChip(t.status).label}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}

      {/* Schedule task dialog */}
      <Dialog open={!!scheduleOpen} onOpenChange={o => { if (!o) setScheduleOpen(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Schedule {scheduleOpen?.plan === 'manager' ? 'manager plan' : 'buddy plan'} task</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-slate-500">
            {scheduleOpen?.plan === 'manager'
              ? 'e.g. Welcome & role context, Team introduction, Set initial objectives, Schedule 1:1 check-ins'
              : 'e.g. First buddy meeting, Collect feedback, Introduce team rituals'}
          </p>
          <input value={schedForm.task} onChange={e => setSchedForm(f => ({ ...f, task: e.target.value }))} placeholder="Task name"
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-400 focus:outline-none" />
          <div>
            <label className="text-xs font-semibold text-slate-500">Due date</label>
            <input type="date" value={schedForm.dueDate} onChange={e => setSchedForm(f => ({ ...f, dueDate: e.target.value }))}
              className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          </div>
          <DialogFooter>
            <button onClick={() => setScheduleOpen(null)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
            <button onClick={submitSchedule} disabled={schedBusy || !schedForm.task.trim()}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
              {schedBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Schedule
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Manager review / complete with note dialog */}
      <Dialog open={!!reviewTask} onOpenChange={o => { if (!o) setReviewTask(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Submit review — {reviewTask?.task}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-slate-500">Your note is stored on the task as the manager review record, then the task is completed.</p>
          <textarea value={reviewNote} onChange={e => setReviewNote(e.target.value)} rows={3} placeholder="e.g. Objectives agreed for Q3; first 1:1 scheduled for Monday"
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-400 focus:outline-none" />
          <DialogFooter>
            <button onClick={() => setReviewTask(null)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
            <button onClick={submitReview} disabled={reviewBusy || !reviewNote.trim()}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
              {reviewBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Submit review
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Assign buddy dialog */}
      <Dialog open={buddyOpen} onOpenChange={o => { if (!o) setBuddyOpen(false); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Assign buddy</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-slate-500">Pick a buddy for this new hire. Open day-1 buddy tasks stay in sync with the new assignment.</p>
          <input value={buddySearch} onChange={e => setBuddySearch(e.target.value)} placeholder="Search employees…"
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-400 focus:outline-none" />
          <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-200">
            {roster.loading ? (
              <div className="flex items-center justify-center gap-2 py-8 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading employees…</div>
            ) : filteredBuddy.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-400">No employees found</p>
            ) : (
              filteredBuddy.slice(0, 50).map(e => (
                <button key={e.id} onClick={() => setBuddyPick(e.id)}
                  className={`flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-emerald-50 ${buddyPick === e.id ? 'bg-emerald-50 font-semibold text-emerald-800' : 'text-slate-700'}`}>
                  <span>{e.name}</span>
                  <span className="font-mono text-[11px] text-slate-400">{e.employeeId}</span>
                </button>
              ))
            )}
          </div>
          <DialogFooter>
            <button onClick={() => setBuddyOpen(false)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
            <button onClick={submitBuddy} disabled={buddyBusy || !buddyPick}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
              {buddyBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Assign
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function ManagerBuddyPage() {
  return (
    <Suspense fallback={
      <div className="flex min-h-[40vh] items-center justify-center gap-2 text-sm text-slate-400">
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-slate-300 border-t-emerald-500" /> Loading manager &amp; buddy plan…
      </div>
    }>
      <ManagerBuddyInner />
    </Suspense>
  );
}
