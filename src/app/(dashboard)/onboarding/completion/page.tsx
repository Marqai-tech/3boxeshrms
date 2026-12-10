'use client';

/**
 * TASK 4-e (3) — ONBOARDING COMPLETION REVIEW (BRD §8.11). HR only.
 *
 * Default queue (?scope=all, ?status= preselects the closure filter):
 * employees with progress, blocker count and closure status chips
 * (Open amber / Review Requested violet pulse / Closed green).
 * Selecting an employee (picker or ?employeeId=) opens the completion review:
 * gates checklist (label, passed chip, source, detail — failed gates show the
 * exact blockers inside detail; includes buddyAssigned + initialFollowUp),
 * progress %, waivers (task, reason, approver, date), final checklist mapping
 * and the three-step final actions state machine:
 *
 *   open            → [Submit for Completion Review] (optional note → POST
 *                      action:'submit-review', status → review_requested) +
 *                      [Waive Task] + [Close Onboarding].
 *   review_requested → [Approve & Close] (POST action:'close') +
 *                      [Return for Correction] (mandatory note ≥ 5 chars →
 *                      POST action:'return-correction', status → open).
 *   closed          → read-only: "Onboarding closed <date> by <name> —
 *                      closure records are immutable"; reopen is refused by
 *                      the API (409 CLOSURE_IMMUTABLE).
 *
 * Close onboarding is disabled unless all gates pass; a 409 BLOCKED response
 * renders the blocker list VERBATIM. Waive task → dialog: select an open task
 * + reason >= 5 chars (POST action:'waive-task').
 *
 * Immutable notice: "Closed onboarding is read-only (authorized correction
 * only)". Banner: "Onboarding completion is not probation confirmation or
 * termination."
 */
import { Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import toast from 'react-hot-toast';
import {
  FiAlertTriangle, FiArrowLeft, FiCheckCircle, FiCornerUpLeft, FiExternalLink,
  FiFileText, FiFlag, FiLoader, FiLock, FiRefreshCw, FiSearch, FiSend, FiSlash, FiXCircle,
} from 'react-icons/fi';
import { useAuthStore } from '@/store/authStore';
import { EmployeePicker, getAuthHeaders, fmtDate } from '@/components/onboarding/employee-picker';

const HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin', 'hrhead'];

interface QueueRow {
  id: string;
  employeeId: string;
  name: string;
  email?: string | null;
  department?: string | null;
  dateOfJoining?: string | null;
  onboardingStatus?: string;
  closureStatus: string;
  progress: number;
  blockers: number;
  tasksTotal: number;
  tasksDone: number;
  closedAt?: string | null;
}

interface Gate {
  key: string;
  label: string;
  passed: boolean;
  source: string;
  detail: string;
}

interface Waiver {
  taskId?: string;
  task: string;
  waivedReason: string | null;
  waivedByName: string | null;
  waivedAt: string | null;
}

interface CompletionDetail {
  employee: { id: string; employeeId: string; name: string; department: string | null; designation: string | null; dateOfJoining: string | null };
  gates: Gate[];
  allGatesPassed: boolean;
  progress: number;
  taskStats?: { total: number; done: number; pending: number; overdue: number };
  waivers: Waiver[];
  closure: { id: string; status: string; progressPercent?: number | null; note: string | null; closedAt: string | null; closedByName: string | null; readOnly: boolean } | null;
}

interface OpenTask { id: string; task: string; status: string; dueDate: string | null; category: string; }

function closureChip(status: string) {
  if (status === 'closed') return { label: 'Closed', cls: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' };
  if (status === 'review_requested') return { label: 'Review Requested', cls: 'bg-violet-50 text-violet-700 ring-1 ring-violet-300 animate-pulse' };
  return { label: 'Open', cls: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200' };
}

/** Final checklist mapping (BRD 4.15) from the gate keys. */
function finalChecklist(gates: Gate[]) {
  const byKey = (k: string) => gates.find(g => g.key === k);
  const items = [
    {
      label: 'Employee record & joining',
      gateKeys: ['joiningFinalized'],
      note: 'Preboarding joining finalized (vacuously passed for direct hires)',
    },
    {
      label: 'Agreements & policies',
      gateKeys: ['agreements', 'policy'],
      note: 'All agreements signed/acknowledged + compliance tasks resolved',
    },
    {
      label: 'Payroll / shift / leave',
      gateKeys: ['payroll', 'policy'],
      note: 'Payroll setup completed (shift & leave ride on the same gate set)',
    },
    {
      label: 'IT / assets & training',
      gateKeys: ['itSetup', 'training'],
      note: 'IT provisioning tasks + training tasks resolved',
    },
    {
      label: 'Buddy & day-1 follow-up',
      gateKeys: ['buddyAssigned', 'initialFollowUp'],
      note: 'Buddy assigned (or buddy tasks resolved) + initial follow-up completed',
    },
  ];
  return items.map(it => ({
    label: it.label,
    note: it.note,
    gates: it.gateKeys.map(byKey).filter(Boolean) as Gate[],
    passed: it.gateKeys.map(byKey).filter(Boolean).every(g => g?.passed),
  }));
}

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
            <FiXCircle className="h-4 w-4" />
          </button>
        </div>
        <div className="space-y-3 px-5 py-4 text-sm text-slate-600">{children}</div>
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 bg-slate-50 px-5 py-3">{footer}</div>
      </div>
    </div>
  );
}

function CompletionInner() {
  const searchParams = useSearchParams();
  const { user } = useAuthStore();
  const isHr = HR_ROLES.includes(user?.role || '');

  const [queue, setQueue] = useState<QueueRow[]>([]);
  const [queueLoading, setQueueLoading] = useState(true);
  const [queueError, setQueueError] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const [employeeId, setEmployeeId] = useState('');
  const [detail, setDetail] = useState<CompletionDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const [openTasks, setOpenTasks] = useState<OpenTask[]>([]);
  const [closeBlockers, setCloseBlockers] = useState<Array<{ key: string; label: string; detail: string }> | null>(null);
  const [closing, setClosing] = useState(false);

  /* waive dialog */
  const [waiveOpen, setWaiveOpen] = useState(false);
  const [waivePick, setWaivePick] = useState('');
  const [waiveReason, setWaiveReason] = useState('');
  const [waiveBusy, setWaiveBusy] = useState(false);

  /* submit-review / return-correction dialog ('submit' | 'return' | null) */
  const [reviewDlg, setReviewDlg] = useState<'submit' | 'return' | null>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [reviewBusy, setReviewBusy] = useState(false);

  /* queue closure-status filter (?status= preselect) */
  const [fClosure, setFClosure] = useState<'' | 'open' | 'review_requested' | 'closed'>('');

  useEffect(() => {
    const t = setTimeout(() => {
      const fromUrl = searchParams.get('employeeId');
      if (fromUrl) setEmployeeId(fromUrl);
      const status = searchParams.get('status');
      if (status === 'open' || status === 'review_requested' || status === 'closed') setFClosure(status);
    }, 0); // deferred — avoids sync setState in effect
    return () => clearTimeout(t);
  }, [searchParams]);

  /* ── Queue ── */
  const loadQueue = useCallback(async () => {
    setQueueLoading(true);
    setQueueError(null);
    try {
      const res = await fetch('/api/onboarding/completion?scope=all', { headers: getAuthHeaders() });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load the completion queue');
      setQueue((json.rows || json.queue || []) as QueueRow[]);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to load the completion queue';
      setQueueError(msg);
      toast.error(msg);
    } finally {
      setQueueLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      if (!isHr) { setQueueLoading(false); return; }
      loadQueue();
    }, 0); // deferred — avoids sync setState in effect
    return () => clearTimeout(t);
  }, [isHr, loadQueue]);

  /* ── Detail ── */
  const loadDetail = useCallback(async () => {
    if (!employeeId) { setDetail(null); setOpenTasks([]); setLoading(false); return; }
    setRefreshing(true);
    setError(null);
    setCloseBlockers(null);
    try {
      const res = await fetch(`/api/onboarding/completion?employeeId=${encodeURIComponent(employeeId)}`, { headers: getAuthHeaders() });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load completion review');
      setDetail(json as CompletionDetail);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to load completion review';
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
      loadDetail();
    }, 0); // deferred — avoids sync setState in effect
    return () => clearTimeout(t);
  }, [loadDetail]);

  /* Open tasks (for the waive dialog) whenever an employee is selected */
  const loadOpenTasks = useCallback(async () => {
    if (!employeeId) { setOpenTasks([]); return; }
    try {
      const res = await fetch(`/api/onboarding?employeeId=${encodeURIComponent(employeeId)}&limit=200`, { headers: getAuthHeaders() });
      const json = await res.json();
      if (res.ok) {
        const all: OpenTask[] = (json.tasks || []) as OpenTask[];
        setOpenTasks(all.filter(t => ['pending', 'in_progress', 'submitted', 'blocked'].includes(t.status)));
      }
    } catch { /* the waive dialog simply shows an empty select */ }
  }, [employeeId]);

  useEffect(() => {
    const t = setTimeout(loadOpenTasks, 0); // deferred — avoids sync setState in effect
    return () => clearTimeout(t);
  }, [loadOpenTasks]);

  const filteredQueue = useMemo(() => {
    let out = queue;
    if (fClosure) out = out.filter(r => r.closureStatus === fClosure);
    const s = search.trim().toLowerCase();
    if (!s) return out;
    return out.filter(r => [r.name, r.employeeId, r.department].some(v => String(v || '').toLowerCase().includes(s)));
  }, [queue, fClosure, search]);

  /* ── Actions ── */
  const postAction = async (body: Record<string, unknown>, okMsg: string) => {
    try {
      const res = await fetch('/api/onboarding/completion', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ employeeId, ...body }),
      });
      const json = await res.json();
      if (!res.ok) {
        // 409 BLOCKED → render the blocker list verbatim.
        if (json.code === 'BLOCKED' && Array.isArray(json.blockers)) {
          setCloseBlockers(json.blockers as Array<{ key: string; label: string; detail: string }>);
          toast.error(json.error || 'Onboarding cannot be closed');
        } else {
          toast.error(json.error || 'Action failed');
        }
        return false;
      }
      toast.success(json.message || okMsg);
      return true;
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Action failed');
      return false;
    }
  };

  const submitWaive = async () => {
    if (!waivePick) { toast.error('Select a task to waive'); return; }
    if (waiveReason.trim().length < 5) { toast.error('A meaningful waiver reason (min 5 characters) is required'); return; }
    setWaiveBusy(true);
    const ok = await postAction({ action: 'waive-task', taskId: waivePick, reason: waiveReason.trim() }, 'Task waived');
    setWaiveBusy(false);
    if (ok) {
      setWaiveOpen(false);
      setWaivePick('');
      setWaiveReason('');
      loadDetail();
      loadOpenTasks();
      loadQueue();
    }
  };

  const closeOnboarding = async () => {
    setClosing(true);
    const ok = await postAction({ action: 'close' }, 'Onboarding closed — closure record is read-only');
    setClosing(false);
    if (ok) { loadDetail(); loadQueue(); }
  };

  /* submit-review (open → review_requested) / return-correction (review_requested → open) */
  const submitReviewAction = async () => {
    if (!reviewDlg) return;
    const note = reviewNote.trim();
    if (reviewDlg === 'return' && note.length < 5) {
      toast.error('A meaningful correction note (min 5 characters) is required');
      return;
    }
    setReviewBusy(true);
    const ok = reviewDlg === 'submit'
      ? await postAction({ action: 'submit-review', note: note || undefined }, 'Submitted for completion review — HR Admin approval required to close')
      : await postAction({ action: 'return-correction', note }, 'Returned for correction — resolve the items and resubmit');
    setReviewBusy(false);
    if (ok) {
      setReviewDlg(null);
      setReviewNote('');
      loadDetail();
      loadQueue();
    }
  };

  const reopenAttempt = async () => {
    // Explicitly demonstrate the immutability rule — the API answers 409.
    const res = await fetch('/api/onboarding/completion', {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ employeeId, action: 'reopen' }),
    });
    const json = await res.json();
    if (!res.ok) toast.error(json.error || 'Closed onboarding is immutable');
  };

  /* ── Non-HR guard (the completion API is HR-only) ── */
  if (!isHr) {
    return (
      <div className="space-y-4">
        <div className="rounded-xl bg-gradient-to-r from-slate-700 via-slate-700 to-slate-600 px-5 py-4 text-white shadow">
          <h1 className="text-lg font-bold tracking-tight">Onboarding Completion Review</h1>
          <p className="mt-0.5 text-sm text-slate-200">Closure gates, waivers and authorized closure — HR only</p>
        </div>
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-12 text-center">
          <FiLock className="mx-auto mb-3 h-10 w-10 text-rose-400" />
          <p className="text-base font-semibold text-rose-800">Permission denied</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-rose-700">
            Closing onboarding is an HR decision with an immutable audit trail. Ask an HR administrator for access.
          </p>
          <Link href="/onboarding" className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700">
            <FiArrowLeft className="h-3.5 w-3.5" /> Back to Onboarding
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
              <FiArrowLeft className="h-3.5 w-3.5" /> Dashboard
            </Link>
            <div>
              <h1 className="text-lg font-bold tracking-tight">Onboarding Completion Review</h1>
              <p className="mt-0.5 text-sm text-emerald-100">Gate checklist, waivers and authorized closure</p>
            </div>
          </div>
          <button onClick={employeeId ? loadDetail : loadQueue}
            className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-3 py-2 text-xs font-semibold hover:bg-white/25">
            <FiRefreshCw className={`h-3.5 w-3.5 ${refreshing || queueLoading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      {/* Banner + immutable notice */}
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="flex flex-1 items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
          <FiAlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-amber-600" />
          <p className="text-sm font-medium text-amber-800">Onboarding completion is not probation confirmation or termination.</p>
        </div>
        <div className="flex flex-1 items-start gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3">
          <FiLock className="mt-0.5 h-4 w-4 flex-shrink-0 text-slate-500" />
          <p className="text-sm font-medium text-slate-600">Closed onboarding is read-only (authorized correction only) — reopen is refused and the audit trail carries corrections.</p>
        </div>
      </div>

      {/* Employee picker */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Review employee</span>
        <EmployeePicker value={employeeId} onPick={e => setEmployeeId(e ? e.id : '')} />
        {employeeId && detail && (
          <Link href={`/onboarding/employees/${employeeId}`} className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline">
            <FiExternalLink className="h-3 w-3" /> Profile
          </Link>
        )}
        {employeeId && (
          <button onClick={() => { setEmployeeId(''); setDetail(null); setCloseBlockers(null); }}
            className="text-xs font-semibold text-slate-400 hover:text-slate-600">Back to queue</button>
        )}
      </div>

      {/* Error banners */}
      {(queueError || error) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3">
          <span className="text-sm font-medium text-rose-700">{queueError || error}</span>
          <button onClick={employeeId ? loadDetail : loadQueue} className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700">Retry</button>
        </div>
      )}

      {employeeId ? (
        /* ───────────────── Detail ───────────────── */
        loading ? (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={`skd-${i}`} className="h-40 animate-pulse rounded-xl border border-slate-200 bg-white" />
            ))}
          </div>
        ) : detail ? (
          <>
            {/* Employee summary + progress */}
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-4 py-4 shadow-sm">
              <div>
                <p className="text-base font-bold text-slate-800">{detail.employee.name} <span className="font-mono text-xs font-normal text-slate-400">{detail.employee.employeeId}</span></p>
                <p className="mt-0.5 text-xs text-slate-500">{detail.employee.designation || '—'} · {detail.employee.department || '—'} · DOJ {fmtDate(detail.employee.dateOfJoining)}</p>
                <p className="mt-1 text-xs text-slate-500">
                  Tasks: {detail.taskStats ? `${detail.taskStats.done}/${detail.taskStats.total} resolved${detail.taskStats.overdue ? ` — ${detail.taskStats.overdue} overdue` : ''}` : '—'}
                </p>
              </div>
              <div className="flex items-center gap-4">
                <div className="text-right">
                  <p className="text-xs font-medium text-slate-500">Progress</p>
                  <p className="text-2xl font-bold text-slate-800">{detail.progress}%</p>
                </div>
                {detail.closure && (
                  <div className="text-right">
                    <p className="text-xs font-medium text-slate-500">Closure</p>
                    <span className={`inline-block rounded-full px-2.5 py-1 text-[11px] font-semibold ${closureChip(detail.closure.status).cls}`}>
                      {closureChip(detail.closure.status).label}
                    </span>
                    {detail.closure.status === 'closed' && detail.closure.closedAt && (
                      <p className="mt-1 text-[10px] text-slate-400">by {detail.closure.closedByName || '—'} · {fmtDate(detail.closure.closedAt)}</p>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* 409 BLOCKED blockers — verbatim */}
            {closeBlockers && closeBlockers.length > 0 && (
              <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3">
                <p className="flex items-center gap-1.5 text-sm font-bold text-rose-800"><FiXCircle className="h-4 w-4" /> Onboarding cannot be closed — the server returned these blockers verbatim:</p>
                <ul className="mt-2 space-y-1.5">
                  {closeBlockers.map((b, i) => (
                    <li key={`${b.key}-${i}`} className="rounded-lg bg-white px-3 py-2 text-sm shadow-sm">
                      <span className="font-semibold text-rose-700">{b.label}</span>
                      <span className="ml-2 text-xs text-slate-500">[{b.key}] {b.detail}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Closed — read-only banner (closure records are immutable) */}
            {detail.closure?.status === 'closed' && (
              <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
                <FiLock className="mt-0.5 h-4 w-4 flex-shrink-0 text-emerald-600" />
                <p className="text-sm font-medium text-emerald-800">
                  Onboarding closed {detail.closure.closedAt ? fmtDate(detail.closure.closedAt) : ''} by {detail.closure.closedByName || '—'} — closure records are immutable.
                </p>
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              {/* Gates checklist */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-2">
                <p className="text-sm font-semibold text-slate-700">Gates checklist</p>
                <ul className="mt-3 space-y-2">
                  {detail.gates.map(g => (
                    <li key={g.key} className={`rounded-lg border px-3 py-2.5 ${g.passed ? 'border-emerald-100 bg-emerald-50/50' : 'border-rose-100 bg-rose-50/50'}`}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-700">{g.label}</span>
                        {g.passed ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-200"><FiCheckCircle className="h-3 w-3" /> Passed</span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-700 ring-1 ring-rose-200"><FiXCircle className="h-3 w-3" /> Failed</span>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-slate-500"><span className="font-medium text-slate-600">Source:</span> {g.source}</p>
                      <p className={`mt-0.5 text-xs ${g.passed ? 'text-emerald-700' : 'text-rose-700'}`}>{g.detail}</p>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Final checklist mapping + actions */}
              <div className="space-y-4">
                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <p className="text-sm font-semibold text-slate-700">Final checklist</p>
                  <ul className="mt-3 space-y-2">
                    {finalChecklist(detail.gates).map(item => (
                      <li key={item.label} className="flex items-start justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2">
                        <div>
                          <p className="text-xs font-semibold text-slate-700">{item.label}</p>
                          <p className="mt-0.5 text-[10px] text-slate-400">{item.note}</p>
                        </div>
                        {item.passed ? <FiCheckCircle className="h-4 w-4 flex-shrink-0 text-emerald-600" /> : <FiSlash className="h-4 w-4 flex-shrink-0 text-rose-400" />}
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Actions — three-step closure state machine (BRD §8.11) */}
                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <p className="text-sm font-semibold text-slate-700">Actions</p>
                  {detail.closure?.status === 'closed' ? (
                    <div className="mt-3 space-y-2">
                      <p className="text-xs font-medium text-emerald-700">Closure record is read-only — no further actions.</p>
                      <button onClick={reopenAttempt}
                        className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2.5 text-xs font-semibold text-slate-500 hover:bg-slate-50">
                        Attempt reopen (shows the immutability 409)
                      </button>
                    </div>
                  ) : detail.closure?.status === 'review_requested' ? (
                    <div className="mt-3 space-y-2">
                      <p className="text-xs font-medium text-violet-700">Completion review submitted — HR Admin decides below. Returning sends it back to Open.</p>
                      <button onClick={closeOnboarding} disabled={!detail.allGatesPassed || closing}
                        title={detail.allGatesPassed ? 'Approve and close onboarding (immutable afterwards)' : 'Disabled — all gates must pass before closure'}
                        className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50">
                        {closing ? <FiLoader className="h-4 w-4 animate-spin" /> : <FiFlag className="h-4 w-4" />} Approve &amp; Close
                      </button>
                      <button onClick={() => { setReviewDlg('return'); setReviewNote(''); }}
                        className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs font-semibold text-amber-700 hover:bg-amber-100">
                        <FiCornerUpLeft className="h-3.5 w-3.5" /> Return for Correction
                      </button>
                    </div>
                  ) : (
                    <div className="mt-3 space-y-2">
                      <button onClick={() => { setReviewDlg('submit'); setReviewNote(''); }}
                        className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-lg bg-violet-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-violet-700">
                        <FiSend className="h-4 w-4" /> Submit for Completion Review
                      </button>
                      <button onClick={() => { setWaiveOpen(true); setWaivePick(''); setWaiveReason(''); }}
                        className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs font-semibold text-amber-700 hover:bg-amber-100">
                        <FiFileText className="h-3.5 w-3.5" /> Waive a task
                      </button>
                      <button onClick={closeOnboarding} disabled={!detail.allGatesPassed || closing}
                        title={detail.allGatesPassed ? 'Close onboarding (immutable afterwards)' : 'Disabled — all gates must pass before closure'}
                        className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50">
                        {closing ? <FiLoader className="h-4 w-4 animate-spin" /> : <FiCheckCircle className="h-4 w-4" />} Close onboarding
                      </button>
                    </div>
                  )}
                </div>

                {/* Waivers */}
                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <p className="text-sm font-semibold text-slate-700">Waivers <span className="text-xs font-normal text-slate-400">({detail.waivers.length})</span></p>
                  {detail.waivers.length === 0 ? (
                    <p className="mt-2 text-xs text-slate-400">No waived tasks.</p>
                  ) : (
                    <ul className="mt-2 space-y-1.5">
                      {detail.waivers.map((w, i) => (
                        <li key={`${w.taskId || w.task}-${i}`} className="rounded-lg bg-slate-50 px-3 py-2">
                          <p className="text-xs font-semibold text-slate-700">{w.task}</p>
                          <p className="mt-0.5 text-[11px] text-slate-500">Reason: {w.waivedReason || '—'}</p>
                          <p className="text-[11px] text-slate-400">Approver: {w.waivedByName || '—'} · {fmtDate(w.waivedAt)}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          </>
        ) : (
          <div className="rounded-xl border border-slate-200 bg-white px-4 py-10 text-center shadow-sm">
            <p className="text-sm font-medium text-slate-500">Could not load the completion review — retry above.</p>
          </div>
        )
      ) : (
        /* ───────────────── Queue ───────────────── */
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
            <div>
              <p className="text-sm font-semibold text-slate-700">Completion queue <span className="text-xs font-normal text-slate-400">({queue.length} employees)</span></p>
              <p className="text-xs text-slate-400">Employees with onboarding tasks, a preboarding link or a closure record.</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <FiSearch className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search name, ID, department…"
                  className="w-56 rounded-lg border border-slate-200 py-2.5 pl-8 pr-3 text-sm focus:border-emerald-400 focus:outline-none" />
              </div>
              <select value={fClosure} onChange={e => setFClosure(e.target.value as '' | 'open' | 'review_requested' | 'closed')}
                className="rounded-lg border border-slate-200 px-2.5 py-2.5 text-xs" title="Closure status">
                <option value="">All closures</option>
                <option value="open">Open</option>
                <option value="review_requested">Review requested</option>
                <option value="closed">Closed</option>
              </select>
            </div>
          </div>
          <table className="min-w-full divide-y divide-slate-100 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-3">Employee</th>
                <th className="px-3 py-3">Department</th>
                <th className="px-3 py-3">Progress</th>
                <th className="px-3 py-3">Blockers</th>
                <th className="px-3 py-3">Closure</th>
                <th className="px-3 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {queueLoading ? (
                Array.from({ length: 6 }).map((_, i) => (
                  <tr key={`skq-${i}`} className="animate-pulse">
                    <td className="px-3 py-3"><div className="h-4 w-40 rounded bg-slate-100" /></td>
                    <td className="px-3 py-3"><div className="h-4 w-24 rounded bg-slate-100" /></td>
                    <td className="px-3 py-3"><div className="h-4 w-16 rounded bg-slate-100" /></td>
                    <td className="px-3 py-3"><div className="h-4 w-14 rounded bg-slate-100" /></td>
                    <td className="px-3 py-3"><div className="h-4 w-16 rounded bg-slate-100" /></td>
                    <td className="px-3 py-3"><div className="h-4 w-20 rounded bg-slate-100" /></td>
                  </tr>
                ))
              ) : !filteredQueue.length ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center">
                    <FiCheckCircle className="mx-auto mb-2 h-8 w-8 text-slate-300" />
                    <p className="text-sm font-medium text-slate-600">No employees in the completion queue</p>
                    <p className="mt-1 text-xs text-slate-400">Employees appear here once they have onboarding tasks, a preboarding link or a closure record.</p>
                  </td>
                </tr>
              ) : filteredQueue.map(r => {
                const cc = closureChip(r.closureStatus);
                return (
                  <tr key={r.id} className="hover:bg-emerald-50/30">
                    <td className="px-3 py-3">
                      <Link href={`/onboarding/employees/${r.id}`} className="font-semibold text-slate-800 hover:text-emerald-700 hover:underline">{r.name}</Link>
                      <div className="font-mono text-[11px] text-slate-400">{r.employeeId}</div>
                    </td>
                    <td className="px-3 py-3 text-xs text-slate-600">{r.department || '—'}</td>
                    <td className="px-3 py-3">
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 w-14 overflow-hidden rounded-full bg-slate-100">
                          <div className={`h-full rounded-full ${r.progress === 100 ? 'bg-emerald-500' : r.progress >= 50 ? 'bg-amber-400' : 'bg-sky-400'}`} style={{ width: `${r.progress}%` }} />
                        </div>
                        <span className="text-xs font-bold text-slate-700">{r.progress}%</span>
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${r.blockers === 0 ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' : 'bg-rose-50 text-rose-700 ring-1 ring-rose-200'}`}>
                        {r.blockers} {r.blockers === 1 ? 'blocker' : 'blockers'}
                      </span>
                    </td>
                    <td className="px-3 py-3"><span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${cc.cls}`}>{cc.label}</span></td>
                    <td className="px-3 py-3 text-right">
                      <button onClick={() => setEmployeeId(r.id)}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700">
                        Review
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Waive dialog */}
      {waiveOpen && (
        <DialogShell title="Waive a pending task" onClose={() => setWaiveOpen(false)}
          footer={
            <>
              <button type="button" onClick={() => setWaiveOpen(false)} className="min-h-[44px] rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
              <button type="button" onClick={submitWaive} disabled={waiveBusy || !waivePick || waiveReason.trim().length < 5}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-amber-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50">
                {waiveBusy ? <FiLoader className="h-4 w-4 animate-spin" /> : <FiFileText className="h-4 w-4" />} Waive task
              </button>
            </>
          }>
          <p>
            Waivers need a meaningful reason (min 5 characters). The waiver records you (the deciding actor) and is listed under Waivers after the reload.
          </p>
          <select value={waivePick} onChange={e => setWaivePick(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm">
            <option value="">Select an open task…</option>
            {openTasks.map(t => (
              <option key={t.id} value={t.id}>{t.task} [{t.category} · {t.status}]</option>
            ))}
          </select>
          <textarea value={waiveReason} onChange={e => setWaiveReason(e.target.value)} rows={3} placeholder="e.g. Statutory document waived — joining via transfer with equivalent checks"
            className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm focus:border-emerald-400 focus:outline-none" />
        </DialogShell>
      )}

      {/* Submit for review / Return for correction dialog */}
      {reviewDlg && (
        <DialogShell
          title={reviewDlg === 'submit' ? 'Submit for Completion Review' : 'Return for Correction'}
          onClose={() => setReviewDlg(null)}
          footer={
            <>
              <button type="button" onClick={() => setReviewDlg(null)} className="min-h-[44px] rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
              <button type="button" onClick={submitReviewAction}
                disabled={reviewBusy || (reviewDlg === 'return' && reviewNote.trim().length < 5)}
                className={`inline-flex min-h-[44px] items-center gap-2 rounded-lg px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50 ${reviewDlg === 'submit' ? 'bg-violet-600 hover:bg-violet-700' : 'bg-amber-600 hover:bg-amber-700'}`}>
                {reviewBusy ? <FiLoader className="h-4 w-4 animate-spin" /> : reviewDlg === 'submit' ? <FiSend className="h-4 w-4" /> : <FiCornerUpLeft className="h-4 w-4" />}
                {reviewDlg === 'submit' ? 'Submit for review' : 'Return for correction'}
              </button>
            </>
          }>
          {reviewDlg === 'submit' ? (
            <p>
              Sends this onboarding to the HR Admin queue (<span className="font-semibold text-violet-700">Review Requested</span>) with the current progress snapshot.
              The admin approves (&quot;Approve &amp; Close&quot;) or returns it for correction. Closing still requires every gate to pass.
            </p>
          ) : (
            <p>
              Moves the closure back to <span className="font-semibold text-amber-700">Open</span> so the pending items can be resolved and the review resubmitted.
              The note is recorded on the closure audit trail.
            </p>
          )}
          <textarea value={reviewNote} onChange={e => setReviewNote(e.target.value)} rows={3}
            placeholder={reviewDlg === 'submit' ? 'Note (optional) — context for the reviewing admin' : 'Correction note (required, min 5 characters) — what must be resolved before resubmission'}
            className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm focus:border-emerald-400 focus:outline-none" />
          {reviewDlg === 'return' && <p className="text-[11px] text-slate-400">Minimum 5 characters — the API rejects shorter notes.</p>}
        </DialogShell>
      )}
    </div>
  );
}

export default function OnboardingCompletionPage() {
  return (
    <Suspense fallback={
      <div className="flex min-h-[40vh] items-center justify-center gap-2 text-sm text-slate-400">
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-slate-300 border-t-emerald-500" /> Loading completion review…
      </div>
    }>
      <CompletionInner />
    </Suspense>
  );
}
