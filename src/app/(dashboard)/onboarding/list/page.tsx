'use client';

/**
 * TASK 2-d1 (B) — EMPLOYEE ONBOARDING LIST (BRD 4.2).
 *
 * Full workforce table for onboarding: IDs, name, role, department, branch,
 * DOJ, manager, buddy, template version, completion %, pending/overdue counts,
 * BGV chip, access chip and onboarding state chip.
 *
 * Filters (department, manager, buddy, work mode, DOJ range, BGV, access,
 * status) + search by name/employeeId, client-side pagination (25/page),
 * checkbox multi-select with bulk reminder, and per-row actions:
 *   View profile | Assign buddy | Assign manager | Send reminder | Open timeline.
 *
 * Reminder dedupe: before posting, the employee's existing pending tasks are
 * fetched and an identical pending reminder is skipped (the create API does
 * not dedupe on its own). No manual status rollback anywhere on this screen.
 */
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import toast from 'react-hot-toast';
import {
  ArrowLeft, BellRing, CheckCircle2, ChevronLeft, ChevronRight, ExternalLink,
  History, Loader2, RefreshCw, Search, UserCheck, UserPlus, Users, X,
} from 'lucide-react';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';

function getAuthHeaders() {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

function fmtDate(d: string | null | undefined) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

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
  closureStatus: string | null;
  closureProgress?: number | null;
  templateVersion: string | null;
  buddy: string | null;
  manager: string | null;
}

interface PickerEmployee { id: string; employeeId: string; firstName: string; lastName: string; }

const PAGE_SIZE = 25;
const REMINDER_TASK = 'Onboarding reminder — complete pending items';

function onboardingStateChip(status: string) {
  const map: Record<string, { label: string; cls: string }> = {
    not_started: { label: 'Not Started', cls: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200' },
    in_progress: { label: 'In Progress', cls: 'bg-cyan-50 text-cyan-700 ring-1 ring-cyan-200' },
    provisional: { label: 'Provisional', cls: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200' },
    completed: { label: 'Completed', cls: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' },
  };
  return map[status] || { label: status, cls: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200' };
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

function ListInner() {
  const [rows, setRows] = useState<Row[]>([]);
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
  const [page, setPage] = useState(1);

  /* selection */
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkResults, setBulkResults] = useState<Array<{ name: string; ok: boolean; msg: string }> | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);

  /* assign dialogs */
  const [assignFor, setAssignFor] = useState<Row | null>(null);
  const [assignKind, setAssignKind] = useState<AssignKind>('buddy');
  const [pickerList, setPickerList] = useState<PickerEmployee[]>([]);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerPick, setPickerPick] = useState('');
  const [pickerSearch, setPickerSearch] = useState('');
  const [assigning, setAssigning] = useState(false);

  const load = useCallback(async () => {
    setRefreshing(true);
    setError(null);
    try {
      const res = await fetch('/api/onboarding/employees?limit=300', { headers: getAuthHeaders() });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load onboarding employees');
      setRows((json.rows || json.employees || []) as Row[]);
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

  const clearSelection = () => setSelected(new Set());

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
              <h1 className="text-lg font-bold tracking-tight">Employee Onboarding List</h1>
              <p className="mt-0.5 text-sm text-emerald-100">Every new hire, their checklist progress, BGV and access state</p>
            </div>
          </div>
          <button onClick={load} className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-3 py-2 text-xs font-semibold hover:bg-white/25">
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      {/* Bulk action bar */}
      {selected.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
          <span className="text-sm font-semibold text-emerald-800">{selected.size} employee{selected.size === 1 ? '' : 's'} selected</span>
          <div className="flex items-center gap-2">
            <button onClick={handleBulkReminder} disabled={bulkBusy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
              {bulkBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <BellRing className="h-3.5 w-3.5" />} Send bulk reminder
            </button>
            <button onClick={clearSelection} className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100">
              <X className="h-3.5 w-3.5" /> Clear selection
            </button>
          </div>
        </div>
      )}

      {/* Bulk reminder results */}
      {bulkResults && (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
          <div className="flex items-center justify-between">
            <p className="text-sm font-semibold text-slate-700">Bulk reminder results</p>
            <button onClick={() => setBulkResults(null)} className="text-xs font-semibold text-slate-400 hover:text-slate-600"><X className="h-4 w-4" /></button>
          </div>
          <ul className="mt-2 max-h-44 space-y-1 overflow-y-auto text-xs">
            {bulkResults.map(r => (
              <li key={r.name} className="flex items-center justify-between gap-3 rounded-md bg-slate-50 px-2.5 py-1.5">
                <span className="font-medium text-slate-700">{r.name}</span>
                <span className={r.ok ? 'font-semibold text-emerald-600' : 'font-semibold text-amber-600'}>{r.ok ? 'Sent' : r.msg}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Filters */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search name, employee ID, email…"
              className="w-60 rounded-lg border border-slate-200 py-2 pl-8 pr-3 text-sm focus:border-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-100" />
          </div>
          <select value={fDept} onChange={e => setFDept(e.target.value)} className="rounded-lg border border-slate-200 px-2.5 py-2 text-xs" title="Department">
            <option value="">All departments</option>
            {deptOptions.map(d => <option key={d} value={d}>{d}</option>)}
          </select>
          <select value={fManager} onChange={e => setFManager(e.target.value)} className="rounded-lg border border-slate-200 px-2.5 py-2 text-xs" title="Manager">
            <option value="">All managers</option>
            {managerOptions.map(m => <option key={m} value={m}>{m}</option>)}
          </select>
          <select value={fBuddy} onChange={e => setFBuddy(e.target.value)} className="rounded-lg border border-slate-200 px-2.5 py-2 text-xs" title="Buddy">
            <option value="">All buddies</option>
            {buddyOptions.map(b => <option key={b} value={b}>{b}</option>)}
          </select>
          <select value={fWorkMode} onChange={e => setFWorkMode(e.target.value)} className="rounded-lg border border-slate-200 px-2.5 py-2 text-xs" title="Work mode">
            <option value="">All work modes</option>
            {workModeOptions.map(w => <option key={w} value={w}>{w}</option>)}
          </select>
          <select value={fBgv} onChange={e => setFBgv(e.target.value)} className="rounded-lg border border-slate-200 px-2.5 py-2 text-xs" title="BGV state">
            <option value="">All BGV</option>
            <option value="none">No BGV link</option>
            <option value="in_progress">BGV in progress</option>
            <option value="cleared">BGV cleared</option>
            <option value="failed">BGV failed</option>
          </select>
          <select value={fAccess} onChange={e => setFAccess(e.target.value)} className="rounded-lg border border-slate-200 px-2.5 py-2 text-xs" title="Access tier">
            <option value="">All access</option>
            <option value="full_employee">Full employee</option>
            <option value="pending_joining_gate">Joining gate pending</option>
            <option value="onboarding_only">Onboarding only</option>
            <option value="direct">Direct hire (no link)</option>
          </select>
          <select value={fStatus} onChange={e => setFStatus(e.target.value)} className="rounded-lg border border-slate-200 px-2.5 py-2 text-xs" title="Onboarding status">
            <option value="">All states</option>
            <option value="not_started">Not Started</option>
            <option value="in_progress">In Progress</option>
            <option value="provisional">Provisional</option>
            <option value="completed">Completed</option>
          </select>
          <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">DOJ</span>
          <input type="date" value={fDojFrom} onChange={e => setFDojFrom(e.target.value)} className="rounded-lg border border-slate-200 px-2 py-2 text-xs" title="Joining from" />
          <span className="text-[11px] text-slate-500">to</span>
          <input type="date" value={fDojTo} onChange={e => setFDojTo(e.target.value)} className="rounded-lg border border-slate-200 px-2 py-2 text-xs" title="Joining to" />
          {hasFilters && (
            <button onClick={resetFilters} className="rounded-lg border border-slate-200 px-2.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50">Clear</button>
          )}
          <span className="ml-auto text-xs font-medium text-slate-500">{filtered.length} of {rows.length}</span>
        </div>
      </div>

      {/* Error banner */}
      {error && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3">
          <span className="text-sm font-medium text-rose-700">{error}</span>
          <button onClick={load} className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700">Retry</button>
        </div>
      )}

      {/* Table */}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="min-w-full divide-y divide-slate-100 text-sm">
          <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-3 py-3">
                <input type="checkbox" checked={allPageSelected} onChange={togglePageSelection} aria-label="Select page" className="h-4 w-4 rounded border-slate-300" />
              </th>
              <th className="px-3 py-3">IDs</th>
              <th className="px-3 py-3">Employee</th>
              <th className="px-3 py-3">Role / Dept</th>
              <th className="px-3 py-3">Branch</th>
              <th className="px-3 py-3">DOJ</th>
              <th className="px-3 py-3">Manager</th>
              <th className="px-3 py-3">Buddy</th>
              <th className="px-3 py-3">Template</th>
              <th className="px-3 py-3">Completion</th>
              <th className="px-3 py-3">Tasks</th>
              <th className="px-3 py-3">BGV</th>
              <th className="px-3 py-3">Access</th>
              <th className="px-3 py-3">State</th>
              <th className="px-3 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              Array.from({ length: 8 }).map((_, i) => (
                <tr key={`sk-${i}`} className="animate-pulse">
                  <td className="px-3 py-3"><div className="h-4 w-4 rounded bg-slate-100" /></td>
                  <td className="px-3 py-3"><div className="h-4 w-24 rounded bg-slate-100" /></td>
                  <td className="px-3 py-3"><div className="h-4 w-36 rounded bg-slate-100" /></td>
                  <td className="px-3 py-3"><div className="h-4 w-28 rounded bg-slate-100" /></td>
                  <td className="px-3 py-3"><div className="h-4 w-16 rounded bg-slate-100" /></td>
                  <td className="px-3 py-3"><div className="h-4 w-20 rounded bg-slate-100" /></td>
                  <td className="px-3 py-3"><div className="h-4 w-24 rounded bg-slate-100" /></td>
                  <td className="px-3 py-3"><div className="h-4 w-20 rounded bg-slate-100" /></td>
                  <td className="px-3 py-3"><div className="h-4 w-16 rounded bg-slate-100" /></td>
                  <td className="px-3 py-3"><div className="h-4 w-16 rounded bg-slate-100" /></td>
                  <td className="px-3 py-3"><div className="h-4 w-14 rounded bg-slate-100" /></td>
                  <td className="px-3 py-3"><div className="h-4 w-16 rounded bg-slate-100" /></td>
                  <td className="px-3 py-3"><div className="h-4 w-20 rounded bg-slate-100" /></td>
                  <td className="px-3 py-3"><div className="h-4 w-20 rounded bg-slate-100" /></td>
                  <td className="px-3 py-3"><div className="h-4 w-24 rounded bg-slate-100" /></td>
                </tr>
              ))
            ) : error && !rows.length ? (
              <tr><td colSpan={15} className="px-4 py-10 text-center text-sm text-slate-400">Could not load onboarding employees — retry above.</td></tr>
            ) : !filtered.length ? (
              <tr>
                <td colSpan={15} className="px-4 py-10 text-center">
                  <Users className="mx-auto mb-2 h-8 w-8 text-slate-300" />
                  <p className="text-sm font-medium text-slate-600">No onboarding employees match</p>
                  <p className="mt-1 text-xs text-slate-400">{rows.length ? 'Try clearing a filter or changing the search text.' : 'New hires created from preboarding or Employees appear here automatically.'}</p>
                </td>
              </tr>
            ) : pageRows.map(r => {
              const st = onboardingStateChip(r.onboardingStatus);
              const bg = bgvChip(r.bgvStatus);
              const ac = accessChip(r.accessTier);
              const pct = r.tasksTotal ? Math.round((r.tasksCompleted / r.tasksTotal) * 100) : 0;
              const pending = Math.max(0, r.tasksTotal - r.tasksCompleted);
              return (
                <tr key={r.id} className="hover:bg-emerald-50/30">
                  <td className="px-3 py-3">
                    <input type="checkbox" checked={selected.has(r.id)}
                      onChange={() => setSelected(prev => { const n = new Set(prev); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); return n; })}
                      aria-label={`Select ${r.name}`} className="h-4 w-4 rounded border-slate-300" />
                  </td>
                  <td className="px-3 py-3">
                    <div className="font-mono text-xs font-semibold text-slate-700">{r.employeeId || '—'}</div>
                    <div className="font-mono text-[10px] text-slate-400">{r.id.slice(0, 12)}…</div>
                  </td>
                  <td className="px-3 py-3">
                    <Link href={`/onboarding/employees/${r.id}`} className="font-semibold text-slate-800 hover:text-emerald-700 hover:underline">{r.name}</Link>
                    <div className="text-xs text-slate-400">{r.email || '—'}</div>
                  </td>
                  <td className="px-3 py-3">
                    <div className="text-slate-700">{r.designation || '—'}</div>
                    <div className="text-xs text-slate-400">{r.department || '—'}</div>
                  </td>
                  <td className="px-3 py-3 text-xs text-slate-600">{r.branch || '—'}</td>
                  <td className="px-3 py-3 text-xs text-slate-600">{fmtDate(r.dateOfJoining)}</td>
                  <td className="px-3 py-3 text-xs text-slate-600">{r.manager || <span className="text-slate-300">—</span>}</td>
                  <td className="px-3 py-3 text-xs text-slate-600">{r.buddy || <span className="text-slate-300">—</span>}</td>
                  <td className="px-3 py-3 text-xs text-slate-600">{r.templateVersion || '—'}</td>
                  <td className="px-3 py-3">
                    <div className="flex items-center gap-2">
                      <div className="h-1.5 w-14 overflow-hidden rounded-full bg-slate-100">
                        <div className={`h-full rounded-full ${pct === 100 ? 'bg-emerald-500' : pct >= 50 ? 'bg-amber-400' : 'bg-sky-400'}`} style={{ width: `${pct}%` }} />
                      </div>
                      <span className="text-xs font-bold text-slate-700">{pct}%</span>
                    </div>
                  </td>
                  <td className="px-3 py-3">
                    <div className="text-xs font-semibold text-slate-700">{r.tasksCompleted}/{r.tasksTotal} done</div>
                    <div className="text-[11px] text-slate-400">
                      {pending} pending{r.tasksOverdue > 0 && <span className="font-semibold text-rose-600"> · {r.tasksOverdue} overdue</span>}
                    </div>
                  </td>
                  <td className="px-3 py-3"><span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${bg.cls}`}>{bg.label}</span></td>
                  <td className="px-3 py-3"><span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${ac.cls}`}>{ac.label}</span></td>
                  <td className="px-3 py-3"><span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${st.cls}`}>{st.label}</span></td>
                  <td className="px-3 py-3">
                    <div className="flex flex-wrap items-center justify-end gap-1">
                      <Link href={`/onboarding/employees/${r.id}`} title="View profile"
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700">
                        <ExternalLink className="h-3 w-3" /> Profile
                      </Link>
                      <button onClick={() => openAssign(r, 'buddy')} title="Assign buddy"
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-50">
                        <UserCheck className="h-3 w-3" /> Buddy
                      </button>
                      <button onClick={() => openAssign(r, 'manager')} title="Assign manager"
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-50">
                        <UserPlus className="h-3 w-3" /> Manager
                      </button>
                      <button onClick={() => handleSendReminder(r)} title="Send reminder"
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-50">
                        <BellRing className="h-3 w-3" /> Remind
                      </button>
                      <Link href={`/onboarding/employees/${r.id}?tab=activity`} title="Open timeline"
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-50">
                        <History className="h-3 w-3" /> Timeline
                      </Link>
                    </div>
                  </td>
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
                <button onClick={handleBulkReminder} disabled={bulkBusy} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"><BellRing className="h-3 w-3" /> Bulk reminder ({selected.size})</button>
              )}
              Page {page} of {totalPages} — {filtered.length} employee{filtered.length === 1 ? '' : 's'}
            </p>
            <div className="flex items-center gap-1.5">
              <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page <= 1}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-40">
                <ChevronLeft className="h-3.5 w-3.5" /> Prev
              </button>
              <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page >= totalPages}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-40">
                Next <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Assign buddy/manager dialog */}
      <Dialog open={!!assignFor} onOpenChange={o => { if (!o) setAssignFor(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Assign {assignKind === 'buddy' ? 'Buddy' : 'Reporting Manager'}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-slate-500">
            {assignKind === 'buddy'
              ? <>Pick a buddy for <span className="font-semibold text-slate-700">{assignFor?.name}</span>. Open day-1 buddy tasks stay in sync with the new assignment.</>
              : <>Pick the reporting manager for <span className="font-semibold text-slate-700">{assignFor?.name}</span>.</>}
          </p>
          <input value={pickerSearch} onChange={e => setPickerSearch(e.target.value)} placeholder="Search employees…"
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-400 focus:outline-none" />
          <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-200">
            {pickerLoading ? (
              <div className="flex items-center justify-center gap-2 py-8 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading employees…</div>
            ) : pickerList.filter(e => `${e.firstName} ${e.lastName} ${e.employeeId}`.toLowerCase().includes(pickerSearch.toLowerCase())).length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-400">No employees found</p>
            ) : (
              pickerList
                .filter(e => `${e.firstName} ${e.lastName} ${e.employeeId}`.toLowerCase().includes(pickerSearch.toLowerCase()))
                .slice(0, 50)
                .map(e => (
                  <button key={e.id} onClick={() => setPickerPick(e.id)}
                    className={`flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-emerald-50 ${pickerPick === e.id ? 'bg-emerald-50 font-semibold text-emerald-800' : 'text-slate-700'}`}>
                    <span>{e.firstName} {e.lastName}</span>
                    <span className="font-mono text-[11px] text-slate-400">{e.employeeId}</span>
                  </button>
                ))
            )}
          </div>
          <DialogFooter>
            <button onClick={() => setAssignFor(null)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
            <button onClick={submitAssign} disabled={assigning || !pickerPick}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
              {assigning ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Assign
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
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
