'use client';

/**
 * TASK 2-d2 (A) — JOINING DOCUMENTS & AGREEMENTS (BRD 4.6).
 *
 * Employee picker (or ?employeeId= param). Two tabs:
 *   1. "Onboarding documents (final joining)" — OnboardingAgreement lifecycle
 *      table with per-status, per-role actions:
 *        HR    → send (pending→sent), reject (with reason), plus the same
 *                acknowledge-path actions the contract allows (HR|owner).
 *        Owner → mark-viewed (sent→viewed), sign (sent|viewed→signed, typed
 *                name min 3 chars), acknowledge (signed→acknowledged).
 *      State-machine 409 errors are surfaced verbatim (toast.error).
 *      "Generate / Regenerate agreements" → PATCH employees/{id}
 *      action:'generate-agreements'. "Add document" → POST joining-documents.
 *   2. "Preboarding documents (preparation)" — read-only metadata table.
 *
 * Status overview cards (total, acknowledged, pending signature, rejected),
 * pending-signature panel with overdue chips, legal banner:
 * "A checkbox is not a legal signature; documents are signed by the named
 * signer. Never email secrets."
 *
 * Contracts: GET/POST/PATCH /api/onboarding/joining-documents,
 * PATCH /api/onboarding/employees/[id] (generate-agreements).
 */
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import toast from 'react-hot-toast';
import {
  AlertTriangle, ArrowLeft, Ban, CheckCircle2, ExternalLink, Eye, FileCheck2,
  FilePlus2, Loader2, PenLine, RefreshCw, Search, Send, ShieldCheck, Users,
} from 'lucide-react';
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { useAuthStore } from '@/store/authStore';
import { EmployeePicker, getAuthHeaders, fmtDate, useOnboardingEmployees, type OnboardingEmployee } from '@/components/onboarding/employee-picker';

const HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin', 'hrhead'];

interface Agreement {
  id: string;
  name: string;
  category: string | null;
  version: string | null;
  source: string | null;
  status: string;
  dueDate: string | null;
  generatedAt: string | null;
  sentAt: string | null;
  viewedAt: string | null;
  signedAt: string | null;
  signedByName: string | null;
  acknowledgedAt: string | null;
  notes: string | null;
}

interface PreDoc {
  id: string;
  documentLabel: string | null;
  documentType?: string | null;
  status: string;
  required: boolean | null;
  version?: string | number | null;
}

interface JdEmployee {
  id: string;
  employeeId: string;
  name: string;
  department: string | null;
  designation: string | null;
  dateOfJoining: string | null;
  preboardingCandidateId: string | null;
}

function statusChip(status: string) {
  const map: Record<string, { label: string; cls: string }> = {
    pending: { label: 'Pending', cls: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200' },
    sent: { label: 'Sent', cls: 'bg-sky-50 text-sky-700 ring-1 ring-sky-200' },
    viewed: { label: 'Viewed', cls: 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200' },
    signed: { label: 'Signed', cls: 'bg-teal-50 text-teal-700 ring-1 ring-teal-200' },
    acknowledged: { label: 'Acknowledged', cls: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' },
    rejected: { label: 'Rejected', cls: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200' },
    approved: { label: 'Approved', cls: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' },
    uploaded: { label: 'Uploaded', cls: 'bg-cyan-50 text-cyan-700 ring-1 ring-cyan-200' },
    missing: { label: 'Missing', cls: 'bg-slate-100 text-slate-500 ring-1 ring-slate-200' },
  };
  return map[status] || { label: status, cls: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200' };
}

function isOverdue(a: Agreement): boolean {
  return Boolean(a.dueDate) && new Date(a.dueDate as string).getTime() < Date.now()
    && !['signed', 'acknowledged', 'rejected'].includes(String(a.status));
}

function JdInner() {
  const searchParams = useSearchParams();
  const { user } = useAuthStore();
  const isHr = HR_ROLES.includes(user?.role || '');
  const ownEmployeeId = user?.employee?.id || null;
  const isEmployeeView = Boolean(ownEmployeeId && !isHr); // owner self-service view
  const { list: employees, loading: employeesLoading, loaded: employeesLoaded, error: employeesError, load: loadEmployees } = useOnboardingEmployees();

  const [employeeId, setEmployeeId] = useState('');
  const [employeeSearch, setEmployeeSearch] = useState('');
  const [empInfo, setEmpInfo] = useState<JdEmployee | null>(null);
  const [agreements, setAgreements] = useState<Agreement[]>([]);
  const [preDocs, setPreDocs] = useState<PreDoc[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);

  const [tab, setTab] = useState<'agreements' | 'pre'>('agreements');

  useEffect(() => {
    if (isHr && !employeeId && !employeesLoaded && !employeesLoading) loadEmployees();
  }, [isHr, employeeId, employeesLoaded, employeesLoading, loadEmployees]);

  /* dialogs */
  const [signA, setSignA] = useState<Agreement | null>(null);
  const [signName, setSignName] = useState('');

  const [rejectA, setRejectA] = useState<Agreement | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const [addOpen, setAddOpen] = useState(false);
  const [addForm, setAddForm] = useState({ name: '', category: 'joining_document', dueDate: '' });
  const [addBusy, setAddBusy] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => {
      const fromUrl = searchParams.get('employeeId');
      if (fromUrl) setEmployeeId(fromUrl);
      else if (isEmployeeView && ownEmployeeId) setEmployeeId(ownEmployeeId); // employee view defaults to self
    }, 0); // deferred — avoids sync setState in effect
    return () => clearTimeout(t);
  }, [searchParams, isEmployeeView, ownEmployeeId]);

  const load = useCallback(async () => {
    if (!employeeId) { setAgreements([]); setPreDocs([]); setEmpInfo(null); setLoading(false); return; }
    setRefreshing(true);
    setError(null);
    try {
      const res = await fetch(`/api/onboarding/joining-documents?employeeId=${encodeURIComponent(employeeId)}`, { headers: getAuthHeaders() });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load joining documents');
      setAgreements((json.agreements || []) as Agreement[]);
      setPreDocs((json.preboardingDocuments || []) as PreDoc[]);
      setEmpInfo((json.employee || null) as JdEmployee | null);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to load joining documents';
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

  /* ── Overview stats ── */
  const stats = useMemo(() => {
    const total = agreements.length;
    const acknowledged = agreements.filter(a => a.status === 'acknowledged').length;
    const pendingSignature = agreements.filter(a => ['pending', 'sent', 'viewed'].includes(a.status)).length;
    const rejected = agreements.filter(a => a.status === 'rejected').length;
    return { total, acknowledged, pendingSignature, rejected };
  }, [agreements]);

  const awaitingSignature = useMemo(
    () => agreements.filter(a => ['sent', 'viewed'].includes(a.status)),
    [agreements],
  );

  const matchingEmployees = useMemo(() => {
    const query = employeeSearch.trim().toLowerCase();
    if (!query) return employees;
    return employees.filter(employee =>
      [employee.name, employee.employeeId, employee.department, employee.designation]
        .some(value => String(value || '').toLowerCase().includes(query)),
    );
  }, [employeeSearch, employees]);

  /* ── PATCH an agreement (409/403 errors surfaced verbatim) ── */
  const patchAgreement = async (a: Agreement, body: Record<string, unknown>, msg: string) => {
    try {
      setBusyId(a.id);
      const res = await fetch('/api/onboarding/joining-documents', {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ agreementId: a.id, ...body }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Action failed');
      toast.success(json.message || msg);
      setSignA(null); setSignName('');
      setRejectA(null); setRejectReason('');
      load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Action failed');
    } finally {
      setBusyId(null);
    }
  };

  /* ── Generate / regenerate agreements ── */
  const generateAgreements = async () => {
    if (!employeeId) return;
    try {
      setGenerating(true);
      const res = await fetch(`/api/onboarding/employees/${employeeId}`, {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ action: 'generate-agreements' }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to generate agreements');
      toast.success(json.message || 'Agreements generated');
      load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to generate agreements');
    } finally {
      setGenerating(false);
    }
  };

  /* ── Add document (HR) ── */
  const submitAdd = async () => {
    if (!addForm.name.trim()) { toast.error('Document name is required'); return; }
    try {
      setAddBusy(true);
      const res = await fetch('/api/onboarding/joining-documents', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ employeeId, name: addForm.name.trim(), category: addForm.category, dueDate: addForm.dueDate || undefined }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to add document');
      toast.success(json.message || 'Document added');
      setAddOpen(false);
      setAddForm({ name: '', category: 'joining_document', dueDate: '' });
      load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to add document');
    } finally {
      setAddBusy(false);
    }
  };

  const submitSign = async () => {
    if (!signA) return;
    if (signName.trim().length < 3) { toast.error('Type the signer name (min 3 characters)'); return; }
    await patchAgreement(signA, { action: 'sign', signedByName: signName.trim() }, 'Agreement signed');
  };

  const submitReject = async () => {
    if (!rejectA) return;
    if (!rejectReason.trim()) { toast.error('A rejection reason is required'); return; }
    await patchAgreement(rejectA, { action: 'reject', reason: rejectReason.trim() }, 'Agreement rejected');
  };

  const canAckPath = isHr || (employeeId && employeeId === ownEmployeeId);

  return (
    <div className="w-full min-w-0 max-w-full space-y-5 bg-[#f4f7fb] p-4 text-slate-900 md:p-7">
      {/* Header */}
      <header className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm md:p-7">
        <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-center">
          <div className="flex min-w-0 items-center gap-4">
            <Link href="/onboarding" aria-label="Back to onboarding dashboard" className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-600 transition hover:bg-slate-50">
              <ArrowLeft className="h-3.5 w-3.5" /> Dashboard
            </Link>
            <span className="hidden h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700 sm:flex"><FileCheck2 className="h-6 w-6"/></span>
            <div className="min-w-0">
              <p className="text-xs font-bold uppercase tracking-[0.15em] text-emerald-700">Joining &amp; provisioning</p>
              <h1 className="mt-1 text-2xl font-bold tracking-tight md:text-3xl">Joining documents</h1>
              <p className="mt-1 text-sm text-slate-500">Manage agreements and required documents for each new hire.</p>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {isHr && employeeId && (
              <button onClick={generateAgreements} disabled={generating}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50">
                <FileCheck2 className={`h-3.5 w-3.5 ${generating ? 'animate-pulse' : ''}`} /> Generate / Regenerate
              </button>
            )}
            <button onClick={load} disabled={!employeeId} className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50">
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} /> Refresh
            </button>
          </div>
        </div>
      </header>

      {/* Legal banner */}
      <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-3.5">
        <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-amber-600" />
        <div><p className="text-xs font-bold uppercase tracking-wide text-amber-800">Legal &amp; security reminder</p><p className="mt-0.5 text-sm leading-5 text-amber-800">A checkbox is not a legal signature. Documents must be signed by the named signer; never email secrets.</p></div>
      </div>

      {/* Employee picker */}
      {employeeId && <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">{isEmployeeView ? 'Your profile' : 'Employee'}</span>
        {isEmployeeView ? (
          <span className="text-sm font-semibold text-slate-800">{empInfo?.name || user?.name || 'Your documents'}</span>
        ) : (
          <EmployeePicker value={employeeId} onPick={(e: OnboardingEmployee | null) => setEmployeeId(e ? e.id : '')} />
        )}
        {empInfo && (
          <span className="text-xs text-slate-500">
            {empInfo.designation || '—'} · {empInfo.department || '—'} · DOJ {fmtDate(empInfo.dateOfJoining)}
          </span>
        )}
        {isEmployeeView && <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-700 ring-1 ring-sky-200">Your documents</span>}
      </div>}

      {/* Error banner */}
      {error && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3">
          <span className="text-sm font-medium text-rose-700">{error}</span>
          <button onClick={load} className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700">Retry</button>
        </div>
      )}

      {!employeeId ? (
        <section className="overflow-visible rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-col gap-4 border-b border-slate-100 px-5 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-7">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700"><Users className="h-5 w-5"/></span>
              <div><p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">Document workspace</p><h2 className="mt-0.5 text-lg font-bold text-slate-900">Choose an employee</h2><p className="mt-1 text-sm text-slate-500">Select a new hire to open their agreements and joining documents.</p></div>
            </div>
            <span className="shrink-0 rounded-full bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-600 ring-1 ring-slate-200">{employeesLoading ? 'Loading employees…' : `${employees.length} employees`}</span>
          </div>
          <div className="px-5 py-5 sm:px-7">
            <label className="relative block max-w-xl">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"/>
              <input value={employeeSearch} onChange={event => setEmployeeSearch(event.target.value)} placeholder="Search by employee name, ID, role, or department" className="h-11 w-full rounded-xl border border-slate-200 bg-white pl-10 pr-4 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"/>
            </label>
            {employeesError && <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3"><p role="alert" className="text-sm text-rose-700">Could not load employees: {employeesError}</p><button type="button" onClick={loadEmployees} className="rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100">Try again</button></div>}
            <div className="mt-5 overflow-hidden rounded-xl border border-slate-200">
              <div className="hidden grid-cols-[minmax(220px,1.3fr)_minmax(160px,1fr)_minmax(130px,0.7fr)_110px] gap-4 bg-slate-50 px-4 py-3 text-[11px] font-bold uppercase tracking-wide text-slate-500 sm:grid"><span>Employee</span><span>Role &amp; department</span><span>Joining date</span><span className="text-right">Open</span></div>
              {employeesLoading && <div className="space-y-3 p-5">{[1, 2, 3].map(item => <div key={item} className="h-14 animate-pulse rounded-lg bg-slate-100"/>)}</div>}
              {!employeesLoading && matchingEmployees.length > 0 && <div className="divide-y divide-slate-100">{matchingEmployees.slice(0, 50).map(employee => <button key={employee.id} type="button" onClick={() => setEmployeeId(employee.id)} className="grid w-full grid-cols-1 gap-2 px-4 py-3.5 text-left transition hover:bg-emerald-50/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500 sm:grid-cols-[minmax(220px,1.3fr)_minmax(160px,1fr)_minmax(130px,0.7fr)_110px] sm:items-center sm:gap-4">
                <span className="flex min-w-0 items-center gap-3"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-xs font-bold text-emerald-700">{employee.name.split(/\s+/).map(part => part[0]).slice(0, 2).join('').toUpperCase()}</span><span className="min-w-0"><span className="block truncate text-sm font-semibold text-slate-900">{employee.name}</span><span className="mt-0.5 block text-xs text-slate-500">{employee.employeeId}</span></span></span>
                <span className="pl-12 text-sm text-slate-600 sm:pl-0">{employee.designation || 'Role not set'}<span className="block text-xs text-slate-400">{employee.department || 'Department not set'}</span></span>
                <span className="pl-12 text-sm text-slate-600 sm:pl-0">{fmtDate(employee.dateOfJoining)}</span>
                <span className="hidden justify-end sm:flex"><span className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-emerald-700 group-hover:bg-emerald-100">Open documents <ExternalLink className="h-3.5 w-3.5"/></span></span>
              </button>)}</div>}
              {!employeesLoading && !employeesError && matchingEmployees.length === 0 && <div className="px-5 py-12 text-center"><Users className="mx-auto h-8 w-8 text-slate-300"/><p className="mt-3 text-sm font-semibold text-slate-700">{employees.length ? 'No employees match your search' : 'No onboarding employees yet'}</p><p className="mt-1 text-xs text-slate-500">{employees.length ? 'Try another name, employee ID, role, or department.' : 'Employees appear here after they are added to onboarding.'}</p></div>}
            </div>
            {matchingEmployees.length > 50 && <p className="mt-3 text-xs text-slate-500">Showing 50 matches. Refine your search to find another employee.</p>}
          </div>
        </section>
      ) : (
        <>
          {/* Status overview cards */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              { label: 'Total documents', value: stats.total, cls: 'text-slate-700', icon: FileCheck2 },
              { label: 'Acknowledged', value: stats.acknowledged, cls: 'text-emerald-700', icon: ShieldCheck },
              { label: 'Pending signature', value: stats.pendingSignature, cls: 'text-amber-700', icon: Send },
              { label: 'Rejected', value: stats.rejected, cls: 'text-rose-700', icon: Ban },
            ].map(c => (
              <div key={c.label} className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-medium text-slate-500">{c.label}</p>
                  <c.icon className={`h-4 w-4 ${c.cls}`} />
                </div>
                <p className={`mt-1 text-2xl font-bold ${c.cls}`}>{c.value}</p>
              </div>
            ))}
          </div>

          {/* Pending actions panel — agreements awaiting signature */}
          {awaitingSignature.length > 0 && (
            <div className="rounded-xl border border-sky-200 bg-sky-50/60 px-4 py-3">
              <p className="text-sm font-semibold text-sky-800">Pending actions — awaiting signature ({awaitingSignature.length})</p>
              <ul className="mt-2 space-y-1.5">
                {awaitingSignature.map(a => (
                  <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white px-3 py-2 text-sm shadow-sm">
                    <span className="font-medium text-slate-700">
                      {a.name} <span className="text-xs font-normal text-slate-400">v{a.version || '—'} · sent {fmtDate(a.sentAt)}</span>
                    </span>
                    <span className="flex items-center gap-2">
                      {isOverdue(a) && <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-700 ring-1 ring-rose-200">Overdue</span>}
                      <span className="text-xs text-slate-500">due {fmtDate(a.dueDate)}</span>
                      {canAckPath && (
                        <button onClick={() => patchAgreement(a, { action: 'mark-viewed' }, 'Marked viewed')} disabled={busyId === a.id}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50">
                          <Eye className="h-3 w-3" /> Mark viewed
                        </button>
                      )}
                      {canAckPath && (
                        <button onClick={() => { setSignA(a); setSignName(''); }} disabled={busyId === a.id}
                          className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-teal-700 disabled:opacity-50">
                          <PenLine className="h-3 w-3" /> Sign
                        </button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Tabs */}
          <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
            <button onClick={() => setTab('agreements')}
              className={`rounded-lg px-3 py-2 text-xs font-semibold ${tab === 'agreements' ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:bg-slate-50'}`}>
              Onboarding documents (final joining)
            </button>
            <button onClick={() => setTab('pre')}
              className={`rounded-lg px-3 py-2 text-xs font-semibold ${tab === 'pre' ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:bg-slate-50'}`}>
              Preboarding documents (preparation)
            </button>
            {isHr && tab === 'agreements' && employeeId && (
              <button onClick={() => setAddOpen(true)}
                className="ml-auto inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100">
                <FilePlus2 className="h-3.5 w-3.5" /> Add document
              </button>
            )}
          </div>

          {tab === 'agreements' && employeeId && (
            <section className="grid gap-4 xl:grid-cols-[250px_minmax(0,1fr)_270px]">
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <h2 className="text-sm font-bold text-slate-900">Document packet</h2><p className="mt-1 text-xs text-slate-500">{agreements.length} items for this employee</p>
                <div className="mt-4 space-y-2">{agreements.map((a, index) => <button key={a.id} onClick={() => document.getElementById(`agreement-${a.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })} className={`w-full rounded-xl border p-3 text-left ${index === 0 ? 'border-emerald-200 bg-emerald-50' : 'border-slate-100 hover:bg-slate-50'}`}><p className="truncate text-xs font-bold text-slate-800">{a.name}</p><p className="mt-1 text-[11px] text-slate-500">{statusChip(a.status).label}</p></button>)}</div>
                <div className="mt-5"><div className="flex justify-between text-[10px] text-slate-500"><span>Packet progress</span><span>{agreements.filter(a => ['signed','acknowledged'].includes(a.status)).length}/{agreements.length}</span></div><div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-emerald-500" style={{ width: `${agreements.length ? agreements.filter(a => ['signed','acknowledged'].includes(a.status)).length / agreements.length * 100 : 0}%` }} /></div></div>
              </div>
              <div className="flex min-h-[390px] items-center justify-center rounded-2xl border border-slate-200 bg-slate-100 p-6"><div className="w-full max-w-md rounded-md bg-white p-8 shadow-xl"><div className="text-center text-sm font-bold text-slate-800">{agreements[0]?.name || 'Employment agreement'}</div><div className="mx-auto mt-3 h-px w-3/4 bg-slate-200"/><div className="mt-8 space-y-3"><div className="h-2 w-2/3 rounded bg-slate-200"/><div className="h-2 w-full rounded bg-slate-100"/><div className="h-2 w-5/6 rounded bg-slate-100"/><div className="mt-8 h-2 w-1/2 rounded bg-slate-200"/><div className="h-2 w-4/5 rounded bg-slate-100"/></div><div className="mt-12 h-8 w-32 border-b border-slate-400"/><p className="mt-1 text-[10px] text-slate-400">Employee signature</p></div></div>
              <aside className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><h2 className="text-sm font-bold text-slate-900">Next action</h2><p className="mt-1 text-xs text-slate-500">{agreements[0]?.name || 'Selected document'}</p><div className="mt-5 rounded-xl bg-emerald-50 p-4"><p className="text-xs font-bold text-emerald-800">Review document details</p><p className="mt-2 text-[11px] leading-relaxed text-emerald-700">Confirm the employee name, role, and joining date before sending.</p></div>{agreements[0] && <button onClick={() => patchAgreement(agreements[0], { action: 'send' }, 'Agreement sent')} className="mt-4 w-full rounded-lg bg-emerald-600 px-3 py-2.5 text-xs font-bold text-white hover:bg-emerald-700">Send for signature</button>}<button onClick={() => agreements[0] && toast.success('Download is available from the document row')} className="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50">Download PDF</button></aside>
            </section>
          )}

          {tab === 'agreements' ? (
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
              <table className="min-w-full divide-y divide-slate-100 text-sm">
                <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-3 py-3">Document</th>
                    <th className="px-3 py-3">Category</th>
                    <th className="px-3 py-3">Version</th>
                    <th className="px-3 py-3">Status</th>
                    <th className="px-3 py-3">Due</th>
                    <th className="px-3 py-3">Generated / Sent</th>
                    <th className="px-3 py-3">Signed</th>
                    <th className="px-3 py-3">Signer</th>
                    <th className="px-3 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    Array.from({ length: 4 }).map((_, i) => (
                      <tr key={`sk-${i}`} className="animate-pulse">
                        <td className="px-3 py-3"><div className="h-4 w-40 rounded bg-slate-100" /></td>
                        <td className="px-3 py-3"><div className="h-4 w-24 rounded bg-slate-100" /></td>
                        <td className="px-3 py-3"><div className="h-4 w-12 rounded bg-slate-100" /></td>
                        <td className="px-3 py-3"><div className="h-4 w-20 rounded bg-slate-100" /></td>
                        <td className="px-3 py-3"><div className="h-4 w-16 rounded bg-slate-100" /></td>
                        <td className="px-3 py-3"><div className="h-4 w-24 rounded bg-slate-100" /></td>
                        <td className="px-3 py-3"><div className="h-4 w-16 rounded bg-slate-100" /></td>
                        <td className="px-3 py-3"><div className="h-4 w-20 rounded bg-slate-100" /></td>
                        <td className="px-3 py-3"><div className="h-4 w-24 rounded bg-slate-100" /></td>
                      </tr>
                    ))
                  ) : error && !agreements.length ? (
                    <tr><td colSpan={9} className="px-4 py-10 text-center text-sm text-slate-400">Could not load agreements — retry above.</td></tr>
                  ) : !agreements.length ? (
                    <tr>
                      <td colSpan={9} className="px-4 py-10 text-center">
                        <FileCheck2 className="mx-auto mb-2 h-8 w-8 text-slate-300" />
                        <p className="text-sm font-medium text-slate-600">No joining documents yet</p>
                        <p className="mt-1 text-xs text-slate-400">
                          {isHr ? 'Use Generate / Regenerate to create the standard agreement set, or Add document for an extra agreement.' : 'HR has not generated documents for this employee yet.'}
                        </p>
                      </td>
                    </tr>
                  ) : agreements.map(a => {
                    const st = statusChip(a.status);
                    return (
                      <tr key={a.id} className="hover:bg-emerald-50/30">
                        <td className="px-3 py-3">
                          <div className="font-semibold text-slate-800">{a.name}</div>
                          {a.notes && <div className="mt-0.5 max-w-[240px] truncate text-xs text-slate-400" title={a.notes}>{a.notes}</div>}
                        </td>
                        <td className="px-3 py-3 text-xs text-slate-600">{a.category || '—'}</td>
                        <td className="px-3 py-3 text-xs font-mono text-slate-600">{a.version || '—'}</td>
                        <td className="px-3 py-3">
                          <span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${st.cls}`}>{st.label}</span>
                          {isOverdue(a) && <span className="ml-1 rounded-full bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 ring-1 ring-rose-200">Overdue</span>}
                        </td>
                        <td className="px-3 py-3 text-xs text-slate-600">{fmtDate(a.dueDate)}</td>
                        <td className="px-3 py-3 text-xs text-slate-600">{fmtDate(a.generatedAt)} / {fmtDate(a.sentAt)}</td>
                        <td className="px-3 py-3 text-xs text-slate-600">{fmtDate(a.signedAt)}</td>
                        <td className="px-3 py-3 text-xs text-slate-600">{a.signedByName || <span className="text-slate-300">—</span>}</td>
                        <td className="px-3 py-3">
                          <div className="flex flex-wrap items-center justify-end gap-1">
                            {/* HR: send (pending only) */}
                            {isHr && a.status === 'pending' && (
                              <button onClick={() => patchAgreement(a, { action: 'send' }, 'Sent for signature')} disabled={busyId === a.id}
                                className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-sky-700 disabled:opacity-50">
                                <Send className="h-3 w-3" /> Send
                              </button>
                            )}
                            {/* HR or owner: mark-viewed (sent only) */}
                            {canAckPath && a.status === 'sent' && (
                              <button onClick={() => patchAgreement(a, { action: 'mark-viewed' }, 'Marked viewed')} disabled={busyId === a.id}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50">
                                <Eye className="h-3 w-3" /> Mark viewed
                              </button>
                            )}
                            {/* HR or owner: sign (sent|viewed) */}
                            {canAckPath && ['sent', 'viewed'].includes(a.status) && (
                              <button onClick={() => { setSignA(a); setSignName(''); }} disabled={busyId === a.id}
                                className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-teal-700 disabled:opacity-50">
                                <PenLine className="h-3 w-3" /> Sign
                              </button>
                            )}
                            {/* HR or owner: acknowledge (signed only) */}
                            {canAckPath && a.status === 'signed' && (
                              <button onClick={() => patchAgreement(a, { action: 'acknowledge' }, 'Acknowledged')} disabled={busyId === a.id}
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
                                <ShieldCheck className="h-3 w-3" /> Acknowledge
                              </button>
                            )}
                            {/* HR: reject (not yet signed/acknowledged) */}
                            {isHr && ['pending', 'sent', 'viewed'].includes(a.status) && (
                              <button onClick={() => { setRejectA(a); setRejectReason(''); }} disabled={busyId === a.id}
                                className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2 py-1 text-[11px] font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-50">
                                <Ban className="h-3 w-3" /> Reject
                              </button>
                            )}
                            {!isHr && !canAckPath && <span className="text-[11px] text-slate-300">No actions</span>}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            /* Preboarding documents — read-only */
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
              <table className="min-w-full divide-y divide-slate-100 text-sm">
                <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-3 py-3">Document</th>
                    <th className="px-3 py-3">Status</th>
                    <th className="px-3 py-3">Version</th>
                    <th className="px-3 py-3">Required</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    Array.from({ length: 3 }).map((_, i) => (
                      <tr key={`skp-${i}`} className="animate-pulse">
                        <td className="px-3 py-3"><div className="h-4 w-48 rounded bg-slate-100" /></td>
                        <td className="px-3 py-3"><div className="h-4 w-20 rounded bg-slate-100" /></td>
                        <td className="px-3 py-3"><div className="h-4 w-12 rounded bg-slate-100" /></td>
                        <td className="px-3 py-3"><div className="h-4 w-16 rounded bg-slate-100" /></td>
                      </tr>
                    ))
                  ) : !preDocs.length ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-10 text-center">
                        <FileCheck2 className="mx-auto mb-2 h-8 w-8 text-slate-300" />
                        <p className="text-sm font-medium text-slate-600">No preboarding documents</p>
                        <p className="mt-1 text-xs text-slate-400">Preparation-stage uploads appear here when the hire comes through preboarding.</p>
                      </td>
                    </tr>
                  ) : preDocs.map(d => {
                    const st = statusChip(String(d.status || ''));
                    return (
                      <tr key={d.id} className="hover:bg-emerald-50/30">
                        <td className="px-3 py-3 font-medium text-slate-700">{d.documentLabel || d.documentType || '—'}</td>
                        <td className="px-3 py-3"><span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${st.cls}`}>{st.label}</span></td>
                        <td className="px-3 py-3 font-mono text-xs text-slate-600">{d.version ? `v${d.version}` : '—'}</td>
                        <td className="px-3 py-3">
                          <span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${d.required ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' : 'bg-slate-100 text-slate-500 ring-1 ring-slate-200'}`}>
                            {d.required ? 'Required' : 'Optional'}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {/* Sign dialog */}
      <Dialog open={!!signA} onOpenChange={o => { if (!o) setSignA(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Sign agreement — {signA?.name}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-slate-500">
            Type the signer&apos;s full legal name (min 3 characters). This records an electronic acknowledgement of receipt —
            a checkbox is not a legal signature; wet-ink / e-sign vendor execution remains the company&apos;s legal process where required.
          </p>
          <input value={signName} onChange={e => setSignName(e.target.value)} placeholder="Full legal name"
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-400 focus:outline-none" />
          <DialogFooter>
            <button onClick={() => setSignA(null)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
            <button onClick={submitSign} disabled={busyId === signA?.id || signName.trim().length < 3}
              className="inline-flex items-center gap-2 rounded-lg bg-teal-600 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-50">
              {busyId === signA?.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <PenLine className="h-4 w-4" />} Sign
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reject dialog */}
      <Dialog open={!!rejectA} onOpenChange={o => { if (!o) setRejectA(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reject agreement — {rejectA?.name}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-slate-500">A rejection reason is recorded in the audit trail and stored on the agreement.</p>
          <textarea value={rejectReason} onChange={e => setRejectReason(e.target.value)} rows={3} placeholder="Reason for rejection"
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-400 focus:outline-none" />
          <DialogFooter>
            <button onClick={() => setRejectA(null)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
            <button onClick={submitReject} disabled={busyId === rejectA?.id || !rejectReason.trim()}
              className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-5 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50">
              {busyId === rejectA?.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Ban className="h-4 w-4" />} Reject
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add document dialog */}
      <Dialog open={addOpen} onOpenChange={o => { if (!o) setAddOpen(false); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add document / agreement</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <label className="text-xs font-semibold text-slate-500">Name</label>
              <input value={addForm.name} onChange={e => setAddForm(f => ({ ...f, name: e.target.value }))} placeholder="e.g. Relocation Agreement"
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-400 focus:outline-none" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold text-slate-500">Category</label>
                <select value={addForm.category} onChange={e => setAddForm(f => ({ ...f, category: e.target.value }))}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm">
                  {['joining_document', 'nda', 'code_of_conduct', 'employment_agreement', 'other'].map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-500">Due date</label>
                <input type="date" value={addForm.dueDate} onChange={e => setAddForm(f => ({ ...f, dueDate: e.target.value }))}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
              </div>
            </div>
          </div>
          <DialogFooter>
            <button onClick={() => setAddOpen(false)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
            <button onClick={submitAdd} disabled={addBusy || !addForm.name.trim()}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
              {addBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Add
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Profile link */}
      {employeeId && (
        <Link href={`/onboarding/employees/${employeeId}?tab=documents`} className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 hover:underline">
          <ExternalLink className="h-3.5 w-3.5" /> Open full profile — documents tab
        </Link>
      )}
    </div>
  );
}

export default function JoiningDocumentsPage() {
  return (
    <Suspense fallback={
      <div className="flex min-h-[40vh] items-center justify-center gap-2 text-sm text-slate-400">
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-slate-300 border-t-emerald-500" /> Loading joining documents…
      </div>
    }>
      <JdInner />
    </Suspense>
  );
}
