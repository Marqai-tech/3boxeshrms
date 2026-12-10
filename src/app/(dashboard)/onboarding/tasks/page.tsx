'use client';

/**
 * Onboarding Checklist / Task Management (BRD §8.4)
 * The consolidated, cross-employee task queue. The dashboard is the overview;
 * this screen is where HR (and scoped IT / Finance / Manager roles) work the
 * daily task list: filter, start, submit, complete, re-due and assign tasks.
 * API: GET/POST /api/onboarding, PATCH/PUT/DELETE /api/onboarding/{id}.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FiCheckSquare, FiPlus, FiRefreshCw, FiSearch, FiTrash2, FiEdit2, FiClock, FiPlay, FiSend, FiCheckCircle, FiX } from 'react-icons/fi';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/store/authStore';
import { EmployeePicker, getAuthHeaders, fmtDate } from '@/components/onboarding/employee-picker';

const HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin'];

const CATEGORIES = [
  { key: 'general', label: 'HR Formalities' },
  { key: 'hr_docs', label: 'HR Documents' },
  { key: 'documentation', label: 'Documentation' },
  { key: 'it_setup', label: 'IT Setup' },
  { key: 'training', label: 'Training' },
  { key: 'introduction', label: 'Introduction' },
  { key: 'buddy_setup', label: 'Buddy Setup' },
  { key: 'payroll_setup', label: 'Payroll Setup' },
  { key: 'project_allocation', label: 'Project Allocation' },
  { key: 'compliance', label: 'Compliance' },
  { key: 'follow_up', label: 'Follow-up' },
  { key: 'checkin', label: 'Check-in' },
];

const STATUSES = ['pending', 'in_progress', 'submitted', 'completed', 'skipped', 'blocked', 'waived'];

const STATUS_STYLES: Record<string, string> = {
  pending: 'bg-slate-100 text-slate-600',
  in_progress: 'bg-sky-50 text-sky-700',
  submitted: 'bg-violet-50 text-violet-700',
  completed: 'bg-green-50 text-green-700',
  skipped: 'bg-slate-100 text-slate-500',
  blocked: 'bg-red-50 text-red-700',
  waived: 'bg-amber-50 text-amber-700',
};

const PRIORITY_STYLES: Record<string, string> = {
  high: 'bg-red-50 text-red-700',
  medium: 'bg-amber-50 text-amber-700',
  low: 'bg-slate-100 text-slate-600',
};

function catLabel(key: string) {
  return CATEGORIES.find((c) => c.key === key)?.label || key.replace(/_/g, ' ');
}

function statusLabel(s: string) {
  return s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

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

export default function OnboardingTasksPage() {
  const { user } = useAuthStore();
  const isHr = HR_ROLES.includes(user?.role || '');

  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [overdueOnly, setOverdueOnly] = useState(false);

  // Add-task dialog
  const [showAdd, setShowAdd] = useState(false);
  const [newEmployeeId, setNewEmployeeId] = useState('');
  const [newTask, setNewTask] = useState('');
  const [newCategory, setNewCategory] = useState('general');
  const [newDue, setNewDue] = useState('');
  const [newPriority, setNewPriority] = useState('medium');
  const [newNotes, setNewNotes] = useState('');
  const [saving, setSaving] = useState(false);

  // Edit dialog (re-due / priority / status)
  const [editTask, setEditTask] = useState<TaskRow | null>(null);
  const [editDue, setEditDue] = useState('');
  const [editPriority, setEditPriority] = useState('medium');
  const [editStatus, setEditStatus] = useState('pending');
  const [editNotes, setEditNotes] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/onboarding?limit=500', { headers: getAuthHeaders() });
      const json = await res.json();
      if (res.ok) {
        setTasks(json.tasks || []);
      } else {
        toast.error(json?.error || 'Failed to load tasks');
      }
    } catch {
      toast.error('Failed to load tasks');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const isOverdue = (t: TaskRow) =>
    (t.status === 'pending' || t.status === 'in_progress' || t.status === 'submitted' || t.status === 'blocked') &&
    t.dueDate &&
    new Date(t.dueDate) < new Date(new Date().toDateString());

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tasks.filter((t) => {
      if (q) {
        const hay = `${t.task} ${t.employee?.firstName ?? ''} ${t.employee?.lastName ?? ''} ${t.employee?.employeeId ?? ''} ${t.notes ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (catFilter !== 'all' && t.category !== catFilter) return false;
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (priorityFilter !== 'all' && (t.priority || 'medium') !== priorityFilter) return false;
      if (overdueOnly && !isOverdue(t)) return false;
      return true;
    });
  }, [tasks, search, catFilter, statusFilter, priorityFilter, overdueOnly]);

  const stats = useMemo(() => {
    const total = tasks.length;
    const completed = tasks.filter((t) => t.status === 'completed' || t.status === 'waived').length;
    const pending = tasks.filter((t) => t.status === 'pending' || t.status === 'in_progress' || t.status === 'submitted').length;
    const overdue = tasks.filter(isOverdue).length;
    const blocked = tasks.filter((t) => t.status === 'blocked').length;
    return { total, completed, pending, overdue, blocked };
  }, [tasks]);

  const byCategory = useMemo(() => {
    const map = new Map<string, { total: number; done: number }>();
    for (const t of tasks) {
      const cur = map.get(t.category) || { total: 0, done: 0 };
      cur.total += 1;
      if (t.status === 'completed' || t.status === 'waived') cur.done += 1;
      map.set(t.category, cur);
    }
    return [...map.entries()].sort((a, b) => b[1].total - a[1].total);
  }, [tasks]);

  const upcoming = useMemo(() => {
    return tasks
      .filter((t) => t.status === 'pending' || t.status === 'in_progress')
      .filter((t) => t.dueDate)
      .sort((a, b) => new Date(a.dueDate!).getTime() - new Date(b.dueDate!).getTime())
      .slice(0, 5);
  }, [tasks]);

  const patchTask = async (id: string, payload: Record<string, unknown>, okMsg: string) => {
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
    }
  };

  const handleAdd = async () => {
    if (!newEmployeeId || !newTask.trim()) {
      toast.error('Employee and task name are required');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/onboarding', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          employeeId: newEmployeeId,
          task: newTask.trim(),
          category: newCategory,
          dueDate: newDue || undefined,
          priority: newPriority,
          notes: newNotes || undefined,
          assignedBy: user?.name || 'HR',
        }),
      });
      const json = await res.json();
      if (res.ok) {
        toast.success('Task assigned');
        setShowAdd(false);
        setNewEmployeeId('');
        setNewTask('');
        setNewCategory('general');
        setNewDue('');
        setNewPriority('medium');
        setNewNotes('');
        load();
      } else {
        toast.error(json?.error || 'Failed to assign task');
      }
    } catch {
      toast.error('Failed to assign task');
    } finally {
      setSaving(false);
    }
  };

  const handleEditSave = async () => {
    if (!editTask) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/onboarding/${editTask.id}`, {
        method: 'PUT',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          dueDate: editDue || undefined,
          priority: editPriority,
          status: editStatus,
          notes: editNotes,
        }),
      });
      const json = await res.json();
      if (res.ok) {
        toast.success('Task updated');
        setEditTask(null);
        load();
      } else {
        toast.error(json?.error || 'Failed to update task');
      }
    } catch {
      toast.error('Failed to update task');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (t: TaskRow) => {
    if (!window.confirm(`Delete task "${t.task}"?`)) return;
    try {
      const res = await fetch(`/api/onboarding/${t.id}`, { method: 'DELETE', headers: getAuthHeaders() });
      const json = await res.json();
      if (res.ok) {
        toast.success('Task deleted');
        load();
      } else {
        toast.error(json?.error || 'Failed to delete');
      }
    } catch {
      toast.error('Failed to delete');
    }
  };

  const inputClass =
    'w-full px-3 py-2 rounded-lg border border-thb-border text-sm text-thb-text-primary bg-white focus:outline-none focus:ring-2 focus:ring-green-500/20 focus:border-green-400';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-green-50 text-green-600">
            <FiCheckSquare className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-thb-text-primary">Onboarding Checklist &amp; Task Management</h1>
            <p className="text-sm text-thb-text-secondary">Track and manage all onboarding tasks for new employees</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={load}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50 transition-colors"
          >
            <FiRefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          {isHr && (
            <button
              onClick={() => setShowAdd(true)}
              className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-green-600 text-white text-sm font-medium hover:bg-green-700 transition-colors"
            >
              <FiPlus className="w-4 h-4" />
              Assign Task
            </button>
          )}
        </div>
      </div>

      {/* Metric cards */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        {[
          { label: 'Total Tasks', value: stats.total, cls: 'text-thb-text-primary' },
          { label: 'Pending', value: stats.pending, cls: 'text-amber-600' },
          { label: 'Completed', value: stats.completed, cls: 'text-green-600' },
          { label: 'Overdue', value: stats.overdue, cls: 'text-red-600' },
          { label: 'Blocked', value: stats.blocked, cls: 'text-red-500' },
        ].map((c) => (
          <div key={c.label} className="thb-card p-4">
            <p className="text-xs font-medium text-thb-text-muted uppercase tracking-wide">{c.label}</p>
            <p className={`mt-1.5 text-2xl font-bold ${c.cls}`}>{c.value}</p>
          </div>
        ))}
      </div>

      {/* Category summary */}
      <div className="thb-card p-6">
        <h3 className="text-sm font-semibold text-thb-text-primary mb-3">Task Summary by Category</h3>
        {byCategory.length === 0 ? (
          <p className="text-sm text-thb-text-muted">No tasks yet.</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {byCategory.map(([cat, v]) => (
              <button
                key={cat}
                onClick={() => setCatFilter(catFilter === cat ? 'all' : cat)}
                className={`px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${
                  catFilter === cat ? 'bg-green-600 text-white' : 'bg-slate-50 text-thb-text-secondary hover:bg-slate-100'
                }`}
              >
                {catLabel(cat)} · {v.done}/{v.total}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Upcoming tasks */}
      {upcoming.length > 0 && (
        <div className="thb-card p-6">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-thb-text-primary mb-3">
            <FiClock className="w-4 h-4 text-amber-500" /> Upcoming Tasks (next due)
          </h3>
          <div className="space-y-2">
            {upcoming.map((t) => (
              <div key={t.id} className="flex items-center justify-between text-sm">
                <div className="min-w-0">
                  <span className="font-medium text-thb-text-primary truncate">{t.task}</span>
                  <span className="text-thb-text-muted"> — {t.employee?.firstName} {t.employee?.lastName}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-xs text-thb-text-muted">{fmtDate(t.dueDate)}</span>
                  {isOverdue(t) && <span className="px-2 py-0.5 rounded-full bg-red-50 text-red-700 text-xs font-semibold">Overdue</span>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="thb-card p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-56">
          <FiSearch className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-thb-text-muted" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search task, employee or ID…"
            className="w-full pl-9 pr-3 py-2 rounded-lg border border-thb-border text-sm bg-white focus:outline-none focus:ring-2 focus:ring-green-500/20"
          />
        </div>
        <select value={catFilter} onChange={(e) => setCatFilter(e.target.value)} className={`px-3 py-2 rounded-lg border border-thb-border text-sm bg-white ${inputClass}`}>
          <option value="all">All Categories</option>
          {CATEGORIES.map((c) => (
            <option key={c.key} value={c.key}>{c.label}</option>
          ))}
        </select>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={`px-3 py-2 rounded-lg border border-thb-border text-sm bg-white ${inputClass}`}>
          <option value="all">All Status</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>{statusLabel(s)}</option>
          ))}
        </select>
        <select value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)} className={`px-3 py-2 rounded-lg border border-thb-border text-sm bg-white ${inputClass}`}>
          <option value="all">All Priority</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>
        <button
          onClick={() => setOverdueOnly(!overdueOnly)}
          className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
            overdueOnly ? 'bg-red-600 text-white' : 'border border-thb-border text-thb-text-secondary hover:bg-slate-50'
          }`}
        >
          Overdue only
        </button>
        {(catFilter !== 'all' || statusFilter !== 'all' || priorityFilter !== 'all' || overdueOnly || search) && (
          <button
            onClick={() => { setSearch(''); setCatFilter('all'); setStatusFilter('all'); setPriorityFilter('all'); setOverdueOnly(false); }}
            className="flex items-center gap-1 px-3 py-2 rounded-lg text-sm text-thb-text-muted hover:bg-slate-50"
          >
            <FiX className="w-3.5 h-3.5" /> Clear
          </button>
        )}
      </div>

      {/* Task table */}
      <div className="thb-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-thb-text-muted border-b border-thb-border bg-slate-50/60">
                <th className="px-4 py-3">Employee</th>
                <th className="px-4 py-3">Task</th>
                <th className="px-4 py-3">Category</th>
                <th className="px-4 py-3">Priority</th>
                <th className="px-4 py-3">Due Date</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Notes / Evidence</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center">
                    <FiRefreshCw className="w-6 h-6 animate-spin text-green-500 mx-auto" />
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-thb-text-muted">
                    No onboarding tasks match the current filters.
                  </td>
                </tr>
              ) : (
                filtered.map((t) => {
                  const overdue = isOverdue(t);
                  const canStart = t.status === 'pending';
                  const canSubmit = t.status === 'in_progress';
                  const canComplete = t.status === 'submitted' || t.status === 'in_progress';
                  return (
                    <tr key={t.id} className="border-b border-thb-border/60 last:border-0 hover:bg-slate-50/50">
                      <td className="px-4 py-3">
                        <p className="font-medium text-thb-text-primary">{t.employee?.firstName} {t.employee?.lastName}</p>
                        <p className="text-xs text-thb-text-muted">{t.employee?.employeeId}{t.employee?.department?.name ? ` · ${t.employee.department.name}` : ''}</p>
                      </td>
                      <td className="px-4 py-3 max-w-64">
                        <p className="font-medium text-thb-text-primary truncate" title={t.task}>{t.task}</p>
                        {t.evidenceNote && <p className="text-xs text-thb-text-muted truncate" title={t.evidenceNote}>evidence: {t.evidenceNote}</p>}
                      </td>
                      <td className="px-4 py-3">
                        <span className="px-2 py-0.5 rounded-full bg-slate-50 text-thb-text-secondary text-xs font-medium whitespace-nowrap">{catLabel(t.category)}</span>
                      </td>
                      <td className="px-4 py-3">
                        <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${PRIORITY_STYLES[t.priority || 'medium']}`}>{(t.priority || 'medium').toUpperCase()}</span>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className={overdue ? 'text-red-600 font-medium' : 'text-thb-text-secondary'}>{fmtDate(t.dueDate)}</span>
                        {overdue && <span className="ml-2 px-2 py-0.5 rounded-full bg-red-50 text-red-700 text-xs font-semibold">Overdue</span>}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap ${STATUS_STYLES[t.status] || 'bg-slate-100 text-slate-600'}`}>{statusLabel(t.status)}</span>
                      </td>
                      <td className="px-4 py-3 max-w-48">
                        <p className="text-xs text-thb-text-muted truncate" title={t.notes || ''}>{t.notes || '—'}</p>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1.5">
                          {canStart && (
                            <button
                              onClick={() => patchTask(t.id, { status: 'in_progress' }, 'Task started')}
                              title="Start task"
                              className="p-1.5 rounded-lg hover:bg-sky-50 text-sky-600"
                            >
                              <FiPlay className="w-4 h-4" />
                            </button>
                          )}
                          {canSubmit && (
                            <button
                              onClick={() => patchTask(t.id, { status: 'submitted', evidenceNote: t.notes || 'Submitted from task queue' }, 'Submitted for review')}
                              title="Submit for approval"
                              className="p-1.5 rounded-lg hover:bg-violet-50 text-violet-600"
                            >
                              <FiSend className="w-4 h-4" />
                            </button>
                          )}
                          {canComplete && isHr && (
                            <button
                              onClick={() => patchTask(t.id, { status: 'completed' }, 'Task completed')}
                              title="Mark complete"
                              className="p-1.5 rounded-lg hover:bg-green-50 text-green-600"
                            >
                              <FiCheckCircle className="w-4 h-4" />
                            </button>
                          )}
                          {isHr && (
                            <button
                              onClick={() => { setEditTask(t); setEditDue(t.dueDate ? t.dueDate.slice(0, 10) : ''); setEditPriority(t.priority || 'medium'); setEditStatus(t.status); setEditNotes(t.notes || ''); }}
                              title="Edit / extend due date"
                              className="p-1.5 rounded-lg hover:bg-slate-100 text-thb-text-secondary"
                            >
                              <FiEdit2 className="w-4 h-4" />
                            </button>
                          )}
                          {isHr && (
                            <button
                              onClick={() => handleDelete(t)}
                              title="Delete task"
                              className="p-1.5 rounded-lg hover:bg-red-50 text-red-500"
                            >
                              <FiTrash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <div className="px-4 py-3 border-t border-thb-border text-xs text-thb-text-muted">
          Showing {filtered.length} of {tasks.length} tasks
        </div>
      </div>

      {/* Add task dialog */}
      {showAdd && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setShowAdd(false)}>
          <div className="bg-white rounded-xl shadow-xl w-full max-w-lg p-6 space-y-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-thb-text-primary">Assign Onboarding Task</h3>
              <button onClick={() => setShowAdd(false)} className="p-1.5 rounded-lg hover:bg-slate-100 text-thb-text-secondary">
                <FiX className="w-4 h-4" />
              </button>
            </div>
            <EmployeePicker value={newEmployeeId} onPick={setNewEmployeeId} />
            <div className="space-y-1">
              <label className="text-sm font-medium text-thb-text-secondary">Task *</label>
              <input value={newTask} onChange={(e) => setNewTask(e.target.value)} placeholder="e.g. Create corporate email account" className={inputClass} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-sm font-medium text-thb-text-secondary">Category</label>
                <select value={newCategory} onChange={(e) => setNewCategory(e.target.value)} className={inputClass}>
                  {CATEGORIES.map((c) => (
                    <option key={c.key} value={c.key}>{c.label}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-sm font-medium text-thb-text-secondary">Due Date</label>
                <input type="date" value={newDue} onChange={(e) => setNewDue(e.target.value)} className={inputClass} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-sm font-medium text-thb-text-secondary">Priority</label>
                <select value={newPriority} onChange={(e) => setNewPriority(e.target.value)} className={inputClass}>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-sm font-medium text-thb-text-secondary">Notes</label>
                <input value={newNotes} onChange={(e) => setNewNotes(e.target.value)} placeholder="Optional instructions" className={inputClass} />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button onClick={() => setShowAdd(false)} className="px-4 py-2 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50">
                Cancel
              </button>
              <button
                onClick={handleAdd}
                disabled={saving}
                className="px-4 py-2 rounded-lg bg-green-600 text-white text-sm font-medium hover:bg-green-700 disabled:opacity-50"
              >
                {saving ? 'Assigning…' : 'Assign Task'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit dialog */}
      {editTask && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setEditTask(null)}>
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-6 space-y-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-thb-text-primary">Edit Task</h3>
              <button onClick={() => setEditTask(null)} className="p-1.5 rounded-lg hover:bg-slate-100 text-thb-text-secondary">
                <FiX className="w-4 h-4" />
              </button>
            </div>
            <p className="text-sm font-medium text-thb-text-primary truncate" title={editTask.task}>{editTask.task}</p>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-sm font-medium text-thb-text-secondary">Due Date (extend)</label>
                <input type="date" value={editDue} onChange={(e) => setEditDue(e.target.value)} className={inputClass} />
              </div>
              <div className="space-y-1">
                <label className="text-sm font-medium text-thb-text-secondary">Status</label>
                <select value={editStatus} onChange={(e) => setEditStatus(e.target.value)} className={inputClass}>
                  {STATUSES.filter((s) => s !== 'waived').map((s) => (
                    <option key={s} value={s}>{statusLabel(s)}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="space-y-1">
              <label className="text-sm font-medium text-thb-text-secondary">Priority</label>
              <select value={editPriority} onChange={(e) => setEditPriority(e.target.value)} className={inputClass}>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-sm font-medium text-thb-text-secondary">Notes / Remarks</label>
              <textarea value={editNotes} onChange={(e) => setEditNotes(e.target.value)} rows={2} className={inputClass} />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button onClick={() => setEditTask(null)} className="px-4 py-2 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50">
                Cancel
              </button>
              <button
                onClick={handleEditSave}
                disabled={saving}
                className="px-4 py-2 rounded-lg bg-green-600 text-white text-sm font-medium hover:bg-green-700 disabled:opacity-50"
              >
                {saving ? 'Saving…' : 'Save Changes'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
