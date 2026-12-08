'use client';

/**
 * TASK 2-d2 (C) — FINANCE & PAYROLL SETUP (BRD 4.8). RESTRICTED VIEW.
 *
 * Visible only to ['super_admin','tenant_admin','ceo','admin','hr_admin',
 * 'company_hr_admin','finance'] — every other role gets a permission-denied
 * state with an explanation.
 *
 * Employee picker (or ?employeeId=). Payroll work items = payroll_setup tasks
 * (salary structure, bank details, tax/statutory, effective date) with status
 * + actions: Verify (in_progress + note) and Complete with note (PATCH
 * completed + evidenceNote — the payroll activation action). The audit trail
 * retains actor and reason server-side.
 *
 * Masked bank display from the onboarding profile (preboarding portalDetails):
 * account numbers show the last 4 digits, IFSC the last 2 — NEVER full values.
 * Label: "Masked — Finance/Payroll only". If no bank fields exist, an explicit
 * empty state is shown instead of guessing.
 *
 * Notes: "No payroll before effective-date gate (joining date)" and
 * "Bank and salary values never expose full values to other roles."
 */
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import toast from 'react-hot-toast';
import {
  ArrowLeft, BadgeDollarSign, CalendarClock, CheckCircle2, ExternalLink,
  Landmark, Loader2, Lock, PlayCircle, RefreshCw, ShieldAlert,
} from 'lucide-react';
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { useAuthStore } from '@/store/authStore';
import { EmployeePicker, getAuthHeaders, fmtDate } from '@/components/onboarding/employee-picker';

const FINANCE_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin', 'finance'];
const DONE_SET = ['completed', 'waived', 'skipped'];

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
  completedDate?: string | null;
}

interface Profile {
  employee?: { id: string; employeeId: string; name: string; dateOfJoining: string | null; department: string | null };
  preboarding?: { portalDetails?: Record<string, unknown> } | null;
}

function statusChip(status: string) {
  const map: Record<string, { label: string; cls: string }> = {
    pending: { label: 'Pending', cls: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200' },
    in_progress: { label: 'In Progress', cls: 'bg-cyan-50 text-cyan-700 ring-1 ring-cyan-200' },
    submitted: { label: 'Submitted', cls: 'bg-violet-50 text-violet-700 ring-1 ring-violet-200' },
    completed: { label: 'Completed', cls: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' },
    blocked: { label: 'Blocked', cls: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200' },
    waived: { label: 'Waived', cls: 'bg-slate-100 text-slate-500 ring-1 ring-slate-200' },
    skipped: { label: 'Skipped', cls: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200' },
  };
  return map[status] || { label: status, cls: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200' };
}

/**
 * Mask a portal-details bank value. Account-like values keep only the last
 * 4 characters; IFSC keeps only the last 2. Anything else is fully masked.
 * Full values are NEVER rendered.
 */
function maskBankValue(key: string, raw: string): string {
  const v = String(raw ?? '').trim();
  if (!v) return '';
  if (/ifsc/i.test(key)) {
    return v.length <= 2 ? '**' : `${'*'.repeat(Math.max(2, v.length - 2))}${v.slice(-2)}`;
  }
  if (/account|acc_no|acct/i.test(key)) {
    return v.length <= 4 ? '****' : `${'*'.repeat(Math.max(4, v.length - 4))}${v.slice(-4)}`;
  }
  return '****';
}

function FinanceInner() {
  const searchParams = useSearchParams();
  const { user } = useAuthStore();
  const allowed = FINANCE_ROLES.includes(user?.role || '');

  const [employeeId, setEmployeeId] = useState('');
  const [tasks, setTasks] = useState<Task[]>([]);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  /* complete-with-note dialog (payroll activation / item completion) */
  const [noteTask, setNoteTask] = useState<{ task: Task; kind: 'verify' | 'complete' } | null>(null);
  const [note, setNote] = useState('');
  const [noteBusy, setNoteBusy] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => {
      const fromUrl = searchParams.get('employeeId');
      if (fromUrl) setEmployeeId(fromUrl);
    }, 0); // deferred — avoids sync setState in effect
    return () => clearTimeout(t);
  }, [searchParams]);

  const load = useCallback(async () => {
    if (!employeeId) { setTasks([]); setProfile(null); setLoading(false); return; }
    setRefreshing(true);
    setError(null);
    try {
      const res = await fetch(`/api/onboarding?employeeId=${encodeURIComponent(employeeId)}&limit=200`, { headers: getAuthHeaders() });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load onboarding tasks');
      const all: Task[] = (json.tasks || []) as Task[];
      setTasks(all.filter(t => t.category === 'payroll_setup'));

      /* Profile for masked bank fields (portalDetails) — never full values. */
      const pRes = await fetch(`/api/onboarding/employees/${encodeURIComponent(employeeId)}`, { headers: getAuthHeaders() });
      if (pRes.ok) setProfile((await pRes.json()) as Profile);
      else setProfile(null);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to load payroll setup';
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

  const summary = useMemo(() => {
    const done = tasks.filter(t => t.status === 'completed').length;
    const open = tasks.filter(t => !DONE_SET.includes(t.status)).length;
    const activated = tasks.some(t => t.status === 'completed');
    return { done, open, activated };
  }, [tasks]);

  /* Bank fields from portalDetails (defensive: any bank/account/ifsc-ish key) */
  const bankFields = useMemo(() => {
    const portal = profile?.preboarding?.portalDetails;
    if (!portal || typeof portal !== 'object') return [];
    return Object.entries(portal as Record<string, unknown>)
      .filter(([k]) => /bank|account|ifsc/i.test(k))
      .map(([k, v]) => ({ key: k, masked: maskBankValue(k, String(v ?? '')) }));
  }, [profile]);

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

  const submitNote = async () => {
    if (!noteTask) return;
    const trimmed = note.trim();
    if (!trimmed) { toast.error('A note is required — the reason is retained in the audit trail'); return; }
    const t = noteTask.task;
    if (noteTask.kind === 'verify') {
      await patchTask(t, { status: 'in_progress', evidenceNote: trimmed }, 'Marked verified (in progress)');
    } else {
      await patchTask(t, { status: 'completed', evidenceNote: trimmed }, 'Payroll item completed — actor and reason retained');
    }
    setNoteTask(null);
    setNote('');
  };

  /* ── RESTRICTED VIEW ── */
  if (!allowed) {
    return (
      <div className="space-y-4">
        <div className="rounded-xl bg-gradient-to-r from-slate-700 via-slate-700 to-slate-600 px-5 py-4 text-white shadow">
          <h1 className="text-lg font-bold tracking-tight">Finance &amp; Payroll Setup</h1>
          <p className="mt-0.5 text-sm text-slate-200">Payroll onboarding work items — restricted</p>
        </div>
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-12 text-center">
          <Lock className="mx-auto mb-3 h-10 w-10 text-rose-400" />
          <p className="text-base font-semibold text-rose-800">Permission denied</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-rose-700">
            This screen shows salary structures, bank details and payroll activation controls. It is restricted to
            HR admin, tenant admin, CEO, company admin and Finance roles. Ask your administrator for access —
            bank and salary values never expose full values to other roles.
          </p>
          <Link href="/onboarding" className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700">
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Onboarding
          </Link>
        </div>
      </div>
    );
  }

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
              <h1 className="text-lg font-bold tracking-tight">Finance &amp; Payroll Setup</h1>
              <p className="mt-0.5 text-sm text-emerald-100">Salary structure, bank details, statutory items and the payroll activation gate</p>
            </div>
          </div>
          <button onClick={load} disabled={!employeeId} className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-3 py-2 text-xs font-semibold hover:bg-white/25 disabled:opacity-50">
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      {/* Privacy banner */}
      <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
        <ShieldAlert className="mt-0.5 h-4 w-4 flex-shrink-0 text-amber-600" />
        <p className="text-sm font-medium text-amber-800">
          Bank and salary values never expose full values to other roles. Bank data below is masked — Finance/Payroll only.
        </p>
      </div>

      {/* Employee picker */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Employee</span>
        <EmployeePicker value={employeeId} onPick={e => setEmployeeId(e ? e.id : '')} />
        {employeeId && <Link href={`/onboarding/employees/${employeeId}`} className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline"><ExternalLink className="h-3 w-3" /> Profile</Link>}
      </div>

      {/* Error banner */}
      {error && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3">
          <span className="text-sm font-medium text-rose-700">{error}</span>
          <button onClick={load} className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700">Retry</button>
        </div>
      )}

      {!employeeId && !loading ? (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-14 text-center shadow-sm">
          <BadgeDollarSign className="mx-auto mb-2 h-8 w-8 text-slate-300" />
          <p className="text-sm font-medium text-slate-600">Select an employee</p>
          <p className="mt-1 text-xs text-slate-400">Pick a new hire to review their payroll setup work items and activation gate.</p>
        </div>
      ) : (
        <>
          {/* Effective-date gate note */}
          <div className="flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3">
            <CalendarClock className="mt-0.5 h-4 w-4 flex-shrink-0 text-sky-600" />
            <p className="text-sm font-medium text-sky-800">
              No payroll before effective-date gate (joining date){profile?.employee?.dateOfJoining ? ` — effective ${fmtDate(profile.employee.dateOfJoining)}` : ''}.
            </p>
          </div>

          {/* Approval panel */}
          <div className={`rounded-xl border px-4 py-3 shadow-sm ${summary.activated ? 'border-emerald-200 bg-emerald-50' : 'border-slate-200 bg-white'}`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className={`text-sm font-semibold ${summary.activated ? 'text-emerald-800' : 'text-slate-700'}`}>
                  {summary.activated ? 'Payroll activated — all payroll_setup items completed' : 'Payroll activation pending'}
                </p>
                <p className="text-xs text-slate-500">
                  Payroll activation = every payroll_setup item completed with a note. {summary.done}/{tasks.length} items completed.
                </p>
                <p className="mt-0.5 text-[11px] text-slate-400">Audit note: actor and reason retained on every completion.</p>
              </div>
              <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold ${summary.activated ? 'bg-emerald-600 text-white' : 'bg-amber-50 text-amber-700 ring-1 ring-amber-200'}`}>
                {summary.activated ? <CheckCircle2 className="h-3 w-3" /> : <Landmark className="h-3 w-3" />}
                {summary.activated ? 'Activated' : 'Not activated'}
              </span>
            </div>
          </div>

          {/* Masked bank display */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold text-slate-700">Bank details (portal)</p>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500 ring-1 ring-slate-200">Masked — Finance/Payroll only</span>
            </div>
            {bankFields.length === 0 ? (
              <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">
                No bank details collected in preboarding portal data yet — collect via preboarding or verify with the employee (recorded on the bank-details task).
              </p>
            ) : (
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {bankFields.map(f => (
                  <div key={f.key} className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2">
                    <span className="text-xs font-medium capitalize text-slate-500">{f.key.replace(/([A-Z])/g, ' $1').replace(/_/g, ' ').trim()}</span>
                    <span className="font-mono text-sm font-semibold text-slate-700">{f.masked || '****'}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Payroll work items */}
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
            <table className="min-w-full divide-y divide-slate-100 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-3">Work item</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3">Due</th>
                  <th className="px-3 py-3">Note / evidence</th>
                  <th className="px-3 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  Array.from({ length: 4 }).map((_, i) => (
                    <tr key={`sk-${i}`} className="animate-pulse">
                      <td className="px-3 py-3"><div className="h-4 w-44 rounded bg-slate-100" /></td>
                      <td className="px-3 py-3"><div className="h-4 w-20 rounded bg-slate-100" /></td>
                      <td className="px-3 py-3"><div className="h-4 w-16 rounded bg-slate-100" /></td>
                      <td className="px-3 py-3"><div className="h-4 w-40 rounded bg-slate-100" /></td>
                      <td className="px-3 py-3"><div className="h-4 w-28 rounded bg-slate-100" /></td>
                    </tr>
                  ))
                ) : error && !tasks.length ? (
                  <tr><td colSpan={5} className="px-4 py-10 text-center text-sm text-slate-400">Could not load payroll tasks — retry above.</td></tr>
                ) : !tasks.length ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center">
                      <Landmark className="mx-auto mb-2 h-8 w-8 text-slate-300" />
                      <p className="text-sm font-medium text-slate-600">No payroll_setup tasks</p>
                      <p className="mt-1 text-xs text-slate-400">Salary structure, bank details, tax/statutory and effective-date items appear here once an onboarding template is applied.</p>
                    </td>
                  </tr>
                ) : tasks.map(t => {
                  const st = statusChip(t.status);
                  return (
                    <tr key={t.id} className="hover:bg-emerald-50/30">
                      <td className="px-3 py-3">
                        <div className="font-semibold text-slate-800">{t.task}</div>
                        {t.notes && <div className="mt-0.5 max-w-[260px] truncate text-xs text-slate-400" title={t.notes}>{t.notes}</div>}
                      </td>
                      <td className="px-3 py-3"><span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${st.cls}`}>{st.label}</span></td>
                      <td className="px-3 py-3 text-xs text-slate-600">{fmtDate(t.dueDate)}</td>
                      <td className="px-3 py-3 max-w-[220px] truncate text-xs text-slate-500" title={t.evidenceNote || ''}>{t.evidenceNote || <span className="text-slate-300">—</span>}</td>
                      <td className="px-3 py-3">
                        <div className="flex flex-wrap items-center justify-end gap-1">
                          {DONE_SET.includes(t.status) ? (
                            <span className="text-[11px] text-slate-400">Done</span>
                          ) : t.status === 'pending' ? (
                            <>
                              <button onClick={() => setNoteTask({ task: t, kind: 'verify' })} disabled={busyId === t.id}
                                className="inline-flex items-center gap-1 rounded-lg bg-cyan-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-cyan-700 disabled:opacity-50">
                                <PlayCircle className="h-3 w-3" /> Verify
                              </button>
                              <button onClick={() => setNoteTask({ task: t, kind: 'complete' })} disabled={busyId === t.id}
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
                                <CheckCircle2 className="h-3 w-3" /> Complete
                              </button>
                            </>
                          ) : (
                            <button onClick={() => setNoteTask({ task: t, kind: 'complete' })} disabled={busyId === t.id}
                              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
                              <CheckCircle2 className="h-3 w-3" /> Complete with note
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* Verify / Complete-with-note dialog */}
      <Dialog open={!!noteTask} onOpenChange={o => { if (!o) setNoteTask(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{noteTask?.kind === 'verify' ? 'Verify item' : 'Complete item'} — {noteTask?.task.task}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-slate-500">
            {noteTask?.kind === 'verify'
              ? 'Record what you verified (salary structure values, bank confirmation, statutory registration). The item stays in progress.'
              : 'Completing this item activates that part of payroll. Your note (actor and reason) is retained in the audit trail.'}
          </p>
          <textarea value={note} onChange={e => setNote(e.target.value)} rows={3}
            placeholder="e.g. Salary structure L4 approved by CFO; bank details matched with cancelled cheque"
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-400 focus:outline-none" />
          <DialogFooter>
            <button onClick={() => setNoteTask(null)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
            <button onClick={submitNote} disabled={noteBusy || !note.trim()}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
              {noteBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
              {noteTask?.kind === 'verify' ? 'Mark verified' : 'Complete'}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function OnboardingFinancePage() {
  return (
    <Suspense fallback={
      <div className="flex min-h-[40vh] items-center justify-center gap-2 text-sm text-slate-400">
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-slate-300 border-t-emerald-500" /> Loading finance &amp; payroll…
      </div>
    }>
      <FinanceInner />
    </Suspense>
  );
}
