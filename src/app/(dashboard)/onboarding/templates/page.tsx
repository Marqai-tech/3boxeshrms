'use client';

/**
 * /onboarding/templates — Task 4-d rebuild (BRD §10.3).
 *
 * TAB A "Template Packages" (default): named multi-task onboarding packages —
 *   package cards with expandable task tables, "Apply to Employees" dialog,
 *   full package editor (incl. task-rows editor), activate/deactivate, delete.
 * TAB B "Task Library": flat onboarding task template CRUD (existing feature,
 *   moved under the tab; ensureDefault seeding happens server-side).
 *
 * HR/Admin roles manage; every other role is read-only (action buttons hidden).
 */
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  FiPlus, FiX, FiEdit2, FiTrash2, FiList, FiPackage, FiUsers,
  FiChevronDown, FiChevronUp, FiBookOpen, FiAlertTriangle, FiLayers,
} from 'react-icons/fi';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/store/authStore';
import { Panel, StatCard } from '@/components/dashboard/smarthr-widgets';

function getAuthHeaders() {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

/* ---------- types ---------- */

interface PackageTask {
  id: string;
  task: string;
  description: string | null;
  category: string;
  ownerRole: string | null;
  dueOffsetDays: number;
  priority: string | null;
  mandatory: boolean;
  kra: string | null;
  sortOrder: number;
}

interface TemplatePackage {
  id: string;
  name: string;
  description: string | null;
  department: string | null;
  designation: string | null;
  employmentType: string | null;
  workMode: string | null;
  targetDays: number;
  requiredPolicies: Array<{ title: string; version: string }> | null;
  requiredTrainings: Array<{ title: string }> | null;
  followUpSchedule: number[] | null;
  status: string;
  createdByName: string | null;
  tasks: PackageTask[];
}

interface EmployeeRow {
  id: string;
  name: string;
  employeeId: string;
  department?: string | null;
}

interface ApplyResult {
  employeeId: string;
  name: string;
  created: number;
  skipped: number;
}

interface OnboardingTaskTemplate {
  id: string;
  tenantId: string;
  name: string;
  task: string;
  category: string;
  dueOffsetDays: number;
  appliesToRole: string | null;
  appliesToDepartment: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Editor row shape (keeps description/kra so PATCH task replacement never loses data). */
interface TaskRow {
  task: string;
  description: string;
  category: string;
  ownerRole: string;
  dueOffsetDays: number;
  priority: string;
  mandatory: boolean;
  kra: string;
}

/* ---------- constants ---------- */

const MANAGE_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin', 'hrhead'];

const CATEGORY_OPTIONS = [
  { value: 'general', label: 'General' },
  { value: 'it_setup', label: 'IT Setup' },
  { value: 'hr_docs', label: 'HR Documents' },
  { value: 'training', label: 'Training' },
  { value: 'introduction', label: 'Introduction' },
  { value: 'buddy_setup', label: 'Buddy Setup' },
  { value: 'payroll_setup', label: 'Payroll Setup' },
  { value: 'project_allocation', label: 'Project Allocation' },
  { value: 'documentation', label: 'Documentation' },
  { value: 'compliance', label: 'Compliance' },
];

const OWNER_ROLE_OPTIONS = ['hr', 'manager', 'buddy', 'it', 'finance', 'trainer', 'employee'];
const PRIORITY_OPTIONS = ['low', 'medium', 'high'];

const initialTemplateForm = {
  name: '',
  task: '',
  category: 'general',
  dueOffsetDays: 0,
  appliesToRole: '',
  appliesToDepartment: '',
  isActive: true,
};

const emptyTaskRow = (): TaskRow => ({
  task: '',
  description: '',
  category: 'general',
  ownerRole: 'hr',
  dueOffsetDays: 0,
  priority: 'medium',
  mandatory: true,
  kra: '',
});

const emptyPkgForm = {
  name: '',
  description: '',
  targetDays: 14,
  department: '',
  designation: '',
  employmentType: '',
  workMode: '',
};

const inputCls =
  'w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm text-thb-text-primary bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-400';

/* ---------- chip helpers ---------- */

function getCategoryBadge(category: string) {
  const map: Record<string, string> = {
    general: 'bg-slate-100 text-slate-700',
    it_setup: 'bg-teal-50 text-teal-700',
    hr_docs: 'bg-green-50 text-green-700',
    training: 'bg-amber-50 text-amber-700',
    introduction: 'bg-cyan-50 text-cyan-700',
    buddy_setup: 'bg-emerald-50 text-emerald-700',
    payroll_setup: 'bg-rose-50 text-rose-700',
    project_allocation: 'bg-emerald-50 text-emerald-700',
    documentation: 'bg-sky-50 text-sky-700',
    compliance: 'bg-violet-50 text-violet-700',
  };
  return map[category] || 'bg-slate-100 text-slate-700';
}

function getOwnerBadge(role: string | null) {
  const map: Record<string, string> = {
    hr: 'bg-emerald-50 text-emerald-700',
    manager: 'bg-indigo-50 text-indigo-700',
    buddy: 'bg-teal-50 text-teal-700',
    it: 'bg-cyan-50 text-cyan-700',
    finance: 'bg-amber-50 text-amber-700',
    trainer: 'bg-orange-50 text-orange-700',
    employee: 'bg-slate-100 text-slate-700',
  };
  const key = (role || 'employee').toLowerCase();
  return map[key] || 'bg-slate-100 text-slate-700';
}

function getPriorityBadge(priority: string | null) {
  const map: Record<string, string> = {
    high: 'bg-red-50 text-red-700',
    medium: 'bg-amber-50 text-amber-700',
    low: 'bg-slate-100 text-slate-600',
  };
  return map[(priority || 'medium').toLowerCase()] || 'bg-slate-100 text-slate-600';
}

function getDueChip(days: number) {
  if (days < 0) return { label: `Day ${days} (pre-joining)`, cls: 'bg-amber-50 text-amber-700' };
  return { label: `Day ${days}`, cls: 'bg-teal-50 text-teal-700' };
}

/* ================================ PAGE ================================ */

export default function OnboardingTemplatesPage() {
  const { user } = useAuthStore();
  const canManage = MANAGE_ROLES.includes(user?.role || '');

  /* ---- top-level tabs ---- */
  const [tab, setTab] = useState<'packages' | 'library'>('packages');

  /* ---- TAB A: template packages ---- */
  const [packages, setPackages] = useState<TemplatePackage[]>([]);
  const [packagesLoading, setPackagesLoading] = useState(true);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  // Apply-to-employees dialog
  const [applyPkg, setApplyPkg] = useState<TemplatePackage | null>(null);
  const [employees, setEmployees] = useState<EmployeeRow[]>([]);
  const [empLoading, setEmpLoading] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [empSearch, setEmpSearch] = useState('');
  const [applying, setApplying] = useState(false);

  // Package editor dialog (create + edit)
  const [showPkgEditor, setShowPkgEditor] = useState(false);
  const [editingPkgId, setEditingPkgId] = useState<string | null>(null);
  const [editingPkg, setEditingPkg] = useState<TemplatePackage | null>(null);
  const [pkgForm, setPkgForm] = useState(emptyPkgForm);
  const [taskRows, setTaskRows] = useState<TaskRow[]>([emptyTaskRow()]);
  const [pkgSaving, setPkgSaving] = useState(false);

  // Delete confirm dialog
  const [deletePkg, setDeletePkg] = useState<TemplatePackage | null>(null);
  const [pkgDeleting, setPkgDeleting] = useState(false);

  /* ---- TAB B: task library (flat templates) ---- */
  const [templates, setTemplates] = useState<OnboardingTaskTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState(initialTemplateForm);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [filterCategory, setFilterCategory] = useState('');

  /* ---- data loading ---- */

  const fetchPackages = useCallback(async () => {
    try {
      setPackagesLoading(true);
      const res = await fetch('/api/onboarding/template-packages', { headers: getAuthHeaders() });
      const json = await res.json();
      setPackages(res.ok && Array.isArray(json?.packages) ? json.packages : []);
    } catch (err) {
      console.error(err);
      setPackages([]);
    } finally {
      setPackagesLoading(false);
    }
  }, []);

  const fetchTemplates = useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch('/api/onboarding/templates', { headers: getAuthHeaders() });
      if (res.ok) {
        const data = await res.json();
        setTemplates(Array.isArray(data) ? data : data.templates || []);
      } else {
        setTemplates([]);
      }
    } catch (err) {
      console.error(err);
      toast.error('Failed to load onboarding templates');
      setTemplates([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      fetchPackages();
      fetchTemplates();
    });
  }, [fetchPackages, fetchTemplates]);

  /* ---- package stats ---- */
  const pkgStats = {
    total: packages.length,
    active: packages.filter((p) => p.status === 'active').length,
    tasks: packages.reduce((sum, p) => sum + (p.tasks?.length || 0), 0),
  };
  const libStats = {
    total: templates.length,
    active: templates.filter((t) => t.isActive).length,
  };

  /* ===================== TAB A handlers ===================== */

  const openApplyDialog = async (pkg: TemplatePackage) => {
    setApplyPkg(pkg);
    setSelectedIds(new Set());
    setEmpSearch('');
    setEmployees([]);
    setEmpLoading(true);
    try {
      const res = await fetch('/api/onboarding/employees?limit=300', { headers: getAuthHeaders() });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Failed to load employees');
      setEmployees((json.rows || json.employees || []) as EmployeeRow[]);
    } catch (err) {
      console.error(err);
      toast.error('Failed to load employees');
    } finally {
      setEmpLoading(false);
    }
  };

  const toggleEmployee = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const filteredEmployees = employees.filter((e) => {
    if (!empSearch.trim()) return true;
    const q = empSearch.toLowerCase();
    return (
      (e.name || '').toLowerCase().includes(q) ||
      (e.employeeId || '').toLowerCase().includes(q) ||
      (e.department || '').toLowerCase().includes(q)
    );
  });

  const submitApply = async () => {
    if (!applyPkg) return;
    if (selectedIds.size === 0) {
      toast.error('Select at least one employee');
      return;
    }
    setApplying(true);
    try {
      const res = await fetch('/api/onboarding/apply-template', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ employeeIds: Array.from(selectedIds), packageId: applyPkg.id }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Failed to apply template');
      const results: ApplyResult[] = Array.isArray(json?.results) ? json.results : [];
      const totalCreated = results.reduce((s, r) => s + (r.created || 0), 0);
      const totalSkipped = results.reduce((s, r) => s + (r.skipped || 0), 0);
      toast.success(
        <div className="text-left">
          <p className="font-semibold">
            Applied “{json?.template || applyPkg.name}” — {totalCreated} task(s) created
            {totalSkipped > 0 ? `, ${totalSkipped} skipped` : ''}
          </p>
          <ul className="mt-1 text-xs opacity-80 list-disc list-inside">
            {results.slice(0, 5).map((r) => (
              <li key={r.employeeId}>
                {r.name}: {r.created} created{r.skipped ? `, ${r.skipped} skipped` : ''}
              </li>
            ))}
            {results.length > 5 && <li>+ {results.length - 5} more employee(s)…</li>}
          </ul>
        </div>,
      );
      setApplyPkg(null);
      fetchPackages();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to apply template');
    } finally {
      setApplying(false);
    }
  };

  const openPkgEditor = (pkg: TemplatePackage | null) => {
    if (pkg) {
      setEditingPkgId(pkg.id);
      setEditingPkg(pkg);
      setPkgForm({
        name: pkg.name || '',
        description: pkg.description || '',
        targetDays: pkg.targetDays || 14,
        department: pkg.department || '',
        designation: pkg.designation || '',
        employmentType: pkg.employmentType || '',
        workMode: pkg.workMode || '',
      });
      setTaskRows(
        (pkg.tasks || []).map((t) => ({
          task: t.task || '',
          description: t.description || '',
          category: t.category || 'general',
          ownerRole: t.ownerRole || 'hr',
          dueOffsetDays: t.dueOffsetDays ?? 0,
          priority: t.priority || 'medium',
          mandatory: t.mandatory !== false,
          kra: t.kra || '',
        })),
      );
    } else {
      setEditingPkgId(null);
      setEditingPkg(null);
      setPkgForm(emptyPkgForm);
      setTaskRows([emptyTaskRow()]);
    }
    setShowPkgEditor(true);
  };

  const closePkgEditor = () => {
    setShowPkgEditor(false);
    setEditingPkgId(null);
    setEditingPkg(null);
    setPkgForm(emptyPkgForm);
    setTaskRows([emptyTaskRow()]);
  };

  const updateTaskRow = (idx: number, patch: Partial<TaskRow>) => {
    setTaskRows((prev) => prev.map((row, i) => (i === idx ? { ...row, ...patch } : row)));
  };

  const submitPackage = async () => {
    const payload = {
      name: pkgForm.name.trim(),
      description: pkgForm.description.trim() || null,
      department: pkgForm.department.trim() || null,
      designation: pkgForm.designation.trim() || null,
      employmentType: pkgForm.employmentType.trim() || null,
      workMode: pkgForm.workMode.trim() || null,
      targetDays: Number(pkgForm.targetDays) || 14,
      // preserve package-level requirement metadata (not edited in this dialog)
      requiredPolicies: editingPkg?.requiredPolicies ?? null,
      requiredTrainings: editingPkg?.requiredTrainings ?? null,
      followUpSchedule: editingPkg?.followUpSchedule ?? [7, 15, 30, 60, 90],
      tasks: taskRows
        .filter((t) => t.task.trim())
        .map((t, i) => ({
          task: t.task.trim(),
          description: t.description.trim() || null,
          category: t.category,
          ownerRole: t.ownerRole || null,
          dueOffsetDays: Number(t.dueOffsetDays) || 0,
          priority: t.priority,
          mandatory: t.mandatory,
          kra: t.kra.trim() || null,
          sortOrder: i,
        })),
    };
    if (!payload.name) {
      toast.error('Package name is required');
      return;
    }
    if (payload.tasks.length === 0) {
      toast.error('Add at least one task');
      return;
    }
    setPkgSaving(true);
    try {
      const res = await fetch(
        editingPkgId ? `/api/onboarding/template-packages/${editingPkgId}` : '/api/onboarding/template-packages',
        {
          method: editingPkgId ? 'PATCH' : 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify(payload),
        },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Failed to save package');
      toast.success(editingPkgId ? 'Template package updated' : 'Template package created');
      closePkgEditor();
      fetchPackages();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save package');
    } finally {
      setPkgSaving(false);
    }
  };

  const togglePkgStatus = async (pkg: TemplatePackage) => {
    const next = pkg.status === 'active' ? 'inactive' : 'active';
    try {
      const res = await fetch(`/api/onboarding/template-packages/${pkg.id}`, {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ status: next }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Failed');
      toast.success(`Package ${next === 'active' ? 'activated' : 'deactivated'}`);
      fetchPackages();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update status');
    }
  };

  const deletePackage = async () => {
    if (!deletePkg) return;
    setPkgDeleting(true);
    try {
      const res = await fetch(`/api/onboarding/template-packages/${deletePkg.id}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Failed to delete');
      toast.success('Template package deleted');
      setDeletePkg(null);
      fetchPackages();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete');
    } finally {
      setPkgDeleting(false);
    }
  };

  /* ===================== TAB B handlers (task library) ===================== */

  const handleAddNew = () => {
    setForm(initialTemplateForm);
    setEditingId(null);
    setShowForm(true);
    setTimeout(() => document.getElementById('crud-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
  };

  const handleEdit = (t: OnboardingTaskTemplate) => {
    setForm({
      name: t.name || '',
      task: t.task || '',
      category: t.category || 'general',
      dueOffsetDays: t.dueOffsetDays || 0,
      appliesToRole: t.appliesToRole || '',
      appliesToDepartment: t.appliesToDepartment || '',
      isActive: t.isActive !== false,
    });
    setEditingId(t.id);
    setShowForm(true);
    setTimeout(() => document.getElementById('crud-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
  };

  const handleCancelForm = () => {
    setShowForm(false);
    setEditingId(null);
    setForm(initialTemplateForm);
  };

  const handleSubmit = async () => {
    if (!form.name || !form.task) {
      toast.error('Name and task are required');
      return;
    }
    setSubmitting(true);
    try {
      const payload = {
        name: form.name,
        task: form.task,
        category: form.category,
        dueOffsetDays: Number(form.dueOffsetDays) || 0,
        appliesToRole: form.appliesToRole || null,
        appliesToDepartment: form.appliesToDepartment || null,
        isActive: form.isActive,
      };
      if (editingId) {
        const res = await fetch(`/api/onboarding/templates/${editingId}`, {
          method: 'PATCH',
          headers: getAuthHeaders(),
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          const d = await res.json();
          throw new Error(d.error || 'Failed');
        }
        toast.success('Template updated');
      } else {
        const res = await fetch('/api/onboarding/templates', {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          const d = await res.json();
          throw new Error(d.error || 'Failed');
        }
        toast.success('Template created');
      }
      handleCancelForm();
      fetchTemplates();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      setDeleting(true);
      const res = await fetch(`/api/onboarding/templates/${id}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.error || 'Failed');
      }
      toast.success('Template deleted');
      setDeleteConfirmId(null);
      fetchTemplates();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete');
    } finally {
      setDeleting(false);
    }
  };

  const handleToggleActive = async (t: OnboardingTaskTemplate) => {
    try {
      const res = await fetch(`/api/onboarding/templates/${t.id}`, {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ isActive: !t.isActive }),
      });
      if (!res.ok) throw new Error('Failed');
      toast.success(`Template ${!t.isActive ? 'activated' : 'deactivated'}`);
      fetchTemplates();
    } catch {
      toast.error('Failed to toggle');
    }
  };

  const filtered = templates.filter((t) => !filterCategory || t.category === filterCategory);

  /* ================================ render ================================ */

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-thb-text-primary flex items-center gap-2">
            <FiLayers className="w-6 h-6 text-emerald-500" />
            Onboarding Templates
          </h1>
          <p className="text-thb-text-secondary mt-1">
            Multi-task onboarding packages (BRD §10.3) and the flat task library
          </p>
        </div>
        <Link
          href="/onboarding"
          className="inline-flex items-center min-h-[44px] px-4 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50 transition-colors"
        >
          Back to Onboarding
        </Link>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Template Packages"
          value={pkgStats.total}
          sub={`${pkgStats.active} active`}
          icon={<FiPackage className="w-5 h-5" />}
          bg="bg-emerald-500/10 text-emerald-600"
          ring="ring-emerald-500/20"
        />
        <StatCard
          label="Package Tasks"
          value={pkgStats.tasks}
          sub="Across all packages"
          icon={<FiList className="w-5 h-5" />}
          bg="bg-teal-500/10 text-teal-600"
          ring="ring-teal-500/20"
        />
        <StatCard
          label="Library Templates"
          value={libStats.total}
          sub={`${libStats.active} active`}
          icon={<FiBookOpen className="w-5 h-5" />}
          bg="bg-[#3A57C4]/10 text-[#3A57C4]"
          ring="ring-[#3A57C4]/20"
        />
        <StatCard
          label="Inactive Library"
          value={libStats.total - libStats.active}
          sub="Not auto-applied"
          icon={<FiAlertTriangle className="w-5 h-5" />}
          bg="bg-amber-500/10 text-amber-600"
          ring="ring-amber-500/20"
        />
      </div>

      {/* Tabs (hand-rolled) */}
      <div className="inline-flex gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
        <button
          type="button"
          onClick={() => setTab('packages')}
          aria-current={tab === 'packages'}
          className={`inline-flex items-center gap-2 min-h-[44px] px-4 rounded-lg text-sm font-medium transition-colors ${
            tab === 'packages' ? 'bg-emerald-500 text-white shadow-sm shadow-emerald-500/25' : 'text-thb-text-secondary hover:bg-slate-50'
          }`}
        >
          <FiPackage className="w-4 h-4" /> Template Packages
        </button>
        <button
          type="button"
          onClick={() => setTab('library')}
          aria-current={tab === 'library'}
          className={`inline-flex items-center gap-2 min-h-[44px] px-4 rounded-lg text-sm font-medium transition-colors ${
            tab === 'library' ? 'bg-emerald-500 text-white shadow-sm shadow-emerald-500/25' : 'text-thb-text-secondary hover:bg-slate-50'
          }`}
        >
          <FiList className="w-4 h-4" /> Task Library
        </button>
      </div>

      {!canManage && (
        <div className="rounded-xl bg-slate-50 border border-slate-200 px-4 py-3 text-xs text-slate-500">
          Read-only view — only HR/Admin roles can manage onboarding templates.
        </div>
      )}

      {/* ==================== TAB A — Template Packages ==================== */}
      {tab === 'packages' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <p className="text-sm text-thb-text-secondary">
              {packagesLoading ? 'Loading packages…' : `${pkgStats.total} package(s) — expand a card to review its task plan`}
            </p>
            {canManage && (
              <button
                onClick={() => openPkgEditor(null)}
                className="inline-flex items-center gap-2 min-h-[44px] px-4 bg-emerald-500 text-white rounded-lg hover:bg-emerald-600 font-medium text-sm shadow-sm shadow-emerald-500/25 transition-colors"
              >
                <FiPlus className="w-4 h-4" /> New Package
              </button>
            )}
          </div>

          {packagesLoading ? (
            <div className="bg-white rounded-xl border border-slate-200 p-10 text-center text-sm text-thb-text-muted">
              Loading template packages…
            </div>
          ) : packages.length === 0 ? (
            <Panel title="No Template Packages" icon={<FiPackage className="w-4 h-4" />} accent="text-emerald-500">
              <div className="py-6 text-center">
                <FiPackage className="w-10 h-10 text-thb-text-muted mx-auto mb-3" />
                <p className="text-thb-text-secondary font-medium">No onboarding template packages yet</p>
                <p className="text-sm text-thb-text-muted mt-1">
                  Default packages are seeded automatically on first load — create your own to match your joining flow.
                </p>
              </div>
            </Panel>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              {packages.map((p) => (
                <div key={p.id} className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-3">
                  {/* name + status */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-base font-bold text-thb-text-primary truncate">{p.name}</h3>
                      {p.createdByName && (
                        <p className="text-xs text-thb-text-muted mt-0.5">Created by {p.createdByName}</p>
                      )}
                    </div>
                    <span
                      className={`flex-shrink-0 text-xs font-semibold px-2.5 py-1 rounded-full ${
                        p.status === 'active' ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' : 'bg-slate-100 text-slate-500 ring-1 ring-slate-200'
                      }`}
                    >
                      {p.status === 'active' ? 'Active' : 'Inactive'}
                    </span>
                  </div>

                  {/* description */}
                  {p.description && <p className="text-sm text-thb-text-secondary">{p.description}</p>}

                  {/* meta chips */}
                  <div className="flex flex-wrap gap-1.5">
                    <span className="text-xs font-medium px-2 py-1 rounded bg-teal-50 text-teal-700">
                      Target: {p.targetDays} days
                    </span>
                    <span className="text-xs font-medium px-2 py-1 rounded bg-emerald-50 text-emerald-700">
                      {p.tasks?.length || 0} tasks
                    </span>
                    {p.department && <span className="text-xs font-medium px-2 py-1 rounded bg-slate-100 text-slate-600">Dept: {p.department}</span>}
                    {p.designation && <span className="text-xs font-medium px-2 py-1 rounded bg-slate-100 text-slate-600">Designation: {p.designation}</span>}
                    {p.employmentType && <span className="text-xs font-medium px-2 py-1 rounded bg-slate-100 text-slate-600">{p.employmentType}</span>}
                    {p.workMode && <span className="text-xs font-medium px-2 py-1 rounded bg-slate-100 text-slate-600">{p.workMode}</span>}
                  </div>

                  {/* required policies / trainings / follow-ups */}
                  {(p.requiredPolicies?.length || p.requiredTrainings?.length || p.followUpSchedule?.length) ? (
                    <div className="space-y-1.5">
                      {p.requiredPolicies?.length ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] font-semibold text-thb-text-muted uppercase tracking-wide">Policies:</span>
                          {p.requiredPolicies.map((pol) => (
                            <span key={`${pol.title}-${pol.version}`} className="text-xs font-medium px-2 py-0.5 rounded bg-violet-50 text-violet-700">
                              {pol.title}{pol.version ? ` ${pol.version}` : ''}
                            </span>
                          ))}
                        </div>
                      ) : null}
                      {p.requiredTrainings?.length ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] font-semibold text-thb-text-muted uppercase tracking-wide">Trainings:</span>
                          {p.requiredTrainings.map((tr) => (
                            <span key={tr.title} className="text-xs font-medium px-2 py-0.5 rounded bg-amber-50 text-amber-700">
                              {tr.title}
                            </span>
                          ))}
                        </div>
                      ) : null}
                      {p.followUpSchedule?.length ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] font-semibold text-thb-text-muted uppercase tracking-wide">Follow-ups:</span>
                          {p.followUpSchedule.map((d) => (
                            <span key={d} className="text-xs font-medium px-2 py-0.5 rounded bg-cyan-50 text-cyan-700">
                              Day {d}
                            </span>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {/* expandable task table */}
                  <div>
                    <button
                      type="button"
                      onClick={() => setExpanded((prev) => ({ ...prev, [p.id]: !prev[p.id] }))}
                      aria-expanded={!!expanded[p.id]}
                      className="inline-flex items-center gap-1.5 min-h-[44px] text-sm font-medium text-emerald-600 hover:text-emerald-700 transition-colors"
                    >
                      {expanded[p.id] ? <FiChevronUp className="w-4 h-4" /> : <FiChevronDown className="w-4 h-4" />}
                      {expanded[p.id] ? 'Hide tasks' : `Tasks (${p.tasks?.length || 0})`}
                    </button>

                    {expanded[p.id] && (
                      <div className="mt-1 rounded-lg border border-slate-100 overflow-hidden">
                        <div className="max-h-96 overflow-y-auto">
                          <table className="w-full text-sm">
                            <thead className="sticky top-0">
                              <tr className="border-b border-thb-border bg-slate-50">
                                <th className="text-left px-3 py-2 text-[11px] font-semibold text-thb-text-secondary uppercase tracking-wider">Task</th>
                                <th className="text-left px-3 py-2 text-[11px] font-semibold text-thb-text-secondary uppercase tracking-wider">Category</th>
                                <th className="text-left px-3 py-2 text-[11px] font-semibold text-thb-text-secondary uppercase tracking-wider">Owner</th>
                                <th className="text-left px-3 py-2 text-[11px] font-semibold text-thb-text-secondary uppercase tracking-wider">Due</th>
                                <th className="text-left px-3 py-2 text-[11px] font-semibold text-thb-text-secondary uppercase tracking-wider">Priority</th>
                                <th className="text-left px-3 py-2 text-[11px] font-semibold text-thb-text-secondary uppercase tracking-wider">Mandatory</th>
                              </tr>
                            </thead>
                            <tbody>
                              {(p.tasks || []).length === 0 ? (
                                <tr><td colSpan={6} className="px-3 py-4 text-center text-xs text-thb-text-muted">No tasks in this package</td></tr>
                              ) : (
                                (p.tasks || []).map((t) => {
                                  const due = getDueChip(t.dueOffsetDays);
                                  return (
                                    <tr key={t.id} className="border-b border-slate-50 last:border-0">
                                      <td className="px-3 py-2 text-thb-text-primary">
                                        <p className="font-medium">{t.task}</p>
                                        {t.description && <p className="text-xs text-thb-text-muted mt-0.5 line-clamp-2">{t.description}</p>}
                                      </td>
                                      <td className="px-3 py-2"><span className={`text-xs font-medium px-2 py-0.5 rounded whitespace-nowrap ${getCategoryBadge(t.category)}`}>{t.category}</span></td>
                                      <td className="px-3 py-2"><span className={`text-xs font-medium px-2 py-0.5 rounded whitespace-nowrap ${getOwnerBadge(t.ownerRole)}`}>{t.ownerRole || 'employee'}</span></td>
                                      <td className="px-3 py-2"><span className={`text-xs font-medium px-2 py-0.5 rounded whitespace-nowrap ${due.cls}`}>{due.label}</span></td>
                                      <td className="px-3 py-2"><span className={`text-xs font-medium px-2 py-0.5 rounded whitespace-nowrap ${getPriorityBadge(t.priority)}`}>{t.priority || 'medium'}</span></td>
                                      <td className="px-3 py-2">
                                        {t.mandatory !== false ? (
                                          <span className="text-xs font-semibold px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 whitespace-nowrap">Mandatory</span>
                                        ) : (
                                          <span className="text-xs font-medium px-2 py-0.5 rounded bg-slate-100 text-slate-500 whitespace-nowrap">Optional</span>
                                        )}
                                      </td>
                                    </tr>
                                  );
                                })
                              )}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* actions */}
                  {canManage && (
                    <div className="flex flex-wrap gap-2 pt-1 border-t border-slate-100">
                      <button
                        onClick={() => openApplyDialog(p)}
                        className="inline-flex items-center gap-1.5 min-h-[44px] px-4 rounded-lg border border-teal-200 text-teal-700 text-xs font-semibold hover:bg-teal-50 transition-colors"
                      >
                        <FiUsers className="w-3.5 h-3.5" /> Apply to Employees
                      </button>
                      <button
                        onClick={() => openPkgEditor(p)}
                        className="inline-flex items-center gap-1.5 min-h-[44px] px-4 rounded-lg border border-thb-border text-thb-text-secondary text-xs font-semibold hover:bg-slate-50 transition-colors"
                      >
                        <FiEdit2 className="w-3.5 h-3.5" /> Edit
                      </button>
                      <button
                        onClick={() => togglePkgStatus(p)}
                        className={`inline-flex items-center gap-1.5 min-h-[44px] px-4 rounded-lg text-xs font-semibold transition-colors ${
                          p.status === 'active'
                            ? 'border border-slate-200 text-slate-500 hover:bg-slate-50'
                            : 'border border-emerald-200 text-emerald-600 hover:bg-emerald-50'
                        }`}
                      >
                        {p.status === 'active' ? 'Deactivate' : 'Activate'}
                      </button>
                      <button
                        onClick={() => setDeletePkg(p)}
                        className="inline-flex items-center gap-1.5 min-h-[44px] px-4 rounded-lg border border-red-200 text-red-600 text-xs font-semibold hover:bg-red-50 transition-colors"
                      >
                        <FiTrash2 className="w-3.5 h-3.5" /> Delete
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB B — Task Library ==================== */}
      {tab === 'library' && (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-thb-text-primary flex items-center gap-2">
                <FiBookOpen className="w-5 h-5 text-teal-500" />
                Onboarding Task Templates
              </h2>
              <p className="text-sm text-thb-text-secondary mt-1">
                Reusable task templates auto-applied when a preboarding candidate joins
              </p>
            </div>
            {canManage && (
              <button
                onClick={handleAddNew}
                className="inline-flex items-center gap-2 min-h-[44px] px-4 bg-emerald-500 text-white rounded-lg hover:bg-emerald-600 font-medium text-sm shadow-sm shadow-emerald-500/25 transition-colors"
              >
                <FiPlus className="w-4 h-4" /> New Template
              </button>
            )}
          </div>

          {/* Filter */}
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-thb-text-secondary">Filter:</span>
            <select
              value={filterCategory}
              onChange={(e) => setFilterCategory(e.target.value)}
              className="min-h-[44px] px-3 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-400"
            >
              <option value="">All Categories</option>
              {CATEGORY_OPTIONS.map((c) => (
                <option key={c.value} value={c.value}>{c.label}</option>
              ))}
            </select>
          </div>

          {/* Form */}
          {showForm && (
            <Panel
              title={editingId ? 'Edit Template' : 'Create New Template'}
              icon={<FiList className="w-4 h-4" />}
              accent="text-emerald-500"
              action={
                <button onClick={handleCancelForm} aria-label="Close form" className="h-11 w-11 flex items-center justify-center rounded-lg text-thb-text-muted hover:text-thb-text-primary hover:bg-slate-100 transition-colors">
                  <FiX className="w-5 h-5" />
                </button>
              }
            >
              <div id="crud-form" className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-thb-text-secondary mb-1">Template Name <span className="text-red-500 font-bold">*</span></label>
                    <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputCls} placeholder="e.g., IT Setup Day 1" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-thb-text-secondary mb-1">Task <span className="text-red-500 font-bold">*</span></label>
                    <input required value={form.task} onChange={(e) => setForm({ ...form, task: e.target.value })} className={inputCls} placeholder="e.g., Provision laptop and email account" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-thb-text-secondary mb-1">Category</label>
                    <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className={inputCls}>
                      {CATEGORY_OPTIONS.map((c) => (
                        <option key={c.value} value={c.value}>{c.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-thb-text-secondary mb-1">Due Offset (days from joining)</label>
                    <input type="number" value={form.dueOffsetDays} onChange={(e) => setForm({ ...form, dueOffsetDays: parseInt(e.target.value) || 0 })} className={inputCls} placeholder="0 (Day 1), 7 (Week 1), -1 (Day before)" />
                    <p className="text-[10px] text-thb-text-muted mt-1">Negative = before joining; 0 = Day 1.</p>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-thb-text-secondary mb-1">Applies to Role (optional)</label>
                    <input value={form.appliesToRole} onChange={(e) => setForm({ ...form, appliesToRole: e.target.value })} className={inputCls} placeholder="e.g., engineer, manager" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-thb-text-secondary mb-1">Applies to Department ID (optional)</label>
                    <input value={form.appliesToDepartment} onChange={(e) => setForm({ ...form, appliesToDepartment: e.target.value })} className={inputCls} placeholder="dept-xxx" />
                  </div>
                </div>
                <label className="flex items-center gap-2 text-sm text-thb-text-secondary">
                  <input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} className="rounded border-thb-border" />
                  Active (auto-applies when a preboarding candidate joins)
                </label>
                <div className="flex items-center justify-end gap-3 pt-4 border-t border-thb-border">
                  <button onClick={handleCancelForm} className="min-h-[44px] px-4 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50 transition-colors">Cancel</button>
                  <button onClick={handleSubmit} disabled={submitting} className="min-h-[44px] px-6 rounded-lg bg-emerald-500 text-white text-sm font-medium hover:bg-emerald-600 disabled:opacity-50 shadow-sm shadow-emerald-500/25 transition-colors">{submitting ? 'Saving…' : editingId ? 'Update' : 'Create'}</button>
                </div>
              </div>
            </Panel>
          )}

          {/* Templates Table */}
          <Panel title="Task Library" icon={<FiList className="w-4 h-4" />} accent="text-teal-500">
            <div className="overflow-x-auto -mx-2 -mt-1">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-thb-border bg-slate-50/50">
                    <th className="text-left px-4 py-3 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">Name</th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">Task</th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">Category</th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">Due</th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">Active</th>
                    {canManage && <th className="text-right px-4 py-3 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr><td colSpan={canManage ? 6 : 5} className="px-4 py-8 text-center text-thb-text-muted">Loading…</td></tr>
                  ) : filtered.length === 0 ? (
                    <tr>
                      <td colSpan={canManage ? 6 : 5} className="px-4 py-12 text-center">
                        <FiList className="w-10 h-10 text-thb-text-muted mx-auto mb-3" />
                        <p className="text-thb-text-secondary font-medium">No onboarding templates yet</p>
                        <p className="text-sm text-thb-text-muted mt-1">Templates auto-apply as onboarding tasks when a preboarding candidate joins.</p>
                      </td>
                    </tr>
                  ) : (
                    filtered.map((t) => (
                      <tr key={t.id} className="border-b border-thb-border/50 hover:bg-slate-50/50 transition-colors">
                        {deleteConfirmId === t.id ? (
                          <td colSpan={canManage ? 6 : 5} className="px-4 py-3 bg-red-50">
                            <div className="flex items-center justify-between">
                              <span className="text-sm text-red-700 font-medium">Delete “{t.name}”?</span>
                              <div className="flex items-center gap-2">
                                <button onClick={() => handleDelete(t.id)} disabled={deleting} className="min-h-[44px] px-3 bg-red-500 text-white text-xs font-medium rounded-lg hover:bg-red-600 disabled:opacity-50 transition-colors">{deleting ? 'Deleting…' : 'Confirm'}</button>
                                <button onClick={() => setDeleteConfirmId(null)} className="min-h-[44px] px-3 border border-thb-border text-xs font-medium rounded-lg hover:bg-slate-50 transition-colors">Cancel</button>
                              </div>
                            </div>
                          </td>
                        ) : (
                          <>
                            <td className="px-4 py-3 text-sm font-medium text-thb-text-primary">{t.name}</td>
                            <td className="px-4 py-3 text-sm text-thb-text-secondary max-w-[300px] truncate">{t.task}</td>
                            <td className="px-4 py-3"><span className={`text-xs font-medium px-2 py-1 rounded ${getCategoryBadge(t.category)}`}>{t.category}</span></td>
                            <td className="px-4 py-3 text-sm text-thb-text-secondary">
                              {t.dueOffsetDays === 0 ? 'Day 1' : t.dueOffsetDays > 0 ? `+${t.dueOffsetDays}d` : `${t.dueOffsetDays}d`}
                            </td>
                            <td className="px-4 py-3">
                              <span className={`text-xs font-medium px-2 py-1 rounded ${t.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
                                {t.isActive ? 'Active' : 'Inactive'}
                              </span>
                            </td>
                            {canManage && (
                              <td className="px-4 py-3">
                                <div className="flex items-center justify-end gap-1">
                                  <button onClick={() => handleEdit(t)} className="h-11 w-11 flex items-center justify-center rounded-lg text-thb-text-muted hover:text-green-500 hover:bg-green-50 transition-colors" title="Edit" aria-label={`Edit ${t.name}`}><FiEdit2 className="w-4 h-4" /></button>
                                  <button onClick={() => handleToggleActive(t)} className="h-11 w-11 flex items-center justify-center rounded-lg text-thb-text-muted hover:text-emerald-500 hover:bg-emerald-50 transition-colors" title={t.isActive ? 'Deactivate' : 'Activate'} aria-label={`${t.isActive ? 'Deactivate' : 'Activate'} ${t.name}`}>
                                    <span className={`text-xs font-semibold ${t.isActive ? 'text-emerald-600' : 'text-slate-400'}`}>{t.isActive ? 'ON' : 'OFF'}</span>
                                  </button>
                                  <button onClick={() => setDeleteConfirmId(t.id)} className="h-11 w-11 flex items-center justify-center rounded-lg text-thb-text-muted hover:text-red-500 hover:bg-red-50 transition-colors" title="Delete" aria-label={`Delete ${t.name}`}><FiTrash2 className="w-4 h-4" /></button>
                                </div>
                              </td>
                            )}
                          </>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>
      )}

      {/* ==================== Dialog: Apply to Employees ==================== */}
      {applyPkg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label={`Apply ${applyPkg.name} to employees`}>
          <div className="flex flex-col max-h-[90vh] w-full max-w-lg bg-white rounded-xl shadow-2xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <div className="min-w-0">
                <h3 className="text-base font-bold text-thb-text-primary truncate">Apply “{applyPkg.name}”</h3>
                <p className="text-xs text-thb-text-muted mt-0.5">Select employees to assign this onboarding package</p>
              </div>
              <button onClick={() => setApplyPkg(null)} aria-label="Close dialog" className="h-11 w-11 flex items-center justify-center rounded-lg text-thb-text-muted hover:text-thb-text-primary hover:bg-slate-100 transition-colors">
                <FiX className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-3 overflow-y-auto">
              <input
                value={empSearch}
                onChange={(e) => setEmpSearch(e.target.value)}
                placeholder="Search name, employee ID or department…"
                className={inputCls}
                aria-label="Search employees"
              />
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-2 text-sm text-thb-text-secondary min-h-[44px]">
                  <input
                    type="checkbox"
                    className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    checked={filteredEmployees.length > 0 && filteredEmployees.every((e) => selectedIds.has(e.id))}
                    onChange={(e) => {
                      if (e.target.checked) setSelectedIds(new Set(filteredEmployees.map((x) => x.id)));
                      else setSelectedIds(new Set());
                    }}
                  />
                  Select all{empSearch ? ` (${filteredEmployees.length} shown)` : ''}
                </label>
                <span className="text-xs font-medium text-emerald-600">{selectedIds.size} selected</span>
              </div>

              <div className="max-h-96 overflow-y-auto rounded-lg border border-slate-100 divide-y divide-slate-50">
                {empLoading ? (
                  <p className="px-3 py-8 text-center text-sm text-thb-text-muted">Loading employees…</p>
                ) : filteredEmployees.length === 0 ? (
                  <p className="px-3 py-8 text-center text-sm text-thb-text-muted">No employees match your search</p>
                ) : (
                  filteredEmployees.map((e) => (
                    <label key={e.id} className="flex items-center gap-3 px-3 py-2.5 hover:bg-slate-50 cursor-pointer min-h-[44px]">
                      <input
                        type="checkbox"
                        className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                        checked={selectedIds.has(e.id)}
                        onChange={() => toggleEmployee(e.id)}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-thb-text-primary truncate">{e.name}</p>
                        <p className="text-xs text-thb-text-muted">{e.employeeId}{e.department ? ` • ${e.department}` : ''}</p>
                      </div>
                    </label>
                  ))
                )}
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 px-5 py-4 border-t border-slate-100">
              <button onClick={() => setApplyPkg(null)} className="min-h-[44px] px-4 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50 transition-colors">Cancel</button>
              <button
                onClick={submitApply}
                disabled={applying || selectedIds.size === 0}
                className="inline-flex items-center gap-2 min-h-[44px] px-5 rounded-lg bg-emerald-500 text-white text-sm font-medium hover:bg-emerald-600 disabled:opacity-50 shadow-sm shadow-emerald-500/25 transition-colors"
              >
                <FiUsers className="w-4 h-4" /> {applying ? 'Applying…' : `Apply to ${selectedIds.size} employee(s)`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== Dialog: Package editor (create/edit) ==================== */}
      {showPkgEditor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label={editingPkgId ? 'Edit template package' : 'New template package'}>
          <div className="flex flex-col max-h-[90vh] w-full max-w-3xl bg-white rounded-xl shadow-2xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <h3 className="text-base font-bold text-thb-text-primary">{editingPkgId ? 'Edit Template Package' : 'New Template Package'}</h3>
              <button onClick={closePkgEditor} aria-label="Close editor" className="h-11 w-11 flex items-center justify-center rounded-lg text-thb-text-muted hover:text-thb-text-primary hover:bg-slate-100 transition-colors">
                <FiX className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-5 overflow-y-auto">
              {/* package fields */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-3">
                  <label className="block text-xs font-medium text-thb-text-secondary mb-1">Package Name <span className="text-red-500 font-bold">*</span></label>
                  <input value={pkgForm.name} onChange={(e) => setPkgForm({ ...pkgForm, name: e.target.value })} className={inputCls} placeholder="e.g., Developer Onboarding" />
                </div>
                <div className="sm:col-span-3">
                  <label className="block text-xs font-medium text-thb-text-secondary mb-1">Description</label>
                  <input value={pkgForm.description} onChange={(e) => setPkgForm({ ...pkgForm, description: e.target.value })} className={inputCls} placeholder="Short summary of when to use this package" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-thb-text-secondary mb-1">Target Days</label>
                  <input type="number" min="1" value={pkgForm.targetDays} onChange={(e) => setPkgForm({ ...pkgForm, targetDays: parseInt(e.target.value) || 14 })} className={inputCls} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-thb-text-secondary mb-1">Department (filter)</label>
                  <input value={pkgForm.department} onChange={(e) => setPkgForm({ ...pkgForm, department: e.target.value })} className={inputCls} placeholder="e.g., Engineering" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-thb-text-secondary mb-1">Designation (filter)</label>
                  <input value={pkgForm.designation} onChange={(e) => setPkgForm({ ...pkgForm, designation: e.target.value })} className={inputCls} placeholder="e.g., Senior Engineer" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-thb-text-secondary mb-1">Employment Type</label>
                  <input value={pkgForm.employmentType} onChange={(e) => setPkgForm({ ...pkgForm, employmentType: e.target.value })} className={inputCls} placeholder="e.g., Full-time" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-thb-text-secondary mb-1">Work Mode</label>
                  <input value={pkgForm.workMode} onChange={(e) => setPkgForm({ ...pkgForm, workMode: e.target.value })} className={inputCls} placeholder="e.g., Hybrid" />
                </div>
              </div>

              {/* task rows editor */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-semibold text-thb-text-primary">Tasks ({taskRows.filter((t) => t.task.trim()).length})</h4>
                  <p className="text-[11px] text-thb-text-muted">Negative due offset = pre-joining task</p>
                </div>

                {taskRows.map((t, i) => (
                  <div key={i} className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-2">
                    <div className="flex items-start gap-2">
                      <input
                        value={t.task}
                        onChange={(e) => updateTaskRow(i, { task: e.target.value })}
                        className={inputCls + ' flex-1'}
                        placeholder={`Task ${i + 1} — e.g., Provision laptop & email account`}
                        aria-label={`Task ${i + 1} name`}
                      />
                      <button
                        onClick={() => setTaskRows((prev) => prev.filter((_, idx) => idx !== i))}
                        className="h-11 w-11 flex-shrink-0 flex items-center justify-center rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-50 transition-colors"
                        title="Remove task"
                        aria-label={`Remove task ${i + 1}`}
                      >
                        <FiTrash2 className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
                      <select value={t.category} onChange={(e) => updateTaskRow(i, { category: e.target.value })} className={inputCls} aria-label="Task category">
                        {CATEGORY_OPTIONS.map((c) => (
                          <option key={c.value} value={c.value}>{c.label}</option>
                        ))}
                      </select>
                      <select value={t.ownerRole} onChange={(e) => updateTaskRow(i, { ownerRole: e.target.value })} className={inputCls} aria-label="Task owner role">
                        {OWNER_ROLE_OPTIONS.map((r) => (
                          <option key={r} value={r}>{r}</option>
                        ))}
                      </select>
                      <input
                        type="number"
                        value={t.dueOffsetDays}
                        onChange={(e) => updateTaskRow(i, { dueOffsetDays: parseInt(e.target.value) || 0 })}
                        className={inputCls}
                        placeholder="Due day"
                        aria-label="Due offset days"
                      />
                      <select value={t.priority} onChange={(e) => updateTaskRow(i, { priority: e.target.value })} className={inputCls} aria-label="Task priority">
                        {PRIORITY_OPTIONS.map((pr) => (
                          <option key={pr} value={pr}>{pr}</option>
                        ))}
                      </select>
                      <label className="flex items-center gap-1.5 text-xs text-thb-text-secondary px-2 min-h-[44px]">
                        <input
                          type="checkbox"
                          checked={t.mandatory}
                          onChange={(e) => updateTaskRow(i, { mandatory: e.target.checked })}
                          className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                        />
                        Mandatory
                      </label>
                    </div>
                    <input
                      value={t.description}
                      onChange={(e) => updateTaskRow(i, { description: e.target.value })}
                      className={inputCls}
                      placeholder="Description / notes (optional)"
                      aria-label={`Task ${i + 1} description`}
                    />
                  </div>
                ))}

                <button
                  type="button"
                  onClick={() => setTaskRows((prev) => [...prev, emptyTaskRow()])}
                  className="w-full inline-flex items-center justify-center gap-2 min-h-[44px] rounded-lg border border-dashed border-emerald-300 text-sm font-medium text-emerald-600 hover:bg-emerald-50 transition-colors"
                >
                  <FiPlus className="w-4 h-4" /> Add task
                </button>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 px-5 py-4 border-t border-slate-100">
              <button onClick={closePkgEditor} className="min-h-[44px] px-4 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50 transition-colors">Cancel</button>
              <button
                onClick={submitPackage}
                disabled={pkgSaving}
                className="min-h-[44px] px-6 rounded-lg bg-emerald-500 text-white text-sm font-medium hover:bg-emerald-600 disabled:opacity-50 shadow-sm shadow-emerald-500/25 transition-colors"
              >
                {pkgSaving ? 'Saving…' : editingPkgId ? 'Update Package' : 'Create Package'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== Dialog: Delete package confirm ==================== */}
      {deletePkg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label="Confirm delete package">
          <div className="w-full max-w-md bg-white rounded-xl shadow-2xl p-6">
            <div className="flex items-start gap-3">
              <div className="h-11 w-11 flex-shrink-0 rounded-full bg-red-50 text-red-500 flex items-center justify-center">
                <FiAlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-thb-text-primary">Delete template package?</h3>
                <p className="text-sm text-thb-text-secondary mt-1">
                  “{deletePkg.name}” and its {deletePkg.tasks?.length || 0} task(s) will be permanently removed. Already-assigned employee tasks are not affected.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-3 mt-6">
              <button onClick={() => setDeletePkg(null)} className="min-h-[44px] px-4 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50 transition-colors">Cancel</button>
              <button onClick={deletePackage} disabled={pkgDeleting} className="min-h-[44px] px-5 rounded-lg bg-red-500 text-white text-sm font-medium hover:bg-red-600 disabled:opacity-50 transition-colors">
                {pkgDeleting ? 'Deleting…' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
