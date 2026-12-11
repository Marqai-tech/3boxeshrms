'use client';

/**
 * TASK 4-e (2) — POLICY ACKNOWLEDGEMENT (BRD §8.9).
 *
 * Two view modes:
 *   MODE A (default for HR) — "All Employees" monitoring table via
 *     GET /api/onboarding/policy-assignments?scope=all: employee (name+code),
 *     policy task, assigned due date, status chip (Acknowledged / Pending /
 *     Overdue / Blocked), acknowledged-at and a "Mark Acknowledged" action
 *     (confirm dialog → PATCH { taskId, action:'acknowledge' } as
 *     admin_marked). Search + status filter, max-h-96 scroll.
 *
 *   MODE B (EmployeePicker) — per-employee view via
 *     GET /api/onboarding/policy-assignments?employeeId=: policies catalog +
 *     compliance tasks + PolicyAcknowledgment records.
 *       Assign Policy (HR)  → dialog: policy (title — version) + optional due
 *                             date → POST { employeeId, policyId, dueDate }.
 *       Acknowledge         → PATCH { taskId, action:'acknowledge' }
 *                             (owner employee self_service / HR admin_marked).
 *       Request Clarification → dialog question → PATCH { taskId,
 *                             action:'clarify', comments } (task → in_progress).
 *       Acknowledgment records: policy version, accepted/rejected chip,
 *       method, date, comments.
 *
 * Version banner: acknowledgements are recorded against the EXACT policy
 * version; re-acknowledge per policy rule when a new version is published.
 * ?employeeId= preselects the employee view; ?status= preselects the
 * monitoring filter.
 */
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import toast from 'react-hot-toast';
import {
  FiArrowLeft, FiBookOpen, FiCheckCircle, FiExternalLink,
  FiLoader, FiMessageSquare, FiPlus, FiRefreshCw, FiSearch, FiShield, FiUsers, FiX,
} from 'react-icons/fi';
import { EmployeePicker, getAuthHeaders, fmtDate } from '@/components/onboarding/employee-picker';
import { useAuthStore } from '@/store/authStore';

const HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin', 'hrhead'];
const DONE_SET = ['completed', 'waived', 'skipped'];

type MonFilter = '' | 'acknowledged' | 'pending' | 'overdue' | 'blocked';

interface PolicyDto { id: string; title: string; version?: string | null; effectiveDate?: string | null; }

interface AssignmentRow {
  id: string;
  task: string;
  status: string;
  dueDate: string | null;
  policyId: string | null;
  employeeId: string | null;
  employeeName: string | null;
  employeeCode: string | null;
  acknowledged: boolean;
  acknowledgedAt: string | null;
  overdue: boolean;
}

interface AckRecord {
  id: string;
  policyId: string;
  policyVersion: string;
  action: string;
  method?: string | null;
  acknowledgedAt?: string | null;
  comments?: string | null;
}

interface PolicyTask {
  id: string;
  employeeId: string;
  task: string;
  category: string;
  status: string;
  dueDate: string | null;
  notes?: string | null;
  trainingModule?: string | null;
  kra?: string | null;
  completedDate?: string | null;
  evidenceNote?: string | null;
}

function taskStatusChip(status: string) {
  const map: Record<string, { label: string; cls: string }> = {
    pending: { label: 'Pending', cls: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200' },
    in_progress: { label: 'In Progress', cls: 'bg-cyan-50 text-cyan-700 ring-1 ring-cyan-200' },
    submitted: { label: 'Submitted', cls: 'bg-violet-50 text-violet-700 ring-1 ring-violet-200' },
    completed: { label: 'Acknowledged', cls: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' },
    blocked: { label: 'Blocked', cls: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200' },
    waived: { label: 'Waived', cls: 'bg-slate-100 text-slate-500 ring-1 ring-slate-200' },
    skipped: { label: 'Skipped', cls: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200' },
  };
  return map[status] || { label: status, cls: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200' };
}

/** Monitoring chip: Acknowledged green → Blocked slate → Overdue rose → Pending amber. */
function monitorChip(a: AssignmentRow) {
  if (a.acknowledged || a.status === 'completed') return { label: 'Acknowledged', cls: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' };
  if (a.status === 'blocked') return { label: 'Blocked', cls: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200' };
  if (a.status === 'waived') return { label: 'Waived', cls: 'bg-slate-100 text-slate-500 ring-1 ring-slate-200' };
  if (a.overdue) return { label: 'Overdue', cls: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200' };
  return { label: 'Pending', cls: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200' };
}

function isOverdueTask(t: PolicyTask): boolean {
  return Boolean(t.dueDate) && new Date(t.dueDate as string).getTime() < Date.now() && !DONE_SET.includes(t.status);
}

/** Policy version: the task's trainingModule when present, else a vN.N hint in notes/kra. */
function versionOf(t: PolicyTask): string {
  if (t.trainingModule) return t.trainingModule;
  const text = `${t.kra || ''} ${t.notes || ''}`;
  const m = text.match(/v\d+(\.\d+)*/i);
  return m ? m[0] : 'version unspecified';
}

/* ── Hand-rolled dialog shell (house style — no UI-kit dependency) ── */
function DialogShell({ title, onClose, children, footer, width = 'max-w-lg' }: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  footer: React.ReactNode;
  width?: string;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true" onMouseDown={onClose}>
      <div className={`w-full ${width} overflow-hidden rounded-xl bg-white shadow-2xl`} onMouseDown={e => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-2.5">
          <h2 className="text-sm font-bold text-slate-800">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close dialog"
            className="flex h-11 w-11 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600">
            <FiX className="h-4 w-4" />
          </button>
        </div>
        <div className="space-y-3 px-5 py-4 text-sm text-slate-600">{children}</div>
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 bg-slate-50 px-5 py-3">{footer}</div>
      </div>
    </div>
  );
}

function PoliciesInner() {
  const searchParams = useSearchParams();
  const { user } = useAuthStore();
  const isHr = HR_ROLES.includes(user?.role || '');
  const initialEmployeeId = searchParams.get('employeeId') || '';
  const initialStatus = searchParams.get('status') as MonFilter | null;

  const [employeeId, setEmployeeId] = useState(initialEmployeeId);

  /* MODE A — HR monitoring (scope=all) */
  const [assignments, setAssignments] = useState<AssignmentRow[]>([]);
  const [allSummary, setAllSummary] = useState<{ total: number; acknowledged: number; pending: number; overdue: number } | null>(null);
  const [allLoading, setAllLoading] = useState(true);
  const [allError, setAllError] = useState<string | null>(null);
  const [monSearch, setMonSearch] = useState('');
  const [monFilter, setMonFilter] = useState<MonFilter>(initialStatus && ['acknowledged', 'pending', 'overdue', 'blocked'].includes(initialStatus) ? initialStatus : '');

  /* MODE B — per-employee */
  const [policies, setPolicies] = useState<PolicyDto[]>([]);
  const [tasks, setTasks] = useState<PolicyTask[]>([]);
  const [acks, setAcks] = useState<AckRecord[]>([]);
  const [empSummary, setEmpSummary] = useState<{ assigned: number; acknowledged: number; pending: number } | null>(null);
  const [empLoading, setEmpLoading] = useState(Boolean(initialEmployeeId));
  const [empError, setEmpError] = useState<string | null>(null);

  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  /* assign policy dialog (MODE B) */
  const [assignOpen, setAssignOpen] = useState(false);
  const [assignPolicyId, setAssignPolicyId] = useState('');
  const [assignDue, setAssignDue] = useState('');
  const [assignBusy, setAssignBusy] = useState(false);

  /* clarification dialog (MODE B) */
  const [clarTask, setClarTask] = useState<PolicyTask | null>(null);
  const [clarQuestion, setClarQuestion] = useState('');
  const [clarBusy, setClarBusy] = useState(false);

  /* mark acknowledged confirm (MODE A) */
  const [ackRow, setAckRow] = useState<AssignmentRow | null>(null);
  const [ackBusy, setAckBusy] = useState(false);

  /* ── MODE A loader ── */
  const loadAll = useCallback(async () => {
    setAllLoading(true);
    setAllError(null);
    try {
      const res = await fetch('/api/onboarding/policy-assignments?scope=all', { headers: getAuthHeaders() });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load policy assignments');
      setAssignments((json.assignments || []) as AssignmentRow[]);
      setAllSummary(json.summary || { total: (json.assignments || []).length, acknowledged: 0, pending: 0, overdue: 0 });
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to load policy assignments';
      setAllError(msg);
      toast.error(msg);
    } finally {
      setAllLoading(false);
    }
  }, []);

  /* ── MODE B loader ── */
  const loadEmp = useCallback(async () => {
    if (!employeeId) { setTasks([]); setAcks([]); setPolicies([]); setEmpSummary(null); setEmpLoading(false); return; }
    setEmpLoading(true);
    setEmpError(null);
    try {
      const res = await fetch(`/api/onboarding/policy-assignments?employeeId=${encodeURIComponent(employeeId)}`, { headers: getAuthHeaders() });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load policy acknowledgements');
      setPolicies((json.policies || []) as PolicyDto[]);
      setTasks(((json.tasks || []) as PolicyTask[]).filter(t => t.category === 'compliance'));
      setAcks((json.acknowledgments || []) as AckRecord[]);
      setEmpSummary(json.summary || null);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to load policy acknowledgements';
      setEmpError(msg);
      toast.error(msg);
    } finally {
      setEmpLoading(false);
    }
  }, [employeeId]);

  useEffect(() => {
    const t = setTimeout(() => {
      if (employeeId) { void loadEmp(); } else if (isHr) { void loadAll(); }
    }, 0); // deferred — avoids sync setState in effect
    return () => clearTimeout(t);
  }, [employeeId, isHr, loadAll, loadEmp]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      if (employeeId) await loadEmp();
      else if (isHr) await loadAll();
    } finally {
      setRefreshing(false);
    }
  }, [employeeId, isHr, loadAll, loadEmp]);

  /* ── Unified stat row ── */
  const empOverdue = useMemo(() => tasks.filter(isOverdueTask).length, [tasks]);
  const stats = employeeId
    ? {
        assigned: empSummary?.assigned ?? tasks.length,
        acknowledged: empSummary?.acknowledged ?? tasks.filter(t => t.status === 'completed').length,
        pending: empSummary?.pending ?? tasks.filter(t => !DONE_SET.includes(t.status)).length,
        overdue: empOverdue,
      }
    : {
        assigned: allSummary?.total ?? assignments.length,
        acknowledged: allSummary?.acknowledged ?? 0,
        pending: allSummary?.pending ?? 0,
        overdue: allSummary?.overdue ?? 0,
      };
  const dataLoading = employeeId ? empLoading : isHr && allLoading;

  /* ── MODE A filtering ── */
  const monFiltered = useMemo(() => {
    let out = assignments;
    if (monFilter === 'acknowledged') out = out.filter(a => a.acknowledged || a.status === 'completed');
    else if (monFilter === 'blocked') out = out.filter(a => a.status === 'blocked');
    else if (monFilter === 'overdue') out = out.filter(a => a.overdue && !a.acknowledged && a.status !== 'completed' && a.status !== 'blocked');
    else if (monFilter === 'pending') out = out.filter(a => !a.acknowledged && a.status !== 'completed' && a.status !== 'waived' && a.status !== 'blocked' && !a.overdue);
    const s = monSearch.trim().toLowerCase();
    if (s) out = out.filter(a => [a.employeeName, a.employeeCode, a.task].some(v => String(v || '').toLowerCase().includes(s)));
    return out;
  }, [assignments, monFilter, monSearch]);

  /* ── Actions ── */
  const patchPolicyTask = async (taskId: string, body: Record<string, unknown>, okMsg: string, reload: () => void) => {
    try {
      setBusyId(taskId);
      const res = await fetch('/api/onboarding/policy-assignments', {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ taskId, ...body }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Action failed');
      toast.success(okMsg);
      reload();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Action failed');
    } finally {
      setBusyId(null);
    }
  };

  const submitAckMonitor = async () => {
    if (!ackRow) return;
    try {
      setAckBusy(true);
      const res = await fetch('/api/onboarding/policy-assignments', {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ taskId: ackRow.id, action: 'acknowledge' }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to mark acknowledged');
      toast.success(`Acknowledged for ${ackRow.employeeName || 'employee'} — recorded as admin_marked`);
      setAckRow(null);
      loadAll();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to mark acknowledged');
    } finally {
      setAckBusy(false);
    }
  };

  const submitAssignPolicy = async () => {
    if (!employeeId) return;
    if (!assignPolicyId) { toast.error('Select a policy to assign'); return; }
    try {
      setAssignBusy(true);
      const res = await fetch('/api/onboarding/policy-assignments', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ employeeId, policyId: assignPolicyId, dueDate: assignDue || undefined }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to assign policy');
      if (json.alreadyAssigned) toast.success('Policy already assigned — an open acknowledgement task exists');
      else toast.success('Policy assigned — acknowledgement task created');
      setAssignOpen(false);
      setAssignPolicyId('');
      setAssignDue('');
      loadEmp();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to assign policy');
    } finally {
      setAssignBusy(false);
    }
  };

  const submitClarification = async () => {
    if (!clarTask) return;
    if (!clarQuestion.trim()) { toast.error('Write the clarification question — it is recorded on the task'); return; }
    try {
      setClarBusy(true);
      const res = await fetch('/api/onboarding/policy-assignments', {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ taskId: clarTask.id, action: 'clarify', comments: clarQuestion.trim() }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to record clarification');
      toast.success('Clarification recorded — task moved back to in progress');
      setClarTask(null);
      setClarQuestion('');
      loadEmp();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to record clarification');
    } finally {
      setClarBusy(false);
    }
  };

  return (
    <div className="w-full min-w-0 max-w-full space-y-5 overflow-x-hidden bg-[#f4f7fb] p-4 text-[#102a43] md:p-7">
      {/* Header banner */}
      <div className="rounded-xl border border-slate-200 bg-transparent px-0 py-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link href="/onboarding" className="hidden items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50">
              <FiArrowLeft className="h-3.5 w-3.5" /> Dashboard
            </Link>
            <div>
              <h1 className="text-2xl font-bold tracking-tight md:text-3xl">Policy Acknowledgement</h1>
              <p className="mt-1 text-sm text-slate-500">Make sure every new hire reads and confirms the policies they need.</p>
            </div>
          </div>
          <Link href="/policies-handbook" className="hidden items-center gap-1.5 rounded-lg bg-white px-3 py-2.5 text-xs font-semibold text-emerald-700">
            <FiBookOpen className="h-3.5 w-3.5" /> Open policies handbook
          </Link>
        </div>
      </div>

      {/* Version banner */}
      <div className="hidden flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
        <FiShield className="mt-0.5 h-4 w-4 flex-shrink-0 text-amber-600" />
        <p className="text-sm font-medium text-amber-800">
          Acknowledgements are recorded against the exact policy version the employee viewed; re-acknowledge per policy rule when a new version is published.
        </p>
      </div>

      {/* Toolbar — picker (MODE B) or monitoring controls (MODE A) */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white px-6 py-4 shadow-sm">
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">View</span>
        <EmployeePicker value={employeeId} onPick={e => setEmployeeId(e ? e.id : '')} />
        {employeeId && <Link href={`/onboarding/employees/${employeeId}?tab=policies`} className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline"><FiExternalLink className="h-3 w-3" /> Profile</Link>}
        <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-bold ring-1 ${employeeId ? 'bg-sky-50 text-sky-700 ring-sky-200' : 'bg-emerald-50 text-emerald-700 ring-emerald-200'}`}>
          {employeeId ? 'EMPLOYEE VIEW' : 'HR MONITORING — ALL EMPLOYEES'}
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {!employeeId && (
            <>
              <div className="relative">
                <FiSearch className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input value={monSearch} onChange={e => setMonSearch(e.target.value)} placeholder="Search employee or policy"
                  className="w-56 rounded-lg border border-slate-200 py-2.5 pl-8 pr-3 text-sm focus:border-emerald-400 focus:outline-none" />
              </div>
              <Link href="/onboarding/policies?monitor=1" className="inline-flex min-h-[36px] items-center rounded-lg bg-emerald-50 px-4 text-xs font-semibold text-emerald-700">Acknowledgement monitor →</Link>
            </>
          )}
          {employeeId && isHr && (
            <button type="button" onClick={() => { setAssignOpen(true); setAssignPolicyId(''); setAssignDue(''); }}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700">
              <FiPlus className="h-3.5 w-3.5" /> Assign Policy
            </button>
          )}
          <button type="button" onClick={() => void refresh()}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50">
            <FiRefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      {/* Error banner */}
      {(employeeId ? empError : allError) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3">
          <span className="text-sm font-medium text-rose-700">{employeeId ? empError : allError}</span>
          <button type="button" onClick={() => void refresh()} className="rounded-lg bg-rose-600 px-3 py-2.5 text-xs font-semibold text-white hover:bg-rose-700">Retry</button>
        </div>
      )}

      {/* StatCards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {[
          { label: 'Acknowledged', value: dataLoading ? '—' : `${stats.acknowledged} / ${stats.assigned}`, color: 'text-emerald-700' },
          { label: 'Pending review', value: dataLoading ? '—' : stats.pending, color: 'text-amber-600' },
          { label: 'Policies assigned', value: dataLoading ? '—' : stats.assigned, color: 'text-blue-600' },
        ].map(c => <div key={c.label} className="rounded-xl border border-slate-200 bg-white px-7 py-5"><p className="text-sm text-slate-500">{c.label}</p><p className={`mt-2 text-3xl font-bold ${c.color}`}>{c.value}</p></div>)}
      </div>

      {!employeeId && !isHr ? (
        /* Non-HR without an employee selected — monitoring is HR/Admin only */
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-14 text-center shadow-sm">
          <FiUsers className="mx-auto mb-2 h-8 w-8 text-slate-300" />
          <p className="text-sm font-medium text-slate-600">HR monitoring is HR/Admin only</p>
          <p className="mt-1 text-xs text-slate-400">Pick an employee above to view their policy acknowledgements.</p>
        </div>
      ) : !employeeId ? (
        /* ───────────────── MODE A — HR monitoring table ───────────────── */
        <div className="grid gap-5 xl:grid-cols-[1.65fr_1fr]">
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-xl font-bold text-slate-800">Employee acknowledgement</h2>
          <p className="mb-5 mt-1 text-sm text-slate-500">Review policy progress by employee</p>
        <div className="overflow-x-auto">
          <div className="max-h-96 overflow-y-auto">
            <table className="min-w-full divide-y divide-slate-100 text-sm">
              <thead className="sticky top-0 z-10 bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-3">Employee</th>
                  <th className="px-3 py-3">Policy</th>
                  <th className="px-3 py-3">Assigned</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3">Acknowledged At</th>
                  <th className="px-3 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {allLoading ? (
                  Array.from({ length: 5 }).map((_, i) => (
                    <tr key={`sk-${i}`} className="animate-pulse">
                      <td className="px-3 py-3"><div className="h-4 w-36 rounded bg-slate-100" /></td>
                      <td className="px-3 py-3"><div className="h-4 w-52 rounded bg-slate-100" /></td>
                      <td className="px-3 py-3"><div className="h-4 w-16 rounded bg-slate-100" /></td>
                      <td className="px-3 py-3"><div className="h-4 w-20 rounded bg-slate-100" /></td>
                      <td className="px-3 py-3"><div className="h-4 w-20 rounded bg-slate-100" /></td>
                      <td className="px-3 py-3"><div className="h-4 w-28 rounded bg-slate-100" /></td>
                    </tr>
                  ))
                ) : allError && !assignments.length ? (
                  <tr><td colSpan={6} className="px-4 py-10 text-center text-sm text-slate-400">Could not load policy assignments — retry above.</td></tr>
                ) : !monFiltered.length ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center">
                      <FiShield className="mx-auto mb-2 h-8 w-8 text-slate-300" />
                      <p className="text-sm font-medium text-slate-600">No policy assignments match</p>
                      <p className="mt-1 text-xs text-slate-400">Compliance tasks appear here once a template with policy acknowledgements is applied or a policy is assigned from an employee view.</p>
                    </td>
                  </tr>
                ) : monFiltered.map(a => {
                  const st = monitorChip(a);
                  const actionable = !a.acknowledged && a.status !== 'completed' && a.status !== 'waived';
                  return (
                    <tr key={a.id} className="hover:bg-emerald-50/30">
                      <td className="px-3 py-3">
                        {a.employeeId ? (
                          <Link href={`/onboarding/employees/${a.employeeId}`} className="font-semibold text-slate-800 hover:text-emerald-700 hover:underline">{a.employeeName || '—'}</Link>
                        ) : (
                          <span className="font-semibold text-slate-800">{a.employeeName || '—'}</span>
                        )}
                        <div className="font-mono text-[11px] text-slate-400">{a.employeeCode || '—'}</div>
                      </td>
                      <td className="px-3 py-3">
                        <div className="max-w-[280px] truncate font-medium text-slate-700" title={a.task}>{a.task}</div>
                      </td>
                      <td className="px-3 py-3 text-xs text-slate-600">{fmtDate(a.dueDate)}</td>
                      <td className="px-3 py-3">
                        <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-semibold ${st.cls}`}>{st.label}</span>
                      </td>
                      <td className="px-3 py-3 text-xs text-slate-600">{a.acknowledgedAt ? fmtDate(a.acknowledgedAt) : <span className="text-slate-300">—</span>}</td>
                      <td className="px-3 py-3 text-right">
                        {actionable ? (
                          <button type="button" onClick={() => setAckRow(a)} disabled={busyId === a.id}
                            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2.5 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
                            <FiCheckCircle className="h-3.5 w-3.5" /> Mark Acknowledged
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-400">Acknowledged</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
        </section>
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-xl font-bold text-slate-800">Pending policies</h2>
          <p className="mt-1 text-sm text-slate-500">Follow up before the due date</p>
          <div className="mt-6 space-y-5">
            {[...new Set(monFiltered.filter(a => !a.acknowledged && a.status !== 'completed').map(a => a.task))].slice(0, 4).map(title => {
              const rows = monFiltered.filter(a => a.task === title && !a.acknowledged && a.status !== 'completed');
              const due = rows.map(a => a.dueDate).filter(Boolean).sort()[0];
              return <div key={title} className="border-b border-slate-200 pb-4"><p className="text-sm font-semibold text-slate-800">{title}</p><p className="mt-1 text-sm text-amber-600">{rows.length} {rows.length === 1 ? 'employee' : 'employees'} pending{due ? ` · Due ${fmtDate(due)}` : ''}</p></div>;
            })}
            <button type="button" onClick={() => setMonFilter('pending')} className="text-sm font-semibold text-blue-600">View all pending →</button>
          </div>
        </section>
        </div>
      ) : (
        /* ───────────────── MODE B — per-employee view ───────────────── */
        <>
          {/* Assignments table (compliance tasks) */}
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="max-h-96 overflow-y-auto">
              <table className="min-w-full divide-y divide-slate-100 text-sm">
                <thead className="sticky top-0 z-10 bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-3 py-3">Policy</th>
                    <th className="px-3 py-3">Version</th>
                    <th className="px-3 py-3">Due</th>
                    <th className="px-3 py-3">Status</th>
                    <th className="px-3 py-3">Acknowledged</th>
                    <th className="px-3 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {empLoading ? (
                    Array.from({ length: 4 }).map((_, i) => (
                      <tr key={`sk-${i}`} className="animate-pulse">
                        <td className="px-3 py-3"><div className="h-4 w-52 rounded bg-slate-100" /></td>
                        <td className="px-3 py-3"><div className="h-4 w-14 rounded bg-slate-100" /></td>
                        <td className="px-3 py-3"><div className="h-4 w-16 rounded bg-slate-100" /></td>
                        <td className="px-3 py-3"><div className="h-4 w-20 rounded bg-slate-100" /></td>
                        <td className="px-3 py-3"><div className="h-4 w-20 rounded bg-slate-100" /></td>
                        <td className="px-3 py-3"><div className="h-4 w-40 rounded bg-slate-100" /></td>
                      </tr>
                    ))
                  ) : empError && !tasks.length ? (
                    <tr><td colSpan={6} className="px-4 py-10 text-center text-sm text-slate-400">Could not load policy acknowledgements — retry above.</td></tr>
                  ) : !tasks.length ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center">
                        <FiShield className="mx-auto mb-2 h-8 w-8 text-slate-300" />
                        <p className="text-sm font-medium text-slate-600">No policies assigned</p>
                        <p className="mt-1 text-xs text-slate-400">Use “Assign Policy” to create an acknowledgement task for a mandatory policy.</p>
                      </td>
                    </tr>
                  ) : tasks.map(t => {
                    const st = taskStatusChip(t.status);
                    const overdue = isOverdueTask(t);
                    const done = DONE_SET.includes(t.status);
                    return (
                      <tr key={t.id} className="hover:bg-emerald-50/30">
                        <td className="px-3 py-3">
                          <div className="max-w-[280px] truncate font-semibold text-slate-800" title={t.task}>{t.task}</div>
                          {t.notes && <div className="mt-0.5 max-w-[240px] truncate text-xs text-slate-400" title={t.notes}>{t.notes}</div>}
                        </td>
                        <td className="px-3 py-3 font-mono text-xs text-slate-600">{versionOf(t)}</td>
                        <td className="px-3 py-3 text-xs text-slate-600">{fmtDate(t.dueDate)}</td>
                        <td className="px-3 py-3">
                          <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-semibold ${st.cls}`}>{st.label}</span>
                          {overdue && <span className="ml-1 rounded-full bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 ring-1 ring-rose-200">Overdue</span>}
                        </td>
                        <td className="px-3 py-3 text-xs text-slate-600">{t.completedDate ? fmtDate(t.completedDate) : <span className="text-slate-300">—</span>}</td>
                        <td className="px-3 py-3">
                          <div className="flex flex-wrap items-center justify-end gap-1">
                            <Link href="/policies-handbook" title="Read the policy in the handbook"
                              className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-2.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-50">
                              <FiBookOpen className="h-3 w-3" /> Read
                            </Link>
                            {!done ? (
                              <>
                                <button type="button" onClick={() => void patchPolicyTask(t.id, { action: 'acknowledge' }, 'Policy acknowledged — version recorded', loadEmp)}
                                  disabled={busyId === t.id}
                                  className="inline-flex min-h-[44px] items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-2.5 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
                                  <FiCheckCircle className="h-3 w-3" /> Acknowledge
                                </button>
                                <button type="button" onClick={() => { setClarTask(t); setClarQuestion(''); }} disabled={busyId === t.id}
                                  className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-2.5 text-[11px] font-semibold text-sky-700 hover:bg-sky-100 disabled:opacity-50">
                                  <FiMessageSquare className="h-3 w-3" /> Request Clarification
                                </button>
                              </>
                            ) : (
                              <span className="text-[11px] text-slate-400">Recorded</span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Acknowledgment records */}
          <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
            <p className="text-sm font-semibold text-slate-700">Acknowledgment records <span className="text-xs font-normal text-slate-400">({acks.length})</span></p>
            {acks.length === 0 ? (
              <p className="mt-2 text-xs text-slate-400">No acknowledgements recorded yet — records appear once policies are accepted or rejected.</p>
            ) : (
              <ul className="mt-2 max-h-96 space-y-1.5 overflow-y-auto">
                {acks.map(a => {
                  const policy = policies.find(p => p.id === a.policyId);
                  const accepted = a.action === 'accepted';
                  return (
                    <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2.5">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-slate-700">
                          {policy?.title || 'Policy'} <span className="ml-1 font-mono font-normal text-slate-400">{a.policyVersion}</span>
                        </p>
                        {a.comments && <p className="mt-0.5 max-w-[420px] truncate text-[11px] text-slate-500" title={a.comments || ''}>{a.comments}</p>}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${accepted ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-rose-50 text-rose-700 ring-rose-200'}`}>
                          {accepted ? 'Accepted' : 'Rejected'}
                        </span>
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${a.method === 'admin_marked' ? 'bg-sky-50 text-sky-700 ring-sky-200' : 'bg-slate-100 text-slate-600 ring-slate-200'}`}>
                          {a.method === 'admin_marked' ? 'admin_marked' : 'self_service'}
                        </span>
                        <span className="text-[11px] text-slate-400">{fmtDate(a.acknowledgedAt || null)}</span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </>
      )}

      {/* Assign policy dialog (MODE B, HR) */}
      {assignOpen && (
        <DialogShell title="Assign Policy Acknowledgement" onClose={() => setAssignOpen(false)}
          footer={
            <>
              <button type="button" onClick={() => setAssignOpen(false)} className="min-h-[44px] rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
              <button type="button" onClick={submitAssignPolicy} disabled={assignBusy || !assignPolicyId}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
                {assignBusy ? <FiLoader className="h-4 w-4 animate-spin" /> : <FiPlus className="h-4 w-4" />} Assign policy
              </button>
            </>
          }>
          <p>Creates a compliance task “Acknowledge &lt;policy&gt; policy &lt;version&gt;” for the selected employee. Duplicate open acknowledgements are skipped by the API.</p>
          <label className="block text-xs font-semibold text-slate-500">
            Policy
            <select value={assignPolicyId} onChange={e => setAssignPolicyId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm focus:border-emerald-400 focus:outline-none">
              <option value="">Select a policy…</option>
              {policies.map(p => (
                <option key={p.id} value={p.id}>{p.title} — {p.version || 'v1.0'}</option>
              ))}
            </select>
          </label>
          <label className="block text-xs font-semibold text-slate-500">
            Due date (optional — defaults to 7 days)
            <input type="date" value={assignDue} onChange={e => setAssignDue(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm focus:border-emerald-400 focus:outline-none" />
          </label>
        </DialogShell>
      )}

      {/* Request clarification dialog (MODE B) */}
      {clarTask && (
        <DialogShell title={`Request clarification — ${clarTask.task}`} onClose={() => { setClarTask(null); setClarQuestion(''); }}
          footer={
            <>
              <button type="button" onClick={() => { setClarTask(null); setClarQuestion(''); }} className="min-h-[44px] rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
              <button type="button" onClick={submitClarification} disabled={clarBusy || !clarQuestion.trim()}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-sky-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-50">
                {clarBusy ? <FiLoader className="h-4 w-4 animate-spin" /> : <FiMessageSquare className="h-4 w-4" />} Record question
              </button>
            </>
          }>
          <p>The question is recorded on the task and it moves back to <span className="font-semibold">in_progress</span> so HR can answer before the acknowledgement is completed.</p>
          <textarea value={clarQuestion} onChange={e => setClarQuestion(e.target.value)} rows={3} placeholder="e.g. Does the hybrid policy apply during the notice period?"
            className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm focus:border-emerald-400 focus:outline-none" />
        </DialogShell>
      )}

      {/* Mark acknowledged confirm (MODE A, HR admin_marked) */}
      {ackRow && (
        <DialogShell title="Mark policy acknowledged (HR)" onClose={() => setAckRow(null)}
          footer={
            <>
              <button type="button" onClick={() => setAckRow(null)} className="min-h-[44px] rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
              <button type="button" onClick={submitAckMonitor} disabled={ackBusy}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
                {ackBusy ? <FiLoader className="h-4 w-4 animate-spin" /> : <FiCheckCircle className="h-4 w-4" />} Confirm acknowledgement
              </button>
            </>
          }>
          <p>
            Confirm that <span className="font-semibold text-slate-700">{ackRow.employeeName || 'the employee'}</span> ({ackRow.employeeCode || '—'}) has acknowledged
            <span className="font-semibold text-slate-700"> “{ackRow.task}”</span>.
          </p>
          <p className="text-xs text-slate-500">
            Recorded as <span className="font-mono font-semibold">admin_marked</span> against the exact policy version, with the employee&apos;s acknowledgement task completed.
          </p>
        </DialogShell>
      )}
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
