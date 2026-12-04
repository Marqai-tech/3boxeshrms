'use client';

/**
 * PREBOARDING STEP 4 — CREATE EMPLOYEE (Tab 5) — indigo theme.
 *
 * ALL candidates are listed with their employee status (Not Created / Created
 * with the auto Employee ID). "Create Employee" issues the next MarqNNN code
 * (auto — continues from the last employee), sets the HR-created password,
 * emails the invitation and marks the candidate HIRED. If the tenant enabled
 * strict BGV timing in Settings, creation is blocked until BGV is passed.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { FiSearch, FiUserPlus, FiX, FiMail, FiLock, FiCheckCircle, FiClock, FiAlertTriangle } from 'react-icons/fi';
import {
  PbRow, UnifiedResponse, PbShell, Avatar, Pill, getAuthHeaders, fmtDate, BgvPill, AccessPill,
} from '@/components/preboarding/pb-ui';

type Filter = 'all' | 'not_created' | 'full_access' | 'not_full_access';

interface Prefill {
  candidate: { candidateName: string; candidateEmail: string; jobTitle: string | null; departmentId: string | null; designationId: string | null; reportingManagerId: string | null; dateOfJoining: string | null; bgvStatus: string };
  nextEmployeeCode: string;
  readiness: { documentsTotal: number; documentsApproved: number; allDocsApproved: boolean; blockers: Array<{ documentLabel?: string }>; canCreate: boolean; bgvTiming: 'parallel' | 'strict'; bgvStatus: string; bgvBlocking: boolean; alreadyLinked: boolean };
  options: { departments: Array<{ id: string; name: string }>; designations: Array<{ id: string; title: string }>; managers: Array<{ id: string; name: string; employeeId?: string }> };
}

function suggestPassword(name: string): string {
  const base = String(name || 'Welcome').replace(/[^a-zA-Z]/g, '').slice(0, 6) || 'Welcome';
  return `${base}@${new Date().getFullYear()}`;
}

export default function CreateEmployeePage() {
  const [data, setData] = useState<UnifiedResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [active, setActive] = useState<PbRow | null>(null);
  const [prefill, setPrefill] = useState<Prefill | null>(null);
  const [prefillLoading, setPrefillLoading] = useState(false);
  const [password, setPassword] = useState('');
  const [deptId, setDeptId] = useState('');
  const [desigId, setDesigId] = useState('');
  const [mgrId, setMgrId] = useState('');
  const [creating, setCreating] = useState(false);
  const [result, setResult] = useState<{ employeeCode: string; loginEmail: string; emailSent: boolean; message: string } | null>(null);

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

  const rows = useMemo(() => (data?.rows || []).filter(r => r.source === 'preboarding'), [data]);
  const filtered = useMemo(() => {
    let out = rows;
    if (filter === 'not_created') out = out.filter(r => !r.hired);
    if (filter === 'full_access') out = out.filter(r => r.hired && r.fullAccess);
    if (filter === 'not_full_access') out = out.filter(r => r.hired && !r.fullAccess);
    const s = search.trim().toLowerCase();
    if (s) out = out.filter(r => [r.candidateName, r.candidateEmail, r.preboardingId, r.employeeCode].some(v => String(v || '').toLowerCase().includes(s)));
    return out;
  }, [rows, filter, search]);

  const counts = {
    all: rows.length,
    not_created: rows.filter(r => !r.hired).length,
    full_access: rows.filter(r => r.hired && r.fullAccess).length,
    not_full_access: rows.filter(r => r.hired && !r.fullAccess).length,
  };

  const openCreate = async (r: PbRow) => {
    setActive(r);
    setResult(null);
    setPrefill(null);
    setPrefillLoading(true);
    setPassword(suggestPassword(r.candidateName));
    try {
      const res = await fetch(`/api/onboarding/convert-to-employee?preboardingCandidateId=${r.id}`, { headers: getAuthHeaders() });
      const json: Prefill = await res.json();
      if (!res.ok) throw new Error((json as unknown as { error?: string }).error || 'Failed to load prefill');
      setPrefill(json);
      setDeptId(json.candidate.departmentId || '');
      setDesigId(json.candidate.designationId || '');
      setMgrId(json.candidate.reportingManagerId || '');
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to load candidate details');
      setActive(null);
    } finally {
      setPrefillLoading(false);
    }
  };

  const createEmployee = async () => {
    if (!active || !prefill) return;
    if (password.length < 8) { toast.error('Password must be at least 8 characters'); return; }
    setCreating(true);
    try {
      const res = await fetch('/api/onboarding/convert-to-employee', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          preboardingCandidateId: active.id,
          password,
          departmentId: deptId || undefined,
          designationId: desigId || undefined,
          reportingManagerId: mgrId || undefined,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Failed to create employee');
      setResult({ employeeCode: json.employeeCode, loginEmail: json.loginEmail, emailSent: Boolean(json.emailSent), message: json.message });
      await load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to create employee');
    } finally {
      setCreating(false);
    }
  };

  const chip = (key: Filter, label: string, count: number) => (
    <button key={key} onClick={() => setFilter(key)}
      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition
        ${filter === key ? 'bg-indigo-600 text-white shadow-sm' : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50'}`}>
      {label}
      <span className={`rounded-full px-1.5 py-0.5 text-[10px] ${filter === key ? 'bg-white/25' : 'bg-slate-100'}`}>{count}</span>
    </button>
  );

  return (
    <div className="space-y-4">
      <PbShell
        title="Create Employee"
        subtitle="Step 4 — issue the auto Employee ID, set the login password and email the invitation (all candidates shown)"
        current="employee"
        done={['invitation', 'documents', 'bgv']}
        onRefresh={load}
        refreshing={loading}
      />

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        {chip('all', 'All', counts.all)}
        {chip('not_created', 'Not Created', counts.not_created)}
        {chip('full_access', 'Full Access', counts.full_access)}
        {chip('not_full_access', 'Not Full Access', counts.not_full_access)}
        <div className="relative ml-auto">
          <FiSearch className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search name, EmpID…"
            className="w-56 rounded-lg border border-slate-200 py-2 pl-9 pr-3 text-sm focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100" />
        </div>
      </div>

      {/* Table */}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="min-w-full divide-y divide-slate-100 text-sm">
          <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3">Candidate</th>
              <th className="px-4 py-3">Documents</th>
              <th className="px-4 py-3">BGV</th>
              <th className="px-4 py-3">Employee</th>
              <th className="px-4 py-3">Access</th>
              <th className="px-4 py-3 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-400">Loading…</td></tr>
            ) : !filtered.length ? (
              <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-400">No candidates{filter !== 'all' ? ' in this filter' : ''}.</td></tr>
            ) : filtered.map(r => {
              const docsOk = r.docsTotal > 0 && r.docsApproved === r.docsTotal;
              return (
                <tr key={r.key} className="hover:bg-indigo-50/40">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2.5">
                      <Avatar name={r.candidateName} />
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-slate-800">
                          {r.candidateName}
                          {r.preboardingId && <span className="ml-1.5 text-[10px] font-normal text-slate-400">{r.preboardingId}</span>}
                        </div>
                        <div className="truncate text-xs text-slate-400">{r.jobTitle || r.candidateEmail}</div>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <span className={`text-xs font-semibold ${docsOk ? 'text-emerald-600' : 'text-slate-500'}`}>{r.docsApproved}/{r.docsTotal} approved</span>
                  </td>
                  <td className="px-4 py-3"><BgvPill r={r} /></td>
                  <td className="px-4 py-3">
                    {r.hired
                      ? <div>
                          <div className="text-xs font-bold text-indigo-700">{r.employeeCode || 'Employee'}</div>
                          <div className="text-[11px] text-slate-400">Hired {fmtDate(r.hiredAt)}</div>
                        </div>
                      : <Pill tone="not_created"><FiClock className="h-3 w-3" /> Not Created</Pill>}
                  </td>
                  <td className="px-4 py-3"><AccessPill r={r} /></td>
                  <td className="px-4 py-3 text-right">
                    {r.hired ? (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600"><FiCheckCircle className="h-3 w-3" /> Hired</span>
                    ) : docsOk ? (
                      <button onClick={() => openCreate(r)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700">
                        <FiUserPlus className="h-3 w-3" /> Create Employee
                      </button>
                    ) : (
                      <span className="text-xs text-slate-400">{r.docsTotal === 0 ? 'Awaiting documents' : 'Documents pending'}</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Create popup */}
      {active && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onClick={() => !creating && setActive(null)}>
          <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-5 shadow-xl" onClick={e => e.stopPropagation()}>
            <div className="mb-3 flex items-start justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-800">Create Employee</h3>
                <p className="text-xs text-slate-500">{active.candidateName} · {active.preboardingId}</p>
              </div>
              <button onClick={() => setActive(null)} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"><FiX className="h-4 w-4" /></button>
            </div>

            {result ? (
              <div className="rounded-xl bg-emerald-50 p-4 text-center">
                <FiCheckCircle className="mx-auto mb-2 h-8 w-8 text-emerald-600" />
                <div className="text-lg font-bold text-emerald-700">{result.employeeCode} — Hired</div>
                <p className="mt-1 text-xs text-emerald-700">Login email: {result.loginEmail}</p>
                <p className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                  <FiMail className="h-3 w-3" /> {result.emailSent ? 'Invitation emailed to the candidate' : 'Email could not be sent — share the details manually'}
                </p>
                <button onClick={() => setActive(null)} className="mt-3 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700">Done</button>
              </div>
            ) : prefillLoading ? (
              <div className="p-8 text-center text-sm text-slate-400">Loading…</div>
            ) : prefill ? (
              <>
                {prefill.readiness.bgvBlocking && (
                  <div className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-700">
                    <FiAlertTriangle className="mr-1 inline h-3.5 w-3.5" />
                    Strict BGV timing is ON (Settings): BGV must be passed before creating the employee.
                  </div>
                )}
                {!prefill.readiness.allDocsApproved && (
                  <div className="mb-3 rounded-lg bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                    All documents must be approved first — not approved: {prefill.readiness.blockers.map(b => b.documentLabel).join(', ') || 'unknown'}
                  </div>
                )}

                <div className="mb-3 rounded-lg bg-indigo-50 px-3 py-2.5">
                  <div className="text-[10px] font-bold uppercase tracking-wide text-indigo-500">Employee ID (auto)</div>
                  <div className="text-xl font-bold text-indigo-700">{prefill.nextEmployeeCode}</div>
                  <div className="text-[11px] text-indigo-500">Continues automatically from the last employee number</div>
                </div>

                <label className="block text-xs font-semibold text-slate-600">
                  <span className="inline-flex items-center gap-1"><FiLock className="h-3 w-3" /> Login password (HR sets — sent in the invitation email)</span> <span className="text-rose-500">*</span>
                  <input value={password} onChange={e => setPassword(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-2 text-sm focus:border-indigo-400 focus:outline-none" />
                </label>

                <div className="mt-3 grid grid-cols-3 gap-3">
                  <label className="text-xs font-semibold text-slate-600">
                    Department <span className="text-rose-500">*</span>
                    <select value={deptId} onChange={e => setDeptId(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-2 text-sm focus:border-indigo-400 focus:outline-none">
                      <option value="">Select…</option>
                      {prefill.options.departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                    </select>
                  </label>
                  <label className="text-xs font-semibold text-slate-600">
                    Designation <span className="text-rose-500">*</span>
                    <select value={desigId} onChange={e => setDesigId(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-2 text-sm focus:border-indigo-400 focus:outline-none">
                      <option value="">Select…</option>
                      {prefill.options.designations.map(d => <option key={d.id} value={d.id}>{d.title}</option>)}
                    </select>
                  </label>
                  <label className="text-xs font-semibold text-slate-600">
                    Manager
                    <select value={mgrId} onChange={e => setMgrId(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-2 text-sm focus:border-indigo-400 focus:outline-none">
                      <option value="">None</option>
                      {prefill.options.managers.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
                    </select>
                  </label>
                </div>

                <div className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-[11px] text-slate-500">
                  On create: employee record (hired) + HRMS login with this password + invitation email with credentials to {active.candidateEmail}.
                </div>

                <div className="mt-4 flex justify-end gap-2">
                  <button onClick={() => setActive(null)} className="rounded-lg px-3 py-2 text-sm font-medium text-slate-500 hover:bg-slate-100">Cancel</button>
                  <button onClick={createEmployee} disabled={creating}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">
                    <FiUserPlus className="h-3.5 w-3.5" /> {creating ? 'Creating…' : 'Create & Send Email'}
                  </button>
                </div>
              </>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
