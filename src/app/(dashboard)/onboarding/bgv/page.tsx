'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import toast from 'react-hot-toast';
import { FiActivity, FiAlertCircle, FiCheckCircle, FiDownload, FiInfo, FiSearch, FiShield, FiUsers } from 'react-icons/fi';
import { getAuthHeaders } from '@/components/onboarding/employee-picker';

type BgvRow = {
  id: string;
  employeeId: string;
  name: string;
  department: string | null;
  designation: string | null;
  dateOfJoining: string | null;
  bgvStatus: string | null;
  accessTier: string | null;
  preboardingCandidateId: string | null;
};

function bgvState(value: string | null) {
  const status = String(value || '').toLowerCase();
  if (['cleared', 'approved', 'passed', 'completed'].includes(status)) return { label: 'Cleared', tone: 'bg-emerald-50 text-emerald-700 ring-emerald-200', group: 'cleared' };
  if (['failed', 'rejected'].includes(status)) return { label: 'Needs review', tone: 'bg-rose-50 text-rose-700 ring-rose-200', group: 'attention' };
  if (['in_progress', 'processing', 'submitted'].includes(status)) return { label: 'In progress', tone: 'bg-blue-50 text-blue-700 ring-blue-200', group: 'progress' };
  return { label: status ? 'Pending' : 'Not initiated', tone: 'bg-amber-50 text-amber-700 ring-amber-200', group: 'pending' };
}

function accessState(value: string | null) {
  if (value === 'full_employee') return { label: 'Full access', tone: 'bg-emerald-50 text-emerald-700' };
  if (value === 'pending_joining_gate') return { label: 'Joining gate', tone: 'bg-sky-50 text-sky-700' };
  if (value === 'onboarding_only') return { label: 'Onboarding only', tone: 'bg-amber-50 text-amber-700' };
  return { label: 'Access not linked', tone: 'bg-slate-100 text-slate-600' };
}

function dateLabel(value: string | null) {
  if (!value) return 'Not set';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Not set' : date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export default function BgvCasesPage() {
  const [rows, setRows] = useState<BgvRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [accessFilter, setAccessFilter] = useState('all');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch('/api/onboarding/employees?limit=300', { headers: getAuthHeaders() });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Could not load BGV cases');
      const items = (payload.rows || payload.employees || []) as BgvRow[];
      setRows(items.filter(row => Boolean(row.preboardingCandidateId || row.bgvStatus)));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not load BGV cases');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { const timer = setTimeout(() => { void load(); }, 0); return () => clearTimeout(timer); }, [load]);

  const filtered = useMemo(() => rows.filter(row => {
    const state = bgvState(row.bgvStatus);
    const access = accessState(row.accessTier);
    const term = query.trim().toLowerCase();
    return (!term || `${row.name} ${row.employeeId} ${row.department || ''} ${row.designation || ''}`.toLowerCase().includes(term))
      && (statusFilter === 'all' || state.group === statusFilter)
      && (accessFilter === 'all' || row.accessTier === accessFilter);
  }), [rows, query, statusFilter, accessFilter]);

  const counts = useMemo(() => ({
    active: rows.filter(row => bgvState(row.bgvStatus).group !== 'cleared').length,
    progress: rows.filter(row => bgvState(row.bgvStatus).group === 'progress').length,
    attention: rows.filter(row => bgvState(row.bgvStatus).group === 'attention').length,
    cleared: rows.filter(row => bgvState(row.bgvStatus).group === 'cleared').length,
  }), [rows]);

  const exportCsv = () => {
    const escape = (value: string) => `"${value.replaceAll('"', '""')}"`;
    const lines = [['Employee', 'Employee ID', 'Department', 'BGV status', 'Onboarding access', 'Joining date'], ...filtered.map(row => [row.name, row.employeeId, row.department || '', bgvState(row.bgvStatus).label, accessState(row.accessTier).label, dateLabel(row.dateOfJoining)])];
    const blob = new Blob([lines.map(line => line.map(value => escape(String(value))).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'onboarding-bgv-cases.csv'; anchor.click(); URL.revokeObjectURL(url);
  };

  return <main className="space-y-5 pb-8">
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-700">Onboarding <span className="text-slate-300">/</span> BGV cases</p><h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">Background verification</h1><p className="mt-1 max-w-2xl text-sm text-slate-500">Track checks started in Preboarding while new hires continue their onboarding tasks.</p></div>
      <button type="button" onClick={exportCsv} disabled={!filtered.length} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"><FiDownload className="h-4 w-4" />Download report</button>
    </header>

    <section aria-label="BGV case summary" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      {[
        { label: 'Active cases', value: counts.active, detail: 'Not yet cleared', icon: FiUsers, tone: 'text-slate-900' },
        { label: 'In progress', value: counts.progress, detail: 'Provider checks underway', icon: FiActivity, tone: 'text-blue-700' },
        { label: 'Needs attention', value: counts.attention, detail: 'Failed or rejected checks', icon: FiAlertCircle, tone: 'text-rose-700' },
        { label: 'Cleared', value: counts.cleared, detail: 'Verification complete', icon: FiCheckCircle, tone: 'text-emerald-700' },
      ].map(metric => <div key={metric.label} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><div className="flex items-center justify-between"><span className="text-xs font-medium text-slate-500">{metric.label}</span><metric.icon className={`h-4 w-4 ${metric.tone}`} /></div><p className={`mt-3 text-3xl font-bold tracking-tight ${metric.tone}`}>{metric.value}</p><p className="mt-1 text-[11px] text-slate-500">{metric.detail}</p></div>)}
    </section>

    <section className="flex items-start gap-3 rounded-xl border border-blue-100 bg-blue-50 px-4 py-4 text-blue-950"><span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-100 text-blue-700"><FiInfo className="h-4 w-4" /></span><div><p className="text-sm font-semibold">Onboarding can continue while BGV is in progress</p><p className="mt-1 text-xs leading-relaxed text-blue-900/75">Pending checks do not stop assigned onboarding tasks. Access stays at the level shown below and follows your company’s clearance policy.</p></div></section>

    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="border-b border-slate-100 px-4 py-4 sm:px-5"><h2 className="text-base font-bold text-slate-900">Candidate BGV cases</h2><p className="mt-1 text-xs text-slate-500">Cases are initiated and updated in Preboarding. This screen tracks their progress and onboarding access.</p>
        <div className="mt-4 flex flex-wrap items-center gap-2.5">
          <label className="relative min-w-[220px] flex-1"><FiSearch className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search name, role or employee ID" className="w-full rounded-lg border border-slate-200 py-2.5 pl-9 pr-3 text-sm outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100" /></label>
          <select aria-label="Filter by BGV status" value={statusFilter} onChange={event => setStatusFilter(event.target.value)} className="rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs text-slate-700"><option value="all">All statuses</option><option value="progress">In progress</option><option value="pending">Pending</option><option value="attention">Needs review</option><option value="cleared">Cleared</option></select>
          <select aria-label="Filter by access level" value={accessFilter} onChange={event => setAccessFilter(event.target.value)} className="rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs text-slate-700"><option value="all">All access levels</option><option value="onboarding_only">Onboarding only</option><option value="pending_joining_gate">Joining gate</option><option value="full_employee">Full access</option></select>
          <span className="ml-auto whitespace-nowrap text-xs text-slate-500">{filtered.length} case{filtered.length === 1 ? '' : 's'}</span>
        </div>
      </div>
      <div className="overflow-x-auto"><table className="w-full min-w-[850px] text-left text-xs">
        <thead className="bg-slate-50 text-[10px] font-semibold uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-3">Candidate</th><th className="px-4 py-3">BGV status</th><th className="px-4 py-3">Onboarding access</th><th className="px-4 py-3">Joining date</th><th className="px-4 py-3 text-right">Details</th></tr></thead>
        <tbody className="divide-y divide-slate-100">
          {loading ? Array.from({ length: 4 }).map((_, index) => <tr key={index}><td colSpan={5} className="px-4 py-5"><div className="h-4 animate-pulse rounded bg-slate-100" /></td></tr>) : filtered.length ? filtered.map(row => {
            const state = bgvState(row.bgvStatus); const access = accessState(row.accessTier);
            return <tr key={row.id} className="hover:bg-slate-50/70"><td className="px-4 py-4"><div className="font-semibold text-slate-900">{row.name || 'Unnamed employee'}</div><div className="mt-1 text-[11px] text-slate-500">{row.employeeId}{row.designation ? ` · ${row.designation}` : ''}{row.department ? ` · ${row.department}` : ''}</div></td><td className="px-4 py-4"><span className={`inline-flex rounded-full px-2.5 py-1 text-[10px] font-semibold ring-1 ring-inset ${state.tone}`}>{state.label}</span></td><td className="px-4 py-4"><span className={`inline-flex rounded-lg px-2.5 py-1.5 text-[10px] font-semibold ${access.tone}`}>{access.label}</span></td><td className="px-4 py-4 text-slate-600">{dateLabel(row.dateOfJoining)}</td><td className="px-4 py-4 text-right"><Link href={`/onboarding/employees/${row.id}`} className="inline-flex items-center gap-1 font-semibold text-emerald-700 hover:text-emerald-800">View employee <FiShield className="h-3.5 w-3.5" /></Link></td></tr>;
          }) : <tr><td colSpan={5} className="px-4 py-14 text-center"><FiShield className="mx-auto h-8 w-8 text-slate-300" /><p className="mt-2 text-sm font-semibold text-slate-700">No BGV cases found</p><p className="mt-1 text-xs text-slate-500">Try another search or check that BGV was initiated from Preboarding.</p></td></tr>}
        </tbody>
      </table></div>
    </section>
  </main>;
}
