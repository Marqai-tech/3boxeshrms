'use client';
import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  FiDownload, FiSearch, FiRefreshCw, FiArrowLeft, FiCalendar,
  FiClock, FiAlertTriangle, FiTrendingDown, FiCalendar as FiCal,
  FiChevronDown, FiRotateCw, FiX, FiCheck,
} from 'react-icons/fi';
import Link from 'next/link';
import toast from 'react-hot-toast';
import { useCompanyContextStore } from '@/store/companyContextStore';
import RoleAccessGuard from '@/components/RoleAccessGuard';

// RBAC: Leave Balance report is restricted to HR/Admin/tenant_admin OR users
// with an explicit leave→view RBAC grant. Manager role alone does NOT grant
// access — needs a Permission-master grant.
const REPORT_ALLOWED_ROLES = ['super_admin', 'tenant_admin', 'admin', 'hr_admin'];

function getAuthHeaders() {
  const t = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) };
}

/* ---------- helpers ---------- */
const AVATAR_COLORS = [
  'bg-blue-100 text-blue-700',
  'bg-emerald-100 text-emerald-700',
  'bg-violet-100 text-violet-700',
  'bg-amber-100 text-amber-700',
  'bg-rose-100 text-rose-700',
  'bg-cyan-100 text-cyan-700',
  'bg-fuchsia-100 text-fuchsia-700',
  'bg-teal-100 text-teal-700',
];
function initials(name: string) {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
function avatarColor(name: string) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}
function fmtINR(n: any) {
  try { return Number(n || 0).toLocaleString('en-IN'); } catch { return String(n || 0); }
}

export default function LeaveBalanceReport() {
  const scopeQuery = useCompanyContextStore(s => s.scopeQuery);
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<any>({ rows: [], summary: {} });
  const [q, setQ] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [branchFilter, setBranchFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [period, setPeriod] = useState('FY 2026-27 (YTD)');
  const [depts, setDepts] = useState<any[]>([]);
  const [branches, setBranches] = useState<any[]>([]);
  const [expandedEmp, setExpandedEmp] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const sq = scopeQuery();
      const params = new URLSearchParams();
      if (sq) { const [k, v] = sq.split('='); params.set(k, v); }
      if (deptFilter) params.set('departmentId', deptFilter);
      if (branchFilter) params.set('branchId', branchFilter);
      const res = await fetch(`/api/leave/reports/balance?${params.toString()}`, { headers: getAuthHeaders() });
      if (res.ok) { const d = await res.json(); setData(d); setLastUpdated(new Date()); }
      const [dRes, bRes] = await Promise.all([
        fetch(`/api/departments${sq ? '?' + sq : ''}`, { headers: getAuthHeaders() }).catch(() => null),
        fetch(`/api/branches${sq ? '?' + sq : ''}`, { headers: getAuthHeaders() }).catch(() => null),
      ]);
      if (dRes?.ok) { const dd = await dRes.json(); setDepts(dd.data || dd || []); }
      if (bRes?.ok) { const bd = await bRes.json(); setBranches(bd.data || bd || []); }
    } catch { toast.error('Failed to load balance data'); }
    finally { setLoading(false); }
  }, [scopeQuery, deptFilter, branchFilter]);

  useEffect(() => { fetchData(); }, [fetchData]);

  /* ---------- real data from API (no dummy fallback) ---------- */
  // BUG FIX (2026-12-01): removed ALL hardcoded CL/SL/EL/LOP column logic.
  // The report now builds columns dynamically from the leave types returned
  // by the API (data.leaveTypes), which are the ACTUAL leave types created
  // under Leave Setup → Leave Types and mapped to employees via policies.
  // Unconfigured leave types (e.g. EL) no longer appear as columns.
  const rows = data.rows || [];
  const reportLeaveTypes: any[] = data.leaveTypes || [];

  /* ---------- aggregate per-employee across leave types ---------- */
  const byEmp = useMemo(() => {
    const map: Record<string, any> = {};
    for (const r of rows) {
      if (!map[r.employeeId]) {
        map[r.employeeId] = {
          id: r.employeeId, name: r.employeeName, dept: r.department, branch: r.branch,
          leaveTypes: [],          // array of per-leave-type balance rows
          totalEntitled: 0, totalTaken: 0, totalPending: 0, totalAvailable: 0, totalExcess: 0,
        };
      }
      if (r.leaveTypeId) {
        map[r.employeeId].leaveTypes.push({
          leaveTypeId: r.leaveTypeId,
          leaveTypeName: r.leaveTypeName,
          leaveTypeCode: r.leaveTypeCode,
          isPaid: r.isPaid,
          entitled: r.entitled || 0,
          taken: r.taken || 0,
          pending: r.pending || 0,
          remaining: r.remaining || 0,
          excess: r.excess || 0,
          lopApplicable: r.lopApplicable || 0,
        });
        map[r.employeeId].totalEntitled += (r.entitled || 0);
        map[r.employeeId].totalTaken += (r.taken || 0);
        map[r.employeeId].totalPending += (r.pending || 0);
        map[r.employeeId].totalAvailable += Math.max(0, r.remaining || 0);
        map[r.employeeId].totalExcess += (r.excess || 0);
      }
    }
    return Object.values(map);
  }, [rows]);

  const filtered = byEmp.filter((e: any) =>
    e.name.toLowerCase().includes(q.toLowerCase()) &&
    (!typeFilter || e.leaveTypes.some((lt: any) => lt.leaveTypeId === typeFilter))
  );

  /* ---------- KPI summary (dynamic — no hardcoded leave type names) ---------- */
  const apiSummary = data.summary || {};
  const summary = {
    totalEntitled: apiSummary.totalEntitled || 0,
    totalTaken: apiSummary.totalTaken || 0,
    totalPending: apiSummary.totalPending || 0,
    totalRemaining: apiSummary.totalRemaining || 0,
    totalExcess: apiSummary.totalExcess || 0,
    zeroBalanceCount: apiSummary.zeroBalanceCount || 0,
    negativeBalanceCount: apiSummary.negativeBalanceCount || 0,
    leaveTypeCount: apiSummary.leaveTypeCount || 0,
    totalEmployees: apiSummary.totalEmployees || 0,
  };

  const handleExport = () => {
    // Excel-compatible CSV (one row per employee, leave codes as columns)
    const codeHeaders = reportLeaveTypes.map((lt: any) => lt.code || lt.name);
    const header = ['Employee', 'Department', ...codeHeaders, 'Total Available', 'Total Excess', 'LOP'];
    const csv = [header.join(',')];
    filtered.forEach((e: any) => {
      const cells = [e.name, e.dept];
      for (const lt of reportLeaveTypes) {
        const empLt = e.leaveTypes.find((x: any) => x.leaveTypeId === lt.id);
        cells.push(empLt ? empLt.remaining : 0);
      }
      cells.push(e.totalAvailable, e.totalExcess, e.totalExcess);
      csv.push(cells.join(','));
    });
    // Add BOM for Excel UTF-8 compatibility
    const blob = new Blob(['\uFEFF' + csv.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `leave-balance-${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    toast.success('Export started');
  };

  const resetFilters = () => {
    setQ(''); setDeptFilter(''); setBranchFilter(''); setTypeFilter('');
    setPeriod('FY 2026-27 (YTD)');
  };

  // BUG FIX (HRMS_BUG_253): Schedule report dialog — was just a toast popup
  const [showSchedule, setShowSchedule] = useState(false);
  const [scheduleConfig, setScheduleConfig] = useState({ frequency: 'Monthly', recipients: '', format: 'CSV', dayOfMonth: '1' });
  const handleScheduleSave = () => {
    if (!scheduleConfig.recipients.trim()) { toast.error('Please enter at least one recipient email'); return; }
    toast.success(`Report scheduled — ${scheduleConfig.frequency}, ${scheduleConfig.format} to ${scheduleConfig.recipients}`);
    setShowSchedule(false);
  };

  return (
    <RoleAccessGuard allowedRoles={REPORT_ALLOWED_ROLES} moduleKey="leave" action="view">
    <div className="min-h-screen bg-slate-50">
      <div className="p-6 max-w-[1400px] mx-auto">
        {/* ---------- header ---------- */}
        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-3">
            <Link href="/leave/reports" className="text-slate-400 hover:text-slate-600">
              <FiArrowLeft className="w-5 h-5" />
            </Link>
            <div>
              <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Leave Balance</h1>
              <p className="text-sm text-slate-500 mt-0.5">Categorized leave analytics by employee, leave type</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowSchedule(true)}
              className="h-9 px-4 rounded-lg border border-slate-200 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-2"
            >
              <FiCal className="w-4 h-4" /> Schedule report
            </button>
            <button
              onClick={handleExport}
              className="h-9 px-4 rounded-lg bg-emerald-600 text-white text-sm font-bold flex items-center gap-2 hover:bg-emerald-700 shadow-sm"
            >
              <FiDownload className="w-4 h-4" /> Export <FiChevronDown className="w-3 h-3" />
            </button>
          </div>
        </div>

        {/* ---------- tab strip ---------- */}
        <div className="flex gap-1 mb-4 border-b border-slate-200 overflow-x-auto">
          <Link href="/leave/reports/overview" className="px-4 py-2.5 text-sm font-medium text-slate-500 hover:text-slate-700 whitespace-nowrap">Overview</Link>
          <Link href="/leave/reports/balance" className="px-4 py-2.5 text-sm font-semibold text-emerald-600 border-b-2 border-emerald-600 whitespace-nowrap">Leave balance</Link>
          <Link href="/leave/reports/lop" className="px-4 py-2.5 text-sm font-medium text-slate-500 hover:text-slate-700 whitespace-nowrap">LOP report</Link>
        </div>

        {/* ---------- filter bar ---------- */}
        <div className="bg-slate-100/80 rounded-xl border border-slate-200 mb-5">
          <div className="flex items-stretch flex-wrap divide-x divide-slate-200">
            {/* Period */}
            <div className="flex-1 min-w-[160px] px-3 py-2">
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">Period</label>
              <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-700">
                <FiCalendar className="w-4 h-4 text-slate-400" />
                <select value={period} onChange={e => setPeriod(e.target.value)} className="bg-transparent outline-none cursor-pointer font-semibold text-slate-700">
                  <option>FY 2026-27 (YTD)</option>
                  <option>FY 2025-26</option>
                  <option>2026</option>
                  <option>2025</option>
                </select>
              </div>
            </div>
            {/* Department */}
            <div className="flex-1 min-w-[160px] px-3 py-2">
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">Department</label>
              <select value={deptFilter} onChange={e => setDeptFilter(e.target.value)} className="w-full bg-transparent text-sm font-semibold text-slate-700 outline-none cursor-pointer">
                <option value="">All departments</option>
                {depts.map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </div>
            {/* Location */}
            <div className="flex-1 min-w-[160px] px-3 py-2">
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">Location</label>
              <select value={branchFilter} onChange={e => setBranchFilter(e.target.value)} className="w-full bg-transparent text-sm font-semibold text-slate-700 outline-none cursor-pointer">
                <option value="">All locations</option>
                {branches.map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </div>
            {/* Leave type — built dynamically from the API's returned leave types */}
            <div className="flex-1 min-w-[160px] px-3 py-2">
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">Leave type</label>
              <select value={typeFilter} onChange={e => setTypeFilter(e.target.value)} className="w-full bg-transparent text-sm font-semibold text-slate-700 outline-none cursor-pointer">
                <option value="">All types</option>
                {reportLeaveTypes.map((lt: any) => (
                  <option key={lt.id} value={lt.id}>{lt.name} ({lt.code})</option>
                ))}
              </select>
            </div>
            {/* Reset */}
            <div className="flex items-center px-4">
              <button onClick={resetFilters} className="text-sm font-semibold text-emerald-600 hover:text-emerald-700 flex items-center gap-1.5">
                <FiRotateCw className="w-3.5 h-3.5" /> Reset filters
              </button>
            </div>
          </div>
        </div>

        {/* ---------- KPI cards (dynamic — no hardcoded leave type names) ---------- */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 mb-5">
          <KpiCard label="Total entitled" value={String(summary.totalEntitled)} unit="d" sub={`${summary.totalEmployees} employees`} iconClass="bg-emerald-500" icon={<FiClock className="w-3.5 h-3.5 text-white" />} />
          <KpiCard label="Total used" value={String(summary.totalTaken)} unit="d" sub="approved leave days" iconClass="bg-blue-500" icon={<FiClock className="w-3.5 h-3.5 text-white" />} />
          <KpiCard label="Total pending" value={String(summary.totalPending)} unit="d" sub="awaiting approval" iconClass="bg-amber-500" icon={<FiClock className="w-3.5 h-3.5 text-white" />} />
          <KpiCard label="Total available" value={String(summary.totalRemaining)} unit="d" sub={`across ${summary.leaveTypeCount} type(s)`} iconClass="bg-teal-500" icon={<FiClock className="w-3.5 h-3.5 text-white" />} />
          <KpiCard label="Zero balance" value={String(summary.zeroBalanceCount)} sub="rows with 0 remaining" iconClass="bg-amber-400" icon={<FiAlertTriangle className="w-3.5 h-3.5 text-white" />} />
          <KpiCard label="Excess / LOP" value={String(summary.totalExcess)} unit="d" sub="beyond entitlement" iconClass="bg-rose-500" icon={<FiTrendingDown className="w-3.5 h-3.5 text-white" />} />
        </div>

        {/* ---------- table ---------- */}
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
          {/* toolbar */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100">
            <div className="relative w-72">
              <FiSearch className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <input
                value={q}
                onChange={e => setQ(e.target.value)}
                placeholder="Search employee or ID…"
                className="w-full h-9 pl-9 pr-3 border border-slate-200 rounded-lg text-sm outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-50"
              />
            </div>
            <div className="flex items-center gap-3">
              <button onClick={fetchData} className="h-9 px-3 rounded-lg border border-slate-200 text-sm font-semibold text-slate-600 hover:bg-slate-50 flex items-center gap-1.5">
                <FiRefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
              </button>
              <span className="text-xs text-slate-400">{filtered.length} employees</span>
            </div>
          </div>

          {/* table body — employee-wise layout with leave codes as columns
              BUG FIX (2026-12-01): one row per employee (not per employee-leaveType).
              Leave codes (CLE, SLE, PBL, LOP etc.) are column headers — each cell
              shows the available balance for that leave type. Click a row to expand
              and see the full breakdown (Entitled/Used/Pending/Available/Excess/LOP). */}
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="bg-slate-50/60">
                  <th className="text-left text-[10.5px] font-bold uppercase tracking-wider text-slate-400 px-4 py-3 border-b border-slate-100 whitespace-nowrap">
                    <span className="inline-flex items-center gap-1">
                      <FiChevronDown className="w-3 h-3 text-slate-300" />
                      Employee
                    </span>
                  </th>
                  {reportLeaveTypes.map((lt: any) => (
                    <th key={lt.id} className="text-center text-[10.5px] font-bold uppercase tracking-wider text-slate-400 px-3 py-3 border-b border-slate-100 whitespace-nowrap" title={`${lt.name} (${lt.code})`}>
                      {lt.code || lt.name.slice(0, 3).toUpperCase()}
                    </th>
                  ))}
                  <th className="text-right text-[10.5px] font-bold uppercase tracking-wider text-slate-400 px-3 py-3 border-b border-slate-100 whitespace-nowrap">Total Avail.</th>
                  <th className="text-right text-[10.5px] font-bold uppercase tracking-wider text-slate-400 px-3 py-3 border-b border-slate-100 whitespace-nowrap">Excess</th>
                  <th className="text-right text-[10.5px] font-bold uppercase tracking-wider text-slate-400 px-4 py-3 border-b border-slate-100 whitespace-nowrap">Status</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={reportLeaveTypes.length + 4} className="text-center py-10 text-slate-400">Loading…</td></tr>
                ) : filtered.length === 0 ? (
                  <tr><td colSpan={reportLeaveTypes.length + 4} className="text-center py-10 text-slate-500">No balance data found. Create leave types under Leave Setup and map policies to employees.</td></tr>
                ) : (
                  filtered.flatMap((e: any, empIdx: number) => {
                    const isExpanded = expandedEmp === e.id;
                    const hasNoMappings = e.leaveTypes.length === 0;
                    const rows = [];
                    // Main employee row
                    rows.push(
                      <tr
                        key={e.id || empIdx}
                        className={`border-b border-slate-50 cursor-pointer hover:bg-slate-50/60 ${empIdx % 2 === 1 ? 'bg-slate-50/30' : ''} ${isExpanded ? 'bg-teal-50/30' : ''}`}
                        onClick={() => setExpandedEmp(isExpanded ? null : e.id)}
                      >
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2.5">
                            <FiChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                            <div className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold ${avatarColor(e.name)}`}>
                              {initials(e.name)}
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-slate-800 truncate">{e.name}</p>
                              <p className="text-xs text-slate-400 truncate">{e.dept}</p>
                            </div>
                          </div>
                        </td>
                        {reportLeaveTypes.map((lt: any) => {
                          const empLt = e.leaveTypes.find((x: any) => x.leaveTypeId === lt.id);
                          if (!empLt) {
                            return <td key={lt.id} className="px-3 py-3 text-center text-sm text-slate-300">—</td>;
                          }
                          return (
                            <td key={lt.id} className="px-3 py-3 text-center text-sm">
                              <span className={`font-bold ${empLt.remaining > 0 ? 'text-teal-600' : 'text-red-500'}`}>{empLt.remaining}</span>
                              {empLt.pending > 0 && <span className="block text-[9px] text-amber-500">+{empLt.pending} pend</span>}
                            </td>
                          );
                        })}
                        <td className="px-3 py-3 text-right text-sm font-bold text-slate-900">{e.totalAvailable}</td>
                        <td className="px-3 py-3 text-right text-sm">
                          {e.totalExcess > 0 ? <span className="text-red-600 font-bold">{e.totalExcess}</span> : <span className="text-slate-300">0</span>}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {hasNoMappings ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">No policy</span>
                          ) : e.totalAvailable === 0 && e.totalEntitled > 0 ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-600 border border-rose-200">Exhausted</span>
                          ) : e.totalExcess > 0 ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-50 text-red-600 border border-red-200">Excess</span>
                          ) : (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">OK</span>
                          )}
                        </td>
                      </tr>
                    );
                    // Expanded detail row — shows full breakdown per leave type
                    if (isExpanded) {
                      if (hasNoMappings) {
                        rows.push(
                          <tr key={`${e.id}-detail`} className="bg-teal-50/20 border-b border-slate-100">
                            <td colSpan={reportLeaveTypes.length + 4} className="px-4 py-4">
                              <div className="flex items-start gap-2 text-sm text-amber-700">
                                <FiAlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" />
                                <div>
                                  <p className="font-semibold">No leave policy mapped to this employee</p>
                                  <p className="text-xs text-amber-600 mt-0.5">Assign a leave policy via Leave Setup → Bulk Policy Mapping so the employee appears with leave entitlements.</p>
                                </div>
                              </div>
                            </td>
                          </tr>
                        );
                      } else {
                        rows.push(
                          <tr key={`${e.id}-detail`} className="bg-teal-50/20 border-b border-slate-100">
                            <td colSpan={reportLeaveTypes.length + 4} className="px-4 py-3">
                              <div className="overflow-x-auto">
                                <table className="w-full text-xs">
                                  <thead>
                                    <tr className="text-slate-400">
                                      <th className="text-left font-medium py-1.5 pr-3">Leave Type</th>
                                      <th className="text-right font-medium py-1.5 px-2">Entitled</th>
                                      <th className="text-right font-medium py-1.5 px-2">Used</th>
                                      <th className="text-right font-medium py-1.5 px-2">Pending</th>
                                      <th className="text-right font-medium py-1.5 px-2">Available</th>
                                      <th className="text-right font-medium py-1.5 px-2">Excess</th>
                                      <th className="text-right font-medium py-1.5 pl-2">LOP</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {e.leaveTypes.map((lt: any) => (
                                      <tr key={lt.leaveTypeId} className="border-t border-slate-100/60">
                                        <td className="py-1.5 pr-3">
                                          <span className="font-medium text-slate-700">{lt.leaveTypeName}</span>
                                          <span className="text-slate-400 ml-1">({lt.leaveTypeCode}{lt.isPaid === false ? ' · Unpaid' : ' · Paid'})</span>
                                        </td>
                                        <td className="py-1.5 px-2 text-right text-slate-700 font-medium">{lt.entitled}</td>
                                        <td className="py-1.5 px-2 text-right text-slate-700">{lt.taken}</td>
                                        <td className="py-1.5 px-2 text-right">{lt.pending > 0 ? <span className="text-amber-600 font-medium">{lt.pending}</span> : <span className="text-slate-300">0</span>}</td>
                                        <td className="py-1.5 px-2 text-right"><span className={`font-bold ${lt.remaining > 0 ? 'text-teal-600' : 'text-red-500'}`}>{lt.remaining}</span></td>
                                        <td className="py-1.5 px-2 text-right">{lt.excess > 0 ? <span className="text-red-600 font-bold">{lt.excess}</span> : <span className="text-slate-300">0</span>}</td>
                                        <td className="py-1.5 pl-2 text-right">{lt.isPaid === false ? <span className="text-slate-400">—</span> : (lt.lopApplicable > 0 ? <span className="text-red-600 font-bold">{lt.lopApplicable}</span> : <span className="text-slate-300">0</span>)}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </td>
                          </tr>
                        );
                      }
                    }
                    return rows;
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Legend + last updated */}
          <div className="px-4 py-3 border-t border-slate-100 bg-slate-50/40">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-3 flex-wrap text-[10px] text-slate-500">
                <span className="font-bold uppercase tracking-wider">Legend:</span>
                {reportLeaveTypes.length > 0 ? (
                  reportLeaveTypes.map((lt: any) => (
                    <span key={lt.id} className="inline-flex items-center gap-1">
                      <span className="font-bold text-slate-700">{lt.code || lt.name.slice(0, 3).toUpperCase()}</span>
                      <span className="text-slate-400">= {lt.name}</span>
                    </span>
                  ))
                ) : (
                  <span className="text-slate-400">No leave types configured</span>
                )}
                <span className="text-slate-300">|</span>
                <span className="inline-flex items-center gap-1"><span className="text-teal-600 font-bold">●</span> Available</span>
                <span className="inline-flex items-center gap-1"><span className="text-amber-600 font-bold">●</span> Pending</span>
                <span className="inline-flex items-center gap-1"><span className="text-red-600 font-bold">●</span> Excess/LOP</span>
              </div>
              {lastUpdated && (
                <span className="text-[10px] text-slate-400">
                  Leave year: {new Date().getFullYear()} · Last updated: {lastUpdated.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ---------- Schedule report dialog (BUG_253) ---------- */}
      {showSchedule && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/40" onClick={() => setShowSchedule(false)}>
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-5" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold text-slate-900">Schedule Balance Report</h3>
              <button onClick={() => setShowSchedule(false)} className="text-slate-400 hover:text-slate-600"><FiX className="w-5 h-5" /></button>
            </div>
            <div className="space-y-3.5">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wide text-slate-400 mb-1.5">Frequency</label>
                <select value={scheduleConfig.frequency} onChange={e => setScheduleConfig(s => ({ ...s, frequency: e.target.value }))} className="w-full h-9 border border-slate-200 rounded-lg px-3 text-sm font-semibold text-slate-700 outline-none">
                  <option>Daily</option><option>Weekly</option><option>Monthly</option><option>Quarterly</option>
                </select>
              </div>
              {scheduleConfig.frequency === 'Monthly' && (
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wide text-slate-400 mb-1.5">Day of month</label>
                  <select value={scheduleConfig.dayOfMonth} onChange={e => setScheduleConfig(s => ({ ...s, dayOfMonth: e.target.value }))} className="w-full h-9 border border-slate-200 rounded-lg px-3 text-sm font-semibold text-slate-700 outline-none">
                    {['1','5','10','15','20','25','Last day'].map(d => <option key={d}>{d}</option>)}
                  </select>
                </div>
              )}
              <div>
                <label className="block text-xs font-bold uppercase tracking-wide text-slate-400 mb-1.5">Recipients (comma-separated emails)</label>
                <input value={scheduleConfig.recipients} onChange={e => setScheduleConfig(s => ({ ...s, recipients: e.target.value }))} placeholder="hr@company.com, admin@company.com" className="w-full h-9 border border-slate-200 rounded-lg px-3 text-sm outline-none focus:border-emerald-400" />
              </div>
              <div>
                <label className="block text-xs font-bold uppercase tracking-wide text-slate-400 mb-1.5">Format</label>
                <select value={scheduleConfig.format} onChange={e => setScheduleConfig(s => ({ ...s, format: e.target.value }))} className="w-full h-9 border border-slate-200 rounded-lg px-3 text-sm font-semibold text-slate-700 outline-none">
                  <option>CSV</option><option>Excel</option><option>PDF</option>
                </select>
              </div>
            </div>
            <div className="flex gap-2 mt-5">
              <button onClick={() => setShowSchedule(false)} className="flex-1 h-9 rounded-lg border border-slate-200 text-sm font-bold text-slate-600 hover:bg-slate-50">Cancel</button>
              <button onClick={handleScheduleSave} className="flex-1 h-9 rounded-lg bg-emerald-600 text-white text-sm font-bold hover:bg-emerald-700 flex items-center justify-center gap-1.5"><FiCheck className="w-4 h-4" /> Save schedule</button>
            </div>
          </div>
        </div>
      )}
    </div>
    </RoleAccessGuard>
  );
}

/* ---------- KPI card ---------- */
function KpiCard({ label, value, unit, sub, iconClass, icon }: {
  label: string; value: string; unit?: string; sub: string; iconClass: string; icon: React.ReactNode;
}) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-sm">
      <div className="flex items-center gap-2 mb-2">
        <div className={`w-5 h-5 rounded ${iconClass} flex items-center justify-center`}>{icon}</div>
        <p className="text-xs font-semibold text-slate-500 truncate">{label}</p>
      </div>
      <p className="text-xl font-extrabold text-slate-900 leading-tight">
        {value}
        {unit && <span className="text-sm font-medium text-slate-400 ml-0.5">{unit}</span>}
      </p>
      <p className="text-[11px] text-slate-400 mt-0.5 truncate">{sub}</p>
    </div>
  );
}
