'use client';

/**
 * TASK 4-c — ASSET & IT ALLOCATION (BRD §8.6).
 *
 * Rebuilt around the shared employee picker (?employeeId= deep-link still
 * honoured) with three inner tabs plus the existing IT setup task queue:
 *
 *   1. Asset Allocation — allocate available inventory to the new hire (POST),
 *      acknowledge receipt / record returns (PATCH). HR/IT get a cross-
 *      employee overview table when no employee is selected; the allocation
 *      form is HR/Admin/IT-only (409 conflicts surface the server message).
 *   2. IT Account Provisioning — §8.6B structured account record (corporate
 *      email, login username, application/software access, VPN, role profile,
 *      start date, status) upserted via PUT. Completing it auto-closes the
 *      linked it_setup email/access tasks server-side.
 *   3. Access Provisioning Workflow — §8.6C five-step stepper derived from
 *      live data (it_setup tasks, provisioning record, asset summary).
 *   4. IT Setup Tasks — the task-engine queue (Start · Submit evidence ·
 *      Complete via PATCH /api/onboarding/[id]) with overdue chips.
 *
 * Role gating: HR/IT (incl. it_admin) get everything; manager is read-only
 * (no form buttons); employees see their own assets with an Acknowledge
 * action. No passwords are issued here. Server 403/409 messages surface
 * verbatim via toasts.
 */
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import toast from 'react-hot-toast';
import {
  FiArrowLeft, FiCalendar, FiCheck, FiCheckCircle, FiClock, FiCpu,
  FiExternalLink, FiHardDrive, FiInfo, FiKey, FiList, FiMonitor, FiPackage,
  FiPlay, FiRefreshCw, FiRotateCcw, FiShield, FiUserCheck,
} from 'react-icons/fi';
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { useAuthStore } from '@/store/authStore';
import { Panel, StatCard } from '@/components/dashboard/smarthr-widgets';
import { EmployeePicker, getAuthHeaders, fmtDate } from '@/components/onboarding/employee-picker';

const HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin', 'hrhead'];
const IT_ROLES = [...HR_ROLES, 'it_admin'];
const DONE_SET = ['completed', 'waived', 'skipped'];
const CONDITIONS = ['new', 'good', 'fair', 'poor'];
const VPN_OPTIONS = ['required', 'granted', 'not_required'];
const PROV_STATUSES = ['pending', 'in_progress', 'completed', 'failed'];

const INPUT_CLS =
  'w-full min-h-[44px] rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-700 shadow-sm placeholder:text-slate-400 focus:border-emerald-400 focus:outline-none focus:ring-1 focus:ring-emerald-300';
const BTN_GHOST =
  'inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50';
const BTN_EMERALD =
  'inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50';

/* ---------- types (verified against /api/onboarding/asset-allocations + it-provisioning) ---------- */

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
  submittedAt?: string | null;
  completedDate?: string | null;
  employee?: { firstName?: string; lastName?: string; employeeId?: string } | null;
}

interface AssetRef {
  id: string;
  name: string;
  assetTag: string;
  category: string;
  brand?: string | null;
  model?: string | null;
  serialNumber?: string | null;
  condition?: string | null;
  status?: string | null;
}

/** Employee-scoped assignment (nested asset) or flattened HR overview row. */
interface Assignment {
  id: string;
  asset?: AssetRef | null;
  assetName?: string | null;
  assetTag?: string | null;
  assetCategory?: string | null;
  brand?: string | null;
  model?: string | null;
  serialNumber?: string | null;
  employeeId?: string | null;
  employeeName?: string | null;
  employeeCode?: string | null;
  assignedDate?: string | null;
  expectedReturn?: string | null;
  condition?: string | null;
  accessories?: string | null;
  issuedByName?: string | null;
  acknowledgedAt?: string | null;
  acknowledgedByName?: string | null;
  status: string;
  notes?: string | null;
}

interface AssetSummary { allocated: number; acknowledged: number; returned: number; tasksOpen: number; }
interface OverviewStats { allocated: number; acknowledged: number; available: number; pendingSetup: number; }

interface EmpAssetData {
  assignments: Assignment[];
  availableAssets: AssetRef[];
  tasks: Task[];
  summary: AssetSummary;
}

interface OverviewData { assignments: Assignment[]; stats: OverviewStats; }

interface ProvisioningRecord {
  id: string;
  emailId?: string | null;
  loginUsername?: string | null;
  applicationAccess?: string | null;
  roleProfile?: string | null;
  vpnAccess?: string | null;
  softwareAccess?: string | null;
  accessStartDate?: string | null;
  provisionedByName?: string | null;
  status?: string | null;
  notes?: string | null;
  updatedAt?: string | null;
}

interface ProvisioningEmployee {
  id: string;
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  employeeId?: string | null;
}

/* ---------- chips & small presentational helpers ---------- */

function chipCls(status: string): string {
  const map: Record<string, string> = {
    pending: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200',
    in_progress: 'bg-cyan-50 text-cyan-700 ring-1 ring-cyan-200',
    submitted: 'bg-violet-50 text-violet-700 ring-1 ring-violet-200',
    completed: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200',
    blocked: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200',
    failed: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200',
    waived: 'bg-slate-100 text-slate-500 ring-1 ring-slate-200',
    skipped: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200',
    assigned: 'bg-cyan-50 text-cyan-700 ring-1 ring-cyan-200',
    returned: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200',
    lost: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200',
    new: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200',
    good: 'bg-sky-50 text-sky-700 ring-1 ring-sky-200',
    fair: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200',
    poor: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200',
    granted: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200',
    required: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200',
    not_required: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200',
  };
  return map[status] || 'bg-slate-100 text-slate-600 ring-1 ring-slate-200';
}

function labelize(s?: string | null): string {
  if (!s) return '—';
  return s.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

function Chip({ label, cls }: { label: string; cls: string }) {
  return <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-semibold ${cls}`}>{label}</span>;
}

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-semibold text-slate-600">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-slate-400">{hint}</span>}
    </label>
  );
}

function ReadField({ label, value }: { label: string; value?: string | null }) {
  return (
    <div className="rounded-lg bg-slate-50 px-3 py-2">
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</dt>
      <dd className="mt-0.5 break-words text-sm font-medium text-slate-700">{value || '—'}</dd>
    </div>
  );
}

function EmptyCard({ icon: Icon, title, body }: { icon: React.ComponentType<{ className?: string }>; title: string; body: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-14 text-center shadow-sm">
      <Icon className="mx-auto mb-2 h-8 w-8 text-slate-300" />
      <p className="text-sm font-semibold text-slate-600">{title}</p>
      <p className="mx-auto mt-1 max-w-md text-xs text-slate-400">{body}</p>
    </div>
  );
}

function Spinner() {
  return <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden />;
}

/* ---------- tab + workflow definitions ---------- */

type TabKey = 'assets' | 'accounts' | 'workflow' | 'tasks';

const TABS: Array<{ key: TabKey; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { key: 'assets', label: 'Asset Allocation', icon: FiMonitor },
  { key: 'accounts', label: 'IT Account Provisioning', icon: FiKey },
  { key: 'workflow', label: 'Access Provisioning Workflow', icon: FiShield },
  { key: 'tasks', label: 'IT Setup Tasks', icon: FiList },
];

const WORKFLOW_STEPS: Array<{ key: string; label: string; caption: string; hint: string }> = [
  { key: 'hr', label: 'HR Confirms Employee Creation', caption: 'Onboarding checklist with IT setup tasks generated', hint: 'Apply an onboarding template with IT setup tasks to this new hire.' },
  { key: 'accounts', label: 'IT Creates Accounts', caption: 'Corporate email & system login provisioned', hint: 'Fill the record in the IT Account Provisioning tab.' },
  { key: 'assets', label: 'IT Allocates Assets', caption: 'Devices & accessories issued to the employee', hint: 'Issue assets in the Asset Allocation tab.' },
  { key: 'ack', label: 'Employee Acknowledgement', caption: 'New hire confirms receipt of allocated assets', hint: 'Employee acknowledges — or HR records it on their behalf.' },
  { key: 'done', label: 'IT Onboarding Completed', caption: 'Provisioning completed & all IT setup tasks closed', hint: 'Mark provisioning completed and close all IT setup tasks.' },
];

const ALLOC_DEFAULTS = { assetId: '', condition: 'good', accessories: '', expectedReturn: '', notes: '' };
const PROV_DEFAULTS = {
  emailId: '', loginUsername: '', applicationAccess: '', roleProfile: '',
  vpnAccess: 'required', softwareAccess: '', accessStartDate: '', status: 'pending', notes: '',
};

/* ---------- page ---------- */

function AssetsInner() {
  const searchParams = useSearchParams();
  const { user } = useAuthStore();
  const isHr = useMemo(() => HR_ROLES.includes(user?.role || ''), [user]);
  const isIt = useMemo(() => IT_ROLES.includes(user?.role || ''), [user]); // allocate + provision
  const isManagerial = useMemo(() => isHr || user?.role === 'manager', [isHr, user]);
  const ownEmployeeId = user?.employee?.id || null;

  const [tab, setTab] = useState<TabKey>('assets');
  const [employeeId, setEmployeeId] = useState('');
  const [empName, setEmpName] = useState('');

  const [empData, setEmpData] = useState<EmpAssetData | null>(null);
  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [provRecord, setProvRecord] = useState<ProvisioningRecord | null>(null);

  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [alloc, setAlloc] = useState(ALLOC_DEFAULTS);
  const [allocBusy, setAllocBusy] = useState(false);
  const [prov, setProv] = useState(PROV_DEFAULTS);
  const [provBusy, setProvBusy] = useState(false);

  const [busyId, setBusyId] = useState<string | null>(null); // task-engine rows
  const [rowBusy, setRowBusy] = useState<string | null>(null); // assignment rows
  const [evTask, setEvTask] = useState<Task | null>(null);
  const [evidence, setEvidence] = useState('');

  /* ?employeeId= preselect; employees land on their own assets */
  useEffect(() => {
    const t = setTimeout(() => {
      const fromUrl = searchParams.get('employeeId');
      if (fromUrl) { setEmployeeId(fromUrl); return; }
      if (!isIt && !isManagerial && ownEmployeeId) setEmployeeId(ownEmployeeId);
    }, 0); // deferred — avoids sync setState in effect
    return () => clearTimeout(t);
  }, [searchParams, isIt, isManagerial, ownEmployeeId]);

  /* Prefill the provisioning form from the loaded record (employee.email fallback). */
  const applyProvForm = useCallback((rec: ProvisioningRecord | null, emp: ProvisioningEmployee | null) => {
    setProv({
      emailId: rec?.emailId || emp?.email || '',
      loginUsername: rec?.loginUsername || '',
      applicationAccess: rec?.applicationAccess || '',
      roleProfile: rec?.roleProfile || '',
      vpnAccess: rec?.vpnAccess || 'required',
      softwareAccess: rec?.softwareAccess || '',
      accessStartDate: rec?.accessStartDate ? String(rec.accessStartDate).slice(0, 10) : '',
      status: rec?.status || 'pending',
      notes: rec?.notes || '',
    });
  }, []);

  const load = async () => {
    setRefreshing(true);
    setError(null);
    const safe = async (fn: () => Promise<void>): Promise<string | null> => {
      try { await fn(); return null; }
      catch (e: unknown) { return e instanceof Error ? e.message : 'Request failed'; }
    };
    const [empErr, provErr, ovErr] = await Promise.all([
      safe(async () => {
        if (!employeeId) { setEmpData(null); return; }
        const res = await fetch(`/api/onboarding/asset-allocations?employeeId=${encodeURIComponent(employeeId)}`, { headers: getAuthHeaders() });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Failed to load asset allocations');
        setEmpData(json as EmpAssetData);
      }),
      safe(async () => {
        if (!employeeId) { setProvRecord(null); applyProvForm(null, null); return; }
        const res = await fetch(`/api/onboarding/it-provisioning?employeeId=${encodeURIComponent(employeeId)}`, { headers: getAuthHeaders() });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Failed to load IT provisioning record');
        const rec = (json.record || null) as ProvisioningRecord | null;
        setProvRecord(rec);
        applyProvForm(rec, (json.employee || null) as ProvisioningEmployee | null);
      }),
      safe(async () => {
        if (!isIt) { setOverview(null); return; }
        const res = await fetch('/api/onboarding/asset-allocations', { headers: getAuthHeaders() });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Failed to load allocation overview');
        setOverview(json as OverviewData);
      }),
    ]);
    if (empErr) { setError(empErr); toast.error(empErr); }
    if (provErr) setProvRecord(null); // non-fatal — record stays editable
    void ovErr; // overview failures are silent (stats degrade to '—')
    setRefreshing(false);
  };

  useEffect(() => {
    const t = setTimeout(() => {
      setLoading(true);
      load().finally(() => setLoading(false));
    }, 0); // deferred — avoids sync setState in effect
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload on employee switch; load always closes over the current employeeId
  }, [employeeId]);

  /* ---------- derived data ---------- */

  const itTasks = useMemo(() => empData?.tasks ?? [], [empData]);
  const openTaskCount = useMemo(() => itTasks.filter(t => !DONE_SET.includes(t.status)).length, [itTasks]);
  const showOverview = isIt && !employeeId;
  const rows = useMemo(
    () => (showOverview ? overview?.assignments : empData?.assignments) ?? [],
    [showOverview, overview, empData],
  );

  const stats = useMemo(() => {
    const s = employeeId ? empData?.summary : undefined;
    const st = overview?.stats;
    const allocated = s ? s.allocated : st ? st.allocated : null;
    const acknowledged = s ? s.acknowledged : st ? st.acknowledged : null;
    const pending = st ? st.pendingSetup : s ? s.tasksOpen : null;
    const ackRate = allocated && allocated > 0 && acknowledged !== null ? Math.round((acknowledged / allocated) * 100) : null;
    return { allocated, acknowledged, pending, ackRate };
  }, [employeeId, empData, overview]);

  const monthLabel = new Date().toLocaleDateString('en-US', { month: 'long' });
  const monthAllocated = useMemo(() => {
    const now = new Date();
    return rows.filter(r => {
      if (!r.assignedDate) return false;
      const d = new Date(r.assignedDate);
      return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
    }).length;
  }, [rows]);

  const availableGroups = useMemo(() => {
    const map = new Map<string, AssetRef[]>();
    for (const a of empData?.availableAssets ?? []) {
      const key = a.category || 'other';
      const arr = map.get(key) || [];
      arr.push(a);
      map.set(key, arr);
    }
    return Array.from(map.entries()).sort((x, y) => x[0].localeCompare(y[0]));
  }, [empData]);

  /* §8.6C stepper — per-step state derived from live data */
  const stepPassed = useMemo(() => {
    const tasks = itTasks;
    const tasksAllDone = tasks.length > 0 && tasks.every(t => DONE_SET.includes(t.status));
    const anyAck = rows.some(r => Boolean(r.acknowledgedAt));
    const rec = provRecord;
    return [
      tasks.length > 0,
      Boolean(rec) && (Boolean(rec.emailId) || rec.status === 'in_progress' || rec.status === 'completed'),
      (empData?.summary.allocated ?? 0) > 0,
      (empData?.summary.acknowledged ?? 0) > 0 || anyAck,
      rec?.status === 'completed' && tasksAllDone,
    ];
  }, [itTasks, rows, provRecord, empData]);
  const stepsDone = stepPassed.filter(Boolean).length;
  const firstOpen = stepPassed.findIndex(p => !p);

  /* ---------- actions ---------- */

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

  const canOperate = (t: Task) => isManagerial || (Boolean(ownEmployeeId) && t.employeeId === ownEmployeeId);

  const submitEvidence = async () => {
    if (!evTask) return;
    const note = evidence.trim();
    if (!note) { toast.error('Add a short evidence note'); return; }
    await patchTask(evTask, { status: 'submitted', evidenceNote: note }, 'Submitted for approval');
    setEvTask(null);
    setEvidence('');
  };

  const rowAction = async (assignmentId: string, action: 'acknowledge' | 'return') => {
    setRowBusy(assignmentId);
    try {
      const res = await fetch('/api/onboarding/asset-allocations', {
        method: 'PATCH', headers: getAuthHeaders(), body: JSON.stringify({ assignmentId, action }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Action failed');
      toast.success(action === 'acknowledge' ? 'Acknowledgement recorded' : 'Return recorded — asset back in inventory');
      load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Action failed');
    } finally {
      setRowBusy(null);
    }
  };

  const submitAllocation = async () => {
    if (!employeeId) { toast.error('Select an employee first'); return; }
    if (!alloc.assetId) { toast.error('Choose an available asset'); return; }
    setAllocBusy(true);
    try {
      const res = await fetch('/api/onboarding/asset-allocations', {
        method: 'POST', headers: getAuthHeaders(),
        body: JSON.stringify({
          employeeId,
          assetId: alloc.assetId,
          condition: alloc.condition,
          accessories: alloc.accessories || undefined,
          expectedReturn: alloc.expectedReturn || undefined,
          notes: alloc.notes || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Allocation failed');
      const assetName = (empData?.availableAssets ?? []).find(a => a.id === alloc.assetId)?.name;
      toast.success(`Asset allocated${assetName ? ` — ${assetName}` : ''}`);
      setAlloc(ALLOC_DEFAULTS);
      load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Allocation failed'); // 409 message surfaces verbatim
    } finally {
      setAllocBusy(false);
    }
  };

  const saveProvisioning = async () => {
    if (!employeeId) { toast.error('Select an employee first'); return; }
    setProvBusy(true);
    try {
      const res = await fetch('/api/onboarding/it-provisioning', {
        method: 'PUT', headers: getAuthHeaders(),
        body: JSON.stringify({
          employeeId,
          emailId: prov.emailId,
          loginUsername: prov.loginUsername,
          applicationAccess: prov.applicationAccess,
          roleProfile: prov.roleProfile,
          vpnAccess: prov.vpnAccess,
          softwareAccess: prov.softwareAccess,
          accessStartDate: prov.accessStartDate || undefined,
          status: prov.status,
          notes: prov.notes,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to save provisioning');
      toast.success(prov.status === 'completed' ? 'Provisioning completed — linked IT tasks auto-closed' : 'Provisioning saved');
      load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to save provisioning');
    } finally {
      setProvBusy(false);
    }
  };

  /* row-level permission helpers */
  const canAckRow = (r: Assignment) =>
    r.status === 'assigned' && !r.acknowledgedAt &&
    (isIt || (Boolean(ownEmployeeId) && r.employeeId === ownEmployeeId));
  const canReturnRow = (r: Assignment) => isIt && r.status === 'assigned';

  const tableHeadCls = 'sticky top-0 z-10 bg-slate-50 px-3 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500';
  const tableCellCls = 'px-3 py-2.5 align-middle';
  const overdue = (t: Task) => Boolean(t.dueDate) && !DONE_SET.includes(t.status) && new Date(t.dueDate as string) < new Date();

  return (
    <div className="space-y-4">
      {/* Header banner */}
      <div className="rounded-2xl bg-slate-950 px-5 py-5 text-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link href="/onboarding" className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-3 py-2 text-xs font-semibold hover:bg-white/25">
              <FiArrowLeft className="h-3.5 w-3.5" /> Dashboard
            </Link>
            <div>
              <h1 className="text-2xl font-bold tracking-tight">Equipment assignment board</h1>
              <p className="mt-1 text-sm text-slate-300">Move each hire&apos;s setup forward and see exactly who owns the next step.</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Link href="/assets" className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-3 py-2 text-xs font-semibold hover:bg-white/25">
              <FiExternalLink className="h-3.5 w-3.5" /> Asset inventory
            </Link>
            <button
              onClick={load}
              disabled={!employeeId && !isIt}
              className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-3 py-2 text-xs font-semibold hover:bg-white/25 disabled:opacity-50"
            >
              <FiRefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} /> Refresh
            </button>
          </div>
        </div>
      </div>

      {/* Rules note */}
      <div className="flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3">
        <FiShield className="mt-0.5 h-4 w-4 flex-shrink-0 text-sky-600" />
        <p className="text-sm font-medium text-sky-800">
          No passwords are issued here — credentials are shared over a secure channel. Acknowledgements and returns are logged against each allocation.
        </p>
      </div>

      {/* Shared employee picker (drives every tab) */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Employee</span>
        <EmployeePicker value={employeeId} onPick={e => { setEmployeeId(e ? e.id : ''); setEmpName(e ? e.name : ''); }} />
        {employeeId && (
          <Link href={`/onboarding/employees/${employeeId}`} className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline">
            <FiExternalLink className="h-3 w-3" /> Profile
          </Link>
        )}
        {empName && <span className="text-xs text-slate-500">{empName}</span>}
      </div>

      {/* Error banner */}
      {error && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3">
          <span className="text-sm font-medium text-rose-700">{error}</span>
          <button onClick={load} className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700">Retry</button>
        </div>
      )}

      {/* Stats */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard
          label="Total Assets Allocated"
          value={stats.allocated ?? '—'}
          sub={showOverview ? 'Currently assigned (all employees)' : 'Currently assigned to the employee'}
          icon={<FiMonitor className="h-5 w-5" />}
          bg="bg-emerald-100 text-emerald-600"
          ring="ring-emerald-200"
        />
        <StatCard
          label="Allocated This Month"
          value={monthAllocated}
          sub={`New allocations in ${monthLabel}`}
          icon={<FiCalendar className="h-5 w-5" />}
          bg="bg-teal-100 text-teal-600"
          ring="ring-teal-200"
        />
        <StatCard
          label="Pending Allocations"
          value={stats.pending ?? '—'}
          sub={showOverview ? 'IT setup tasks pending setup' : 'Open IT setup tasks'}
          icon={<FiClock className="h-5 w-5" />}
          bg="bg-amber-100 text-amber-600"
          ring="ring-amber-200"
        />
        <StatCard
          label="Acknowledgement Rate"
          value={stats.ackRate === null ? '—' : `${stats.ackRate}%`}
          sub={stats.allocated && stats.acknowledged !== null ? `${stats.acknowledged}/${stats.allocated} acknowledged` : 'No allocations yet'}
          icon={<FiUserCheck className="h-5 w-5" />}
          bg="bg-sky-100 text-sky-600"
          ring="ring-sky-200"
        />
      </div>

      {/* Inner tabs — underline style, horizontal scroll on mobile */}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="flex min-w-max border-b border-slate-100 px-2" role="tablist" aria-label="Asset & IT allocation sections">
          {TABS.map(t => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              onClick={() => setTab(t.key)}
              className={`-mb-px flex min-h-[44px] min-w-[150px] items-center justify-center gap-2 whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-semibold transition-colors ${
                tab === t.key ? 'border-emerald-500 text-emerald-700' : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <t.icon className="h-4 w-4" /> {t.label}
              {t.key === 'tasks' && openTaskCount > 0 && (
                <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-700">{openTaskCount}</span>
              )}
            </button>
          ))}
        </div>
      </div>

      <section className="space-y-3">
        <div><h2 className="text-base font-bold text-slate-900">Work board</h2><p className="mt-1 text-xs text-slate-500">Move each hire&apos;s setup forward and see who owns the next step.</p></div>
        <div className="grid gap-3 xl:grid-cols-4">
          {[
            ['Needs planning', 'bg-slate-100', rows.filter(r => !r.status || ['pending','requested'].includes(r.status)), 'Choose equipment'],
            ['IT preparing', 'bg-blue-50', rows.filter(r => ['assigned','in_progress'].includes(r.status)), 'Track setup'],
            ['Handoff due', 'bg-amber-50', rows.filter(r => ['issued','ready'].includes(r.status) && !r.acknowledgedAt), 'Record handoff'],
            ['Ready for day one', 'bg-emerald-50', rows.filter(r => Boolean(r.acknowledgedAt) || ['acknowledged','completed'].includes(r.status)), 'View details'],
          ].map(([title, tone, items, action]) => <div key={String(title)} className={`min-h-[250px] rounded-2xl p-3 ${tone}`}><div className="flex items-center justify-between"><h3 className="text-xs font-bold text-slate-800">{title}</h3><span className="rounded-full bg-white/70 px-2 py-1 text-[10px] font-bold text-slate-600">{(items as Assignment[]).length}</span></div><div className="mt-3 space-y-2">{(items as Assignment[]).slice(0, 3).map(row => <div key={row.id} className="rounded-xl border border-white/80 bg-white p-3 shadow-sm"><p className="truncate text-xs font-bold text-slate-800">{row.employeeName || empName || 'New hire'}</p><p className="mt-1 truncate text-[11px] text-slate-500">{row.assetName || row.asset?.name || 'Equipment not selected'}</p><p className="mt-2 text-[10px] text-slate-500">Owner: <span className="font-semibold text-slate-700">{row.issuedByName || 'IT team'}</span></p><button onClick={() => setTab('assets')} className="mt-2 w-full rounded-md bg-emerald-600 px-2 py-1.5 text-[10px] font-bold text-white hover:bg-emerald-700">{action} →</button></div>)}{!(items as Assignment[]).length && <p className="rounded-xl border border-dashed border-slate-300 bg-white/50 p-4 text-center text-[11px] text-slate-500">No assignments here</p>}</div></div>)}
        </div>
      </section>

      {/* ── TAB 1 — Asset Allocation ── */}
      {tab === 'assets' && (
        <div className="space-y-4">
          {isIt && employeeId && (
            <Panel title="Asset Allocation" icon={<FiPackage className="h-4 w-4" />} accent="text-emerald-500">
              <p className="mb-3 text-xs text-slate-500">
                Allocating to <span className="font-semibold text-slate-700">{empName || 'selected employee'}</span> — only
                available inventory is listed; the server rejects double-allocation with a 409.
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="Available Asset">
                  <select className={INPUT_CLS} value={alloc.assetId} onChange={e => setAlloc({ ...alloc, assetId: e.target.value })}>
                    <option value="">Select available asset…</option>
                    {availableGroups.map(([category, assets]) => (
                      <optgroup key={category} label={labelize(category)}>
                        {assets.map(a => (
                          <option key={a.id} value={a.id}>
                            {a.name} — {a.assetTag}{a.serialNumber ? ` — ${a.serialNumber}` : ''}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </Field>
                <Field label="Condition">
                  <select className={INPUT_CLS} value={alloc.condition} onChange={e => setAlloc({ ...alloc, condition: e.target.value })}>
                    {CONDITIONS.map(c => <option key={c} value={c}>{labelize(c)}</option>)}
                  </select>
                </Field>
                <Field label="Accessories" hint="Comma-separated, e.g. Charger, Bag">
                  <input className={INPUT_CLS} value={alloc.accessories} placeholder="Charger, Bag" onChange={e => setAlloc({ ...alloc, accessories: e.target.value })} />
                </Field>
                <Field label="Expected Return (optional)">
                  <input type="date" className={INPUT_CLS} value={alloc.expectedReturn} onChange={e => setAlloc({ ...alloc, expectedReturn: e.target.value })} />
                </Field>
                <div className="sm:col-span-2">
                  <Field label="Notes (optional)">
                    <input className={INPUT_CLS} value={alloc.notes} placeholder="e.g. Issued with spare charger; dock requested later" onChange={e => setAlloc({ ...alloc, notes: e.target.value })} />
                  </Field>
                </div>
              </div>
              <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
                <button type="button" className={BTN_GHOST} onClick={() => setAlloc(ALLOC_DEFAULTS)} disabled={allocBusy}>
                  <FiRotateCcw className="h-4 w-4" /> Reset
                </button>
                <button type="button" className={BTN_EMERALD} onClick={submitAllocation} disabled={allocBusy || !alloc.assetId}>
                  {allocBusy ? <Spinner /> : <FiCheckCircle className="h-4 w-4" />} Save Allocation
                </button>
              </div>
            </Panel>
          )}

          {isIt && !employeeId && (
            <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
              <FiInfo className="mt-0.5 h-4 w-4 flex-shrink-0 text-emerald-600" />
              <p className="text-sm font-medium text-emerald-800">
                Select an employee above to allocate an asset — meanwhile, the overview below lists every active assignment.
              </p>
            </div>
          )}

          {!isIt && !employeeId && (
            <EmptyCard
              icon={FiMonitor}
              title="Select an employee"
              body="Pick a new hire to review their allocated assets, or arrive here via an employee profile link."
            />
          )}

          {(employeeId || showOverview) && (
            <Panel
              title="Asset Allocation Details"
              icon={<FiHardDrive className="h-4 w-4" />}
              accent="text-teal-500"
              action={<span className="text-xs font-medium text-slate-400">{rows.length} assignment{rows.length === 1 ? '' : 's'}</span>}
            >
              <div className="overflow-auto max-h-96 rounded-lg border border-slate-100">
                <table className="min-w-full divide-y divide-slate-100 text-sm">
                  <thead>
                    <tr>
                      {showOverview && <th className={tableHeadCls}>Employee</th>}
                      <th className={tableHeadCls}>Asset Name</th>
                      <th className={tableHeadCls}>Category</th>
                      <th className={tableHeadCls}>Asset Tag</th>
                      <th className={tableHeadCls}>Serial No.</th>
                      <th className={tableHeadCls}>Issue Date</th>
                      <th className={tableHeadCls}>Issued By</th>
                      <th className={tableHeadCls}>Condition</th>
                      <th className={tableHeadCls}>Accessories</th>
                      <th className={tableHeadCls}>Acknowledgement</th>
                      <th className={tableHeadCls}>Status</th>
                      <th className={`${tableHeadCls} text-right`}>Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {loading && !rows.length ? (
                      Array.from({ length: 3 }).map((_, i) => (
                        <tr key={`sk-${i}`} className="animate-pulse">
                          <td className={tableCellCls} colSpan={showOverview ? 12 : 11}><div className="h-4 w-full rounded bg-slate-100" /></td>
                        </tr>
                      ))
                    ) : !rows.length ? (
                      <tr>
                        <td colSpan={showOverview ? 12 : 11} className="px-4 py-10 text-center">
                          <FiPackage className="mx-auto mb-2 h-8 w-8 text-slate-300" />
                          <p className="text-sm font-medium text-slate-600">No assets allocated yet</p>
                          <p className="mt-1 text-xs text-slate-400">
                            {showOverview ? 'Allocations appear here as soon as assets are issued to new joiners.' : 'Use the Asset Allocation form above to issue the first asset.'}
                          </p>
                        </td>
                      </tr>
                    ) : rows.map(r => {
                      const assetName = r.asset?.name ?? r.assetName ?? '—';
                      const category = r.asset?.category ?? r.assetCategory;
                      const tag = r.asset?.assetTag ?? r.assetTag ?? '—';
                      const serial = r.asset?.serialNumber ?? r.serialNumber ?? '—';
                      return (
                        <tr key={r.id} className="hover:bg-emerald-50/30">
                          {showOverview && (
                            <td className={tableCellCls}>
                              <div className="font-semibold text-slate-800">{r.employeeName || '—'}</div>
                              {r.employeeCode && <div className="font-mono text-[11px] text-slate-400">{r.employeeCode}</div>}
                            </td>
                          )}
                          <td className={`${tableCellCls} font-semibold text-slate-800`}>{assetName}</td>
                          <td className={`${tableCellCls} text-xs text-slate-600`}>{labelize(category)}</td>
                          <td className={`${tableCellCls} font-mono text-xs text-slate-600`}>{tag}</td>
                          <td className={`${tableCellCls} font-mono text-xs text-slate-600`}>{serial}</td>
                          <td className={`${tableCellCls} text-xs text-slate-600`}>{fmtDate(r.assignedDate)}</td>
                          <td className={`${tableCellCls} text-xs text-slate-600`}>{r.issuedByName || '—'}</td>
                          <td className={tableCellCls}><Chip label={labelize(r.condition)} cls={chipCls(r.condition || '')} /></td>
                          <td className={`${tableCellCls} max-w-[160px] truncate text-xs text-slate-500`} title={r.accessories || ''}>{r.accessories || <span className="text-slate-300">—</span>}</td>
                          <td className={tableCellCls}>
                            {r.acknowledgedAt ? (
                              <span title={r.acknowledgedByName ? `Acknowledged by ${r.acknowledgedByName}` : undefined}>
                                <Chip label={`Acknowledged · ${fmtDate(r.acknowledgedAt)}`} cls={chipCls('completed')} />
                              </span>
                            ) : (
                              <Chip label="Pending" cls={chipCls('pending')} />
                            )}
                          </td>
                          <td className={tableCellCls}><Chip label={labelize(r.status)} cls={chipCls(r.status)} /></td>
                          <td className={tableCellCls}>
                            <div className="flex flex-wrap items-center justify-end gap-1">
                              {canAckRow(r) && (
                                <button
                                  onClick={() => rowAction(r.id, 'acknowledge')}
                                  disabled={rowBusy === r.id}
                                  className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-3 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
                                >
                                  <FiCheckCircle className="h-3.5 w-3.5" /> Acknowledge
                                </button>
                              )}
                              {canReturnRow(r) && (
                                <button
                                  onClick={() => rowAction(r.id, 'return')}
                                  disabled={rowBusy === r.id}
                                  className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                                >
                                  <FiRotateCcw className="h-3.5 w-3.5" /> Return
                                </button>
                              )}
                              {!canAckRow(r) && !canReturnRow(r) && <span className="text-[11px] text-slate-300">—</span>}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}
        </div>
      )}

      {/* ── TAB 2 — IT Account Provisioning ── */}
      {tab === 'accounts' && (
        <div className="space-y-4">
          {!employeeId ? (
            <EmptyCard
              icon={FiKey}
              title="Select an employee"
              body="Pick a new hire to load (or create) their IT provisioning record — corporate email, login, access profile and VPN."
            />
          ) : (
            <>
              {provRecord?.status === 'completed' && (
                <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
                  <FiCheckCircle className="mt-0.5 h-4 w-4 flex-shrink-0 text-emerald-600" />
                  <p className="text-sm font-semibold text-emerald-800">Access provisioning completed — accounts issued.</p>
                </div>
              )}
              {isIt ? (
                <Panel
                  title="IT Account Provisioning"
                  icon={<FiCpu className="h-4 w-4" />}
                  accent="text-emerald-500"
                  action={provRecord ? <Chip label={labelize(provRecord.status)} cls={chipCls(provRecord.status || '')} /> : <span className="text-xs text-slate-400">No record yet</span>}
                >
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Field label="Employee Email ID">
                      <input className={INPUT_CLS} value={prov.emailId} placeholder="firstname.lastname@company.com" onChange={e => setProv({ ...prov, emailId: e.target.value })} />
                    </Field>
                    <Field label="Login Username">
                      <input className={INPUT_CLS} value={prov.loginUsername} placeholder="e.g. firstname.l" onChange={e => setProv({ ...prov, loginUsername: e.target.value })} />
                    </Field>
                    <Field label="Application Access" hint="Comma-separated, e.g. HRMS, CRM, Jira">
                      <input className={INPUT_CLS} value={prov.applicationAccess} placeholder="HRMS, CRM, Jira" onChange={e => setProv({ ...prov, applicationAccess: e.target.value })} />
                    </Field>
                    <Field label="Role / Permission Profile">
                      <input className={INPUT_CLS} value={prov.roleProfile} placeholder="e.g. Standard Employee" onChange={e => setProv({ ...prov, roleProfile: e.target.value })} />
                    </Field>
                    <Field label="VPN Access">
                      <select className={INPUT_CLS} value={prov.vpnAccess} onChange={e => setProv({ ...prov, vpnAccess: e.target.value })}>
                        {VPN_OPTIONS.map(v => <option key={v} value={v}>{labelize(v)}</option>)}
                      </select>
                    </Field>
                    <Field label="Software Access" hint="Comma-separated, e.g. Office 365, Figma">
                      <input className={INPUT_CLS} value={prov.softwareAccess} placeholder="Office 365, Figma" onChange={e => setProv({ ...prov, softwareAccess: e.target.value })} />
                    </Field>
                    <Field label="System Access Start Date">
                      <input type="date" className={INPUT_CLS} value={prov.accessStartDate} onChange={e => setProv({ ...prov, accessStartDate: e.target.value })} />
                    </Field>
                    <Field label="Provisioning Status">
                      <select className={INPUT_CLS} value={prov.status} onChange={e => setProv({ ...prov, status: e.target.value })}>
                        {PROV_STATUSES.map(s => <option key={s} value={s}>{labelize(s)}</option>)}
                      </select>
                    </Field>
                    <div className="sm:col-span-2">
                      <Field label="Notes" hint="Saving with status “Completed” auto-closes the linked email/access setup tasks.">
                        <textarea className={INPUT_CLS} rows={2} value={prov.notes} placeholder="e.g. Credentials handed over on day 1 by IT helpdesk" onChange={e => setProv({ ...prov, notes: e.target.value })} />
                      </Field>
                    </div>
                  </div>
                  {provRecord && (
                    <p className="mt-3 text-xs text-slate-500">
                      Provisioned by <span className="font-semibold text-slate-700">{provRecord.provisionedByName || '—'}</span>
                      {' • '}{fmtDate(provRecord.updatedAt || provRecord.accessStartDate)}
                    </p>
                  )}
                  <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
                    <button type="button" className={BTN_EMERALD} onClick={saveProvisioning} disabled={provBusy}>
                      {provBusy ? <Spinner /> : <FiCheckCircle className="h-4 w-4" />} Save Provisioning
                    </button>
                  </div>
                </Panel>
              ) : (
                <Panel
                  title="IT Account Provisioning"
                  icon={<FiCpu className="h-4 w-4" />}
                  accent="text-emerald-500"
                  action={provRecord ? <Chip label={labelize(provRecord.status)} cls={chipCls(provRecord.status || '')} /> : undefined}
                >
                  {provRecord ? (
                    <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <ReadField label="Employee Email ID" value={provRecord.emailId} />
                      <ReadField label="Login Username" value={provRecord.loginUsername} />
                      <ReadField label="Application Access" value={provRecord.applicationAccess} />
                      <ReadField label="Role / Permission Profile" value={provRecord.roleProfile} />
                      <ReadField label="VPN Access" value={labelize(provRecord.vpnAccess)} />
                      <ReadField label="Software Access" value={provRecord.softwareAccess} />
                      <ReadField label="System Access Start Date" value={fmtDate(provRecord.accessStartDate)} />
                      <ReadField label="Notes" value={provRecord.notes} />
                    </dl>
                  ) : (
                    <p className="text-sm text-slate-500">No provisioning record yet — IT will publish account details here once set up.</p>
                  )}
                  {provRecord?.provisionedByName && (
                    <p className="mt-3 text-xs text-slate-500">
                      Provisioned by <span className="font-semibold text-slate-700">{provRecord.provisionedByName}</span>
                      {' • '}{fmtDate(provRecord.updatedAt || provRecord.accessStartDate)}
                    </p>
                  )}
                </Panel>
              )}
            </>
          )}
        </div>
      )}

      {/* ── TAB 3 — Access Provisioning Workflow (§8.6C) ── */}
      {tab === 'workflow' && (
        !employeeId ? (
          <EmptyCard
            icon={FiShield}
            title="Select an employee"
            body="The provisioning workflow tracks each stage — from HR checklist to completed IT onboarding — for the chosen new hire."
          />
        ) : (
          <Panel
            title="Access Provisioning Workflow"
            icon={<FiShield className="h-4 w-4" />}
            accent="text-emerald-500"
            action={<span className={`text-xs font-semibold ${stepsDone === WORKFLOW_STEPS.length ? 'text-emerald-600' : 'text-slate-500'}`}>{stepsDone} of {WORKFLOW_STEPS.length} complete</span>}
          >
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
              <div className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-400 transition-all duration-300" style={{ width: `${(stepsDone / WORKFLOW_STEPS.length) * 100}%` }} />
            </div>
            <div className="mt-5">
              {WORKFLOW_STEPS.map((s, i) => {
                const state = stepPassed[i] ? 'done' : i === firstOpen ? 'current' : 'todo';
                const isLast = i === WORKFLOW_STEPS.length - 1;
                return (
                  <div key={s.key} className="relative flex gap-3 pb-5 last:pb-0">
                    {!isLast && (
                      <span aria-hidden className={`absolute left-[17px] top-9 h-[calc(100%-36px)] w-0.5 rounded ${state === 'done' ? 'bg-emerald-300' : 'bg-slate-200'}`} />
                    )}
                    <div
                      className={`relative z-10 flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full text-sm font-bold ${
                        state === 'done'
                          ? 'bg-emerald-500 text-white'
                          : state === 'current'
                            ? 'animate-pulse bg-amber-400 text-white ring-4 ring-amber-100'
                            : 'bg-slate-200 text-slate-500'
                      }`}
                    >
                      {state === 'done' ? <FiCheck className="h-4 w-4" /> : i + 1}
                    </div>
                    <div className="min-w-0 pt-1">
                      <p className={`text-sm font-semibold ${state === 'todo' ? 'text-slate-400' : 'text-slate-800'}`}>{s.label}</p>
                      <p className="text-xs text-slate-500">{s.caption}</p>
                      {state !== 'done' && <p className="mt-0.5 text-[11px] text-slate-400">{s.hint}</p>}
                    </div>
                  </div>
                );
              })}
            </div>
          </Panel>
        )
      )}

      {/* ── TAB 4 — IT Setup Tasks (existing task-engine queue) ── */}
      {tab === 'tasks' && (
        !employeeId ? (
          <EmptyCard
            icon={FiList}
            title="Select an employee"
            body="IT setup tasks from the onboarding checklist appear here — start them, submit evidence, and complete as work is done."
          />
        ) : (
          <Panel title="IT Setup Tasks" icon={<FiList className="h-4 w-4" />} accent="text-emerald-500">
            <p className="mb-3 text-xs text-slate-400">
              Owned by IT — operated by HR/Admin/Manager in this build; the server enforces role rules and 403s are surfaced verbatim.
            </p>
            <div className="overflow-x-auto rounded-lg border border-slate-100">
              <table className="min-w-full divide-y divide-slate-100 text-sm">
                <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className={tableHeadCls}>Task</th>
                    <th className={tableHeadCls}>Status</th>
                    <th className={tableHeadCls}>Due</th>
                    <th className={tableHeadCls}>Evidence note</th>
                    <th className={`${tableHeadCls} text-right`}>Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading && !itTasks.length ? (
                    Array.from({ length: 4 }).map((_, i) => (
                      <tr key={`sk-${i}`} className="animate-pulse">
                        <td className={tableCellCls}><div className="h-4 w-44 rounded bg-slate-100" /></td>
                        <td className={tableCellCls}><div className="h-4 w-20 rounded bg-slate-100" /></td>
                        <td className={tableCellCls}><div className="h-4 w-16 rounded bg-slate-100" /></td>
                        <td className={tableCellCls}><div className="h-4 w-40 rounded bg-slate-100" /></td>
                        <td className={tableCellCls}><div className="ml-auto h-4 w-36 rounded bg-slate-100" /></td>
                      </tr>
                    ))
                  ) : error && !itTasks.length ? (
                    <tr><td colSpan={5} className="px-4 py-10 text-center text-sm text-slate-400">Could not load tasks — retry above.</td></tr>
                  ) : !itTasks.length ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-10 text-center">
                        <FiList className="mx-auto mb-2 h-8 w-8 text-slate-300" />
                        <p className="text-sm font-medium text-slate-600">No IT setup tasks</p>
                        <p className="mt-1 text-xs text-slate-400">Tasks appear here when an onboarding template with IT provisioning is applied.</p>
                      </td>
                    </tr>
                  ) : itTasks.map(t => {
                    const isAck = /acknowledg/i.test(String(t.task || ''));
                    const can = canOperate(t);
                    return (
                      <tr key={t.id} className="hover:bg-emerald-50/30">
                        <td className={tableCellCls}>
                          <div className="font-semibold text-slate-800">{t.task}</div>
                          {isAck && <span className="mt-0.5 inline-block rounded-full bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700 ring-1 ring-sky-200">Employee acknowledgement</span>}
                          {t.notes && <div className="mt-0.5 max-w-[260px] truncate text-xs text-slate-400" title={t.notes}>{t.notes}</div>}
                        </td>
                        <td className={tableCellCls}><Chip label={labelize(t.status)} cls={chipCls(t.status)} /></td>
                        <td className={tableCellCls}>
                          <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
                            {fmtDate(t.dueDate)}
                            {overdue(t) && <Chip label="Overdue" cls="bg-rose-50 text-rose-700 ring-1 ring-rose-200" />}
                          </div>
                        </td>
                        <td className={`${tableCellCls} max-w-[220px] truncate text-xs text-slate-500`} title={t.evidenceNote || ''}>
                          {t.evidenceNote || <span className="text-slate-300">—</span>}
                        </td>
                        <td className={tableCellCls}>
                          <div className="flex flex-wrap items-center justify-end gap-1">
                            {!can ? (
                              <span className="text-[11px] text-slate-300">No actions</span>
                            ) : isAck ? (
                              DONE_SET.includes(t.status) ? (
                                <span className="text-[11px] text-slate-400">Acknowledged</span>
                              ) : (
                                <button
                                  onClick={() => patchTask(t, { status: 'completed' }, 'Acknowledgement recorded')}
                                  disabled={busyId === t.id}
                                  className="inline-flex min-h-[44px] items-center gap-1 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                                >
                                  <FiCheckCircle className="h-3.5 w-3.5" /> Complete acknowledgement
                                </button>
                              )
                            ) : t.status === 'pending' ? (
                              <button
                                onClick={() => patchTask(t, { status: 'in_progress' }, 'Task started')}
                                disabled={busyId === t.id}
                                className="inline-flex min-h-[44px] items-center gap-1 rounded-lg bg-cyan-600 px-3 text-xs font-semibold text-white hover:bg-cyan-700 disabled:opacity-50"
                              >
                                <FiPlay className="h-3.5 w-3.5" /> Start
                              </button>
                            ) : t.status === 'in_progress' ? (
                              <button
                                onClick={() => { setEvTask(t); setEvidence(t.evidenceNote || ''); }}
                                disabled={busyId === t.id}
                                className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                              >
                                Submit evidence
                              </button>
                            ) : t.status === 'submitted' ? (
                              <button
                                onClick={() => patchTask(t, { status: 'completed' }, 'Task completed')}
                                disabled={busyId === t.id}
                                className="inline-flex min-h-[44px] items-center gap-1 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                              >
                                <FiCheckCircle className="h-3.5 w-3.5" /> Complete
                              </button>
                            ) : DONE_SET.includes(t.status) ? (
                              <span className="text-[11px] text-slate-400">Done</span>
                            ) : (
                              <span className="text-[11px] text-slate-300">—</span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Panel>
        )
      )}

      {/* Evidence dialog (submit for approval) */}
      <Dialog open={!!evTask} onOpenChange={o => { if (!o) setEvTask(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Submit evidence — {evTask?.task}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-slate-500">
            Describe what was done for <span className="font-semibold text-slate-700">{evTask?.task}</span>. The note is stored on the task as evidence.
          </p>
          <textarea
            value={evidence}
            onChange={e => setEvidence(e.target.value)}
            rows={3}
            placeholder="e.g. Email account created, credentials shared via secure channel"
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-400 focus:outline-none"
          />
          <DialogFooter>
            <button onClick={() => setEvTask(null)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
            <button
              onClick={submitEvidence}
              disabled={!evidence.trim() || (evTask ? busyId === evTask.id : false)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-emerald-600 px-5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              <FiCheckCircle className="h-4 w-4" /> Submit
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function OnboardingAssetsPage() {
  return (
    <Suspense fallback={
      <div className="flex min-h-[40vh] items-center justify-center gap-2 text-sm text-slate-400">
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-slate-300 border-t-emerald-500" /> Loading asset allocation…
      </div>
    }>
      <AssetsInner />
    </Suspense>
  );
}
