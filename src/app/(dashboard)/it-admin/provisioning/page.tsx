'use client';

/**
 * New Hire IT Provisioning queue (BRD §9.4 + §8.6).
 * The IT Admin's onboarding view: every it_setup task across new joiners with
 * provisioning workflow, reserve/issue/evidence actions and acknowledgement
 * tracking. API: GET /api/onboarding?category=it_setup (role-scoped server
 * side — an IT admin only ever sees IT provisioning work), PATCH /api/onboarding/{id}.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FiMonitor, FiRefreshCw, FiPlay, FiCheckCircle, FiSend, FiPackage, FiClock, FiAlertTriangle, FiUser, FiSearch, FiX } from 'react-icons/fi';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/store/authStore';
import { getAuthHeaders, fmtDate } from '@/components/onboarding/employee-picker';

interface TaskRow {
  id: string;
  task: string;
  category: string;
  status: string;
  dueDate: string | null;
  completedDate: string | null;
  priority: string;
  notes: string | null;
  evidenceNote: string | null;
  ownerRole: string | null;
  employee?: { id: string; firstName: string; lastName: string; employeeId: string; department?: { name?: string } | null };
}

const STATUS_STYLES: Record<string, string> = {
  pending: 'bg-slate-100 text-slate-600',
  in_progress: 'bg-sky-50 text-sky-700',
  submitted: 'bg-violet-50 text-violet-700',
  completed: 'bg-green-50 text-green-700',
  skipped: 'bg-slate-100 text-slate-500',
  blocked: 'bg-red-50 text-red-700',
  waived: 'bg-amber-50 text-amber-700',
};

function statusLabel(s: string) {
  return s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

/** BRD §8.6C — access provisioning workflow derived from task states. */
const WORKFLOW_STEPS = [
  { key: 'created', label: 'HR Confirms Employee Creation', match: () => true, hint: 'Employee record exists' },
  { key: 'accounts', label: 'IT Creates Accounts', match: (t: TaskRow) => /email|account|login/i.test(t.task) },
  { key: 'assets', label: 'IT Allocates Assets', match: (t: TaskRow) => /laptop|device|asset|id card|badge/i.test(t.task) },
  { key: 'ack', label: 'Employee Acknowledgement', match: (t: TaskRow) => /acknowledge/i.test(t.task) },
];

export default function ItProvisioningPage() {
  const { user } = useAuthStore();
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [busy, setBusy] = useState<string | null>(null);

  // evidence dialog
  const [evidenceTask, setEvidenceTask] = useState<TaskRow | null>(null);
  const [evidenceText, setEvidenceText] = useState('');
  const [evidenceMode, setEvidenceMode] = useState<'reserve' | 'issue' | 'submit'>('submit');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/onboarding?category=it_setup&limit=300', { headers: getAuthHeaders() });
      const json = await res.json();
      if (res.ok) {
        setTasks(json.tasks || []);
      } else {
        toast.error(json?.error || 'Failed to load IT provisioning queue');
      }
    } catch {
      toast.error('Failed to load IT provisioning queue');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user?.id) load();
  }, [load, user?.id]);

  const isOverdue = (t: TaskRow) =>
    ['pending', 'in_progress', 'submitted', 'blocked'].includes(t.status) &&
    t.dueDate &&
    new Date(t.dueDate) < new Date(new Date().toDateString());

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tasks.filter((t) => {
      if (q) {
        const hay = `${t.task} ${t.employee?.firstName ?? ''} ${t.employee?.lastName ?? ''} ${t.employee?.employeeId ?? ''} ${t.evidenceNote ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (statusFilter === 'overdue') return isOverdue(t);
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      return true;
    });
  }, [tasks, search, statusFilter]);

  const stats = useMemo(() => {
    const open = tasks.filter((t) => ['pending', 'in_progress', 'submitted', 'blocked'].includes(t.status));
    const emailPending = open.filter((t) => /email|account|login/i.test(t.task)).length;
    const assetPending = open.filter((t) => /laptop|device|asset|id card|badge/i.test(t.task)).length;
    const overdue = tasks.filter(isOverdue).length;
    const done = tasks.filter((t) => ['completed', 'waived'].includes(t.status)).length;
    return { open: open.length, emailPending, assetPending, overdue, done };
  }, [tasks]);

  const patchTask = async (id: string, payload: Record<string, unknown>, okMsg: string) => {
    setBusy(id);
    try {
      const res = await fetch(`/api/onboarding/${id}`, {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (res.ok) {
        toast.success(okMsg);
        load();
      } else {
        toast.error(json?.error || 'Action failed');
      }
    } catch {
      toast.error('Action failed');
    } finally {
      setBusy(null);
    }
  };

  const openEvidence = (t: TaskRow, mode: 'reserve' | 'issue' | 'submit') => {
    setEvidenceMode(mode);
    setEvidenceTask(t);
    setEvidenceText(t.evidenceNote || '');
  };

  const submitEvidence = async () => {
    if (!evidenceTask) return;
    if (!evidenceText.trim()) {
      toast.error('Please add a provisioning note (asset / account details)');
      return;
    }
    const payload =
      evidenceMode === 'reserve'
        ? { status: 'in_progress', evidenceNote: `${evidenceText.trim()} (reserved)` }
        : evidenceMode === 'issue'
          ? { status: 'submitted', evidenceNote: `${evidenceText.trim()} (issued)` }
          : { status: 'submitted', evidenceNote: evidenceText.trim() };
    await patchTask(
      evidenceTask.id,
      payload,
      evidenceMode === 'reserve' ? 'Asset reserved' : evidenceMode === 'issue' ? 'Asset issued — pending acknowledgement' : 'Evidence submitted',
    );
    setEvidenceTask(null);
  };

  const stepState = (step: { key: string; label: string; match: (t: TaskRow) => boolean; hint: string }) => {
    if (step.key === 'created') {
      return tasks.length > 0 ? 'done' : 'todo';
    }
    const related = tasks.filter((t) => step.match(t));
    if (related.length === 0) return 'n/a';
    if (related.every((t) => ['completed', 'waived'].includes(t.status))) return 'done';
    if (related.some((t) => ['in_progress', 'submitted'].includes(t.status))) return 'active';
    return 'todo';
  };

  const inputClass =
    'w-full px-3 py-2 rounded-lg border border-thb-border text-sm text-thb-text-primary bg-white focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-400';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-sky-50 text-sky-600">
            <FiMonitor className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-thb-text-primary">New Hire IT Provisioning</h1>
            <p className="text-sm text-thb-text-secondary">Email, devices, VPN and access setup for every new joiner — in join order</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <a href="/assets" className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50">
            <FiPackage className="w-3.5 h-3.5" /> Asset inventory
          </a>
          <button
            onClick={load}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50"
          >
            <FiRefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Info banner */}
      <div className="rounded-xl border border-sky-100 bg-sky-50/60 px-4 py-3 text-xs text-sky-800">
        No passwords are issued or stored here. Provision accounts through your identity provider and record the
        provisioning event as evidence. Actual asset inventory movements live in Asset management.
      </div>

      {/* Metric cards */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        {[
          { label: 'Open IT Setups', value: stats.open, cls: 'text-amber-600' },
          { label: 'Email / Access Pending', value: stats.emailPending, cls: 'text-amber-600' },
          { label: 'Assets Pending', value: stats.assetPending, cls: 'text-amber-600' },
          { label: 'Overdue', value: stats.overdue, cls: 'text-red-600' },
          { label: 'Completed', value: stats.done, cls: 'text-green-600' },
        ].map((c) => (
          <div key={c.label} className="thb-card p-4">
            <p className="text-xs font-medium text-thb-text-muted uppercase tracking-wide">{c.label}</p>
            <p className={`mt-1.5 text-2xl font-bold ${c.cls}`}>{c.value}</p>
          </div>
        ))}
      </div>

      {/* Provisioning workflow */}
      <div className="thb-card p-6">
        <h3 className="text-sm font-semibold text-thb-text-primary mb-4">Access Provisioning Workflow</h3>
        <div className="flex flex-col md:flex-row md:items-center gap-3">
          {WORKFLOW_STEPS.map((step, i) => {
            const state = stepState(step);
            return (
              <div key={step.key} className="flex items-center gap-3 flex-1">
                <div
                  className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium w-full ${
                    state === 'done'
                      ? 'bg-green-50 text-green-700'
                      : state === 'active'
                        ? 'bg-sky-50 text-sky-700'
                        : state === 'n/a'
                          ? 'bg-slate-50 text-slate-400'
                          : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${
                    state === 'done' ? 'bg-green-600 text-white' : state === 'active' ? 'bg-sky-500 text-white' : 'bg-slate-300 text-white'
                  }`}>
                    {state === 'done' ? '✓' : i + 1}
                  </span>
                  <span className="flex-1">{step.label}</span>
                  {state === 'n/a' && <span className="text-[10px]">no task</span>}
                </div>
                {i < WORKFLOW_STEPS.length - 1 && <span className="hidden md:block text-slate-300">→</span>}
              </div>
            );
          })}
        </div>
      </div>

      {/* Filters */}
      <div className="thb-card p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-56">
          <FiSearch className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-thb-text-muted" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search task or employee…"
            className="w-full pl-9 pr-3 py-2 rounded-lg border border-thb-border text-sm bg-white focus:outline-none focus:ring-2 focus:ring-sky-500/20"
          />
        </div>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={`px-3 py-2 rounded-lg border border-thb-border text-sm bg-white ${inputClass}`}>
          <option value="all">All Status</option>
          <option value="pending">Pending</option>
          <option value="in_progress">In Progress</option>
          <option value="submitted">Submitted</option>
          <option value="completed">Completed</option>
          <option value="overdue">Overdue</option>
        </select>
        {(statusFilter !== 'all' || search) && (
          <button onClick={() => { setSearch(''); setStatusFilter('all'); }} className="flex items-center gap-1 px-3 py-2 rounded-lg text-sm text-thb-text-muted hover:bg-slate-50">
            <FiX className="w-3.5 h-3.5" /> Clear
          </button>
        )}
      </div>

      {/* Queue table */}
      <div className="thb-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-thb-text-muted border-b border-thb-border bg-slate-50/60">
                <th className="px-4 py-3">New Joiner</th>
                <th className="px-4 py-3">IT Setup Task</th>
                <th className="px-4 py-3">Due</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Provisioning Note</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center">
                    <FiRefreshCw className="w-6 h-6 animate-spin text-sky-500 mx-auto" />
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-thb-text-muted">
                    No IT provisioning tasks. HR will raise requests here when new employees are created.
                  </td>
                </tr>
              ) : (
                filtered.map((t) => (
                  <tr key={t.id} className="border-b border-thb-border/60 last:border-0 hover:bg-slate-50/50">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <FiUser className="w-4 h-4 text-thb-text-muted shrink-0" />
                        <div>
                          <p className="font-medium text-thb-text-primary">{t.employee?.firstName} {t.employee?.lastName}</p>
                          <p className="text-xs text-thb-text-muted">{t.employee?.employeeId}{t.employee?.department?.name ? ` · ${t.employee.department.name}` : ''}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 max-w-56">
                      <p className="font-medium text-thb-text-primary truncate" title={t.task}>{t.task}</p>
                      {t.priority === 'high' && <span className="mt-1 inline-block px-2 py-0.5 rounded-full bg-red-50 text-red-700 text-xs font-semibold">High priority</span>}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className={isOverdue(t) ? 'text-red-600 font-medium' : 'text-thb-text-secondary'}>{fmtDate(t.dueDate)}</span>
                      {isOverdue(t) && <span className="ml-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-50 text-red-700 text-xs font-semibold"><FiAlertTriangle className="w-3 h-3" /> Overdue</span>}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap ${STATUS_STYLES[t.status] || 'bg-slate-100 text-slate-600'}`}>{statusLabel(t.status)}</span>
                      {/acknowledge/i.test(t.task) && t.status !== 'completed' && (
                        <span className="ml-2 px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 text-xs font-semibold">Employee ack</span>
                      )}
                    </td>
                    <td className="px-4 py-3 max-w-56">
                      <p className="text-xs text-thb-text-muted truncate" title={t.evidenceNote || t.notes || ''}>{t.evidenceNote || t.notes || '—'}</p>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1.5">
                        {t.status === 'pending' && (
                          <button
                            onClick={() => patchTask(t.id, { status: 'in_progress' }, 'Setup started')}
                            disabled={busy === t.id}
                            title="Start"
                            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg hover:bg-sky-50 text-sky-600 text-xs font-medium"
                          >
                            <FiPlay className="w-3.5 h-3.5" /> Start
                          </button>
                        )}
                        {['pending', 'in_progress'].includes(t.status) && !/acknowledge/i.test(t.task) && (
                          <button onClick={() => openEvidence(t, 'reserve')} disabled={busy === t.id} className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-thb-border text-thb-text-secondary text-xs font-medium hover:bg-slate-50">
                            <FiPackage className="w-3.5 h-3.5" /> Reserve
                          </button>
                        )}
                        {['pending', 'in_progress'].includes(t.status) && !/acknowledge/i.test(t.task) && (
                          <button onClick={() => openEvidence(t, 'issue')} disabled={busy === t.id} className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg hover:bg-violet-50 text-violet-600 text-xs font-medium">
                            <FiSend className="w-3.5 h-3.5" /> Issue
                          </button>
                        )}
                        {t.status === 'in_progress' && (
                          <button onClick={() => openEvidence(t, 'submit')} disabled={busy === t.id} className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-thb-border text-thb-text-secondary text-xs font-medium hover:bg-slate-50">
                            Submit evidence
                          </button>
                        )}
                        {(t.status === 'submitted' || t.status === 'in_progress') && (
                          <button
                            onClick={() => patchTask(t.id, { status: 'completed' }, 'Provisioning complete')}
                            disabled={busy === t.id}
                            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg hover:bg-green-50 text-green-600 text-xs font-medium"
                          >
                            <FiCheckCircle className="w-3.5 h-3.5" /> Complete
                          </button>
                        )}
                        {['completed', 'waived'].includes(t.status) && (
                          <span className="inline-flex items-center gap-1 text-xs text-green-600 font-medium"><FiClock className="w-3.5 h-3.5" /> Done{t.completedDate ? ` ${fmtDate(t.completedDate)}` : ''}</span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="px-4 py-3 border-t border-thb-border text-xs text-thb-text-muted">
          Showing {filtered.length} of {tasks.length} IT setup tasks
        </div>
      </div>

      {/* Evidence dialog */}
      {evidenceTask && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setEvidenceTask(null)}>
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-6 space-y-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-thb-text-primary">
                {evidenceMode === 'reserve' ? 'Reserve asset' : evidenceMode === 'issue' ? 'Issue asset' : 'Submit evidence'} — {evidenceTask.task}
              </h3>
              <button onClick={() => setEvidenceTask(null)} className="p-1.5 rounded-lg hover:bg-slate-100 text-thb-text-secondary">
                <FiX className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-thb-text-muted">
              {evidenceTask.employee?.firstName} {evidenceTask.employee?.lastName} ({evidenceTask.employee?.employeeId})
            </p>
            <textarea
              value={evidenceText}
              onChange={(e) => setEvidenceText(e.target.value)}
              rows={3}
              placeholder="e.g. Dell Latitude 7440 · AST-LAP-001 · serial SN-DL-771 · corporate email created ravi@marqaitech.com"
              className={inputClass}
            />
            <div className="flex justify-end gap-2 pt-2">
              <button onClick={() => setEvidenceTask(null)} className="px-4 py-2 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50">
                Cancel
              </button>
              <button onClick={submitEvidence} className="px-4 py-2 rounded-lg bg-sky-600 text-white text-sm font-medium hover:bg-sky-700">
                Save
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
