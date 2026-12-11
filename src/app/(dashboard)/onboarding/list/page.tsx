'use client';

/**
 * TASK 4-e (1) — EMPLOYEE ONBOARDING LIST (BRD §8.2).
 *
 * Full workforce table for onboarding: IDs (HR code + ONB- onboarding ID),
 * name, role, department, branch, DOJ, manager, buddy, template version,
 * completion %, pending/overdue counts, pending-task and target-completion
 * columns, BGV chip, access chip and the EXTENDED onboarding state chip
 * (not_started / initiated / in_progress / awaiting_* / provisional /
 * review_requested / on_hold / cancelled / completed).
 *
 * StatCard header row from API counts (total / inProgress / pending /
 * overdue / completed / bgvPending). Filters (department, manager, buddy,
 * work mode, DOJ range, BGV, access, status — ?status= preselects) + search
 * by name/employeeId, client-side pagination (25/page), checkbox
 * multi-select with bulk reminder.
 *
 * Per-row actions (icon buttons with tooltips):
 *   Profile | Buddy | Manager | Remind | Assign Template | Extend Due Date |
 *   On Hold / Resume | Close Onboarding (when nothing pending) | Timeline.
 *
 * Reminder dedupe: before posting, the employee's existing pending tasks are
 * fetched and an identical pending reminder is skipped (the create API does
 * not dedupe on its own). Extend shifts the due date of up to 20 open tasks
 * by 1-30 days (sequential PUT). On Hold/Resume uses the
 * set-onboarding-status action. No manual status rollback anywhere.
 */
import { Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import toast from 'react-hot-toast';
import {
  FiActivity, FiAlertTriangle, FiArrowLeft, FiBell, FiCalendar, FiCheckCircle, FiChevronLeft,
  FiChevronRight, FiClipboard, FiClock, FiExternalLink, FiFlag, FiLoader,
  FiPauseCircle, FiPlayCircle, FiRefreshCw, FiSearch, FiShield, FiUserCheck,
  FiUserPlus, FiUsers, FiX,
} from 'react-icons/fi';
import { getAuthHeaders, fmtDate } from '@/components/onboarding/employee-picker';

/* ── Types ── */
interface Row {
  id: string;
  employeeId: string;
  name: string;
  email: string | null;
  department: string | null;
  departmentId?: string | null;
  designation: string | null;
  branch?: string | null;
  dateOfJoining: string | null;
  employeeType?: string | null;
  workMode: string | null;
  onboardingStatus: string;
  bgvStatus: string | null;
  accessTier: string | null;
  tasksTotal: number;
  tasksCompleted: number;
  tasksOverdue: number;
  tasksPending?: number;
  targetCompletionDate?: string | null;
  closureStatus: string | null;
  closureProgress?: number | null;
  templateVersion: string | null;
  buddy: string | null;
  manager: string | null;
}

interface Counts {
  total: number;
  inProgress: number;
  pending: number;
  overdue: number;
  completed: number;
  bgvPending: number;
}

interface PickerEmployee { id: string; employeeId: string; firstName: string; lastName: string; }

interface TplPackage {
  id: string;
  name: string;
  description?: string | null;
  targetDays?: number | null;
  tasks?: Array<{ id: string }>;
}

interface OpenTaskRef { id: string; dueDate: string | null; }

const PAGE_SIZE = 25;
const REMINDER_TASK = 'Onboarding reminder — complete pending items';

/* ── Extended onboarding status chips (BRD §8.2) ── */
const STATUS_CHIPS: Record<string, { label: string; cls: string; dot: string }> = {
  not_started: { label: 'Not Started', cls: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200', dot: 'bg-slate-400' },
  initiated: { label: 'Initiated', cls: 'bg-sky-50 text-sky-700 ring-1 ring-sky-200', dot: 'bg-sky-400' },
  in_progress: { label: 'In Progress', cls: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200', dot: 'bg-emerald-500' },
  awaiting_employee: { label: 'Awaiting Employee', cls: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200', dot: 'bg-amber-400' },
  awaiting_hr: { label: 'Awaiting HR', cls: 'bg-violet-50 text-violet-700 ring-1 ring-violet-200', dot: 'bg-violet-400' },
  awaiting_manager: { label: 'Awaiting Manager', cls: 'bg-orange-50 text-orange-700 ring-1 ring-orange-200', dot: 'bg-orange-400' },
  awaiting_it: { label: 'Awaiting IT', cls: 'bg-cyan-50 text-cyan-700 ring-1 ring-cyan-200', dot: 'bg-cyan-400' },
  awaiting_finance: { label: 'Awaiting Finance', cls: 'bg-yellow-50 text-yellow-700 ring-1 ring-yellow-200', dot: 'bg-yellow-400' },
  provisional: { label: 'Provisional', cls: 'bg-fuchsia-50 text-fuchsia-700 ring-1 ring-fuchsia-200', dot: 'bg-fuchsia-400' },
  review_requested: { label: 'Review Requested', cls: 'bg-amber-50 text-amber-700 ring-1 ring-amber-300 animate-pulse', dot: 'bg-amber-500' },
  on_hold: { label: 'On Hold', cls: 'bg-orange-50 text-orange-700 ring-1 ring-orange-300', dot: 'bg-orange-500' },
  cancelled: { label: 'Cancelled', cls: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200', dot: 'bg-rose-400' },
  completed: { label: 'Completed', cls: 'bg-green-50 text-green-700 ring-1 ring-green-200', dot: 'bg-green-500' },
};

function statusChip(status: string) {
  return STATUS_CHIPS[status] || { label: status.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()), cls: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200', dot: 'bg-slate-400' };
}

function bgvChip(status: string | null) {
  const s = String(status || '').toLowerCase();
  if (!status) return { label: 'No BGV', cls: 'bg-slate-100 text-slate-500 ring-1 ring-slate-200' };
  if (['cleared', 'approved', 'passed', 'completed'].includes(s)) return { label: 'BGV Cleared', cls: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' };
  if (['failed', 'rejected'].includes(s)) return { label: 'BGV Failed', cls: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200' };
  return { label: 'BGV Pending', cls: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200' };
}

function accessChip(tier: string | null) {
  const map: Record<string, { label: string; cls: string }> = {
    full_employee: { label: 'Full Access', cls: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' },
    pending_joining_gate: { label: 'Joining Gate', cls: 'bg-sky-50 text-sky-700 ring-1 ring-sky-200' },
    onboarding_only: { label: 'Onboarding Only', cls: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200' },
  };
  return (tier && map[tier]) || { label: 'Direct Hire', cls: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200' };
}

function classifyBgv(status: string | null): string {
  const s = String(status || '').toLowerCase();
  if (!status) return 'none';
  if (['cleared', 'approved', 'passed', 'completed'].includes(s)) return 'cleared';
  if (['failed', 'rejected'].includes(s)) return 'failed';
  return 'in_progress';
}

type AssignKind = 'buddy' | 'manager';

/* ── Hand-rolled dialog shell (house style — no UI-kit dependency) ── */
function DialogShell({ title, onClose, children, footer, width = 'max-w-lg' }: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer: ReactNode;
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

function ListInner() {
  const searchParams = useSearchParams();
  const [rows, setRows] = useState<Row[]>([]);
  const [apiCounts, setApiCounts] = useState<Counts | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  /* filters */
  const [search, setSearch] = useState('');
  const [fDept, setFDept] = useState('');
  const [fManager, setFManager] = useState('');
  const [fBuddy, setFBuddy] = useState('');
  const [fWorkMode, setFWorkMode] = useState('');
  const [fDojFrom, setFDojFrom] = useState('');
  const [fDojTo, setFDojTo] = useState('');
  const [fBgv, setFBgv] = useState('');
  const [fAccess, setFAccess] = useState('');
  const [fStatus, setFStatus] = useState('');
  const [filtersExpanded, setFiltersExpanded] = useState(false);
  const [page, setPage] = useState(1);

  /* selection */
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkResults, setBulkResults] = useState<Array<{ name: string; ok: boolean; msg: string }> | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);

  /* assign buddy/manager dialog */
  const [assignFor, setAssignFor] = useState<Row | null>(null);
  const [assignKind, setAssignKind] = useState<AssignKind>('buddy');
  const [pickerList, setPickerList] = useState<PickerEmployee[]>([]);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerPick, setPickerPick] = useState('');
  const [pickerSearch, setPickerSearch] = useState('');
  const [assigning, setAssigning] = useState(false);

  /* assign template dialog */
  const [tplFor, setTplFor] = useState<Row | null>(null);
  const [tplList, setTplList] = useState<TplPackage[]>([]);
  const [tplLoading, setTplLoading] = useState(false);
  const [tplPick, setTplPick] = useState('');
  const [tplBusy, setTplBusy] = useState(false);

  /* extend due date dialog */
  const [extFor, setExtFor] = useState<Row | null>(null);
  const [extTasks, setExtTasks] = useState<OpenTaskRef[]>([]);
  const [extLoading, setExtLoading] = useState(false);
  const [extDays, setExtDays] = useState('7');
  const [extReason, setExtReason] = useState('');
  const [extBusy, setExtBusy] = useState(false);

  /* on hold dialog */
  const [holdFor, setHoldFor] = useState<Row | null>(null);
  const [holdReason, setHoldReason] = useState('');
  const [holdBusy, setHoldBusy] = useState(false);

  /* busy row for inline hold/resume */
  const [statusBusyId, setStatusBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setRefreshing(true);
    setError(null);
    try {
      const res = await fetch('/api/onboarding/employees?limit=300', { headers: getAuthHeaders() });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load onboarding employees');
      setRows((json.rows || json.employees || []) as Row[]);
      setApiCounts((json.counts as Counts | undefined) || null);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to load onboarding employees';
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(load, 0); // deferred — avoids sync setState in effect
    return () => clearTimeout(t);
  }, [load]);

  /* ?status= preselect (link arrives with a status filter from other screens) */
  useEffect(() => {
    const t = setTimeout(() => {
      const s = searchParams.get('status');
      if (s && STATUS_CHIPS[s]) setFStatus(s);
    }, 0); // deferred — avoids sync setState in effect
    return () => clearTimeout(t);
  }, [searchParams]);

  /* ── Filter option pools ── */
  const deptOptions = useMemo(() => Array.from(new Set(rows.map(r => r.department).filter(Boolean) as string[])).sort(), [rows]);
  const managerOptions = useMemo(() => Array.from(new Set(rows.map(r => r.manager).filter(Boolean) as string[])).sort(), [rows]);
  const buddyOptions = useMemo(() => Array.from(new Set(rows.map(r => r.buddy).filter(Boolean) as string[])).sort(), [rows]);
  const workModeOptions = useMemo(() => Array.from(new Set(rows.map(r => r.workMode).filter(Boolean) as string[])).sort(), [rows]);

  const filtered = useMemo(() => {
    let out = rows;
    if (fDept) out = out.filter(r => r.department === fDept);
    if (fManager) out = out.filter(r => r.manager === fManager);
    if (fBuddy) out = out.filter(r => r.buddy === fBuddy);
    if (fWorkMode) out = out.filter(r => r.workMode === fWorkMode);
    if (fBgv) out = out.filter(r => classifyBgv(r.bgvStatus) === fBgv);
    if (fAccess) out = out.filter(r => (r.accessTier || 'direct') === fAccess);
    if (fStatus) out = out.filter(r => r.onboardingStatus === fStatus);
    if (fDojFrom) out = out.filter(r => r.dateOfJoining && new Date(r.dateOfJoining) >= new Date(fDojFrom));
    if (fDojTo) out = out.filter(r => r.dateOfJoining && new Date(r.dateOfJoining) <= new Date(`${fDojTo}T23:59:59`));
    const s = search.trim().toLowerCase();
    if (s) out = out.filter(r => [r.name, r.employeeId, r.email].some(v => String(v || '').toLowerCase().includes(s)));
    return out;
  }, [rows, fDept, fManager, fBuddy, fWorkMode, fBgv, fAccess, fStatus, fDojFrom, fDojTo, search]);

  /* ── StatCard header row (API counts, client-side fallback) ── */
  const counts = useMemo<Counts>(() => {
    if (apiCounts) return apiCounts;
    return {
      total: rows.length,
      inProgress: rows.filter(r => r.onboardingStatus === 'in_progress' || r.onboardingStatus === 'provisional' || r.onboardingStatus.startsWith('awaiting_')).length,
      pending: rows.filter(r => r.onboardingStatus === 'not_started' || r.onboardingStatus === 'initiated').length,
      overdue: rows.filter(r => r.tasksOverdue > 0).length,
      completed: rows.filter(r => r.onboardingStatus === 'completed').length,
      bgvPending: rows.filter(r => {
        const s = String(r.bgvStatus || '').toLowerCase();
        return Boolean(s) && !['cleared', 'approved', 'passed'].includes(s);
      }).length,
    };
  }, [apiCounts, rows]);

  // Live visual summaries for this list, derived from the same employee rows.
  const statusSummary = useMemo(() => {
    const active = rows.filter(r => ['in_progress', 'provisional'].includes(r.onboardingStatus) || r.onboardingStatus.startsWith('awaiting_')).length;
    const waiting = rows.filter(r => ['not_started', 'initiated'].includes(r.onboardingStatus)).length;
    const complete = rows.filter(r => r.onboardingStatus === 'completed').length;
    const onHold = rows.filter(r => r.onboardingStatus === 'on_hold').length;
    const total = rows.length;
    const pct = (n: number) => total ? Math.round(n / total * 100) : 0;
    const activeEnd = pct(active);
    const waitingEnd = activeEnd + pct(waiting);
    const holdEnd = waitingEnd + pct(onHold);
    return { active, waiting, complete, onHold, total, activeEnd, waitingEnd, holdEnd, completePct: pct(complete) };
  }, [rows]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageRows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  useEffect(() => {
    const t = setTimeout(() => setPage(1), 0); // deferred — avoids sync setState in effect
    return () => clearTimeout(t);
  }, [fDept, fManager, fBuddy, fWorkMode, fBgv, fAccess, fStatus, fDojFrom, fDojTo, search]);

  const allPageSelected = pageRows.length > 0 && pageRows.every(r => selected.has(r.id));
  const togglePageSelection = () => {
    const next = new Set(selected);
    if (allPageSelected) pageRows.forEach(r => next.delete(r.id));
    else pageRows.forEach(r => next.add(r.id));
    setSelected(next);
  };

  const resetFilters = () => {
    setFDept(''); setFManager(''); setFBuddy(''); setFWorkMode(''); setFDojFrom(''); setFDojTo(''); setFBgv(''); setFAccess(''); setFStatus(''); setSearch('');
  };
  const hasFilters = Boolean(fDept || fManager || fBuddy || fWorkMode || fDojFrom || fDojTo || fBgv || fAccess || fStatus || search);

  /* ── Reminder dedupe + send ── */
  const sendReminder = useCallback(async (row: Row): Promise<{ ok: boolean; msg: string }> => {
    try {
      // Client-side duplicate check: skip when an identical PENDING reminder already exists.
      const tRes = await fetch(`/api/onboarding?employeeId=${encodeURIComponent(row.id)}&limit=100`, { headers: getAuthHeaders() });
      if (tRes.ok) {
        const tJson = await tRes.json();
        const existing = Array.isArray(tJson?.tasks) ? tJson.tasks : [];
        const dup = existing.some((t: { task?: string; status?: string }) =>
          t.task === REMINDER_TASK && ['pending', 'in_progress', 'submitted'].includes(String(t.status)));
        if (dup) return { ok: false, msg: 'Skipped — identical pending reminder already exists' };
      }
      const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const res = await fetch('/api/onboarding', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          employeeId: row.id,
          task: REMINDER_TASK,
          category: 'general',
          dueDate: tomorrow,
          notes: 'Manual reminder from Onboarding List',
          priority: 'medium',
          assignedBy: 'Onboarding List',
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to send reminder');
      return { ok: true, msg: 'Reminder task created (due tomorrow)' };
    } catch (e: unknown) {
      return { ok: false, msg: e instanceof Error ? e.message : 'Failed to send reminder' };
    }
  }, []);

  const handleSendReminder = (row: Row) => {
    toast.promise(sendReminder(row), {
      loading: `Sending reminder to ${row.name}…`,
      success: r => r.msg,
      error: r => r.msg,
    });
  };

  const handleBulkReminder = async () => {
    if (selected.size === 0) return;
    setBulkBusy(true);
    setBulkResults(null);
    const targets = rows.filter(r => selected.has(r.id));
    const results: Array<{ name: string; ok: boolean; msg: string }> = [];
    for (const row of targets) {
      const r = await sendReminder(row);
      results.push({ name: row.name, ok: r.ok, msg: r.msg });
    }
    setBulkResults(results);
    setBulkBusy(false);
    toast.success(`Bulk reminder finished — ${results.filter(r => r.ok).length}/${results.length} sent`);
    load();
  };

  /* ── Assign buddy / manager ── */
  const openAssign = async (row: Row, kind: AssignKind) => {
    setAssignFor(row);
    setAssignKind(kind);
    setPickerPick('');
    setPickerSearch('');
    setPickerLoading(true);
    try {
      const res = await fetch('/api/employees?limit=500', { headers: getAuthHeaders() });
      const json = await res.json();
      const list: PickerEmployee[] = Array.isArray(json?.employees) ? json.employees : (Array.isArray(json) ? json : []);
      setPickerList(list.filter(e => e.id !== row.id));
    } catch {
      setPickerList([]);
      toast.error('Could not load the employee picker');
    } finally {
      setPickerLoading(false);
    }
  };

  const submitAssign = async () => {
    if (!assignFor || !pickerPick) { toast.error(`Select an employee to assign as ${assignKind}`); return; }
    try {
      setAssigning(true);
      const res = await fetch(`/api/onboarding/employees/${assignFor.id}`, {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify(assignKind === 'buddy' ? { action: 'assign-buddy', buddyEmployeeId: pickerPick } : { action: 'assign-manager', reportingManagerId: pickerPick }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to assign');
      toast.success(json.message || `${assignKind === 'buddy' ? 'Buddy' : 'Manager'} assigned`);
      setAssignFor(null);
      load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to assign');
    } finally {
      setAssigning(false);
    }
  };

  /* ── Assign template (checklist package) ── */
  const openTemplate = async (row: Row) => {
    setTplFor(row);
    setTplPick('');
    setTplLoading(true);
    try {
      const res = await fetch('/api/onboarding/template-packages?status=active', { headers: getAuthHeaders() });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load template packages');
      setTplList((json.packages || []) as TplPackage[]);
    } catch (e: unknown) {
      setTplList([]);
      toast.error(e instanceof Error ? e.message : 'Failed to load template packages');
    } finally {
      setTplLoading(false);
    }
  };

  const submitTemplate = async () => {
    if (!tplFor) return;
    if (!tplPick) { toast.error('Select a template package to apply'); return; }
    try {
      setTplBusy(true);
      const res = await fetch('/api/onboarding/apply-template', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ employeeIds: [tplFor.id], packageId: tplPick }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to apply template');
      const created = Number(json.results?.[0]?.created ?? 0);
      const skipped = Number(json.results?.[0]?.skipped ?? 0);
      toast.success(`Checklist assigned to ${tplFor.name} — ${created} task${created === 1 ? '' : 's'} created${skipped ? `, ${skipped} duplicate${skipped === 1 ? '' : 's'} skipped` : ''}`);
      setTplFor(null);
      load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to apply template');
    } finally {
      setTplBusy(false);
    }
  };

  /* ── Extend due date (open tasks +1..30 days, max 20) ── */
  const openExtend = async (row: Row) => {
    setExtFor(row);
    setExtDays('7');
    setExtReason('');
    setExtTasks([]);
    setExtLoading(true);
    try {
      const res = await fetch(`/api/onboarding?employeeId=${encodeURIComponent(row.id)}&limit=100`, { headers: getAuthHeaders() });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load open tasks');
      const all = (Array.isArray(json?.tasks) ? json.tasks : []) as Array<{ id: string; dueDate: string | null; status: string }>;
      setExtTasks(all.filter(t => !['completed', 'waived', 'skipped'].includes(String(t.status))).slice(0, 20));
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to load open tasks');
    } finally {
      setExtLoading(false);
    }
  };

  const submitExtend = async () => {
    if (!extFor) return;
    const days = parseInt(extDays, 10);
    if (!Number.isFinite(days) || days < 1 || days > 30) { toast.error('Days must be a number between 1 and 30'); return; }
    if (!extReason.trim()) { toast.error('A short reason is required for the audit trail'); return; }
    if (!extTasks.length) { toast.error('No open tasks to extend for this employee'); return; }
    try {
      setExtBusy(true);
      let okCount = 0;
      for (const t of extTasks) {
        const base = t.dueDate ? new Date(t.dueDate) : new Date();
        const next = new Date(base.getTime() + days * 24 * 60 * 60 * 1000);
        const res = await fetch(`/api/onboarding/${t.id}`, {
          method: 'PUT',
          headers: getAuthHeaders(),
          body: JSON.stringify({ dueDate: next.toISOString().slice(0, 10) }),
        });
        if (res.ok) okCount += 1;
      }
      if (okCount > 0) {
        toast.success(`Extended ${okCount} task${okCount === 1 ? '' : 's'} by ${days} day${days === 1 ? '' : 's'}`);
        setExtFor(null);
        load();
      } else {
        toast.error('No tasks could be extended — try again');
      }
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to extend due dates');
    } finally {
      setExtBusy(false);
    }
  };

  /* ── On Hold / Resume ── */
  const submitHold = async () => {
    if (!holdFor) return;
    try {
      setHoldBusy(true);
      const res = await fetch(`/api/onboarding/employees/${holdFor.id}`, {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ action: 'set-onboarding-status', status: 'on_hold', reason: holdReason.trim() }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to put onboarding on hold');
      toast.success(json.message || 'Onboarding put on hold');
      setHoldFor(null);
      setHoldReason('');
      load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to put onboarding on hold');
    } finally {
      setHoldBusy(false);
    }
  };

  const resumeOnboarding = async (row: Row) => {
    try {
      setStatusBusyId(row.id);
      const res = await fetch(`/api/onboarding/employees/${row.id}`, {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ action: 'set-onboarding-status', status: 'in_progress', reason: 'Resumed from Onboarding List' }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to resume onboarding');
      toast.success(json.message || 'Onboarding resumed — status back to In Progress');
      load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to resume onboarding');
    } finally {
      setStatusBusyId(null);
    }
  };

  const clearSelection = () => setSelected(new Set());

  const actionBtn = 'inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-700 shadow-sm transition-colors hover:border-emerald-200 hover:bg-emerald-50 hover:text-emerald-700';

  return (
    <div className="space-y-4">
      {/* Onboarding command center */}
      <header className="relative overflow-hidden rounded-2xl border border-slate-200 bg-white px-5 py-5 text-slate-900 shadow-sm sm:px-6">
        <div className="pointer-events-none absolute -right-12 -top-20 h-60 w-60 rounded-full bg-emerald-100/70 blur-3xl" />
        <div className="relative flex flex-wrap items-start justify-between gap-5">
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-emerald-700">People operations <span className="px-1 text-slate-300">/</span> Onboarding</p>
            <h1 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">Employee onboarding</h1>
            <p className="mt-1 max-w-xl text-sm text-slate-500">Track every new hire from invitation to day one.</p>
          </div>
          <div className="relative flex shrink-0 items-center gap-2">
            <Link href="/onboarding" className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"><FiArrowLeft className="h-3.5 w-3.5" /> Overview</Link>
            <Link href="/onboarding/preboarding" className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 text-xs font-semibold text-emerald-700 hover:bg-emerald-100"><FiUserPlus className="h-3.5 w-3.5" /> Add new hire</Link>
            <button onClick={load} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-700"><FiRefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} /> Refresh</button>
          </div>
        </div>
      </header>

      {/* Operational snapshot: compact metrics, no separate KPI cards */}
      <section className="grid grid-cols-2 gap-3 min-[1100px]:grid-cols-4">
        {[
          ['Total new hires', counts.total, 'Across all onboarding states', 'text-slate-900'],
          ['In progress', counts.inProgress, 'Working through their journey', 'text-emerald-700'],
          ['Waiting to start', counts.pending, 'Pre-start or not yet begun', 'text-amber-700'],
          ['Needs attention', counts.overdue + counts.bgvPending, `${counts.overdue} overdue · ${counts.bgvPending} BGV pending`, 'text-rose-700'],
        ].map(([label, value, note, color]) => <div key={String(label)} className="rounded-2xl border border-slate-200 bg-white px-4 py-4 shadow-sm">
          <p className="text-[11px] font-semibold text-slate-500">{label}</p><p className={`mt-1 text-2xl font-bold tracking-tight ${color}`}>{value}</p><p className="mt-0.5 text-[10px] text-slate-400">{note}</p>
        </div>)}
      </section>

      {/* Pipeline visualization and onboarding journey infographic */}
      <section className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 px-4 py-3 sm:px-5">
          <div><p className="text-[10px] font-bold uppercase tracking-[0.16em] text-emerald-700">Live workforce view</p><h2 className="mt-1 text-base font-bold text-slate-900">Onboarding pipeline</h2></div>
          <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600">{statusSummary.total} people in scope</span>
        </div>
        <div className="grid divide-y divide-slate-100 xl:grid-cols-[1fr_1.15fr] xl:divide-x xl:divide-y-0">
          <div className="px-4 py-4 sm:px-5">
            <div className="flex items-center justify-between text-xs"><span className="font-semibold text-slate-800">Current status mix</span><span className="text-slate-400">Updates with employee data</span></div>
            <div className="mt-3 flex h-3 overflow-hidden rounded-full bg-slate-100" role="img" aria-label={`Status mix: ${statusSummary.waiting} waiting, ${statusSummary.active} active, ${statusSummary.onHold} on hold, ${statusSummary.complete} completed`}>
              {[
                [statusSummary.waiting, 'bg-amber-400'], [statusSummary.active, 'bg-emerald-500'],
                [statusSummary.onHold, 'bg-slate-500'], [statusSummary.complete, 'bg-sky-500'],
              ].map(([value, color], i) => <span key={i} className={`${color} transition-all`} style={{ width: statusSummary.total ? `${Number(value) / statusSummary.total * 100}%` : '0%' }} />)}
            </div>
            <div className="mt-4 grid grid-cols-2 gap-x-3 gap-y-2.5">
              {[
                ['Waiting', statusSummary.waiting, 'bg-amber-400'], ['Active', statusSummary.active, 'bg-emerald-500'],
                ['On hold', statusSummary.onHold, 'bg-slate-500'], ['Completed', statusSummary.complete, 'bg-sky-500'],
              ].map(([label, value, color]) => <div key={String(label)} className="flex items-center gap-2"><span className={`h-2 w-2 shrink-0 rounded-full ${color}`} /><span className="text-xs text-slate-500">{label}</span><strong className="ml-auto text-xs text-slate-800">{value}</strong></div>)}
            </div>
          </div>
          <div className="px-4 py-4 sm:px-5">
            <div className="flex items-center justify-between gap-2"><div><p className="text-xs font-semibold text-slate-800">New hire journey</p><p className="mt-0.5 text-[11px] text-slate-400">Three checkpoints from offer accepted to settled in</p></div><span className="text-[11px] font-semibold text-emerald-700">Avg. checklist {rows.length ? Math.round(rows.reduce((sum, r) => sum + (r.tasksTotal ? r.tasksCompleted / r.tasksTotal * 100 : 0), 0) / rows.length) : 0}%</span></div>
            <div className="relative mt-4 grid grid-cols-3 gap-2">
              <div className="absolute left-[16%] right-[16%] top-3 h-px bg-slate-200" />
              {[
                ['01', 'Pre-start', 'Documents & access', statusSummary.waiting, 'bg-amber-100 text-amber-700'],
                ['02', 'First days', 'Welcome & setup', statusSummary.active + statusSummary.onHold, 'bg-emerald-100 text-emerald-700'],
                ['03', 'Settled in', 'Journey complete', statusSummary.complete, 'bg-sky-100 text-sky-700'],
              ].map(([n, title, detail, total, color]) => <div key={String(n)} className="relative text-center">
                <span className={`mx-auto flex h-7 w-7 items-center justify-center rounded-full text-[10px] font-bold ring-4 ring-white ${color}`}>{n}</span>
                <p className="mt-2 text-[11px] font-bold text-slate-800">{title}</p><p className="mt-0.5 text-[9px] leading-3 text-slate-400">{detail}</p><p className="mt-1 text-xs font-bold text-slate-700">{total} hires</p>
              </div>)}
            </div>
          </div>
        </div>
      </section>
      {/* Bulk action bar */}
      {selected.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
          <span className="text-sm font-semibold text-emerald-800">{selected.size} employee{selected.size === 1 ? '' : 's'} selected</span>
          <div className="flex items-center gap-2">
            <button onClick={handleBulkReminder} disabled={bulkBusy}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
              {bulkBusy ? <FiLoader className="h-3.5 w-3.5 animate-spin" /> : <FiBell className="h-3.5 w-3.5" />} Send bulk reminder
            </button>
            <button onClick={clearSelection} className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 py-2.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100">
              <FiX className="h-3.5 w-3.5" /> Clear selection
            </button>
          </div>
        </div>
      )}

      {/* Bulk reminder results */}
      {bulkResults && (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
          <div className="flex items-center justify-between">
            <p className="text-sm font-semibold text-slate-700">Bulk reminder results</p>
            <button onClick={() => setBulkResults(null)} className="flex h-11 w-11 items-center justify-center rounded-lg text-slate-400 hover:text-slate-600" aria-label="Dismiss results"><FiX className="h-4 w-4" /></button>
          </div>
          <ul className="mt-2 max-h-44 space-y-1 overflow-y-auto text-xs">
            {bulkResults.map(r => (
              <li key={r.name} className="flex items-center justify-between gap-3 rounded-md bg-slate-50 px-2.5 py-2">
                <span className="font-medium text-slate-700">{r.name}</span>
                <span className={r.ok ? 'font-semibold text-emerald-600' : 'font-semibold text-amber-600'}>{r.ok ? 'Sent' : r.msg}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Filters */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-[190px] flex-1 sm:flex-none">
            <FiSearch className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search name, employee ID, email…"
              className="w-full rounded-lg border border-slate-200 py-2.5 pl-8 pr-3 text-sm focus:border-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-100 sm:w-60" />
          </div>
          <select value={fDept} onChange={e => setFDept(e.target.value)} className="rounded-lg border border-slate-200 px-2.5 py-2.5 text-xs" title="Department">
            <option value="">All departments</option>
            {deptOptions.map(d => <option key={d} value={d}>{d}</option>)}
          </select>
          <select value={fStatus} onChange={e => setFStatus(e.target.value)} className="rounded-lg border border-slate-200 px-2.5 py-2.5 text-xs" title="Onboarding status">
            <option value="">All states</option>
            {Object.entries(STATUS_CHIPS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
          <button type="button" onClick={() => setFiltersExpanded(v => !v)} aria-expanded={filtersExpanded}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
            More filters <span className="text-slate-400">{filtersExpanded ? '−' : '+'}</span>
          </button>
          {hasFilters && <button onClick={resetFilters} className="rounded-lg px-2.5 py-2.5 text-xs font-semibold text-slate-500 hover:bg-slate-50 hover:text-slate-800">Clear</button>}
          <span className="ml-auto whitespace-nowrap text-xs font-medium text-slate-500">{filtered.length} of {rows.length}</span>
        </div>
        {filtersExpanded && <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
          <select value={fManager} onChange={e => setFManager(e.target.value)} className="rounded-lg border border-slate-200 px-2.5 py-2.5 text-xs" title="Manager">
            <option value="">All managers</option>
            {managerOptions.map(m => <option key={m} value={m}>{m}</option>)}
          </select>
          <select value={fBuddy} onChange={e => setFBuddy(e.target.value)} className="rounded-lg border border-slate-200 px-2.5 py-2.5 text-xs" title="Buddy">
            <option value="">All buddies</option>
            {buddyOptions.map(b => <option key={b} value={b}>{b}</option>)}
          </select>
          <select value={fWorkMode} onChange={e => setFWorkMode(e.target.value)} className="rounded-lg border border-slate-200 px-2.5 py-2.5 text-xs" title="Work mode">
            <option value="">All work modes</option>
            {workModeOptions.map(w => <option key={w} value={w}>{w}</option>)}
          </select>
          <select value={fBgv} onChange={e => setFBgv(e.target.value)} className="rounded-lg border border-slate-200 px-2.5 py-2.5 text-xs" title="BGV state">
            <option value="">All BGV</option>
            <option value="none">No BGV link</option>
            <option value="in_progress">BGV in progress</option>
            <option value="cleared">BGV cleared</option>
            <option value="failed">BGV failed</option>
          </select>
          <select value={fAccess} onChange={e => setFAccess(e.target.value)} className="rounded-lg border border-slate-200 px-2.5 py-2.5 text-xs" title="Access tier">
            <option value="">All access</option>
            <option value="full_employee">Full employee</option>
            <option value="pending_joining_gate">Joining gate pending</option>
            <option value="onboarding_only">Onboarding only</option>
            <option value="direct">Direct hire (no link)</option>
          </select>
          <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">DOJ</span>
          <input type="date" value={fDojFrom} onChange={e => setFDojFrom(e.target.value)} className="rounded-lg border border-slate-200 px-2 py-2.5 text-xs" title="Joining from" />
          <span className="text-[11px] text-slate-500">to</span>
          <input type="date" value={fDojTo} onChange={e => setFDojTo(e.target.value)} className="rounded-lg border border-slate-200 px-2 py-2.5 text-xs" title="Joining to" />
        </div>}
      </div>

      {/* Error banner */}
      {error && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3">
          <span className="text-sm font-medium text-rose-700">{error}</span>
          <button onClick={load} className="rounded-lg bg-rose-600 px-3 py-2.5 text-xs font-semibold text-white hover:bg-rose-700">Retry</button>
        </div>
      )}

      {/* Responsive employee list for the actual content width beside the fixed app sidebar */}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm xl:hidden">
        <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/80 px-4 py-3">
          <div><h2 className="text-sm font-bold text-slate-900">New hires</h2><p className="mt-0.5 text-xs text-slate-500">{filtered.length} matching employees</p></div>
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-600"><input type="checkbox" checked={allPageSelected} onChange={togglePageSelection} aria-label="Select page" className="h-4 w-4 rounded border-slate-300" /> Select page</label>
        </div>
        {loading ? <div className="space-y-3 p-4">{Array.from({ length: 4 }).map((_, i) => <div key={i} className="h-36 animate-pulse rounded-xl bg-slate-100" />)}</div> : error && !rows.length ? <p className="px-4 py-10 text-center text-sm text-slate-500">Could not load employees. Use Refresh to try again.</p> : !filtered.length ? <div className="px-4 py-10 text-center"><FiUsers className="mx-auto mb-2 h-8 w-8 text-slate-300" /><p className="text-sm font-semibold text-slate-700">No matching new hires</p><p className="mt-1 text-xs text-slate-500">Change the search or filters to see employees.</p></div> : <div className="divide-y divide-slate-100">
          {pageRows.map(r => {
            const st = statusChip(r.onboardingStatus);
            const bg = bgvChip(r.bgvStatus);
            const ac = accessChip(r.accessTier);
            const pct = r.tasksTotal ? Math.round((r.tasksCompleted / r.tasksTotal) * 100) : 0;
            const pendingTasks = r.tasksPending ?? Math.max(0, r.tasksTotal - r.tasksCompleted);
            const canClose = pendingTasks === 0 && r.closureStatus !== 'closed';
            const isHold = r.onboardingStatus === 'on_hold';
            const holdHidden = r.onboardingStatus === 'completed' || r.onboardingStatus === 'cancelled';
            return <article key={r.id} className="p-4 transition-colors hover:bg-emerald-50/30 sm:p-5">
              <div className="flex items-start gap-3">
                <input type="checkbox" checked={selected.has(r.id)} onChange={() => setSelected(prev => { const n = new Set(prev); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); return n; })} aria-label={`Select ${r.name}`} className="mt-1 h-4 w-4 shrink-0 rounded border-slate-300" />
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-sm font-bold text-emerald-700">{r.name.split(/\s+/).map(part => part[0]).slice(0, 2).join('').toUpperCase()}</div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2"><Link href={`/onboarding/employees/${r.id}`} className="truncate text-sm font-bold text-slate-900 hover:text-emerald-700">{r.name}</Link><span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-[10px] font-semibold ${st.cls}`}>{st.label}</span></div>
                  <p className="mt-0.5 truncate text-xs text-slate-500">{r.email || 'No email'}{r.employeeId ? ` · ${r.employeeId}` : ''}</p>
                  <p className="mt-2 text-sm font-medium text-slate-800">{r.designation || 'Role not assigned'}</p>
                  <p className="text-xs text-slate-500">{r.department || 'Team not assigned'}{r.branch ? ` · ${r.branch}` : ''}</p>
                </div>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 rounded-xl bg-slate-50 px-3 py-3 text-xs">
                <div><p className="text-slate-400">Joining date</p><p className="mt-0.5 font-semibold text-slate-700">{fmtDate(r.dateOfJoining)}</p></div>
                <div><p className="text-slate-400">Target completion</p><p className="mt-0.5 font-semibold text-slate-700">{fmtDate(r.targetCompletionDate)}</p></div>
                <div><p className="text-slate-400">Manager</p><p className="mt-0.5 truncate font-semibold text-slate-700">{r.manager || 'Not assigned'}</p></div>
                <div><p className="text-slate-400">Buddy</p><p className="mt-0.5 truncate font-semibold text-slate-700">{r.buddy || 'Not assigned'}</p></div>
                <div><p className="text-slate-400">Background check</p><p className="mt-1"><span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${bg.cls}`}>{bg.label}</span></p></div>
                <div><p className="text-slate-400">Employee access</p><p className="mt-1 text-[11px] font-semibold text-slate-700">{ac.label}</p></div>
              </div>
              <div className="mt-4">
                <div className="flex items-center justify-between gap-3 text-xs"><span className="font-semibold text-slate-700">Checklist · {r.tasksCompleted}/{r.tasksTotal} complete</span><span className="font-bold text-slate-900">{pct}%</span></div>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100"><div className={`h-full rounded-full ${pct === 100 ? 'bg-emerald-500' : pct >= 50 ? 'bg-amber-400' : 'bg-sky-500'}`} style={{ width: `${pct}%` }} /></div>
                <p className="mt-1.5 text-[11px] text-slate-500">{pendingTasks} pending task{pendingTasks === 1 ? '' : 's'}{r.tasksOverdue > 0 && <span className="font-semibold text-rose-600"> · {r.tasksOverdue} overdue</span>}</p>
              </div>
              <div className="mt-4 -mx-1 flex min-w-0 items-center gap-1.5 overflow-x-auto border-t border-slate-100 px-1 pb-1 pt-3 [scrollbar-width:thin]">
                <Link href={`/onboarding/employees/${r.id}`} className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700"><FiExternalLink className="h-3.5 w-3.5" /> View profile</Link>
                <button type="button" onClick={() => openAssign(r, 'buddy')} className={actionBtn}><FiUserCheck className="h-4 w-4" />Assign buddy</button>
                <button type="button" onClick={() => openAssign(r, 'manager')} className={actionBtn}><FiUserPlus className="h-4 w-4" />Assign manager</button>
                <button type="button" onClick={() => handleSendReminder(r)} className={actionBtn}><FiBell className="h-4 w-4" />Send reminder</button>
                <button type="button" onClick={() => openTemplate(r)} className={actionBtn}><FiClipboard className="h-4 w-4" />Assign checklist</button>
                <button type="button" onClick={() => openExtend(r)} className={actionBtn}><FiCalendar className="h-4 w-4" />Extend due date</button>
                {!holdHidden && (isHold ? <button type="button" onClick={() => resumeOnboarding(r)} disabled={statusBusyId === r.id} className={actionBtn}>{statusBusyId === r.id ? <FiLoader className="h-4 w-4 animate-spin" /> : <FiPlayCircle className="h-4 w-4" />}Resume onboarding</button> : <button type="button" onClick={() => { setHoldFor(r); setHoldReason(''); }} className={actionBtn}><FiPauseCircle className="h-4 w-4" />Put on hold</button>)}
                {canClose && <Link href={`/onboarding/employees/${r.id}`} className={`${actionBtn} border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100`}><FiFlag className="h-4 w-4" />View completed tasks</Link>}
                <Link href={`/onboarding/employees/${r.id}?tab=activity`} className={actionBtn}><FiClock className="h-4 w-4" />View timeline</Link>
              </div>
            </article>;
          })}
        </div>}
        {!loading && filtered.length > 0 && <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-4 py-3">
          <p className="text-xs text-slate-500">Page {page} of {totalPages} · {filtered.length} employees</p>
          <div className="flex items-center gap-2"><button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page <= 1} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 disabled:opacity-40">Previous</button><button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page >= totalPages} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 disabled:opacity-40">Next</button></div>
        </div>}
      </section>

      {/* Full data table is reserved for wide desktop viewports */}
      <div className="hidden w-full rounded-xl border border-slate-200 bg-white shadow-sm xl:block">
        <table className="w-full table-fixed divide-y divide-slate-100 text-sm">
          <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            <tr>
              <th className="w-9 px-2 py-3"><input type="checkbox" checked={allPageSelected} onChange={togglePageSelection} aria-label="Select page" className="h-4 w-4 rounded border-slate-300" /></th>
              <th className="w-[18%] px-2 py-3">Employee</th>
              <th className="w-[14%] px-2 py-3">Role & team</th>
              <th className="w-[10%] px-2 py-3">Joining</th>
              <th className="w-[14%] px-2 py-3">Checklist progress</th>
              <th className="w-[13%] px-2 py-3">Manager / buddy</th>
              <th className="w-[10%] px-2 py-3">Checks & access</th>
              <th className="w-[11%] px-2 py-3">Status</th>
              <th className="w-[100px] px-2 py-3 text-center">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              Array.from({ length: 6 }).map((_, i) => (
                <tr key={`sk-${i}`} className="animate-pulse">
                  {Array.from({ length: 9 }).map((__, j) => <td key={j} className="px-3 py-4"><div className="h-4 w-20 rounded bg-slate-100" /></td>)}
                </tr>
              ))
            ) : error && !rows.length ? (
              <tr><td colSpan={9} className="px-4 py-10 text-center text-sm text-slate-400">Could not load onboarding employees — retry above.</td></tr>
            ) : !filtered.length ? (
              <tr><td colSpan={9} className="px-4 py-10 text-center"><FiUsers className="mx-auto mb-2 h-8 w-8 text-slate-300" /><p className="text-sm font-medium text-slate-600">No onboarding employees match</p><p className="mt-1 text-xs text-slate-400">{rows.length ? 'Try clearing a filter or changing the search text.' : 'New hires created from preboarding or Employees appear here automatically.'}</p></td></tr>
            ) : pageRows.map(r => {
              const st = statusChip(r.onboardingStatus);
              const bg = bgvChip(r.bgvStatus);
              const ac = accessChip(r.accessTier);
              const pct = r.tasksTotal ? Math.round((r.tasksCompleted / r.tasksTotal) * 100) : 0;
              const pendingTasks = r.tasksPending ?? Math.max(0, r.tasksTotal - r.tasksCompleted);
              const canClose = pendingTasks === 0 && r.closureStatus !== 'closed';
              const isHold = r.onboardingStatus === 'on_hold';
              const holdHidden = r.onboardingStatus === 'completed' || r.onboardingStatus === 'cancelled';
              return (
                <tr key={r.id} className="align-middle transition-colors hover:bg-emerald-50/40">
                  <td className="px-3 py-4"><input type="checkbox" checked={selected.has(r.id)} onChange={() => setSelected(prev => { const n = new Set(prev); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); return n; })} aria-label={`Select ${r.name}`} className="h-4 w-4 rounded border-slate-300" /></td>
                  <td className="px-2 py-3"><div className="flex min-w-0 items-center gap-2"><div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-xs font-bold text-emerald-700">{r.name.split(/\s+/).map(part => part[0]).slice(0, 2).join('').toUpperCase()}</div><div className="min-w-0"><Link href={`/onboarding/employees/${r.id}`} className="block truncate text-sm font-semibold text-slate-900 hover:text-emerald-700">{r.name}</Link><p className="mt-0.5 truncate text-[11px] text-slate-500">{r.employeeId || r.email || 'Employee record'}</p></div></div></td>
                  <td className="px-2 py-3"><p className="truncate text-xs font-medium text-slate-800">{r.designation || '—'}</p><p className="mt-0.5 truncate text-[11px] text-slate-500">{r.department || 'No team'}{r.branch ? ` · ${r.branch}` : ''}</p></td>
                  <td className="px-2 py-3"><p className="text-xs font-medium text-slate-700">{fmtDate(r.dateOfJoining)}</p><p className="mt-0.5 text-[10px] text-slate-500">Due {fmtDate(r.targetCompletionDate)}</p></td>
                  <td className="px-2 py-3"><div className="flex items-center justify-between gap-1 text-[10px]"><span className="truncate font-semibold text-slate-700">{r.tasksCompleted}/{r.tasksTotal} tasks</span><span className="font-bold text-slate-900">{pct}%</span></div><div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className={`h-full rounded-full transition-all ${pct === 100 ? 'bg-emerald-500' : pct >= 50 ? 'bg-amber-400' : 'bg-sky-500'}`} style={{ width: `${pct}%` }} /></div><p className="mt-1 text-[10px] text-slate-500">{pendingTasks} pending{r.tasksOverdue > 0 && <span className="font-semibold text-rose-600"> · {r.tasksOverdue} overdue</span>}</p></td>
                  <td className="px-2 py-3"><p className="truncate text-[11px] font-medium text-slate-700">{r.manager || 'Manager not assigned'}</p><p className="mt-1 truncate text-[11px] text-slate-500">Buddy: {r.buddy || 'Not assigned'}</p></td>
                  <td className="px-2 py-3"><span className={`inline-block max-w-full truncate rounded-full px-2 py-1 text-[10px] font-semibold ${bg.cls}`}>{bg.label}</span><p className="mt-1.5 truncate text-[10px] text-slate-500">{ac.label}</p></td>
                  <td className="px-2 py-3"><span className={`inline-flex max-w-full truncate rounded-full px-2 py-1 text-[10px] font-semibold ${st.cls}`}>{st.label}</span></td>
                  <td className="px-2 py-3 text-center"><Link href={`/onboarding/employees/${r.id}`} aria-label={`Open ${r.name} profile`} className="inline-flex h-8 items-center justify-center rounded-lg bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-700">Open</Link></td>
                </tr>
              );
            })}
          </tbody>
        </table>

        {/* Pagination */}
        {!loading && filtered.length > 0 && (
          <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3">
            <p className="flex items-center gap-3 text-xs text-slate-500">
              {selected.size > 0 && (
                <button onClick={handleBulkReminder} disabled={bulkBusy} className="inline-flex min-h-[44px] items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-2.5 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"><FiBell className="h-3 w-3" /> Bulk reminder ({selected.size})</button>
              )}
              Page {page} of {totalPages} — {filtered.length} employee{filtered.length === 1 ? '' : 's'}
            </p>
            <div className="flex items-center gap-1.5">
              <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page <= 1}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-40">
                <FiChevronLeft className="h-3.5 w-3.5" /> Prev
              </button>
              <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page >= totalPages}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-40">
                Next <FiChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      <details className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
        <summary className="cursor-pointer text-xs font-semibold text-slate-600">Status guide</summary>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          {Object.entries(STATUS_CHIPS).map(([k, v]) => (
            <span key={k} className="inline-flex items-center gap-1.5 text-xs text-slate-600">
              <span className={`h-2.5 w-2.5 rounded-full ${v.dot}`} /> {v.label}
            </span>
          ))}
        </div>
      </details>

      {/* Assign buddy/manager dialog */}
      {assignFor && (
        <DialogShell title={`Assign ${assignKind === 'buddy' ? 'Buddy' : 'Reporting Manager'}`} onClose={() => setAssignFor(null)}
          footer={
            <>
              <button type="button" onClick={() => setAssignFor(null)} className="min-h-[44px] rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
              <button type="button" onClick={submitAssign} disabled={assigning || !pickerPick}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
                {assigning ? <FiLoader className="h-4 w-4 animate-spin" /> : <FiCheckCircle className="h-4 w-4" />} Assign
              </button>
            </>
          }>
          <p>
            {assignKind === 'buddy'
              ? <>Pick a buddy for <span className="font-semibold text-slate-700">{assignFor.name}</span>. Open day-1 buddy tasks stay in sync with the new assignment.</>
              : <>Pick the reporting manager for <span className="font-semibold text-slate-700">{assignFor.name}</span>.</>}
          </p>
          <input value={pickerSearch} onChange={e => setPickerSearch(e.target.value)} placeholder="Search employees…"
            className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm focus:border-emerald-400 focus:outline-none" />
          <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-200">
            {pickerLoading ? (
              <div className="flex items-center justify-center gap-2 py-8 text-sm text-slate-400"><FiLoader className="h-4 w-4 animate-spin" /> Loading employees…</div>
            ) : pickerList.filter(e => `${e.firstName} ${e.lastName} ${e.employeeId}`.toLowerCase().includes(pickerSearch.toLowerCase())).length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-400">No employees found</p>
            ) : (
              pickerList
                .filter(e => `${e.firstName} ${e.lastName} ${e.employeeId}`.toLowerCase().includes(pickerSearch.toLowerCase()))
                .slice(0, 50)
                .map(e => (
                  <button key={e.id} type="button" onClick={() => setPickerPick(e.id)}
                    className={`flex min-h-[44px] w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-emerald-50 ${pickerPick === e.id ? 'bg-emerald-50 font-semibold text-emerald-800' : 'text-slate-700'}`}>
                    <span>{e.firstName} {e.lastName}</span>
                    <span className="font-mono text-[11px] text-slate-400">{e.employeeId}</span>
                  </button>
                ))
            )}
          </div>
        </DialogShell>
      )}

      {/* Assign template dialog */}
      {tplFor && (
        <DialogShell title={`Assign Onboarding Template — ${tplFor.name}`} onClose={() => setTplFor(null)}
          footer={
            <>
              <button type="button" onClick={() => setTplFor(null)} className="min-h-[44px] rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
              <button type="button" onClick={submitTemplate} disabled={tplBusy || !tplPick || tplLoading}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
                {tplBusy ? <FiLoader className="h-4 w-4 animate-spin" /> : <FiClipboard className="h-4 w-4" />} Apply template
              </button>
            </>
          }>
          <p>Pick a checklist package for <span className="font-semibold text-slate-700">{tplFor.name}</span>. Tasks already on the checklist (same text) are skipped, not duplicated.</p>
          <div className="max-h-72 overflow-y-auto rounded-lg border border-slate-200">
            {tplLoading ? (
              <div className="flex items-center justify-center gap-2 py-8 text-sm text-slate-400"><FiLoader className="h-4 w-4 animate-spin" /> Loading template packages…</div>
            ) : tplList.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-400">No template packages available</p>
            ) : (
              tplList.map(p => (
                <button key={p.id} type="button" onClick={() => setTplPick(p.id)}
                  className={`flex min-h-[44px] w-full flex-col gap-0.5 border-b border-slate-100 px-3 py-2.5 text-left last:border-b-0 hover:bg-emerald-50 ${tplPick === p.id ? 'bg-emerald-50' : ''}`}>
                  <span className="flex items-center justify-between gap-2">
                    <span className={`text-sm ${tplPick === p.id ? 'font-bold text-emerald-800' : 'font-semibold text-slate-700'}`}>{p.name}</span>
                    <span className="flex-shrink-0 text-[11px] font-medium text-slate-500">{p.tasks?.length ?? 0} tasks · {p.targetDays ?? '—'} target days</span>
                  </span>
                  {p.description && <span className="text-[11px] leading-snug text-slate-400">{p.description}</span>}
                </button>
              ))
            )}
          </div>
        </DialogShell>
      )}

      {/* Extend due date dialog */}
      {extFor && (
        <DialogShell title={`Extend Due Dates — ${extFor.name}`} onClose={() => setExtFor(null)}
          footer={
            <>
              <button type="button" onClick={() => setExtFor(null)} className="min-h-[44px] rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
              <button type="button" onClick={submitExtend} disabled={extBusy || extLoading}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
                {extBusy ? <FiLoader className="h-4 w-4 animate-spin" /> : <FiCalendar className="h-4 w-4" />} Extend {extTasks.length} task{extTasks.length === 1 ? '' : 's'}
              </button>
            </>
          }>
          <p>Shifts the due date of every open task (status not completed / waived / skipped — first 20) by the same number of days. Tasks without a due date are set from today.</p>
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
              Days
              <input type="number" min={1} max={30} value={extDays} onChange={e => setExtDays(e.target.value)}
                className="w-24 rounded-lg border border-slate-200 px-3 py-2.5 text-sm focus:border-emerald-400 focus:outline-none" />
            </label>
            <span className="text-xs text-slate-400">1–30 days</span>
            {extLoading && <span className="inline-flex items-center gap-1.5 text-xs text-slate-400"><FiLoader className="h-3.5 w-3.5 animate-spin" /> counting open tasks…</span>}
            {!extLoading && <span className="text-xs font-semibold text-emerald-700">{extTasks.length} open task{extTasks.length === 1 ? '' : 's'} in scope</span>}
          </div>
          <textarea value={extReason} onChange={e => setExtReason(e.target.value)} rows={2} placeholder="Reason (required) — e.g. joining date moved by two weeks"
            className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm focus:border-emerald-400 focus:outline-none" />
        </DialogShell>
      )}

      {/* On hold dialog */}
      {holdFor && (
        <DialogShell title={`Put Onboarding On Hold — ${holdFor.name}`} onClose={() => setHoldFor(null)}
          footer={
            <>
              <button type="button" onClick={() => setHoldFor(null)} className="min-h-[44px] rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
              <button type="button" onClick={submitHold} disabled={holdBusy}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-orange-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-orange-600 disabled:opacity-50">
                {holdBusy ? <FiLoader className="h-4 w-4 animate-spin" /> : <FiPauseCircle className="h-4 w-4" />} Set On Hold
              </button>
            </>
          }>
          <p>The employee&apos;s onboarding status becomes <span className="font-semibold text-orange-600">On Hold</span>. Use <span className="font-semibold">Resume</span> on the row to return it to <span className="font-semibold">In Progress</span> — the checklist is untouched.</p>
          <textarea value={holdReason} onChange={e => setHoldReason(e.target.value)} rows={2} placeholder="Reason (optional) — e.g. DOJ postponed, awaiting document clearance"
            className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm focus:border-emerald-400 focus:outline-none" />
        </DialogShell>
      )}
    </div>
  );
}

export default function EmployeeOnboardingListPage() {
  return (
    <Suspense fallback={
      <div className="flex min-h-[40vh] items-center justify-center gap-2 text-sm text-slate-400">
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-slate-300 border-t-emerald-500" /> Loading list…
      </div>
    }>
      <ListInner />
    </Suspense>
  );
}
