'use client';

import { useEffect, useState, useCallback, useMemo, Fragment, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  FiPlus, FiX, FiCheck, FiXCircle, FiAlertCircle, FiEdit2, FiTrash2,
  FiArrowLeft, FiRotateCcw, FiClock, FiSearch, FiBriefcase, FiCalendar,
  FiFileText, FiUsers, FiUser, FiDollarSign, FiLayers, FiExternalLink, FiCheckCircle, FiHome, FiVolume2, FiClipboard, FiAlertTriangle, FiUpload,
} from 'react-icons/fi';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/store/authStore';
import { useCompanyContextStore } from '@/store/companyContextStore';

function getAuthHeaders() {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

interface Requisition {
  id: string; requisitionId: string; positionType: string; numberOfOpenings: number; employmentType: string; priority: string; approvalStatus: string; status: string; skillsRequired: string | null; experienceRequired: string | null; qualification: string | null; salaryBudget: string | null; expectedJoiningDate: string | null; interviewPlan?: string | null; companyId?: string; hiringManagerId?: string; positionTitle?: string;
  grade?: string | null;
  rejectionReason?: string | null;
  // Req-4: the actual requesting user's name (resolved server-side from
  // hiringManagerId) and the job posting created from this requisition.
  managerName?: string | null;
  jobPostingId?: string | null;
  department?: { id?: string; name: string } | null; designation?: { id?: string; title: string } | null;
  branch?: { id: string; name: string; city?: string | null } | null;
  shift?: { id: string; name: string; startTime: string; endTime: string } | null;
}

interface ApprovalHistoryEntry {
  id: string; action: string; module: string; details: string; createdAt: string;
  // Req-1 enriched fields (resolved server-side): stable event label, actor
  // display name and the reason/note where one was recorded.
  label?: string;
  actorName?: string;
  note?: string;
  user?: { name?: string; email?: string } | null;
}

const HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin'];
const FINANCE_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'finance_admin'];

const initialForm = {
  departmentId: '', designationId: '', positionTitle: '', positionType: 'new', numberOfOpenings: 1, employmentType: 'full-time', skillsRequired: '', experienceRequired: '', qualification: '', salaryBudget: '', priority: 'medium', expectedJoiningDate: '', reason: '',
  // 2026-11 requisition redesign — company-module sourced fields
  branchId: '', grade: '', shiftId: '',
  interviewPlan: JSON.stringify([{ sequence: 1, name: 'Technical Round 1', type: 'technical' }, { sequence: 2, name: 'HR Round', type: 'hr' }], null, 2),
};

type InterviewPlanRow = { name: string; type: 'technical' | 'hr' | 'ai' | 'client' };
function parseInterviewPlan(value: string): InterviewPlanRow[] {
  try {
    const rows = JSON.parse(value || '[]');
    return Array.isArray(rows) ? rows.map((r: any) => ({ name: String(r.name || ''), type: r.type === 'offline_panel' ? 'client' : ['technical', 'hr', 'ai', 'client'].includes(r.type) ? r.type : 'technical' })) : [];
  } catch { return []; }
}
function serializeInterviewPlan(rows: InterviewPlanRow[]) { return JSON.stringify(rows.map((row, i) => ({ sequence: i + 1, ...row }))); }

// Mock-screen status labels: the pill vocabulary matches the design —
// Draft (slate), Pending Approval (amber), In Finance Review (blue),
// Approved (green), Needs My Action (green, for returned items), Rejected (red).
function getApprovalLabel(status: string): string {
  const map: Record<string, string> = {
    draft: 'Draft',
    pending: 'Pending Approval',
    hr_approved: 'In Finance Review',
    budget_approved: 'Approved',
    rejected: 'Rejected',
    returned: 'Needs My Action',
  };
  if (map[status]) return map[status];
  // Dynamic chains (Workflow Configuration): intermediate tier statuses
  // (tier_2_approved … tier_9_approved) render with their tier number.
  const m = /^tier_(\d+)_approved$/.exec(status);
  if (m) return `Tier ${m[1]} approved`;
  return status;
}

function getApprovalBadge(status: string) {
  const map: Record<string, string> = {
    draft: 'inline-flex items-center rounded-md bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600',
    pending: 'inline-flex items-center rounded-md bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-700',
    hr_approved: 'inline-flex items-center rounded-md bg-blue-100 px-2.5 py-1 text-xs font-semibold text-blue-700',
    budget_approved: 'inline-flex items-center rounded-md bg-green-100 px-2.5 py-1 text-xs font-semibold text-green-700',
    rejected: 'inline-flex items-center rounded-md bg-red-100 px-2.5 py-1 text-xs font-semibold text-red-700',
    returned: 'inline-flex items-center rounded-md bg-green-100 px-2.5 py-1 text-xs font-semibold text-green-700',
  };
  const tierM = /^tier_(\d+)_approved$/.exec(status);
  if (tierM) return 'inline-flex items-center rounded-md bg-blue-100 px-2.5 py-1 text-xs font-semibold text-blue-700';
  return map[status] || 'inline-flex items-center rounded-md bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600';
}

// Req-2: a requisition is "Ready for Job Creation" only when it completed its
// whole approval chain (budget_approved) and no job posting exists yet — the
// label always reflects the REAL workflow state, never a guess.
function isReadyForJobCreation(r: Pick<Requisition, 'approvalStatus' | 'status' | 'jobPostingId'>): boolean {
  return r.approvalStatus === 'budget_approved' && r.status === 'approved' && !r.jobPostingId;
}
const READY_BADGE_CLS = 'inline-flex items-center gap-1 rounded-md bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-800 ring-1 ring-inset ring-emerald-200 whitespace-nowrap';

// Req-1: icon per history event type (pure presentation — the EVENTS
// themselves come from the audit trail, never from this map).
function historyEventIcon(action: string): { icon: React.ReactNode; cls: string } {
  if (action === 'REQUISITION_APPROVED' || action === 'REQUISITION_TIER_APPROVED') return { icon: <FiCheckCircle className="h-3.5 w-3.5" />, cls: 'bg-green-100 text-green-700' };
  if (action === 'REQUISITION_REJECTED') return { icon: <FiXCircle className="h-3.5 w-3.5" />, cls: 'bg-red-100 text-red-700' };
  if (action === 'REQUISITION_RETURNED') return { icon: <FiRotateCcw className="h-3.5 w-3.5" />, cls: 'bg-amber-100 text-amber-700' };
  if (action === 'REQUISITION_RESUBMITTED' || action === 'REQUISITION_SUBMITTED') return { icon: <FiUpload className="h-3.5 w-3.5" />, cls: 'bg-blue-100 text-blue-700' };
  if (action === 'REQUISITION_JOB_POSTING_CREATED') return { icon: <FiBriefcase className="h-3.5 w-3.5" />, cls: 'bg-emerald-100 text-emerald-700' };
  if (action === 'REQUISITION_EDITED' || action === 'UPDATE_REQUISITION') return { icon: <FiEdit2 className="h-3.5 w-3.5" />, cls: 'bg-slate-100 text-slate-600' };
  if (action === 'DELETE_REQUISITION') return { icon: <FiTrash2 className="h-3.5 w-3.5" />, cls: 'bg-red-100 text-red-700' };
  if (action === 'CREATE_REQUISITION_DRAFT') return { icon: <FiFileText className="h-3.5 w-3.5" />, cls: 'bg-slate-100 text-slate-600' };
  return { icon: <FiClock className="h-3.5 w-3.5" />, cls: 'bg-slate-100 text-slate-600' };
}

function getPriorityBadge(priority: string) {  const map: Record<string, string> = {
    low: 'inline-flex items-center rounded-md bg-green-100 px-2.5 py-1 text-xs font-semibold text-green-700',
    medium: 'inline-flex items-center rounded-md bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-700',
    high: 'inline-flex items-center rounded-md bg-red-100 px-2.5 py-1 text-xs font-semibold text-red-700',
    critical: 'inline-flex items-center rounded-md bg-red-100 px-2.5 py-1 text-xs font-semibold text-red-700',
  };
  return map[priority] || 'inline-flex items-center rounded-md bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600';
}

function getStatusBadge(status: string) {
  const map: Record<string, string> = {
    draft: 'inline-flex items-center rounded-md bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600',
    open: 'inline-flex items-center rounded-md bg-blue-100 px-2.5 py-1 text-xs font-semibold text-blue-700',
    approved: 'inline-flex items-center rounded-md bg-green-100 px-2.5 py-1 text-xs font-semibold text-green-700',
    cancelled: 'inline-flex items-center rounded-md bg-red-100 px-2.5 py-1 text-xs font-semibold text-red-700',
    closed: 'inline-flex items-center rounded-md bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600',
  };
  return map[status] || 'inline-flex items-center rounded-md bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600';
}

// Detail mini-stat tile per the mock: white card, hairline border, small
// colored icon on top, gray label, bold value.
function StatTile({ label, value, icon }: { label: string; value: string; icon: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-lg border border-thb-border bg-white px-3 py-2">
      <span className="flex h-4 items-center">{icon}</span>
      <p className="mt-0.5 text-xs text-slate-500">{label}</p>
      <p className="mt-px break-words text-sm font-bold text-slate-900" title={value}>{value}</p>
    </div>
  );
}

function DetailField({ label, value, capitalize = false }: { label: string; value: string; capitalize?: boolean }) {
  return <div className="min-w-0 rounded-lg border border-thb-border bg-white px-3 py-2"><p className="text-xs text-slate-500">{label}</p><p className={`mt-px break-words text-sm font-semibold text-thb-text-primary ${capitalize ? 'capitalize' : ''}`}>{value}</p></div>;
}

// Vertical approval timeline: pick the most relevant history entry for a
// step (by keyword match) and fall back to stage-aware copy that mirrors
// the mock's wording.
function findHistory(history: ApprovalHistoryEntry[], keywords: string[]): ApprovalHistoryEntry | undefined {
  return history.find((h) => keywords.some((k) => `${h.action} ${h.module} ${h.details}`.toLowerCase().includes(k)));
}
function stepDescription(index: number, stageIndex: number, history: ApprovalHistoryEntry[]): string {
  const keywordSets = [
    ['submit', 'create', 'requested', 'submitted'],
    ['hr', 'hr_approve', 'hr_reject'],
    ['finance', 'budget'],
    ['posting', 'job'],
  ];
  const entry = findHistory(history, keywordSets[index] || []);
  if (entry) {
    const when = new Date(entry.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
    return `${entry.details} · ${when}`;
  }
  if (index === 0) return 'Requisition submitted by hiring manager';
  if (index === 1) return stageIndex >= 1 ? 'Approved by HR Team' : 'Waiting for HR review';
  if (index === 2) return stageIndex >= 2 ? 'Approved by Finance' : stageIndex === 2 ? 'Pending approval from Finance' : 'Waiting for Finance approval';
  return stageIndex >= 3 ? 'Job posting published' : 'Will start after all approvals are completed';
}


// --- Merged from mock form screen: input/badge helpers + salary range split ---
function parseSalaryRange(value: string | null | undefined): [string, string] {
  const raw = String(value || '').trim();
  if (!raw) return ['', ''];
  const idx = raw.indexOf('-');
  if (idx === -1) return [raw, ''];
  return [raw.slice(0, idx).trim(), raw.slice(idx + 1).trim()];
}
function composeSalaryRange(min: string, max: string): string {
  const a = min.trim(), b = max.trim();
  if (a && b) return `${a}-${b}`;
  return a || b;
}
const INPUT_CLS = 'w-full rounded-lg border border-thb-border bg-white px-3 py-2 text-sm text-thb-text-primary outline-none transition placeholder:text-thb-text-muted focus:outline-none focus:ring-2 focus:ring-green-500/20 focus:border-green-400 disabled:bg-slate-50 disabled:text-thb-text-muted disabled:cursor-not-allowed';
const BADGE = 'inline-flex h-6 items-center rounded-md px-2 text-xs font-semibold';

export default function RequisitionsPage() {
  // Sidebar-driven navigation (2026-11: the module's inner left rail was
  // removed — the global sidebar's "Requisition Form" / "Requisitions"
  // sub-tabs are the only navigation). ?view=form opens the form; plain
  // /requisitions shows the list. Keyed on useSearchParams so the sub-tab
  // works even when the page is already mounted (same route, no remount).
  return (
    <Suspense fallback={<div className="p-6 text-xs text-slate-400">Loading…</div>}>
      <RequisitionsInner />
    </Suspense>
  );
}

function RequisitionsInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuthStore();
  // C-30: company context store — single source of truth for which
  // company the user is operating in (their own company for non-admins,
  // or the company they picked in the company switcher for admins).
  const { scopeQuery, effectiveCompanyId } = useCompanyContextStore();
  const companyId = effectiveCompanyId() || user?.company?.id || '';
  const userRole = user?.role || '';
  const isHr = HR_ROLES.includes(userRole);
  const isFinance = FINANCE_ROLES.includes(userRole);

  const [requisitions, setRequisitions] = useState<Requisition[]>([]);
  // 2026-11: the tenant's configured requisition approval chain, resolved
  // server-side (Approval Chain Settings). Drives the Approval Path strip on
  // the form and the detail timeline — fully dynamic, never hardcoded.
  const [wfTiers, setWfTiers] = useState<Array<{ tier: number; approverType?: string; label?: string }>>([
    { tier: 1, approverType: 'hr_admin', label: 'HR Approval' },
    { tier: 2, approverType: 'finance', label: 'Finance Approval' },
  ]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  // 2026-11 resubmission flow: when the requisition being edited was RETURNED
  // by an approver, the form shows the return reason and the save button says
  // "Resubmit for Approval" instead of "Submit for Approval".
  const [editingStatus, setEditingStatus] = useState<string>('');
  const [editReturnReason, setEditReturnReason] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [viewingId, setViewingId] = useState<string | null>(null);
  const [approvalHistory, setApprovalHistory] = useState<ApprovalHistoryEntry[]>([]);
  const [form, setForm] = useState(initialForm);
  const [salaryMin, setSalaryMin] = useState('');
  const [salaryMax, setSalaryMax] = useState('');
  const [skillChips, setSkillChips] = useState<string[]>([]);
  const [skillInput, setSkillInput] = useState('');
  const [search, setSearch] = useState('');
  const [activeTab, setActiveTab] = useState<'requisitions' | 'approvals'>('requisitions');
  const [showFullDetails, setShowFullDetails] = useState(false);
  const [listFilter, setListFilter] = useState<'all' | 'action' | 'pending' | 'draft' | 'approved' | 'rejected'>('all');
  // 2026-11 requisition redesign — full-screen detail view (click a requisition
  // in the list → ONLY that requisition fills the screen; Back returns to the list).
  const [detailOpen, setDetailOpen] = useState(false);
  // Company-module master data for the redesign dropdowns (all scoped to the
  // effective company via the company context store):
  // Location → Branch, Shift timings → Shift, Grade → SalaryStructure names.
  const [branches, setBranches] = useState<Array<{ id: string; name: string; city?: string | null }>>([]);
  const [shifts, setShifts] = useState<Array<{ id: string; name: string; startTime: string; endTime: string }>>([]);
  const [salaryStructures, setSalaryStructures] = useState<Array<{ id: string; name: string }>>([]);

  useEffect(() => {
    const view = searchParams.get('view');
    if (searchParams.get('new') === '1' || view === 'form') {
      setEditingId(null);
      setForm(initialForm);
      setSkillChips([]); setSkillInput(''); setSalaryMin(''); setSalaryMax('');
      setShowForm(true);
      setDetailOpen(false);
      setViewingId(null);
    } else if (view === 'list') {
      setShowForm(false);
      setDetailOpen(false);
      setViewingId(null);
    }
  }, [searchParams]);
  const [departments, setDepartments] = useState<Array<{ id: string; name: string; companyName?: string }>>([]);
  const [designations, setDesignations] = useState<Array<{ id: string; title: string; departmentId: string | null }>>([]);
  // NEW-8: the logged-in user's managed department (if they are a department
  // head). When set, the requisition form locks the department to it — the
  // API enforces the same rule server-side.
  const [managerDepartment, setManagerDepartment] = useState<{ id: string; name: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!user?.id) return;
      try {
        const r = await fetch('/api/departments?limit=200&noDedupe=1', { headers: getAuthHeaders() });
        const json = await r.json().catch(() => null);
        const rows: any[] = json?.data || [];
        const mine = rows.find((d) => d?.head?.userId === user.id);
        if (mine) {
          if (!cancelled) setManagerDepartment({ id: mine.id, name: mine.name });
        } else if (user?.role === 'manager') {
          // 2026-12: a 'manager' is authorized by role + department match even
          // when the department chain has no headId set (the API enforces the
          // same rule server-side). Resolve the manager's own department via
          // their employee record so the form locks to it like a head's does.
          try {
            const er = await fetch('/api/employees?own=1&limit=1', { headers: getAuthHeaders() });
            const ej = await er.json().catch(() => null);
            const empRow = (ej?.employees || ej?.data || [])[0];
            const myDept = empRow?.departmentId ? rows.find((d) => d.id === empRow.departmentId) : null;
            if (!cancelled && myDept) setManagerDepartment({ id: myDept.id, name: myDept.name });
          } catch { /* non-fatal — the API still enforces the rule server-side */ }
        }
      } catch { /* non-fatal — falls back to unrestricted view */ }
    })();
    return () => { cancelled = true };
  }, [user?.id]);

  // NEW-8: lock the form department to the manager's department whenever it
  // is known AND the create-form is open. This must also re-run when the form
  // opens: handleAddNew() resets departmentId to '' and this effect (keyed
  // only on managerDepartment, which never changes again) never re-fired, so
  // the locked select *displayed* the department while the submitted form
  // state was still empty — "Department is required" on save and an empty,
  // disabled position dropdown. Editing keeps the draft's own department, so
  // it is skipped; the equality guard prevents redundant state updates.
  useEffect(() => {
    if (managerDepartment && showForm && !editingId && form.departmentId !== managerDepartment.id) {
      setForm(prev => ({ ...prev, departmentId: managerDepartment.id }));
    }
  }, [managerDepartment, showForm, editingId, form.departmentId]);

  const fetchDeptDesignations = useCallback(async () => {
    try {
      const sq = scopeQuery();
      const scopeParam = sq ? `&${sq}` : '';
      // Departments must match the Employee module dropdown EXACTLY: same
      // company scope (scopeQuery → ?companyId=…) and the same server-side
      // name-dedupe. Never request ?noDedupe=1 here — without a scope it
      // exposed every company's own copy of "Finance"/"Accounts" in this
      // dropdown, which is how requisition showed departments that don't
      // belong to the company the employee module works with.
      // Master-data dropdowns use high limits so large tenants never have
      // their lists silently truncated by the default page size.
      // Designations keep noDedupe: this page scopes them by department
      // client-side, and server-side title-dedup would otherwise hide
      // another department's same-titled designation (two departments can
      // legitimately both have "Manager").
      const [deptRes, desigRes] = await Promise.all([
        fetch(`/api/departments?limit=500${scopeParam}`, { headers: getAuthHeaders() }).catch(() => null),
        fetch(`/api/designations?limit=1000${scopeParam}&noDedupe=1`, { headers: getAuthHeaders() }).catch(() => null),
      ]);
      let anyFailed = false;
      if (deptRes?.ok) {
        try {
          const deptData = await deptRes.json();
          const deptList = deptData.departments || deptData.data || (Array.isArray(deptData) ? deptData : []);
          const seenDept = new Set<string>();
          const dedupedDepts: Array<{ id: string; name: string; companyName?: string }> = [];
          for (const d of deptList) {
            if (!d?.id || !d?.name) continue;
            const companyName = d.company?.name;
            const key = `${String(d.name).toLowerCase().trim()}|${(companyName || '').toLowerCase().trim()}`;
            if (seenDept.has(key)) continue;
            seenDept.add(key);
            dedupedDepts.push({ id: d.id, name: d.name, companyName });
          }
          dedupedDepts.sort((a, b) => {
            const n = a.name.localeCompare(b.name);
            if (n !== 0) return n;
            return (a.companyName || '').localeCompare(b.companyName || '');
          });
          setDepartments(dedupedDepts);
        } catch { anyFailed = true; }
      } else {
        anyFailed = true;
      }
      if (desigRes?.ok) {
        try {
          const desigData = await desigRes.json();
          const desigList = desigData.designations || desigData.data || (Array.isArray(desigData) ? desigData : []);
          const seenDesig = new Set<string>();
          const dedupedDesigs: Array<{ id: string; title: string; departmentId: string | null }> = [];
          for (const d of desigList) {
            if (!d?.id || !d?.title) continue;
            // Dedupe by ID, never by title — same-titled designations in
            // different departments are all valid choices.
            if (seenDesig.has(d.id)) continue;
            seenDesig.add(d.id);
            const deptId = d.departmentId || d.department?.id || null;
            dedupedDesigs.push({ id: d.id, title: d.title, departmentId: deptId });
          }
          dedupedDesigs.sort((a, b) => a.title.localeCompare(b.title));
          setDesignations(dedupedDesigs);
        } catch { anyFailed = true; }
      } else {
        anyFailed = true;
      }
      if (anyFailed) {
        console.error('Requisition master-data fetch failed', {
          departments: deptRes ? `HTTP ${deptRes.status}` : 'network error',
          designations: desigRes ? `HTTP ${desigRes.status}` : 'network error',
        });
        toast.error('Could not load departments/positions. Please refresh the page and try again.');
      }
    } catch {
      toast.error('Could not load departments/positions. Please refresh the page and try again.');
    }
  }, [scopeQuery, companyId]);

  useEffect(() => { queueMicrotask(() => fetchDeptDesignations()); }, [fetchDeptDesignations]);

  // 2026-11 redesign: company-module master data for Location / Shift timings /
  // Grade dropdowns. Everything is scoped to the effective company — the same
  // pattern the departments fetch uses (never cross-company data).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!companyId) { setBranches([]); setShifts([]); setSalaryStructures([]); return; }
      try {
        const [bRes, sRes, gRes] = await Promise.all([
          fetch(`/api/branches?limit=200&companyId=${encodeURIComponent(companyId)}`, { headers: getAuthHeaders() }).catch(() => null),
          fetch(`/api/shifts?limit=200&companyId=${encodeURIComponent(companyId)}`, { headers: getAuthHeaders() }).catch(() => null),
          fetch(`/api/salary-structures?limit=200&companyId=${encodeURIComponent(companyId)}`, { headers: getAuthHeaders() }).catch(() => null),
        ]);
        if (cancelled) return;
        const pick = (json: any, keys: string[]) => (Array.isArray(json) ? json : keys.map(k => json?.[k]).find(v => Array.isArray(v)) || []);
        if (bRes?.ok) setBranches(pick(await bRes.json().catch(() => null), ['branches', 'data']).filter((b: any) => b?.id && b?.name));
        else setBranches([]);
        if (sRes?.ok) setShifts(pick(await sRes.json().catch(() => null), ['shifts', 'data']).filter((s: any) => s?.id && s?.name));
        else setShifts([]);
        if (gRes?.ok) setSalaryStructures(pick(await gRes.json().catch(() => null), ['salaryStructures', 'data']).filter((g: any) => g?.id && g?.name));
        else setSalaryStructures([]);
      } catch { /* non-fatal — dropdowns simply stay empty */ }
    })();
    return () => { cancelled = true };
  }, [companyId]);

  // When the company context switches, drop any department/designation
  // chosen under the previous company — otherwise the form can submit a
  // stale cross-company selection. managerDepartment is read from closure
  // on purpose: it loads once at mount and must not re-trigger this reset.
  useEffect(() => {
    setForm(prev => ({
      ...prev,
      designationId: '',
      departmentId: managerDepartment ? managerDepartment.id : '',
    }));
  }, [companyId]); // eslint-disable-line react-hooks/exhaustive-deps

  const visibleDesignations = useMemo(() => {
    if (!form.departmentId) return [];
    return designations.filter(d => d.departmentId === form.departmentId);
  }, [designations, form.departmentId]);

  const fetchData = useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch('/api/requisitions?limit=100', { headers: getAuthHeaders() });
      if (res.ok) {
        const data = await res.json();
        setRequisitions(Array.isArray(data) ? data : data.requisitions || []);
        if (Array.isArray(data?.workflowTiers) && data.workflowTiers.length > 0) setWfTiers(data.workflowTiers);
      }
    } catch { toast.error('Failed to load requisitions'); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { queueMicrotask(() => fetchData()); }, [fetchData]);

  const resetFormExtras = () => { setSkillChips([]); setSkillInput(''); setSalaryMin(''); setSalaryMax(''); };

  const handleAddNew = () => {
    // NEW-8 fix: seed the manager's locked department so the form state
    // matches the department shown in the locked select (the lock effect
    // above also self-heals this on open).
    setForm(managerDepartment ? { ...initialForm, departmentId: managerDepartment.id } : initialForm);
    resetFormExtras();
    setEditingId(null);
    setEditingStatus('');
    setEditReturnReason('');
    setShowForm(true);
    setViewingId(null);
    setTimeout(() => document.getElementById('crud-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
  };

  const handleEdit = (item: Requisition) => {
    setForm({
      departmentId: item.department?.id || item.department?.name || '',
      designationId: item.designation?.id || item.designation?.title || '',
      positionTitle: item.positionTitle || item.designation?.title || '',
      positionType: item.positionType || 'new',
      numberOfOpenings: item.numberOfOpenings || 1,
      employmentType: item.employmentType || 'full-time',
      skillsRequired: item.skillsRequired || '',
      experienceRequired: item.experienceRequired || '',
      qualification: item.qualification || '',
      salaryBudget: item.salaryBudget || '',
      priority: item.priority || 'medium',
      expectedJoiningDate: item.expectedJoiningDate ? new Date(item.expectedJoiningDate).toISOString().split('T')[0] : '',
      reason: '',
      branchId: item.branch?.id || '',
      grade: item.grade || '',
      shiftId: item.shift?.id || '',
      interviewPlan: item.interviewPlan || initialForm.interviewPlan,
    });
    const [sm, sx] = parseSalaryRange(item.salaryBudget);
    setSalaryMin(sm);
    setSalaryMax(sx);
    setSkillChips((item.skillsRequired || '').split(',').map(s => s.trim()).filter(Boolean));
    setSkillInput('');
    setEditingId(item.id);
    // Resubmission flow: remember whether this requisition was RETURNED and
    // why, so the form shows the reason banner and the correct button label.
    setEditingStatus(item.approvalStatus || '');
    setEditReturnReason(item.approvalStatus === 'returned' ? (item.rejectionReason || '') : '');
    setShowForm(true);
    setViewingId(null);
    setTimeout(() => document.getElementById('crud-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
  };

  const handleCancelForm = () => {
    setShowForm(false);
    setEditingId(null);
    setEditingStatus('');
    setEditReturnReason('');
    setForm(initialForm);
    resetFormExtras();
    // Clean the URL so a refresh does not re-open the form (?view=form).
    if (typeof window !== 'undefined' && window.location.search) router.replace('/requisitions');
  };

  const addSkillChips = (raw: string) => {
    const parts = raw.split(',').map(s => s.trim()).filter(Boolean);
    if (parts.length === 0) return;
    const next = Array.from(new Set([...skillChips, ...parts]));
    setSkillChips(next);
    setForm(f => ({ ...f, skillsRequired: next.join(', ') }));
    setSkillInput('');
  };
  const removeSkillChip = (chip: string) => {
    const next = skillChips.filter(c => c !== chip);
    setSkillChips(next);
    setForm(f => ({ ...f, skillsRequired: next.join(', ') }));
  };
  const focusRoundName = (i: number) => {
    const el = document.getElementById(`round-name-${i}`) as HTMLInputElement | null;
    if (el) { el.focus(); el.select(); }
  };

  const handleSave = async (action: 'draft' | 'submit') => {
    if (!form.departmentId) { toast.error('Department is required'); return; }
    if (!form.designationId) { toast.error('Position/Designation is required'); return; }
    if (skillChips.length === 0) { toast.error('Add at least one required skill'); return; }
    const interviewRounds = parseInterviewPlan(form.interviewPlan);
    if (interviewRounds.length === 0 || interviewRounds.some(round => !round.name.trim())) { toast.error('Add at least one interview round and enter a name for every round'); return; }
    setSubmitting(true);
    try {
      if (editingId) {
        const res = await fetch(`/api/requisitions/${editingId}`, {
          method: 'PATCH',
          headers: getAuthHeaders(),
          body: JSON.stringify({ ...form, skillsRequired: skillChips.join(', '), action: action === 'submit' ? 'submit' : undefined }),
        });
        if (!res.ok) { const d = await res.json(); throw new Error(d.error || 'Failed'); }
        toast.success(action === 'draft' ? 'Draft saved' : (editingStatus === 'returned' ? 'Requisition resubmitted for approval' : 'Requisition submitted for HR approval'));
      } else {
        const res = await fetch('/api/requisitions', {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify({ ...form, skillsRequired: skillChips.join(', '), companyId, action }),
        });
        if (!res.ok) { const d = await res.json(); throw new Error(d.error || 'Failed'); }
        toast.success(action === 'draft' ? 'Draft saved' : 'Requisition submitted for HR approval');
      }
      handleCancelForm();
      fetchData();
    } catch (err: unknown) { toast.error(err instanceof Error ? err.message : 'Failed'); }
    finally { setSubmitting(false); }
  };

  const handleDelete = async (id: string) => {
    try {
      setDeleting(true);
      const res = await fetch(`/api/requisitions/${id}`, { method: 'DELETE', headers: getAuthHeaders() });
      if (!res.ok) { const d = await res.json(); throw new Error(d.error || 'Failed'); }
      toast.success('Requisition deleted');
      setDeleteConfirmId(null);
      if (viewingId === id) setViewingId(null);
      fetchData();
    } catch (err: unknown) { toast.error(err instanceof Error ? err.message : 'Failed to delete'); }
    finally { setDeleting(false); }
  };

  const handleApproval = async (id: string, action: string) => {
    let comments = '';
    if (action === 'hr_reject' || action === 'finance_reject') {
      comments = window.prompt('Rejection reason (required):') || '';
      if (!comments.trim()) { toast.error('Rejection reason is required'); return; }
    } else if (action === 'return') {
      comments = window.prompt('Reason for returning (required):') || '';
      if (!comments.trim()) { toast.error('Reason is required'); return; }
    } else if (action === 'hr_approve' || action === 'finance_approve') {
      comments = '';
    }
    try {
      const res = await fetch(`/api/requisitions/${id}`, {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ action, comments: comments || undefined }),
      });
      if (!res.ok) { const d = await res.json(); throw new Error(d.error || 'Failed'); }
      const approvalToasts: Record<string, string> = {
        submit: 'Requisition resubmitted for approval',
        return: 'Requisition returned to the requester with your reason',
        approve: 'Requisition approved',
        hr_approve: 'Requisition approved by HR',
        finance_approve: 'Requisition fully approved',
        reject: 'Requisition rejected',
        hr_reject: 'Requisition rejected',
        finance_reject: 'Requisition rejected',
      };
      toast.success(approvalToasts[action] || `Requisition ${action.replace('_', ' ')}`);
      fetchData();
      if (viewingId === id) fetchHistory(id);
    } catch (err: unknown) { toast.error(err instanceof Error ? err.message : 'Action failed'); }
  };

  const fetchHistory = async (id: string) => {
    try {
      const res = await fetch(`/api/requisitions/${id}`, { headers: getAuthHeaders() });
      if (res.ok) {
        const data = await res.json();
        setApprovalHistory(data.approvalHistory || []);
      }
    } catch { /* non-fatal */ }
  };

  const handleView = (id: string) => {
    setViewingId(id);
    setShowFullDetails(false);
    setDetailOpen(true);
    fetchHistory(id);
  };

  const closeDetail = () => {
    setDetailOpen(false);
    setViewingId(null);
    setShowFullDetails(false);
  };

  const handleCreateJobPosting = async (r: Requisition) => {
    if (!isHr) { toast.error('Only HR can create job postings'); return; }
    // Req-2: only a requisition that finished its approval chain AND has no
    // job posting yet is eligible (badge and action share the same rule).
    if (!isReadyForJobCreation(r)) { toast.error('Requisition must be fully approved and not already converted to a job posting'); return; }
    // Route to the NEW simplified create-job wizard in Recruitment. The wizard
    // reads ?fromRequisition=<id>, loads the requisition and auto-fills the
    // form (title, department, openings, type, experience, salary, skills).
    // (Previously this jumped to the retired /job-portal create screen.)
    router.push(`/recruitment?fromRequisition=${encodeURIComponent(r.id)}`);
    toast.success('Opening the job form — details auto-filled from the requisition');
  };

  // Legacy compact action buttons (kept for the hidden table/mobile views below)
  const getApprovalButtons = (r: Requisition) => {
    const buttons: React.ReactNode[] = [];
    const isRequester = r.hiringManagerId === user?.id;

    if (isRequester && r.approvalStatus === 'returned') {
      buttons.push(
        <button key="resubmit" onClick={() => handleApproval(r.id, 'submit')} className="px-2 py-1 text-xs font-medium text-blue-700 bg-blue-50 rounded hover:bg-blue-100 flex items-center gap-1">
          <FiRotateCcw className="w-3 h-3" />Resubmit
        </button>
      );
    }

    if (isHr && r.approvalStatus === 'pending') {
      buttons.push(
        <button key="hr_approve" onClick={() => handleApproval(r.id, 'hr_approve')} className="px-2 py-1 text-xs font-medium text-emerald-700 bg-emerald-50 rounded hover:bg-emerald-100 flex items-center gap-1">
          <FiCheck className="w-3 h-3" />Approve
        </button>,
        <button key="hr_reject" onClick={() => handleApproval(r.id, 'hr_reject')} className="px-2 py-1 text-xs font-medium text-red-700 bg-red-50 rounded hover:bg-red-100 flex items-center gap-1">
          <FiXCircle className="w-3 h-3" />Reject
        </button>,
        <button key="return" onClick={() => handleApproval(r.id, 'return')} className="px-2 py-1 text-xs font-medium text-amber-700 bg-amber-50 rounded hover:bg-amber-100 flex items-center gap-1">
          <FiArrowLeft className="w-3 h-3" />Return
        </button>
      );
    }

    if (isFinance && r.approvalStatus === 'hr_approved') {
      buttons.push(
        <button key="fin_approve" onClick={() => handleApproval(r.id, 'finance_approve')} className="px-2 py-1 text-xs font-medium text-emerald-700 bg-emerald-50 rounded hover:bg-emerald-100 flex items-center gap-1">
          <FiCheck className="w-3 h-3" />Approve
        </button>,
        <button key="fin_reject" onClick={() => handleApproval(r.id, 'finance_reject')} className="px-2 py-1 text-xs font-medium text-red-700 bg-red-50 rounded hover:bg-red-100 flex items-center gap-1">
          <FiXCircle className="w-3 h-3" />Reject
        </button>
      );
    }

    if (isHr && isReadyForJobCreation(r)) {
      buttons.push(
        <button key="create_job" onClick={() => handleCreateJobPosting(r)} className="inline-flex items-center justify-center gap-2 rounded-lg bg-green-600 px-4 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700">
          <FiPlus className="h-4 w-4" />Create Job Posting
        </button>
      );
    }

    return buttons.length > 0 ? <div className="flex items-center gap-1">{buttons}</div> : <span className="text-xs text-thb-text-muted">—</span>;
  };

  const needsAction = useCallback((r: Requisition) => {
    if (isHr && r.approvalStatus === 'pending') return true;
    if (isFinance && r.approvalStatus === 'hr_approved') return true;
    return r.hiringManagerId === user?.id && ['draft', 'returned'].includes(r.approvalStatus);
  }, [isFinance, isHr, user?.id]);

  const filteredRequisitions = useMemo(() => {
    const query = search.trim().toLowerCase();
    return requisitions.filter((r) => {
      const matchesSearch = !query || [r.requisitionId, r.designation?.title, r.positionTitle, r.department?.name]
        .some((value) => String(value || '').toLowerCase().includes(query));
      const matchesTab = activeTab === 'requisitions' || needsAction(r);
      const matchesFilter = listFilter === 'all'
        || (listFilter === 'action' && needsAction(r))
        || (listFilter === 'pending' && ['pending', 'hr_approved'].includes(r.approvalStatus))
        || (listFilter === 'draft' && ['draft', 'returned'].includes(r.approvalStatus))
        || (listFilter === 'approved' && r.approvalStatus === 'budget_approved')
        || (listFilter === 'rejected' && r.approvalStatus === 'rejected');
      return matchesSearch && matchesTab && matchesFilter;
    });
  }, [activeTab, listFilter, needsAction, requisitions, search]);

  const selectedRequisition = detailOpen ? (requisitions.find((r) => r.id === viewingId) || null) : null;
  const inApprovalCount = requisitions.filter((r) => ['pending', 'hr_approved'].includes(r.approvalStatus)).length;
  const approvedCount = requisitions.filter((r) => r.approvalStatus === 'budget_approved').length;
  const rejectedCount = requisitions.filter((r) => r.approvalStatus === 'rejected').length;
  const needsActionCount = requisitions.filter(needsAction).length;
  const draftCount = requisitions.filter((r) => ['draft', 'returned'].includes(r.approvalStatus)).length;

  // Mock-styled primary/negative actions for the detail panel
  const detailActions = (r: Requisition) => {
    const actions: React.ReactNode[] = [];
    const isRequester = r.hiringManagerId === user?.id;
    // 2026-11 (no repetitive buttons): the tier-driven chain decides the
    // actions whenever it is configured — the legacy HR/Finance blocks only
    // run when no chain annotation exists. Every state shows at most ONE
    // approve-style button and ONE reject-style button, clearly labelled
    // with the tier they act on.
    const nextTier: { approverType: string; label: string; eligible: boolean } | null = (r as any).nextTier || null;

    if (nextTier?.eligible) {
      actions.push(
        <button key="tier_approve" onClick={() => handleApproval(r.id, 'approve')} className="inline-flex items-center gap-2 rounded-lg bg-green-600 px-4 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-green-700">
          <FiCheck className="h-4 w-4" />Approve ({nextTier.label})
        </button>,
        <button key="tier_return" onClick={() => handleApproval(r.id, 'return')} className="inline-flex items-center gap-2 rounded-lg border border-red-300 bg-white px-4 py-2 text-sm font-bold text-red-600 transition hover:bg-red-50">
          <FiRotateCcw className="h-4 w-4" />Return for Changes
        </button>
      );
      return actions;
    }

    if (isRequester && r.approvalStatus === 'returned') {
      actions.push(
        <button key="resubmit" onClick={() => handleApproval(r.id, 'submit')} className="inline-flex items-center gap-2 rounded-lg border border-blue-300 bg-white px-4 py-2 text-sm font-bold text-blue-700 transition hover:bg-blue-50">
          <FiRotateCcw className="h-4 w-4" />Resubmit
        </button>
      );
      return actions;
    }

    if (isHr && r.approvalStatus === 'pending') {
      actions.push(
        <button key="hr_approve" onClick={() => handleApproval(r.id, 'hr_approve')} className="inline-flex items-center gap-2 rounded-lg bg-green-600 px-4 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-green-700">
          <FiCheck className="h-4 w-4" />Approve
        </button>,
        <button key="hr_reject" onClick={() => handleApproval(r.id, 'hr_reject')} className="inline-flex items-center gap-2 rounded-lg border border-red-300 bg-white px-4 py-2 text-sm font-bold text-red-600 transition hover:bg-red-50">
          <FiXCircle className="h-4 w-4" />Reject
        </button>
      );
      return actions;
    }

    if (isFinance && r.approvalStatus === 'hr_approved') {
      actions.push(
        <button key="fin_approve" onClick={() => handleApproval(r.id, 'finance_approve')} className="inline-flex items-center gap-2 rounded-lg bg-green-600 px-4 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-green-700">
          <FiCheck className="h-4 w-4" />Approve (Finance)
        </button>,
        <button key="fin_reject" onClick={() => handleApproval(r.id, 'finance_reject')} className="inline-flex items-center gap-2 rounded-lg border border-red-300 bg-white px-4 py-2 text-sm font-bold text-red-600 transition hover:bg-red-50">
          <FiXCircle className="h-4 w-4" />Reject
        </button>
      );
      return actions;
    }

    if (isHr && isReadyForJobCreation(r)) {
      actions.push(
        <button key="create_job" onClick={() => handleCreateJobPosting(r)} className="inline-flex items-center gap-2 rounded-lg bg-green-600 px-4 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-green-700">
          <FiPlus className="h-4 w-4" />Create Job Posting
        </button>
      );
    }
    return actions;
  };

  if (showForm) {
    const roundRows = parseInterviewPlan(form.interviewPlan);
    return (
      <div className="-m-3 flex flex-col gap-2.5 bg-slate-50 p-2.5">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        {/* Breadcrumb */}
        <nav aria-label="Breadcrumb" className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-slate-500 [@media(max-height:760px)]:hidden">
          <a href="/dashboard" className="text-slate-400 transition hover:text-green-700" aria-label="Home"><FiHome className="h-3.5 w-3.5" /></a>
          <span className="text-slate-300">/</span>
          <a href="/recruitment" className="transition hover:text-green-700">Recruitment</a>
          <span className="text-slate-300">/</span>
          <button type="button" onClick={handleCancelForm} className="transition hover:text-green-700">Requisitions</button>
          <span className="text-slate-300">/</span>
          <span className="font-semibold text-green-700">{editingId ? 'Edit Requisition' : 'Raise Requisition'}</span>
        </nav>

        {/* Compact title row */}
        <div className="flex shrink-0 items-center gap-2.5">
          <h1 className="text-2xl font-bold leading-[26px] text-slate-900">{editingId ? (editingStatus === 'returned' ? 'Resubmit Requisition' : 'Edit Requisition') : 'Raise New Requisition'}</h1>
          <span className="inline-flex h-6 items-center gap-1 rounded-md bg-green-100 px-2 text-xs font-bold text-green-700"><FiFileText className="h-3 w-3" />{editingId ? (editingStatus === 'returned' ? 'Resubmission' : 'Editing') : 'Draft'}</span>
        </div>
        <p className="shrink-0 text-xs leading-4 text-slate-500 [@media(max-height:760px)]:hidden">Create a hiring request with role details, requirements, budget and interview rounds.</p>

        {/* Return reason banner: when an approver returned this requisition the
            requester must see WHY before they fix and resubmit. */}
        {editingId && editingStatus === 'returned' && (
          <div className="shrink-0 rounded-lg border border-red-200 bg-red-50 px-3 py-2 shadow-sm">
            <div className="flex items-start gap-2">
              <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-red-100 text-red-600"><FiAlertTriangle className="h-3.5 w-3.5" /></span>
              <div className="min-w-0">
                <p className="text-xs font-bold text-red-700">This requisition was returned for correction — please update it and resubmit.</p>
                <p className="mt-0.5 break-words text-xs text-red-600"><span className="font-semibold">Approver’s reason:</span> {editReturnReason || 'No reason was provided.'}</p>
              </div>
            </div>
          </div>
        )}

        {/* Required-field note + compact approval path (dynamic: rendered from
            the tenant's configured approval chain — Approval Chain Settings —
            with the final Job Posting step always last) */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-thb-border bg-white px-3 py-1.5 shadow-sm [@media(max-height:680px)]:hidden">
          <span className="text-xs text-slate-500">Required fields are marked with <span className="font-bold text-red-500">*</span></span>
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="font-bold text-slate-600">Approval Path:</span>
            {wfTiers.map((t, i) => {
              const icon = t.approverType === 'finance' ? <FiDollarSign className="h-3 w-3" /> : t.approverType === 'department_head' ? <FiUsers className="h-3 w-3" /> : t.approverType === 'specific_user' ? <FiUser className="h-3 w-3" /> : <FiUser className="h-3 w-3" />;
              return (
                <Fragment key={`${t.tier}-${t.label || i}`}>
                  {i > 0 && <span className="text-slate-400">→</span>}
                  <span className="inline-flex h-6 items-center gap-1 rounded-md bg-green-50 px-2 font-bold text-green-700 ring-1 ring-inset ring-green-100">{icon}{t.label || `Tier ${t.tier}`}</span>
                </Fragment>
              );
            })}
            <span className="text-slate-400">→</span>
            <span className="inline-flex h-6 items-center gap-1 rounded-md bg-green-50 px-2 font-bold text-green-700 ring-1 ring-inset ring-green-100"><FiVolume2 className="h-3 w-3" />Job Posting</span>
          </div>
        </div>

        {/* Two-column cards */}
        <div className="grid shrink-0 grid-cols-1 gap-2 lg:grid-cols-2">
          {/* Role & Position */}
          <section className="rounded-lg border border-thb-border bg-white p-2.5 shadow-sm">
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-green-50 text-green-600"><FiBriefcase className="h-4 w-4" /></span>
              <h2 className="text-xl font-bold text-slate-900">Role &amp; Position</h2>
            </div>
            <div className="mt-2 grid grid-cols-[118px_minmax(0,1fr)] items-center gap-x-2.5 gap-y-1">
              <label className="text-xs font-semibold text-slate-600">Department <span className="text-red-500">*</span></label>
              {managerDepartment ? (
                // NEW-8: Department Manager — locked to their own department.
                // The API also forces this server-side, so it cannot be bypassed.
                <div>
                  <select required disabled value={managerDepartment.id} className={`${INPUT_CLS} bg-slate-100 text-slate-600`} title="Locked to your department">
                    <option value={managerDepartment.id}>{managerDepartment.name} (your department)</option>
                  </select>
                  <p className="mt-0.5 text-xs text-slate-500">You can raise requisitions only for your own department. Hiring Manager is set to you automatically.</p>
                </div>
              ) : departments.length > 0 ? (
                <select required value={form.departmentId} onChange={(e) => {
                  const newDeptId = e.target.value;
                  const stillValid = visibleDesignations.some(d => d.id === form.designationId);
                  // Position auto-select: when the freshly chosen department has
                  // exactly one designation, select it immediately (and sync the
                  // position title) instead of making the user pick again.
                  const nextDesigs = newDeptId ? designations.filter(d => d.departmentId === newDeptId) : [];
                  const auto = !stillValid && nextDesigs.length === 1 ? nextDesigs[0] : null;
                  setForm({
                    ...form,
                    departmentId: newDeptId,
                    designationId: stillValid ? form.designationId : (auto ? auto.id : ''),
                    positionTitle: stillValid ? form.positionTitle : (auto ? auto.title : ''),
                  });
                }} className={INPUT_CLS}>
                  <option value="">Select department…</option>
                  {departments.map(d => <option key={d.id} value={d.id}>{d.name}{d.companyName ? ` — ${d.companyName}` : ''}</option>)}
                </select>
              ) : (
                // Departments come ONLY from company master data
                // (Company → Departments). Never let users type one here.
                <div>
                  <select required disabled value="" className={`${INPUT_CLS} bg-slate-50 text-slate-400`}>
                    <option value="">No departments found</option>
                  </select>
                  <p className="mt-0.5 text-xs text-amber-600">No departments exist yet — HR/Admin must create them under Company → Departments, then refresh this page.</p>
                </div>
              )}

              <label className="text-xs font-semibold text-slate-600">Position / Designation <span className="text-red-500">*</span></label>
              {designations.length > 0 ? (
                <select value={form.designationId} disabled={!form.departmentId} onChange={(e) => {
                  const desig = visibleDesignations.find(d => d.id === e.target.value);
                  setForm({ ...form, designationId: e.target.value, positionTitle: desig?.title || form.positionTitle });
                }} className={INPUT_CLS}>
                  <option value="">{form.departmentId ? 'Select designation…' : 'Pick a department first…'}</option>
                  {visibleDesignations.map(d => <option key={d.id} value={d.id}>{d.title}</option>)}
                </select>
              ) : (
                <input value={form.positionTitle} onChange={(e) => setForm({ ...form, positionTitle: e.target.value, designationId: e.target.value })} placeholder="e.g. Data Engineer 2" className={INPUT_CLS} />
              )}

              <label className="text-xs font-semibold text-slate-600">Position Type <span className="text-red-500">*</span></label>
              <select value={form.positionType} onChange={(e) => setForm({ ...form, positionType: e.target.value })} className={INPUT_CLS}>
                <option value="new">New</option>
                <option value="replacement">Replacement</option>
              </select>

              <label className="text-xs font-semibold text-slate-600">Vacancies <span className="text-red-500">*</span></label>
              <input type="number" min={1} value={form.numberOfOpenings} onChange={(e) => setForm({ ...form, numberOfOpenings: parseInt(e.target.value) || 1 })} className={INPUT_CLS} />

              <label className="text-xs font-semibold text-slate-600">Employment Type <span className="text-red-500">*</span></label>
              <select value={form.employmentType} onChange={(e) => setForm({ ...form, employmentType: e.target.value })} className={INPUT_CLS}>
                <option value="full-time">Full-time</option>
                <option value="part-time">Part-time</option>
                <option value="contract">Contract</option>
                <option value="internship">Internship</option>
              </select>

              <label className="text-xs font-semibold text-slate-600">Priority <span className="text-red-500">*</span></label>
              <select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} className={INPUT_CLS}>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="critical">Critical</option>
              </select>
            </div>
          </section>

          {/* Requirements & Budget */}
          <section className="rounded-lg border border-thb-border bg-white p-2.5 shadow-sm">
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-green-50 text-green-600"><FiDollarSign className="h-4 w-4" /></span>
              <h2 className="text-xl font-bold text-slate-900">Requirements &amp; Budget</h2>
            </div>
            <div className="mt-2 grid grid-cols-[118px_minmax(0,1fr)] items-center gap-x-2.5 gap-y-1">
              <label className="text-xs font-semibold text-slate-600">Budget <span className="text-red-500">*</span></label>
              <div>
                <input value={form.salaryBudget} onChange={(e) => setForm({ ...form, salaryBudget: e.target.value })} placeholder="e.g. 8-12 LPA" className={INPUT_CLS} />
                <p className="mt-0.5 text-xs text-slate-400">Single budget figure for this requisition (company context: {branches.length ? 'linked' : 'company scope applies'}).</p>
              </div>

              {/* 2026-11 redesign: company-module sourced dropdowns. Options come
                  from the effective company's master data only. */}
              <label className="text-xs font-semibold text-slate-600">Grade</label>
              <div>
                <select value={form.grade} onChange={(e) => setForm({ ...form, grade: e.target.value })} className={INPUT_CLS}>
                  <option value="">{salaryStructures.length ? 'Select grade…' : 'No grades in company module'}</option>
                  {salaryStructures.map(g => <option key={g.id} value={g.name}>{g.name}</option>)}
                </select>
                {salaryStructures.length === 0 && <p className="mt-0.5 text-xs text-slate-400">Grades come from Company → Salary Structures.</p>}
              </div>

              <label className="text-xs font-semibold text-slate-600">Location</label>
              <div>
                <select value={form.branchId} onChange={(e) => setForm({ ...form, branchId: e.target.value })} className={INPUT_CLS}>
                  <option value="">{branches.length ? 'Select location…' : 'No locations in company module'}</option>
                  {branches.map(b => <option key={b.id} value={b.id}>{b.name}{b.city ? ` — ${b.city}` : ''}</option>)}
                </select>
                {branches.length === 0 && <p className="mt-0.5 text-xs text-slate-400">Locations come from Company → Branches.</p>}
              </div>

              <label className="text-xs font-semibold text-slate-600">Shift Timings</label>
              <div>
                <select value={form.shiftId} onChange={(e) => setForm({ ...form, shiftId: e.target.value })} className={INPUT_CLS}>
                  <option value="">{shifts.length ? 'Select shift…' : 'No shifts in company module'}</option>
                  {shifts.map(s => <option key={s.id} value={s.id}>{s.name} · {s.startTime}–{s.endTime}</option>)}
                </select>
                {shifts.length === 0 && <p className="mt-0.5 text-xs text-slate-400">Shifts come from Company → Shifts.</p>}
              </div>

              <label className="text-xs font-semibold text-slate-600">Required Skills <span className="text-red-500">*</span></label>
              <div className="flex min-h-[34px] w-full flex-wrap items-center gap-1 rounded-lg border border-thb-border bg-white px-1.5 py-1 transition focus-within:border-green-500 focus-within:ring-2 focus-within:ring-green-500/15">
                {skillChips.map((chip) => (
                  <span key={chip} className="inline-flex items-center gap-1 rounded-md bg-green-100 px-1.5 py-0.5 text-xs font-semibold text-green-800">
                    {chip}
                    <button type="button" onClick={() => removeSkillChip(chip)} className="text-green-600 transition hover:text-red-500" aria-label={`Remove skill ${chip}`}><FiX className="h-3 w-3" /></button>
                  </span>
                ))}
                <input
                  value={skillInput}
                  onChange={(e) => setSkillInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addSkillChips(skillInput); } else if (e.key === 'Backspace' && !skillInput && skillChips.length > 0) { removeSkillChip(skillChips[skillChips.length - 1]); } }}
                  onBlur={() => { if (skillInput.trim()) addSkillChips(skillInput); }}
                  placeholder={skillChips.length === 0 ? 'Type a skill and press Enter' : 'Add skill…'}
                  className="h-6 min-w-[100px] flex-1 border-0 bg-transparent text-sm text-thb-text-primary outline-none placeholder:text-slate-400"
                  aria-label="Add required skill"
                />
              </div>

              <label className="text-xs font-semibold text-slate-600">Experience Required <span className="text-red-500">*</span></label>
              <input value={form.experienceRequired} onChange={(e) => setForm({ ...form, experienceRequired: e.target.value })} placeholder="e.g. 3-5 years" list="exp-suggestions" className={INPUT_CLS} />
              <datalist id="exp-suggestions">
                <option value="0-1 years" /><option value="1-3 years" /><option value="3-5 years" /><option value="5-8 years" /><option value="8+ years" />
              </datalist>

              <label className="text-xs font-semibold text-slate-600">Qualification <span className="text-red-500">*</span></label>
              <input value={form.qualification} onChange={(e) => setForm({ ...form, qualification: e.target.value })} placeholder="e.g. B.E. / B.Tech" list="qual-suggestions" className={INPUT_CLS} />
              <datalist id="qual-suggestions">
                <option value="B.E. / B.Tech" /><option value="M.Tech" /><option value="MBA" /><option value="Any Graduate" /><option value="Post Graduate" />
              </datalist>

              <label className="text-xs font-semibold text-slate-600">Position Closing Date <span className="text-red-500">*</span></label>
              <input type="date" value={form.expectedJoiningDate} onChange={(e) => setForm({ ...form, expectedJoiningDate: e.target.value })} className={INPUT_CLS} />
            </div>
          </section>
        </div>

        {/* Interview Rounds — full width, compact table (grows naturally with
            the card; NO inner scrolling) */}
        <section className="rounded-lg border border-thb-border bg-white p-2.5 shadow-sm">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-green-50 text-green-600"><FiUsers className="h-4 w-4" /></span>
            <h2 className="text-xl font-bold text-slate-900">Interview Rounds <span className="text-red-500">*</span></h2>
          </div>
          <div id="interview-rounds-list" className="mt-1.5 rounded-lg border border-thb-border">
            <div className="grid grid-cols-[36px_minmax(0,1fr)_150px_80px] gap-2 rounded-t-lg bg-green-50 px-2.5 py-1.5 text-xs font-bold text-slate-700">
              <span>#</span><span>Round Name</span><span>Round Type</span><span className="text-center">Actions</span>
            </div>
            {roundRows.map((row, i) => (
              <div key={i} className="grid grid-cols-[36px_minmax(0,1fr)_150px_80px] items-center gap-2 border-t border-slate-100 px-2.5 py-1">
                <span className="text-sm font-semibold text-slate-500">{i + 1}</span>
                <input
                  id={`round-name-${i}`}
                  value={row.name}
                  placeholder="Enter round name"
                  onChange={e => { const next = [...roundRows]; next[i] = { ...row, name: e.target.value }; setForm({ ...form, interviewPlan: serializeInterviewPlan(next) }); }}
                  className="w-full rounded-lg border border-thb-border bg-white px-3 py-2 text-sm text-thb-text-primary outline-none transition placeholder:text-slate-400 focus:border-green-500 focus:ring-2 focus:ring-green-500/15"
                  aria-label={`Round ${i + 1} name`}
                />
                <select
                  value={row.type}
                  onChange={e => { const next = [...roundRows]; next[i] = { ...row, type: e.target.value as InterviewPlanRow['type'] }; setForm({ ...form, interviewPlan: serializeInterviewPlan(next) }); }}
                  className="w-full rounded-lg border border-thb-border bg-white px-3 py-2 text-sm text-thb-text-primary outline-none transition focus:border-green-500 focus:ring-2 focus:ring-green-500/15"
                  aria-label={`Round ${i + 1} type`}
                >
                  <option value="technical">Technical</option>
                  <option value="hr">HR</option>
                  <option value="client">Client</option>
                  <option value="ai">AI</option>
                </select>
                <div className="flex items-center justify-center gap-1">
                  <button type="button" onClick={() => focusRoundName(i)} className="flex h-7 w-7 items-center justify-center rounded-md text-green-600 transition hover:bg-green-50" aria-label={`Edit round ${i + 1}`}><FiEdit2 className="h-3.5 w-3.5" /></button>
                  <button type="button" onClick={() => setForm({ ...form, interviewPlan: serializeInterviewPlan(roundRows.filter((_, index) => index !== i)) })} className="flex h-7 w-7 items-center justify-center rounded-md text-red-500 transition hover:bg-red-50" aria-label={`Delete round ${i + 1}`}><FiTrash2 className="h-3.5 w-3.5" /></button>
                </div>
              </div>
            ))}
            {roundRows.length === 0 && <div className="border-t border-slate-100 px-3 py-4 text-center text-xs text-red-600">No interview rounds configured. Click <b>Add Round</b> and enter a round name.</div>}
          </div>
          <div className="mt-2 flex shrink-0 items-center justify-between gap-2">
            <button type="button" onClick={() => { const next = [...roundRows, { name: '', type: 'technical' as const }]; setForm({ ...form, interviewPlan: serializeInterviewPlan(next) }); setTimeout(() => { document.getElementById(`round-name-${next.length - 1}`)?.focus(); }, 50); }} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-green-600 bg-white px-3 text-xs font-bold text-green-700 transition hover:bg-green-50"><FiPlus className="h-3.5 w-3.5" />Add Round</button>
            <p className="text-xs text-slate-400">{roundRows.length} round(s) configured · at least one named round is required to submit</p>
          </div>
        </section>

        {/* Bottom action bar */}
        <div className="flex shrink-0 items-center justify-end gap-2 rounded-lg border border-thb-border bg-white px-3 py-2 shadow-sm">
          <button onClick={handleCancelForm} className="inline-flex h-9 items-center rounded-md border border-thb-border bg-white px-4 text-sm font-bold text-slate-600 transition hover:bg-slate-50">Cancel</button>
          <button onClick={() => handleSave('draft')} disabled={submitting} className="inline-flex h-9 items-center rounded-md border-2 border-green-600 bg-white px-4 text-sm font-bold text-green-700 transition hover:bg-green-50 disabled:opacity-50">{submitting ? 'Saving…' : 'Save as Draft'}</button>
          <button onClick={() => handleSave('submit')} disabled={submitting} className="inline-flex h-9 items-center gap-1.5 rounded-md bg-green-600 px-5 text-sm font-bold text-white shadow-sm transition hover:bg-green-700 disabled:opacity-50"><FiCheck className="h-3.5 w-3.5" />{submitting ? 'Saving…' : (editingId && editingStatus === 'returned' ? 'Resubmit for Approval' : 'Submit for Approval')}</button>
        </div>
        </div>
      </div>
    );
  }


  return (
    // EXACT same page treatment as the Requisition Form screen: full-bleed
    // slate-50 canvas, inner gap-1.5 column — one uniform CSS language.
    <div className="-m-3 flex flex-col gap-2.5 bg-slate-50 p-2.5">
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
      {/* Breadcrumb (same style as the form screen's breadcrumb) */}
      <nav aria-label="Breadcrumb" className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-slate-500">
        <a href="/dashboard" className="text-slate-400 transition hover:text-green-700" aria-label="Home"><FiHome className="h-3.5 w-3.5" /></a>
        <span className="text-slate-300">/</span>
        <a href="/recruitment" className="transition hover:text-green-700">Recruitment</a>
        <span className="text-slate-300">/</span>
        <span className="font-semibold text-green-700">Requisitions</span>
      </nav>

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold leading-[26px] text-slate-900">Requisitions</h1>
          <p className="mt-0.5 text-xs leading-4 text-slate-500">Raise, review, and approve hiring requests in one place</p>
        </div>
        <div className="flex items-center gap-2">
          {!(managerDepartment || isHr) && (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-thb-border bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-400">
              Only Department Heads or HR can raise requisitions — use the Requisition Form tab in the sidebar
            </span>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-end gap-1 border-b border-transparent">
        <button type="button" onClick={() => setActiveTab('requisitions')} className={`rounded-md px-3 py-1.5 text-xs font-bold transition ${activeTab === 'requisitions' ? 'bg-green-50 text-green-700 shadow-[inset_0_-2px_0_0_#16a34a]' : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}`}>Requisitions</button>
        <button type="button" onClick={() => setActiveTab('approvals')} className={`rounded-md px-3 py-1.5 text-xs font-bold transition ${activeTab === 'approvals' ? 'bg-green-50 text-green-700 shadow-[inset_0_-2px_0_0_#16a34a]' : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}`}>My Approvals ({needsActionCount})</button>
      </div>

      {/* Stat cards */}
      <section aria-label="Requisition workspace" className="space-y-2.5">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <button type="button" onClick={() => { setActiveTab('requisitions'); setListFilter('action'); }} className="flex items-center gap-2.5 rounded-lg border border-thb-border bg-white p-2.5 text-left shadow-sm transition hover:border-green-300">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-green-50 text-green-600"><FiCheck className="h-4 w-4" /></span>
            <span><span className="block text-xs font-semibold text-slate-600">Needs My Action</span><span className="mt-px block text-2xl font-bold text-slate-900">{needsActionCount}</span></span>
          </button>
          <button type="button" onClick={() => { setActiveTab('requisitions'); setListFilter('pending'); }} className="flex items-center gap-2.5 rounded-lg border border-thb-border bg-white p-2.5 text-left shadow-sm transition hover:border-amber-300">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-600"><FiClock className="h-4 w-4" /></span>
            <span><span className="block text-xs font-semibold text-slate-600">Pending Approvals</span><span className="mt-px block text-2xl font-bold text-slate-900">{inApprovalCount}</span></span>
          </button>
          <button type="button" onClick={() => { setActiveTab('requisitions'); setListFilter('approved'); }} className="flex items-center gap-2.5 rounded-lg border border-thb-border bg-white p-2.5 text-left shadow-sm transition hover:border-blue-300">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600"><FiCheckCircle className="h-4 w-4" /></span>
            <span><span className="block text-xs font-semibold text-slate-600">Approved This Month</span><span className="mt-px block text-2xl font-bold text-slate-900">{approvedCount}</span></span>
          </button>
        </div>

        {!detailOpen && (
        <div className="min-w-0">
          {/* Requisition List */}
          <div className="overflow-hidden rounded-lg border border-thb-border bg-white shadow-sm">
            <div className="border-b border-slate-100 p-2.5">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-green-50 text-green-600"><FiClipboard className="h-4 w-4" /></span>
                <h2 className="text-xl font-bold text-slate-900">Requisition List</h2>
              </div>
              <div className="relative mt-2"><FiSearch className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by ID, title, or department..." className="w-full rounded-lg border border-thb-border bg-white py-2 pl-8 pr-3 text-sm text-thb-text-primary outline-none transition placeholder:text-thb-text-muted focus:border-green-400 focus:ring-2 focus:ring-green-500/20" /></div>
              <div className="mt-2 flex flex-wrap gap-1">
                {([['all', `All (${requisitions.length})`], ['action', `Needs Action (${needsActionCount})`], ['pending', `Pending (${inApprovalCount})`], ['approved', `Approved (${approvedCount})`], ['rejected', `Rejected (${rejectedCount})`], ['draft', `Draft (${draftCount})`]] as const).map(([key, label]) => <button type="button" key={key} onClick={() => { setActiveTab('requisitions'); setListFilter(key); }} className={`rounded-full px-2.5 py-0.5 text-xs font-semibold transition ${listFilter === key ? 'bg-green-700 text-white shadow-sm' : 'border border-thb-border bg-white text-slate-700 hover:border-green-400 hover:text-green-700'}`}>{label}</button>)}
              </div>
            </div>
            {/* Column widths sized so NOTHING is cropped — full status labels
                ("Pending Approval", "In Finance Review") always fit. The table
                sits in a min-width wrapper so a narrow window can never clip
                badges — it simply scrolls sideways inside the card. Department
                and Requested By have their own dedicated columns. In the
                My Approvals tab an extra wrapping Actions column appears. */}
            <div className="overflow-x-auto">
              <div className="min-w-[920px]">
            <div className={`grid ${activeTab === 'approvals' ? 'grid-cols-[100px_minmax(0,1fr)_110px_110px_40px_80px_140px_170px]' : 'grid-cols-[100px_minmax(0,1fr)_110px_110px_40px_80px_140px]'} items-center gap-1.5 border-b border-slate-100 bg-slate-50/80 px-2.5 py-1.5 text-xs font-bold uppercase tracking-wide text-slate-500`}>
              <span>Req ID</span><span>Position</span><span>Department</span><span>Requested By</span><span className="text-center">Open</span><span className="text-center">Priority</span><span className="text-center">Status</span>{activeTab === 'approvals' && <span className="text-center">Actions</span>}
            </div>
            <div className="space-y-1.5 p-2">
              {loading ? Array.from({ length: 5 }).map((_, i) => <div key={i} className="h-12 animate-pulse rounded-lg bg-slate-100" />) : filteredRequisitions.length === 0 ? <div className="px-4 py-10 text-center"><FiSearch className="mx-auto h-6 w-6 text-slate-300" /><p className="mt-2 text-xs font-semibold text-slate-700">No matching requisitions</p><p className="mt-1 text-xs text-slate-400">Try another search or filter.</p></div> : filteredRequisitions.map((r) => {
                const selected = selectedRequisition?.id === r.id;
                return <div role="button" tabIndex={0} key={r.id} onClick={() => handleView(r.id)} onKeyDown={(e) => { if (e.key === 'Enter') handleView(r.id); }} className={`grid min-h-[46px] w-full cursor-pointer ${activeTab === 'approvals' ? 'grid-cols-[100px_minmax(0,1fr)_110px_110px_40px_80px_140px_170px]' : 'grid-cols-[100px_minmax(0,1fr)_110px_110px_40px_80px_140px]'} items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-left transition ${selected ? 'border-green-500 bg-green-50/60 shadow-sm' : 'border-thb-border bg-white hover:border-green-300 hover:bg-slate-50'}`}>
                  <span className="break-all text-xs font-bold text-slate-900" title={r.requisitionId || '—'}>{r.requisitionId || '—'}</span>
                  <span className="min-w-0" title={r.designation?.title || r.positionTitle || 'Position not specified'}><span className="block break-words text-xs font-bold text-slate-900">{r.designation?.title || r.positionTitle || 'Position not specified'}</span></span>
                  <span className="min-w-0" title={r.department?.name || 'Department not specified'}><span className={`block break-words text-xs font-semibold ${r.department?.name ? 'text-slate-700' : 'text-slate-400'}`}>{r.department?.name || '—'}</span></span>
                  <span className="min-w-0" title={r.managerName || '—'}><span className={`block break-words text-xs font-semibold ${r.managerName ? 'text-slate-700' : 'text-slate-400'}`}>{r.managerName || '—'}</span></span>
                  <span className="text-center text-xs font-bold tabular-nums text-slate-900">{r.numberOfOpenings}</span>
                  <span className="flex justify-center"><span className={`${getPriorityBadge(r.priority)} justify-center`}><span className="capitalize">{r.priority}</span></span></span>
                  <span className="flex flex-col items-center justify-center gap-0.5"><span className={`${getApprovalBadge(r.approvalStatus)} justify-center whitespace-nowrap`}>{getApprovalLabel(r.approvalStatus)}</span>{r.approvalStatus === 'returned' && r.rejectionReason && <span className="max-w-[135px] truncate text-[10px] font-medium text-red-600" title={r.rejectionReason}>Returned: {r.rejectionReason}</span>}{isReadyForJobCreation(r) && <span className={READY_BADGE_CLS}>Ready for Job Creation</span>}</span>
                  {activeTab === 'approvals' && <div className="flex flex-wrap items-center justify-center gap-1" onClick={(e) => e.stopPropagation()}>{getApprovalButtons(r)}</div>}
                </div>;
              })}
            </div>
              </div>
            </div>
          </div>
        </div>
        )}

        {/* Full-screen requisition detail (2026-11 redesign): clicking a
            requisition shows ONLY that requisition, filling the screen.
            The Back button returns to the Requisitions list. */}
        {detailOpen && selectedRequisition && (() => {
              const r = selectedRequisition;
              // 2026-11: stage positions follow the tenant's configured chain —
              // Submitted → [tier labels from Approval Chain Settings] → Job Posting
              const tierLabels = wfTiers.map((t) => t.label || `Tier ${t.tier}`);
              const timelineLabels = ['Submitted', ...tierLabels, 'Job Posting'];
              const lastStage = timelineLabels.length - 1;
              const statusToStage: Record<string, number> = { pending: 1, hr_approved: 2, tier_2_approved: 3, tier_3_approved: 4, tier_4_approved: 5, tier_5_approved: 6, tier_6_approved: 7, tier_7_approved: 8, tier_8_approved: 9, tier_9_approved: 10 };
              const stageIndex = r.approvalStatus === 'budget_approved' ? lastStage : Math.min(statusToStage[r.approvalStatus] ?? 1, lastStage);
              const isFailed = r.approvalStatus === 'rejected';
              const skillList = (r.skillsRequired || '').split(',').map(s => s.trim()).filter(Boolean);
              return <div className="rounded-lg border border-thb-border bg-white p-2.5 shadow-sm">
                {/* Back to list — top of the card, aligned like the form's header row */}
                <button type="button" onClick={closeDetail} className="inline-flex items-center gap-1.5 rounded-md border border-thb-border bg-white px-3 py-1.5 text-xs font-bold text-slate-600 transition hover:bg-slate-50">
                  <FiArrowLeft className="h-3.5 w-3.5" /> Back to Requisitions
                </button>
                {/* Detail header */}
                <div className="mt-2.5 flex items-start justify-between gap-3 border-b border-slate-100 pb-2.5">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-green-50 text-green-600"><FiFileText className="h-4 w-4" /></span>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900">{r.requisitionId || 'REQUISITION'}</p>
                      <h2 className="break-words text-2xl font-bold tracking-tight text-slate-900">{r.designation?.title || r.positionTitle || 'Position not specified'}</h2>
                      {/* Req-4: Department + Requested By — the saved department
                          and the actual requesting user, exactly as stored. */}
                      <p className="mt-px text-xs text-slate-500"><span className="font-semibold text-slate-600">Department:</span> {r.department?.name || 'Department not specified'}</p>
                      <p className="mt-px text-xs text-slate-500"><span className="font-semibold text-slate-600">Requested by:</span> {r.managerName || '—'}</p>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    <span><span className="inline-flex items-center rounded-md bg-red-100 px-2 py-0.5 text-xs font-bold text-red-600"><span className="capitalize">{r.priority}</span> Priority</span></span>
                    {isReadyForJobCreation(r) && <span className={READY_BADGE_CLS}><FiBriefcase className="h-3 w-3" />Ready for Job Creation</span>}
                  </div>
                </div>

                {/* Return reason banner: the requester must see WHY the
                    approver returned this requisition before resubmitting. */}
                {r.approvalStatus === 'returned' && (
                  <div className="mt-2.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2">
                    <div className="flex items-start gap-2">
                      <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-red-100 text-red-600"><FiAlertTriangle className="h-3.5 w-3.5" /></span>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-red-700">Returned for correction — please review the approver’s reason, update the requisition and resubmit.</p>
                        <p className="mt-0.5 break-words text-xs text-red-600"><span className="font-semibold">Reason:</span> {r.rejectionReason || 'No reason was provided.'}</p>
                      </div>
                    </div>
                  </div>
                )}

                {/* Mini stat tiles */}
                <div className="mt-2.5 grid grid-cols-2 gap-2 lg:grid-cols-4">
                  <StatTile label="Openings" value={String(r.numberOfOpenings)} icon={<FiUsers className="h-3.5 w-3.5 text-green-600" />} />
                  <StatTile label="Budget" value={r.salaryBudget || 'Not specified'} icon={<FiDollarSign className="h-3.5 w-3.5 text-amber-500" />} />
                  <StatTile label="Closing Date" value={r.expectedJoiningDate ? new Date(r.expectedJoiningDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'Not specified'} icon={<FiCalendar className="h-3.5 w-3.5 text-green-600" />} />
                  <StatTile label="Interview Rounds" value={String(parseInterviewPlan(r.interviewPlan || '[]').length)} icon={<FiLayers className="h-3.5 w-3.5 text-green-600" />} />
                </div>

                {/* Required skills */}
                <div className="mt-2.5">
                  <div className="flex items-center gap-2">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-green-50 text-green-600"><FiLayers className="h-4 w-4" /></span>
                    <h3 className="text-xl font-bold text-slate-900">Required Skills</h3>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {skillList.length > 0 ? skillList.map((skill) => <span key={skill} className="rounded-md bg-green-100 px-2 py-0.5 text-xs font-medium text-green-800">{skill}</span>) : <span className="text-xs text-slate-400">Not specified</span>}
                  </div>
                </div>

                {/* Approval timeline (horizontal compact strip, replaces tall vertical) */}
                <div className="mt-2.5">
                  <div className="flex items-center gap-2">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-green-50 text-green-600"><FiCheckCircle className="h-4 w-4" /></span>
                    <h3 className="text-xl font-bold text-slate-900">Approval Timeline</h3>
                  </div>
                  <div className="mt-1.5 flex items-center gap-1">
                    {timelineLabels.map((label, index) => {
                      const done = index < stageIndex || (index === lastStage && r.approvalStatus === 'budget_approved');
                      const current = index === stageIndex && r.approvalStatus !== 'budget_approved';
                      const isLast = index === lastStage;
                      return (
                        <div key={label} className="flex items-center gap-1 flex-1">
                          <div className="flex items-center gap-1">
                            <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${isFailed && current ? 'border-red-500 bg-red-50 text-red-600' : done ? 'border-green-600 bg-green-600 text-white' : current ? 'border-green-500 bg-white' : 'border-thb-border bg-white'}`}>
                              {done ? <FiCheck className="h-2.5 w-2.5" /> : <span className={`h-1.5 w-1.5 rounded-full ${current ? 'bg-green-500' : 'bg-slate-200'}`} />}
                            </span>
                            <span className={`text-xs font-semibold ${current || done ? 'text-slate-900' : 'text-slate-500'}`}>{label}</span>
                          </div>
                          {!isLast && <span className={`h-px flex-1 ${done ? 'bg-green-500' : 'bg-slate-200'}`} />}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Full details (toggled by View Full Details) */}
                {showFullDetails && (
                  <div className="mt-2.5 grid auto-rows-fr gap-2 border-t border-slate-100 pt-2.5 sm:grid-cols-2">
                    <DetailField label="Experience" value={r.experienceRequired || 'Not specified'} />
                    <DetailField label="Qualification" value={r.qualification || 'Not specified'} />
                    <DetailField label="Position Type" value={r.positionType || 'Not specified'} capitalize />
                    <DetailField label="Employment Type" value={r.employmentType || 'Not specified'} capitalize />
                    <DetailField label="Budget" value={r.salaryBudget || 'Not specified'} />
                    <DetailField label="Grade" value={r.grade || 'Not specified'} />
                    <DetailField label="Location" value={r.branch ? `${r.branch.name}${r.branch.city ? ` — ${r.branch.city}` : ''}` : 'Not specified'} />
                    <DetailField label="Shift Timings" value={r.shift ? `${r.shift.name} · ${r.shift.startTime}–${r.shift.endTime}` : 'Not specified'} />
                  </div>
                )}

                {/* Req-1: Requisition history / audit log — real recorded events
                    only (AuditLog): created, submitted, resubmitted, tier
                    approvals, approved, rejected, returned (with reason),
                    edited, and the job-posting conversion. Each entry shows
                    the action label, the person who performed it, the
                    date/time and the reason/note. */}
                {approvalHistory.length > 0 && (
                  <details className="group mt-2.5 rounded-lg border border-thb-border bg-slate-50" open>
                    <summary className="flex cursor-pointer list-none items-center justify-between px-2.5 py-1.5 text-xs font-semibold text-slate-700">
                      <span>Requisition History ({approvalHistory.length})</span>
                      <span className="text-slate-400 transition group-open:rotate-90">›</span>
                    </summary>
                    <div className="space-y-1.5 border-t border-thb-border p-2">
                      {approvalHistory.map((h) => {
                        const ev = historyEventIcon(h.action);
                        return (
                          <div key={h.id} className="flex items-start gap-2 rounded-md border border-slate-100 bg-white p-2 text-xs">
                            <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md ${ev.cls}`}>{ev.icon}</span>
                            <div className="min-w-0 flex-1">
                              <p className="font-semibold text-slate-800">{h.label || h.details}</p>
                              {h.note && <p className="mt-0.5 break-words text-slate-600">Reason/Note: {h.note}</p>}
                              <p className="mt-0.5 text-slate-400">By <span className="font-medium text-slate-500">{h.actorName || h.user?.name || h.user?.email || 'System'}</span> · {new Date(h.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</p>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </details>
                )}

                {/* Actions */}
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2.5">
                  {(() => { const actions = detailActions(r); return actions.length > 0 ? actions : <span className="text-xs text-slate-400">No actions available for your role at this stage.</span>; })()}
                  <button type="button" onClick={() => setShowFullDetails((v) => !v)} className="inline-flex items-center gap-1 rounded-md border border-green-600 bg-white px-2.5 py-1 text-xs font-bold text-green-700 transition hover:bg-green-50">
                    <FiExternalLink className="h-3 w-3" />{showFullDetails ? 'Hide' : 'View Full Details'}
                  </button>
                  {(r.approvalStatus === 'draft' || r.approvalStatus === 'returned') && <button type="button" onClick={() => handleEdit(r)} className="inline-flex items-center gap-1 rounded-md border border-thb-border bg-white px-2 py-1 text-xs font-bold text-slate-700 transition hover:bg-slate-50"><FiEdit2 className="h-3 w-3" /> Edit</button>}
                  {r.approvalStatus === 'draft' && <button type="button" onClick={() => setDeleteConfirmId(r.id)} className="inline-flex items-center gap-1 rounded-md border border-red-300 bg-white px-2 py-1 text-xs font-bold text-red-600 transition hover:bg-red-50"><FiTrash2 className="h-3 w-3" /> Delete</button>}
                </div>
                {deleteConfirmId === r.id && <div className="mt-2 flex flex-col gap-2 rounded-lg border border-red-200 bg-red-50 p-2 sm:flex-row sm:items-center sm:justify-between"><p className="text-xs font-semibold text-red-700">Delete this draft requisition permanently?</p><div className="flex gap-1.5"><button type="button" onClick={() => setDeleteConfirmId(null)} className="rounded-md border border-thb-border bg-white px-2 py-1 text-xs font-semibold">Cancel</button><button type="button" onClick={() => handleDelete(r.id)} disabled={deleting} className="rounded-md bg-red-600 px-2 py-1 text-xs font-semibold text-white disabled:opacity-50">{deleting ? 'Deleting…' : 'Delete Draft'}</button></div></div>}
              </div>;
            })()}
      </section>

      {/* Hidden legacy sections kept for parity (table / mobile cards / old view panel) */}
      {viewingId && (() => {
        const item = requisitions.find(i => i.id === viewingId);
        if (!item) return null;
        return (
          <div className="hidden">
            <div className="p-6">
              <div className="flex items-center justify-between mb-6">
                <h2 className="text-lg font-semibold text-thb-text-primary">Requisition Details</h2>
                <div className="flex items-center gap-2">
                  {(item.approvalStatus === 'draft' || item.approvalStatus === 'returned') && (
                    <button onClick={() => handleEdit(item)} className="px-3 py-1.5 rounded-lg bg-green-500 text-white text-xs font-medium hover:bg-green-600 transition-colors flex items-center gap-1"><FiEdit2 className="w-3.5 h-3.5" />Edit</button>
                  )}
                  <button onClick={() => setViewingId(null)} className="p-2 rounded-lg text-thb-text-muted hover:text-thb-text-primary hover:bg-slate-100 transition-colors"><FiX className="w-5 h-5" /></button>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div><span className="text-xs font-medium text-thb-text-secondary">Req ID</span><p className="text-sm font-medium text-thb-text-primary mt-0.5">{item.requisitionId || '—'}</p></div>
                <div><span className="text-xs font-medium text-thb-text-secondary">Department</span><p className="text-sm font-medium text-thb-text-primary mt-0.5">{item.department?.name || '—'}</p></div>
                <div><span className="text-xs font-medium text-thb-text-secondary">Requested By</span><p className="text-sm font-medium text-thb-text-primary mt-0.5">{item.managerName || '—'}</p></div>
                <div><span className="text-xs font-medium text-thb-text-secondary">Designation</span><p className="text-sm font-medium text-thb-text-primary mt-0.5">{item.designation?.title || '—'}</p></div>
                <div><span className="text-xs font-medium text-thb-text-secondary">Position Type</span><p className="text-sm font-medium text-thb-text-primary mt-0.5 capitalize">{item.positionType || '—'}</p></div>
                <div><span className="text-xs font-medium text-thb-text-secondary">Openings</span><p className="text-sm font-medium text-thb-text-primary mt-0.5">{item.numberOfOpenings}</p></div>
                <div><span className="text-xs font-medium text-thb-text-secondary">Employment</span><p className="text-sm font-medium text-thb-text-primary mt-0.5 capitalize">{item.employmentType}</p></div>
                <div><span className="text-xs font-medium text-thb-text-secondary">Priority</span><p className="mt-0.5"><span className={getPriorityBadge(item.priority)}>{item.priority}</span></p></div>
                <div><span className="text-xs font-medium text-thb-text-secondary">Approval Status</span><p className="mt-0.5"><span className={getApprovalBadge(item.approvalStatus)}>{getApprovalLabel(item.approvalStatus)}</span></p></div>
                <div><span className="text-xs font-medium text-thb-text-secondary">Status</span><p className="mt-0.5"><span className={getStatusBadge(item.status)}>{item.status}</span></p></div>
                <div><span className="text-xs font-medium text-thb-text-secondary">Skills Required</span><p className="text-sm font-medium text-thb-text-primary mt-0.5">{item.skillsRequired || '—'}</p></div>
                <div><span className="text-xs font-medium text-thb-text-secondary">Experience</span><p className="text-sm font-medium text-thb-text-primary mt-0.5">{item.experienceRequired || '—'}</p></div>
                <div><span className="text-xs font-medium text-thb-text-secondary">Qualification</span><p className="text-sm font-medium text-thb-text-primary mt-0.5">{item.qualification || '—'}</p></div>
                <div><span className="text-xs font-medium text-thb-text-secondary">Salary Budget</span><p className="text-sm font-medium text-thb-text-primary mt-0.5">{item.salaryBudget || '—'}</p></div>
                <div><span className="text-xs font-medium text-thb-text-secondary">Position Closing Date</span><p className="text-sm font-medium text-thb-text-primary mt-0.5">{item.expectedJoiningDate ? new Date(item.expectedJoiningDate).toLocaleDateString() : '—'}</p></div>
              </div>
              {approvalHistory.length > 0 && (
                <div className="mt-6 pt-4 border-t border-thb-border">
                  <h3 className="text-sm font-semibold text-thb-text-primary mb-3 flex items-center gap-2"><FiClock className="w-4 h-4" />Approval History</h3>
                  <div className="space-y-2 max-h-48 overflow-y-auto">
                    {approvalHistory.map((h) => (
                      <div key={h.id} className="text-xs flex items-start gap-2 p-2 rounded-lg bg-slate-50">
                        <span className="text-thb-text-muted whitespace-nowrap">{new Date(h.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</span>
                        <span className="text-thb-text-secondary flex-1"><span className="font-semibold text-thb-text-primary">{h.label || h.details}</span>{h.actorName ? ` — ${h.actorName}` : ''}{h.note ? ` — ${h.note}` : ''}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <div className="mt-6 pt-4 border-t border-thb-border">
                <h3 className="text-sm font-semibold text-thb-text-primary mb-3">Actions</h3>
                {getApprovalButtons(item)}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Embedded Form */}
      </div>
    </div>
  );
}
