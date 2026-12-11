'use client';

/**
 * Onboarding Checklist / Task Management (BRD §8.4)
 * The consolidated, cross-employee task queue. The dashboard is the overview;
 * this screen is where HR (and scoped IT / Finance / Manager roles) work the
 * daily task list: filter, start, submit, complete, re-due and assign tasks.
 * API: GET/POST /api/onboarding, PATCH/PUT/DELETE /api/onboarding/{id}.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FiPlus, FiRefreshCw, FiSearch, FiTrash2, FiEdit2, FiClock, FiPlay, FiSend, FiCheckCircle, FiX } from 'react-icons/fi';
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
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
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
    <div className="min-h-screen w-full min-w-0 max-w-full space-y-6 overflow-x-hidden bg-[#f4f7fb] p-4 text-[#102a43] md:p-8">
      <header className="flex flex-col gap-5 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between md:p-7">
        <div className="flex min-w-0 items-start gap-4"><span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700"><FiCheckCircle className="h-6 w-6"/></span><div className="min-w-0"><p className="text-xs font-bold uppercase tracking-[0.16em] text-emerald-700">Employee onboarding · Work queue</p><h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 md:text-3xl">Onboarding tasks</h1><p className="mt-1 max-w-2xl text-sm leading-6 text-slate-500">See ownership, due dates, and next steps for every new-hire task.</p></div></div>
        <div className="flex shrink-0 flex-wrap gap-2"><button onClick={() => void load()} disabled={loading} className="inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"><FiRefreshCw className={loading ? 'h-4 w-4 animate-spin' : 'h-4 w-4'}/>Refresh</button>{isHr && <button onClick={() => setShowAdd(true)} className="inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-emerald-600 px-5 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700"><FiPlus className="h-4 w-4"/>Create task</button>}</div>
      </header>
      <section aria-label="Task overview" className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">{[
        { label: 'All tasks', value: stats.total, detail: 'In this workspace', tone: 'slate' }, { label: 'Open', value: stats.pending, detail: 'Needs follow-up', tone: 'blue' }, { label: 'Completed', value: stats.completed, detail: 'Closed tasks', tone: 'green' }, { label: 'Overdue', value: stats.overdue, detail: 'Past the due date', tone: 'red' }, { label: 'Blocked', value: stats.blocked, detail: 'Needs attention', tone: 'amber' },
      ].map(item => <div key={item.label} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="flex items-center justify-between gap-2"><p className="text-xs font-semibold text-slate-500">{item.label}</p><span className={item.tone === 'green' ? 'h-2.5 w-2.5 rounded-full bg-emerald-500' : item.tone === 'blue' ? 'h-2.5 w-2.5 rounded-full bg-blue-500' : item.tone === 'red' ? 'h-2.5 w-2.5 rounded-full bg-rose-500' : item.tone === 'amber' ? 'h-2.5 w-2.5 rounded-full bg-amber-500' : 'h-2.5 w-2.5 rounded-full bg-slate-400'}/></div><p className="mt-2 text-2xl font-bold leading-none text-slate-900">{item.value}</p><p className="mt-1 text-xs text-slate-400">{item.detail}</p></div>)}</section>
      <section aria-label="Filter onboarding tasks" className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm md:p-5"><div className="mb-3 flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-sm font-bold text-slate-900">Find a task</h2><p className="mt-0.5 text-xs text-slate-500">Search by employee or task, then narrow by category, status, or priority.</p></div>{(catFilter !== 'all' || statusFilter !== 'all' || priorityFilter !== 'all' || overdueOnly || search) && <button onClick={() => { setSearch(''); setCatFilter('all'); setStatusFilter('all'); setPriorityFilter('all'); setOverdueOnly(false); }} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold text-slate-600 hover:bg-slate-100"><FiX className="h-3.5 w-3.5"/>Clear filters</button>}</div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(220px,1fr)_repeat(3,minmax(145px,0.55fr))_auto]">
          <label className="relative min-w-0"><span className="sr-only">Search tasks</span><FiSearch className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"/><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search task, employee or ID" className="min-h-11 w-full rounded-xl border border-slate-200 bg-slate-50 pl-10 pr-3 text-sm outline-none focus:border-emerald-400 focus:bg-white focus:ring-4 focus:ring-emerald-50"/></label>
          <select aria-label="Filter by category" value={catFilter} onChange={e => setCatFilter(e.target.value)} className="min-h-11 min-w-0 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-emerald-400"><option value="all">All categories</option>{CATEGORIES.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}</select>
          <select aria-label="Filter by status" value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className="min-h-11 min-w-0 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-emerald-400"><option value="all">All statuses</option>{STATUSES.map(s => <option key={s} value={s}>{statusLabel(s)}</option>)}</select>
          <select aria-label="Filter by priority" value={priorityFilter} onChange={e => setPriorityFilter(e.target.value)} className="min-h-11 min-w-0 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-emerald-400"><option value="all">All priorities</option><option value="high">High priority</option><option value="medium">Medium priority</option><option value="low">Low priority</option></select>
          <button type="button" aria-pressed={overdueOnly} onClick={() => setOverdueOnly(!overdueOnly)} className={overdueOnly ? 'inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-rose-600 px-4 text-sm font-semibold text-white' : 'inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-amber-200 bg-amber-50 px-4 text-sm font-semibold text-amber-800 hover:bg-amber-100'}><FiClock className="h-4 w-4"/>Overdue only</button>
        </div>
      </section>
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm" aria-labelledby="task-queue-title">
        <div className="flex flex-col gap-3 border-b border-slate-100 px-5 py-4 sm:flex-row sm:items-center sm:justify-between md:px-6"><div><p className="text-xs font-bold uppercase tracking-[0.14em] text-emerald-700">Daily work</p><h2 id="task-queue-title" className="mt-1 text-xl font-bold text-slate-900">Task queue</h2><p className="mt-1 text-sm text-slate-500">{filtered.length} {filtered.length === 1 ? 'task' : 'tasks'} shown · {stats.overdue} overdue in total</p></div><span className="inline-flex w-fit items-center rounded-full bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-600">Showing {filtered.length} of {tasks.length}</span></div>
        <div className="hidden grid-cols-[minmax(150px,0.9fr)_minmax(190px,1.3fr)_minmax(130px,0.8fr)_minmax(125px,0.7fr)_minmax(245px,1.15fr)] gap-4 border-b border-slate-100 bg-slate-50 px-5 py-3 text-[10px] font-bold uppercase tracking-[0.12em] text-slate-500 xl:grid xl:px-6"><span>Employee</span><span>Task &amp; evidence</span><span>Category · priority</span><span>Due date</span><span>Status · actions</span></div>
        {loading ? <div className="flex items-center justify-center gap-3 px-4 py-16 text-sm text-slate-500"><FiRefreshCw className="h-5 w-5 animate-spin text-emerald-600"/>Loading onboarding tasks…</div> : filtered.length === 0 ? <div className="px-5 py-16 text-center md:px-6"><span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-500"><FiCheckCircle className="h-6 w-6"/></span><h3 className="mt-4 text-base font-bold text-slate-900">{tasks.length ? 'No tasks match these filters' : 'No onboarding tasks yet'}</h3><p className="mx-auto mt-1 max-w-md text-sm leading-6 text-slate-500">{tasks.length ? 'Try changing your search, category, status, or priority.' : 'Create a task and assign it to a new hire to start tracking onboarding work.'}</p>{tasks.length > 0 && <button onClick={() => { setSearch(''); setCatFilter('all'); setStatusFilter('all'); setPriorityFilter('all'); setOverdueOnly(false); }} className="mt-4 min-h-10 rounded-lg border border-slate-200 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50">Clear filters</button>}{tasks.length === 0 && isHr && <button onClick={() => setShowAdd(true)} className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white hover:bg-emerald-700"><FiPlus className="h-4 w-4"/>Create first task</button>}</div> : <div className="divide-y divide-slate-100">{filtered.map(t => {
          const overdue = isOverdue(t);
          const canStart = t.status === 'pending';
          const canSubmit = t.status === 'in_progress';
          const canComplete = t.status === 'submitted' || t.status === 'in_progress';
          const employeeName = [t.employee?.firstName, t.employee?.lastName].filter(Boolean).join(' ') || 'Unassigned';
          const initials = [t.employee?.firstName?.[0], t.employee?.lastName?.[0]].filter(Boolean).join('') || '—';
          return <article key={t.id} className="grid min-w-0 gap-4 p-4 transition hover:bg-slate-50/70 sm:p-5 xl:grid-cols-[minmax(150px,0.9fr)_minmax(190px,1.3fr)_minmax(130px,0.8fr)_minmax(125px,0.7fr)_minmax(245px,1.15fr)] xl:items-center xl:gap-4 xl:px-6">
            <div className="flex min-w-0 items-center gap-3"><span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-50 text-xs font-bold text-blue-700">{initials}</span><div className="min-w-0"><p className="truncate text-sm font-bold text-slate-900" title={employeeName}>{employeeName}</p><p className="truncate text-xs text-slate-500">{t.employee?.employeeId || 'Employee ID unavailable'}{t.employee?.department?.name ? ' · ' + t.employee.department.name : ''}</p></div></div>
            <div className="min-w-0"><p className="break-words text-sm font-semibold leading-5 text-slate-900">{t.task}</p>{(t.evidenceNote || t.notes) && <p className="mt-1 line-clamp-2 text-xs leading-5 text-slate-500" title={t.evidenceNote || t.notes || ''}>{t.evidenceNote ? 'Evidence: ' + t.evidenceNote : t.notes}</p>}</div>
            <div className="flex min-w-0 flex-wrap items-center gap-1.5"><span className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700">{catLabel(t.category)}</span><span className={'rounded-lg px-2.5 py-1 text-[10px] font-bold uppercase ' + (PRIORITY_STYLES[t.priority || 'medium'] || PRIORITY_STYLES.medium)}>{t.priority || 'medium'}</span></div>
            <div className="flex items-center gap-2"><FiClock className={overdue ? 'h-4 w-4 shrink-0 text-rose-600' : 'h-4 w-4 shrink-0 text-slate-400'}/><div><p className={overdue ? 'text-sm font-semibold text-rose-700' : 'text-sm font-medium text-slate-700'}>{fmtDate(t.dueDate) || 'No due date'}</p>{overdue && <p className="text-[11px] font-semibold text-rose-600">Overdue</p>}</div></div>
            <div className="flex min-w-0 flex-col gap-2 border-t border-slate-100 pt-3 xl:border-0 xl:pt-0"><span className={'w-fit rounded-full px-2.5 py-1 text-xs font-semibold ' + (STATUS_STYLES[t.status] || 'bg-slate-100 text-slate-600')}>{statusLabel(t.status)}</span><div className="flex flex-wrap gap-1.5">{canStart && <button onClick={() => patchTask(t.id, { status: 'in_progress' }, 'Task started')} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700"><FiPlay className="h-3.5 w-3.5"/>Start</button>}{canSubmit && <button onClick={() => patchTask(t.id, { status: 'submitted', evidenceNote: t.notes || 'Submitted from task queue' }, 'Submitted for review')} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-violet-600 px-3 text-xs font-semibold text-white hover:bg-violet-700"><FiSend className="h-3.5 w-3.5"/>Submit</button>}{canComplete && isHr && <button onClick={() => patchTask(t.id, { status: 'completed' }, 'Task completed')} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700"><FiCheckCircle className="h-3.5 w-3.5"/>Complete</button>}{isHr && <button onClick={() => { setEditTask(t); setEditDue(t.dueDate ? t.dueDate.slice(0, 10) : ''); setEditPriority(t.priority || 'medium'); setEditStatus(t.status); setEditNotes(t.notes || ''); }} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"><FiEdit2 className="h-3.5 w-3.5"/>Edit</button>}{isHr && <button aria-label={'Delete task ' + t.task} onClick={() => handleDelete(t)} className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-rose-100 px-2.5 text-xs font-semibold text-rose-600 hover:bg-rose-50"><FiTrash2 className="h-3.5 w-3.5"/><span className="hidden 2xl:inline">Delete</span></button>}</div></div>
          </article>;
        })}</div>}
      </section>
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
