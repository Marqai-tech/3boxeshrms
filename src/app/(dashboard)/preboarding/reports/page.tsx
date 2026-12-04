'use client';

/**
 * PREBOARDING REPORTS (Tab 6) — indigo theme.
 *
 * Four reports, every candidate/employee included, one CSV export each:
 *   1. BGV Report    — every candidate: BGV status, vendor, case, dates.
 *   2. Access Report — hired employees: Full Access vs Not Full Access + reason.
 *   3. Hires Report  — employees created: EmpID, name, hired date, DOJ, login.
 *   4. Pipeline Report — where every candidate currently sits (steps 1-4).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { FiDownload, FiFileText, FiShield, FiUnlock, FiUserCheck } from 'react-icons/fi';
import {
  PbRow, UnifiedResponse, PbShell, Avatar, getAuthHeaders, fmtDate, BgvPill, AccessPill, StepPill, stepOfRow,
} from '@/components/preboarding/pb-ui';

type ReportKey = 'bgv' | 'access' | 'hires' | 'pipeline';

function toCsv(headers: string[], rows: Array<Array<string | number | null>>): string {
  const esc = (v: string | number | null) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [headers.map(esc).join(','), ...rows.map(r => r.map(esc).join(','))].join('\n');
}

function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number | null>>) {
  const blob = new Blob(['\uFEFF' + toCsv(headers, rows)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
  toast.success(`${filename} downloaded`);
}

const REPORTS: Array<{ key: ReportKey; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { key: 'bgv', label: 'BGV Report', icon: FiShield },
  { key: 'access', label: 'Access Report', icon: FiUnlock },
  { key: 'hires', label: 'Hires Report', icon: FiUserCheck },
  { key: 'pipeline', label: 'Pipeline Report', icon: FiFileText },
];

export default function PreboardingReportsPage() {
  const [data, setData] = useState<UnifiedResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<ReportKey>('bgv');
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/preboarding/brd/unified', { headers: getAuthHeaders() });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load');
      setData(json);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to load');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const all = data?.rows || [];

  const exportFor = (key: ReportKey) => {
    const base = ['Preboarding ID', 'Candidate', 'Email', 'Job Title', 'Department'];
    if (key === 'bgv') {
      downloadCsv(`preboarding-bgv-report-${new Date().toISOString().slice(0, 10)}.csv`,
        [...base, 'BGV Status', 'Vendor', 'Case Number', 'Initiated At', 'Updated At', 'Checks Done', 'Checks Total'],
        all.map(r => [r.preboardingId || r.id, r.candidateName, r.candidateEmail, r.jobTitle, r.department,
          r.bgvLabel, r.bgvVendorName, r.bgvCaseNumber, fmtDate(r.bgvInitiatedAt), fmtDate(r.bgvUpdatedAt),
          r.bgvChecksDone, r.bgvChecksTotal]));
    } else if (key === 'access') {
      const hired = all.filter(r => r.hired);
      downloadCsv(`preboarding-access-report-${new Date().toISOString().slice(0, 10)}.csv`,
        ['Employee ID', 'Candidate', 'Email', 'Job Title', 'Hired On', 'BGV Status', 'Access', 'Reason'],
        hired.map(r => [r.employeeCode, r.candidateName, r.candidateEmail, r.jobTitle, fmtDate(r.hiredAt),
          r.bgvLabel, r.accessLabel, r.fullAccess ? 'BGV passed — full HRMS access' : 'BGV not passed — Leave & Attendance view-only']));
    } else if (key === 'hires') {
      const hired = all.filter(r => r.hired);
      downloadCsv(`preboarding-hires-report-${new Date().toISOString().slice(0, 10)}.csv`,
        ['Employee ID', 'Candidate', 'Email', 'Job Title', 'Department', 'Joining Date', 'Hired On', 'Login Email'],
        hired.map(r => [r.employeeCode, r.candidateName, r.candidateEmail, r.jobTitle, r.department,
          fmtDate(r.joiningDate), fmtDate(r.hiredAt), r.loginEmail]));
    } else {
      downloadCsv(`preboarding-pipeline-report-${new Date().toISOString().slice(0, 10)}.csv`,
        [...base, 'Current Step', 'Documents', 'BGV', 'Access'],
        all.map(r => [r.preboardingId || r.id, r.candidateName, r.candidateEmail, r.jobTitle, r.department,
          stepOfRow(r).replace(/_/g, ' '), `${r.docsApproved}/${r.docsTotal} approved`, r.bgvLabel, r.accessLabel]));
    }
  };

  // Filtered view per report
  const rows = useMemo(() => {
    let out: PbRow[] = [];
    if (tab === 'bgv') out = all;
    else if (tab === 'access') out = all.filter(r => r.hired);
    else if (tab === 'hires') out = all.filter(r => r.hired);
    else out = all;
    const s = search.trim().toLowerCase();
    if (s) out = out.filter(r => [r.candidateName, r.candidateEmail, r.preboardingId, r.employeeCode].some(v => String(v || '').toLowerCase().includes(s)));
    return out;
  }, [all, tab, search]);

  return (
    <div className="space-y-4">
      <PbShell
        title="Preboarding Reports"
        subtitle="BGV, access, hires and pipeline — every candidate and employee, exportable as CSV"
        onRefresh={load}
        refreshing={loading}
      />

      {/* Report tabs */}
      <div className="flex flex-wrap items-center gap-2">
        {REPORTS.map(rt => (
          <button key={rt.key} onClick={() => setTab(rt.key)}
            className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition
              ${tab === rt.key ? 'bg-indigo-600 text-white shadow-sm' : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50'}`}>
            <rt.icon className="h-3.5 w-3.5" /> {rt.label}
          </button>
        ))}
        <div className="relative ml-auto flex items-center gap-2">
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search…"
            className="w-48 rounded-lg border border-slate-200 py-2 pl-3 pr-3 text-sm focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100" />
          <button onClick={() => exportFor(tab)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700">
            <FiDownload className="h-3.5 w-3.5" /> Export CSV
          </button>
        </div>
      </div>

      {/* Table */}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="min-w-full divide-y divide-slate-100 text-sm">
          <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3">Candidate</th>
              <th className="px-4 py-3">Job Title</th>
              {tab === 'bgv' && (<><th className="px-4 py-3">BGV Status</th><th className="px-4 py-3">Vendor / Case</th><th className="px-4 py-3">Initiated</th><th className="px-4 py-3">Checks</th></>)}
              {tab === 'access' && (<><th className="px-4 py-3">Employee ID</th><th className="px-4 py-3">BGV</th><th className="px-4 py-3">Access</th><th className="px-4 py-3">Hired On</th></>)}
              {tab === 'hires' && (<><th className="px-4 py-3">Employee ID</th><th className="px-4 py-3">Joining Date</th><th className="px-4 py-3">Hired On</th><th className="px-4 py-3">Login Email</th></>)}
              {tab === 'pipeline' && (<><th className="px-4 py-3">Current Step</th><th className="px-4 py-3">Documents</th><th className="px-4 py-3">BGV</th><th className="px-4 py-3">Access</th></>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-400">Loading…</td></tr>
            ) : !rows.length ? (
              <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-400">No rows for this report yet.</td></tr>
            ) : rows.map(r => (
              <tr key={r.key} className="hover:bg-indigo-50/40">
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2.5">
                    <Avatar name={r.candidateName} />
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-slate-800">
                        {r.candidateName}
                        {r.preboardingId && <span className="ml-1.5 text-[10px] font-normal text-slate-400">{r.preboardingId}</span>}
                      </div>
                      <div className="truncate text-xs text-slate-400">{r.candidateEmail}</div>
                    </div>
                  </div>
                </td>
                <td className="px-4 py-3 text-slate-600">{r.jobTitle || '—'}</td>
                {tab === 'bgv' && (<>
                  <td className="px-4 py-3"><BgvPill r={r} /></td>
                  <td className="px-4 py-3 text-xs text-slate-600">{r.bgvVendorName || '—'}{r.bgvCaseNumber && <span className="text-slate-400"> · {r.bgvCaseNumber}</span>}</td>
                  <td className="px-4 py-3 text-xs text-slate-500">{fmtDate(r.bgvInitiatedAt)}</td>
                  <td className="px-4 py-3 text-xs text-slate-500">{r.bgvChecksTotal ? `${r.bgvChecksDone}/${r.bgvChecksTotal}` : '—'}</td>
                </>)}
                {tab === 'access' && (<>
                  <td className="px-4 py-3 text-xs font-bold text-indigo-700">{r.employeeCode || '—'}</td>
                  <td className="px-4 py-3"><BgvPill r={r} /></td>
                  <td className="px-4 py-3"><AccessPill r={r} /></td>
                  <td className="px-4 py-3 text-xs text-slate-500">{fmtDate(r.hiredAt)}</td>
                </>)}
                {tab === 'hires' && (<>
                  <td className="px-4 py-3 text-xs font-bold text-indigo-700">{r.employeeCode || '—'}</td>
                  <td className="px-4 py-3 text-xs text-slate-500">{fmtDate(r.joiningDate)}</td>
                  <td className="px-4 py-3 text-xs text-slate-500">{fmtDate(r.hiredAt)}</td>
                  <td className="px-4 py-3 text-xs text-slate-500">{r.loginEmail || r.candidateEmail}</td>
                </>)}
                {tab === 'pipeline' && (<>
                  <td className="px-4 py-3"><StepPill r={r} /></td>
                  <td className="px-4 py-3 text-xs text-slate-500">{r.docsApproved}/{r.docsTotal} approved</td>
                  <td className="px-4 py-3"><BgvPill r={r} /></td>
                  <td className="px-4 py-3"><AccessPill r={r} /></td>
                </>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
