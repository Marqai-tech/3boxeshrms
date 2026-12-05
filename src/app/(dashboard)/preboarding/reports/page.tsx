'use client';

/**
 * PREBOARDING REPORTS (Tab 6).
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
  Chip, Card, CardHead, Btn, SearchBox, PbTable, PbTh, PbTd,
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

const REPORTS: Array<{ key: ReportKey; label: string; icon: React.ComponentType<{ className?: string }>; sub: string }> = [
  { key: 'bgv', label: 'BGV Report', icon: FiShield, sub: 'every candidate · BGV status, vendor, case, dates' },
  { key: 'access', label: 'Access Report', icon: FiUnlock, sub: 'hired employees · Full vs Not Full Access + reason' },
  { key: 'hires', label: 'Hires Report', icon: FiUserCheck, sub: 'employees created · EmpID, hired date, DOJ, login' },
  { key: 'pipeline', label: 'Pipeline Report', icon: FiFileText, sub: 'where every candidate currently sits (steps 1-4)' },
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

  const activeReport = REPORTS.find(r => r.key === tab)!;

  return (
    <div className="space-y-4">
      <PbShell
        title="Preboarding Reports"
        subtitle="BGV, access, hires and pipeline — every candidate and employee, exportable as CSV"
        onRefresh={load}
        refreshing={loading}
        image="/preboarding/reports.png"
      />

      {/* Report tabs */}
      <div className="flex flex-wrap items-center gap-2">
        {REPORTS.map(rt => (
          <Chip key={rt.key} active={tab === rt.key} onClick={() => setTab(rt.key)}>
            <rt.icon className="h-3.5 w-3.5" /> {rt.label}
          </Chip>
        ))}
        <div className="ml-auto flex items-center gap-2">
          <SearchBox className="w-48" value={search} onChange={setSearch} placeholder="Search…" />
          <Btn size="sm" onClick={() => exportFor(tab)}><FiDownload className="h-3 w-3" /> Export CSV</Btn>
        </div>
      </div>

      {/* Table */}
      <Card className="overflow-hidden">
        <CardHead
          title={activeReport.label}
          sub={`${activeReport.sub} · ${rows.length} row${rows.length === 1 ? '' : 's'}`}
          right={<span className="text-[11px] font-medium text-slate-400">Updated {fmtDate(new Date().toISOString())}</span>}
        />
        <PbTable minWidth={900}>
          <thead>
            <tr>
              <PbTh>Candidate</PbTh>
              <PbTh>Job Title</PbTh>
              {tab === 'bgv' && (<><PbTh>BGV Status</PbTh><PbTh>Vendor / Case</PbTh><PbTh>Initiated</PbTh><PbTh>Checks</PbTh></>)}
              {tab === 'access' && (<><PbTh>Employee ID</PbTh><PbTh>BGV</PbTh><PbTh>Access</PbTh><PbTh>Hired On</PbTh></>)}
              {tab === 'hires' && (<><PbTh>Employee ID</PbTh><PbTh>Joining Date</PbTh><PbTh>Hired On</PbTh><PbTh>Login Email</PbTh></>)}
              {tab === 'pipeline' && (<><PbTh>Current Step</PbTh><PbTh>Documents</PbTh><PbTh>BGV</PbTh><PbTh>Access</PbTh></>)}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={8} className="px-4 py-10 text-center text-sm text-slate-400">Loading…</td></tr>
            ) : !rows.length ? (
              <tr><td colSpan={8} className="px-4 py-10 text-center text-sm text-slate-400">No rows for this report yet.</td></tr>
            ) : rows.map(r => (
              <tr key={r.key} className="transition hover:bg-slate-50/70">
                <PbTd>
                  <div className="flex items-center gap-2.5">
                    <Avatar name={r.candidateName} />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-slate-800">
                        {r.candidateName}
                        {r.preboardingId && <span className="ml-1.5 text-[10px] font-normal text-slate-400">{r.preboardingId}</span>}
                      </div>
                      <div className="truncate text-xs text-slate-400">{r.candidateEmail}</div>
                    </div>
                  </div>
                </PbTd>
                <PbTd>{r.jobTitle || '—'}</PbTd>
                {tab === 'bgv' && (<>
                  <PbTd><BgvPill r={r} /></PbTd>
                  <PbTd><span className="text-xs text-slate-600">{r.bgvVendorName || '—'}{r.bgvCaseNumber && <span className="text-slate-400"> · {r.bgvCaseNumber}</span>}</span></PbTd>
                  <PbTd><span className="text-xs text-slate-500">{fmtDate(r.bgvInitiatedAt)}</span></PbTd>
                  <PbTd><span className="text-xs text-slate-500">{r.bgvChecksTotal ? `${r.bgvChecksDone}/${r.bgvChecksTotal}` : '—'}</span></PbTd>
                </>)}
                {tab === 'access' && (<>
                  <PbTd><span className="text-xs font-bold text-indigo-700">{r.employeeCode || '—'}</span></PbTd>
                  <PbTd><BgvPill r={r} /></PbTd>
                  <PbTd><AccessPill r={r} /></PbTd>
                  <PbTd><span className="text-xs text-slate-500">{fmtDate(r.hiredAt)}</span></PbTd>
                </>)}
                {tab === 'hires' && (<>
                  <PbTd><span className="text-xs font-bold text-indigo-700">{r.employeeCode || '—'}</span></PbTd>
                  <PbTd><span className="text-xs text-slate-500">{fmtDate(r.joiningDate)}</span></PbTd>
                  <PbTd><span className="text-xs text-slate-500">{fmtDate(r.hiredAt)}</span></PbTd>
                  <PbTd><span className="text-xs text-slate-500">{r.loginEmail || r.candidateEmail}</span></PbTd>
                </>)}
                {tab === 'pipeline' && (<>
                  <PbTd><StepPill r={r} /></PbTd>
                  <PbTd><span className="text-xs text-slate-500">{r.docsApproved}/{r.docsTotal} approved</span></PbTd>
                  <PbTd><BgvPill r={r} /></PbTd>
                  <PbTd><AccessPill r={r} /></PbTd>
                </>)}
              </tr>
            ))}
          </tbody>
        </PbTable>
      </Card>
    </div>
  );
}
