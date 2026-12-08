'use client';

/**
 * TASK 2-d2 (B) — IT & WORKPLACE ASSET PROVISIONING (BRD 4.7).
 *
 * Employee picker (or ?employeeId=). Shows the employee's it_setup tasks
 * (task, status, due, evidence note) with task-engine actions:
 *   Start (PATCH in_progress) · Submit evidence (PATCH submitted + note) ·
 *   Complete (PATCH completed) — HR/manager operate IT-owner tasks in this
 *   build; the server enforces role rules and 403s are surfaced verbatim.
 *
 * "Reserve asset" / "Issue asset" record PROVISION EVENTS through the same
 * task engine (PATCH evidenceNote + status) — labels state this explicitly.
 * Provisioning checklist derived from task names (email account, laptop,
 * VPN, ID card, badge) with status chips. Employee acknowledgement task
 * (it_setup, task ILIKE 'acknowledge') with a complete action. Link to the
 * asset inventory (/assets).
 *
 * Rules note: "No passwords are issued here. Cancel/no-show releases
 * reservations."
 */
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import toast from 'react-hot-toast';
import {
  ArrowLeft, BadgeCheck, CheckCircle2, ExternalLink, HardDrive, KeyRound,
  Laptop, Loader2, Mail, MonitorSmartphone, PackageCheck, PlayCircle,
  RefreshCw, ShieldCheck, Wifi,
} from 'lucide-react';
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { useAuthStore } from '@/store/authStore';
import { EmployeePicker, getAuthHeaders, fmtDate } from '@/components/onboarding/employee-picker';

const HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin', 'hrhead'];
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
  submittedAt?: string | null;
  completedDate?: string | null;
  employee?: { firstName?: string; lastName?: string; employeeId?: string } | null;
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

const CHECKLIST_ITEMS: Array<{ key: string; label: string; icon: React.ComponentType<{ className?: string }>; match: RegExp }> = [
  { key: 'email', label: 'Email account', icon: Mail, match: /email|mailbox/i },
  { key: 'laptop', label: 'Laptop / device', icon: Laptop, match: /laptop|device|computer/i },
  { key: 'vpn', label: 'VPN access', icon: Wifi, match: /vpn/i },
  { key: 'id_card', label: 'ID card', icon: BadgeCheck, match: /id\s*card/i },
  { key: 'badge', label: 'Access badge', icon: KeyRound, match: /badge|access\s*card/i },
];

function AssetsInner() {
  const searchParams = useSearchParams();
  const { user } = useAuthStore();
  const isHr = HR_ROLES.includes(user?.role || '');
  const ownEmployeeId = user?.employee?.id || null;
  const isManagerial = isHr || user?.role === 'manager';

  const [employeeId, setEmployeeId] = useState('');
  const [empName, setEmpName] = useState('');
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  /* evidence dialog (submit / reserve / issue / score-style recording) */
  const [evTask, setEvTask] = useState<{ task: Task; kind: 'submit' | 'reserve' | 'issue' } | null>(null);
  const [evidence, setEvidence] = useState('');
  const [evBusy, setEvBusy] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => {
      const fromUrl = searchParams.get('employeeId');
      if (fromUrl) setEmployeeId(fromUrl);
    }, 0); // deferred — avoids sync setState in effect
    return () => clearTimeout(t);
  }, [searchParams]);

  const load = useCallback(async () => {
    if (!employeeId) { setTasks([]); setLoading(false); return; }
    setRefreshing(true);
    setError(null);
    try {
      const res = await fetch(`/api/onboarding?employeeId=${encodeURIComponent(employeeId)}&limit=200`, { headers: getAuthHeaders() });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load onboarding tasks');
      const all: Task[] = (json.tasks || []) as Task[];
      setTasks(all);
      const first = (all[0] && all[0].employee) ? `${all[0].employee.firstName || ''} ${all[0].employee.lastName || ''}`.trim() : '';
      setEmpName(first);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to load onboarding tasks';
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

  /* it_setup slice + acknowledgement slice */
  const itTasks = useMemo(() => tasks.filter(t => t.category === 'it_setup'), [tasks]);
  const ackTasks = useMemo(
    () => itTasks.filter(t => /acknowledg/i.test(String(t.task || ''))),
    [itTasks],
  );

  /* Summary: provisioned = completed it_setup tasks (not the generic ack) */
  const summary = useMemo(() => {
    const provisionable = itTasks.filter(t => !/acknowledg/i.test(String(t.task || '')));
    const provisioned = provisionable.filter(t => t.status === 'completed').length;
    const pending = provisionable.filter(t => !DONE_SET.includes(t.status)).length;
    const ackDone = ackTasks.filter(t => t.status === 'completed').length;
    const ackRate = ackTasks.length ? Math.round((ackDone / ackTasks.length) * 100) : null;
    return { provisioned, pending, ackRate, ackDone, ackTotal: ackTasks.length };
  }, [itTasks, ackTasks]);

  /* Checklist derived from task names */
  const checklist = useMemo(() => CHECKLIST_ITEMS.map(item => {
    const matched = itTasks.filter(t => item.match.test(String(t.task || '')));
    const done = matched.some(t => t.status === 'completed');
    const open = matched.some(t => !DONE_SET.includes(t.status));
    return {
      ...item,
      state: done ? 'done' : open ? 'open' : 'none',
      taskLabel: matched[0]?.task || null,
    };
  }), [itTasks]);

  /* ── Task engine actions ── */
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

  const canOperate = (t: Task) =>
    isManagerial || (Boolean(ownEmployeeId) && t.employeeId === ownEmployeeId);

  const openEvidence = (task: Task, kind: 'submit' | 'reserve' | 'issue') => {
    setEvTask({ task, kind });
    setEvidence('');
  };

  const submitEvidence = async () => {
    if (!evTask) return;
    const note = evidence.trim();
    if (!note) {
      toast.error(evTask.kind === 'submit' ? 'Add a short evidence note' : 'Describe the provision event (asset, serial/stock ref)');
      return;
    }
    const t = evTask.task;
    if (evTask.kind === 'submit') {
      await patchTask(t, { status: 'submitted', evidenceNote: note }, 'Submitted for approval');
    } else if (evTask.kind === 'reserve') {
      // Reserve = provision event recorded on the task + move it in progress.
      await patchTask(t, { status: 'in_progress', evidenceNote: `Asset reserved — provision event: ${note}` }, 'Provision event recorded (asset reserved)');
    } else {
      // Issue = provision event recorded on the task + submit for approval.
      await patchTask(t, { status: 'submitted', evidenceNote: `Asset issued to employee — provision event: ${note}` }, 'Provision event recorded (asset issued)');
    }
    setEvTask(null);
    setEvidence('');
  };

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
              <h1 className="text-lg font-bold tracking-tight">IT &amp; Workplace Asset Provisioning</h1>
              <p className="mt-0.5 text-sm text-emerald-100">Email, devices, VPN, ID card and badge — tracked through the onboarding task engine</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Link href="/assets" className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-3 py-2 text-xs font-semibold hover:bg-white/25">
              <ExternalLink className="h-3.5 w-3.5" /> Open asset inventory
            </Link>
            <button onClick={load} disabled={!employeeId} className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-3 py-2 text-xs font-semibold hover:bg-white/25 disabled:opacity-50">
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} /> Refresh
            </button>
          </div>
        </div>
      </div>

      {/* Rules note */}
      <div className="flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3">
        <ShieldCheck className="mt-0.5 h-4 w-4 flex-shrink-0 text-sky-600" />
        <p className="text-sm font-medium text-sky-800">
          No passwords are issued here. Cancel/no-show releases reservations. Reserve / Issue record provision events on the task — actual inventory movements live in Asset management.
        </p>
      </div>

      {/* Employee picker */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Employee</span>
        <EmployeePicker value={employeeId} onPick={e => { setEmployeeId(e ? e.id : ''); setEmpName(e ? e.name : ''); }} />
        {employeeId && <Link href={`/onboarding/employees/${employeeId}`} className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline"><ExternalLink className="h-3 w-3" /> Profile</Link>}
        {empName && <span className="text-xs text-slate-500">{empName}</span>}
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
          <MonitorSmartphone className="mx-auto mb-2 h-8 w-8 text-slate-300" />
          <p className="text-sm font-medium text-slate-600">Select an employee</p>
          <p className="mt-1 text-xs text-slate-400">Pick a new hire to review and drive their IT &amp; workplace provisioning tasks.</p>
        </div>
      ) : (
        <>
          {/* Summary cards */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-slate-500">Provisioned</p>
                <PackageCheck className="h-4 w-4 text-emerald-600" />
              </div>
              <p className="mt-1 text-2xl font-bold text-emerald-700">{summary.provisioned}</p>
              <p className="text-[11px] text-slate-400">it_setup tasks completed</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-slate-500">Pending</p>
                <HardDrive className="h-4 w-4 text-amber-600" />
              </div>
              <p className="mt-1 text-2xl font-bold text-amber-700">{summary.pending}</p>
              <p className="text-[11px] text-slate-400">open it_setup tasks</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-slate-500">Acknowledgement rate</p>
                <CheckCircle2 className="h-4 w-4 text-sky-600" />
              </div>
              <p className="mt-1 text-2xl font-bold text-sky-700">{summary.ackRate === null ? '—' : `${summary.ackRate}%`}</p>
              <p className="text-[11px] text-slate-400">{summary.ackTotal ? `${summary.ackDone}/${summary.ackTotal} acknowledgement tasks complete` : 'no acknowledgement task assigned'}</p>
            </div>
          </div>

          {/* Provisioning checklist */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-sm font-semibold text-slate-700">Provisioning checklist <span className="text-xs font-normal text-slate-400">(derived from it_setup task names)</span></p>
            <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-5">
              {checklist.map(c => (
                <div key={c.key} className={`flex items-center gap-2 rounded-lg border px-3 py-2.5 ${c.state === 'done' ? 'border-emerald-200 bg-emerald-50' : c.state === 'open' ? 'border-amber-200 bg-amber-50' : 'border-slate-100 bg-slate-50'}`} title={c.taskLabel || 'No matching task assigned'}>
                  <c.icon className={`h-4 w-4 flex-shrink-0 ${c.state === 'done' ? 'text-emerald-600' : c.state === 'open' ? 'text-amber-600' : 'text-slate-300'}`} />
                  <div className="min-w-0">
                    <p className={`truncate text-xs font-semibold ${c.state === 'none' ? 'text-slate-400' : 'text-slate-700'}`}>{c.label}</p>
                    <p className={`text-[10px] font-semibold ${c.state === 'done' ? 'text-emerald-600' : c.state === 'open' ? 'text-amber-600' : 'text-slate-300'}`}>
                      {c.state === 'done' ? 'Provisioned' : c.state === 'open' ? 'Pending' : 'Not assigned'}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* it_setup tasks table */}
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-100 px-4 py-3">
              <p className="text-sm font-semibold text-slate-700">IT setup tasks</p>
              <p className="text-xs text-slate-400">Owned by IT — operated by HR/Admin/Manager in this build; the server enforces role rules.</p>
            </div>
            <table className="min-w-full divide-y divide-slate-100 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-3">Task</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3">Due</th>
                  <th className="px-3 py-3">Evidence note</th>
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
                      <td className="px-3 py-3"><div className="h-4 w-40 rounded bg-slate-100" /></td>
                    </tr>
                  ))
                ) : error && !itTasks.length ? (
                  <tr><td colSpan={5} className="px-4 py-10 text-center text-sm text-slate-400">Could not load tasks — retry above.</td></tr>
                ) : !itTasks.length ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center">
                      <MonitorSmartphone className="mx-auto mb-2 h-8 w-8 text-slate-300" />
                      <p className="text-sm font-medium text-slate-600">No IT setup tasks</p>
                      <p className="mt-1 text-xs text-slate-400">Tasks appear here when an onboarding template with IT provisioning is applied.</p>
                    </td>
                  </tr>
                ) : itTasks.map(t => {
                  const st = statusChip(t.status);
                  const can = canOperate(t);
                  const isAck = /acknowledg/i.test(String(t.task || ''));
                  return (
                    <tr key={t.id} className="hover:bg-emerald-50/30">
                      <td className="px-3 py-3">
                        <div className="font-semibold text-slate-800">{t.task}</div>
                        {isAck && <span className="mt-0.5 inline-block rounded-full bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700 ring-1 ring-sky-200">Employee acknowledgement</span>}
                        {t.notes && <div className="mt-0.5 max-w-[260px] truncate text-xs text-slate-400" title={t.notes}>{t.notes}</div>}
                      </td>
                      <td className="px-3 py-3"><span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${st.cls}`}>{st.label}</span></td>
                      <td className="px-3 py-3 text-xs text-slate-600">{fmtDate(t.dueDate)}</td>
                      <td className="px-3 py-3 max-w-[220px] truncate text-xs text-slate-500" title={t.evidenceNote || ''}>{t.evidenceNote || <span className="text-slate-300">—</span>}</td>
                      <td className="px-3 py-3">
                        <div className="flex flex-wrap items-center justify-end gap-1">
                          {!can ? (
                            <span className="text-[11px] text-slate-300">No actions</span>
                          ) : isAck ? (
                            /* Employee acknowledgement: one complete action */
                            DONE_SET.includes(t.status) ? (
                              <span className="text-[11px] text-slate-400">Acknowledged</span>
                            ) : (
                              <button onClick={() => patchTask(t, { status: 'completed' }, 'Acknowledgement recorded')} disabled={busyId === t.id}
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
                                <CheckCircle2 className="h-3 w-3" /> Complete acknowledgement
                              </button>
                            )
                          ) : t.status === 'pending' ? (
                            <>
                              <button onClick={() => patchTask(t, { status: 'in_progress' }, 'Task started')} disabled={busyId === t.id}
                                className="inline-flex items-center gap-1 rounded-lg bg-cyan-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-cyan-700 disabled:opacity-50">
                                <PlayCircle className="h-3 w-3" /> Start
                              </button>
                              <button onClick={() => openEvidence(t, 'reserve')} disabled={busyId === t.id}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50">
                                <PackageCheck className="h-3 w-3" /> Reserve asset
                              </button>
                            </>
                          ) : t.status === 'in_progress' ? (
                            <>
                              <button onClick={() => openEvidence(t, 'issue')} disabled={busyId === t.id}
                                className="inline-flex items-center gap-1 rounded-lg bg-violet-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-violet-700 disabled:opacity-50">
                                <PackageCheck className="h-3 w-3" /> Issue asset
                              </button>
                              <button onClick={() => openEvidence(t, 'submit')} disabled={busyId === t.id}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50">
                                Submit evidence
                              </button>
                            </>
                          ) : t.status === 'submitted' && isManagerial ? (
                            <button onClick={() => patchTask(t, { status: 'completed' }, 'Task completed')} disabled={busyId === t.id}
                              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
                              <CheckCircle2 className="h-3 w-3" /> Complete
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

          {/* Acknowledgement section */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-sm font-semibold text-slate-700">Employee acknowledgement</p>
            <p className="mt-0.5 text-xs text-slate-400">The new hire confirms receipt of their workplace assets. Recorded as a completed it_setup acknowledgement task.</p>
            {ackTasks.length === 0 ? (
              <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">No acknowledgement task assigned to this employee yet.</p>
            ) : (
              <ul className="mt-3 space-y-1.5">
                {ackTasks.map(t => (
                  <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm">
                    <span className="font-medium text-slate-700">{t.task}</span>
                    <span className="flex items-center gap-2">
                      <span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${statusChip(t.status).cls}`}>{statusChip(t.status).label}</span>
                      {canOperate(t) && !DONE_SET.includes(t.status) && (
                        <button onClick={() => patchTask(t, { status: 'completed' }, 'Acknowledgement recorded')} disabled={busyId === t.id}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
                          <CheckCircle2 className="h-3 w-3" /> Complete
                        </button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}

      {/* Evidence / provision event dialog */}
      <Dialog open={!!evTask} onOpenChange={o => { if (!o) setEvTask(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {evTask?.kind === 'submit' ? 'Submit evidence' : evTask?.kind === 'reserve' ? 'Reserve asset — record provision event' : 'Issue asset — record provision event'}
            </DialogTitle>
          </DialogHeader>
          <p className="text-sm text-slate-500">
            {evTask?.kind === 'submit'
              ? <>Describe what was done for <span className="font-semibold text-slate-700">{evTask?.task.task}</span>. The note is stored on the task as evidence.</>
              : <>This records a provision event on the task (no inventory movement, no passwords). Describe the asset and any stock/serial reference.</>}
          </p>
          <textarea value={evidence} onChange={e => setEvidence(e.target.value)} rows={3}
            placeholder={evTask?.kind === 'reserve' ? 'e.g. Laptop Dell Latitude 5440 reserved from stock BLR-IT-12' : evTask?.kind === 'issue' ? 'e.g. Laptop + accessories handed over to employee' : 'e.g. Email account created, credentials shared via secure channel'}
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-400 focus:outline-none" />
          <DialogFooter>
            <button onClick={() => setEvTask(null)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
            <button onClick={submitEvidence} disabled={evBusy || !evidence.trim()}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
              <CheckCircle2 className="h-4 w-4" /> {evTask?.kind === 'submit' ? 'Submit' : 'Record event'}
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
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-slate-300 border-t-emerald-500" /> Loading asset provisioning…
      </div>
    }>
      <AssetsInner />
    </Suspense>
  );
}
