'use client';

import { useEffect, useState, useCallback, useMemo, Fragment, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
  FiPlus, FiX, FiCheck, FiXCircle, FiEdit2, FiTrash2,
  FiArrowLeft, FiRotateCcw, FiClock, FiSearch, FiBriefcase, FiCalendar,
  FiFileText, FiUsers, FiUser, FiDollarSign, FiLayers, FiCheckCircle, FiHome, FiVolume2, FiAlertTriangle, FiUpload,
} from 'react-icons/fi';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/store/authStore';
import { useCompanyContextStore } from '@/store/companyContextStore';
import {
  Avatar, LiveActivityFeed, NextStepGuideBar, OpsGuideTips, ProgressSegments, StatusPill,
  auditRowToFeedItem, priorityDot,
  type AuditFeedItem, type GuideTipDef, type NextStepGuide,
} from '@/components/recruitment/OpsConsole';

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
  // Ops Console (2026-12 mock 4): the next approval tier resolved server-side
  // — { approverType, label, eligible } drives the approval action bar and
  // the next-step guide.
  nextTier?: { approverType: string; label: string; eligible: boolean } | null;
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
// The /api/audit route is restricted to these roles (see src/app/api/audit/route.ts)
const AUDIT_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin', 'hr_manager', 'finance_admin'];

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
// Approved (green), Needs My Action (orange, for returned items), Rejected (red).
function getApprovalLabel(status: string): string {
  const map: Record<string, string> = {
    draft: 'Draft',
    pending: 'Pending',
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

// Req-2: a requisition is "Ready for Job Creation" only when it completed its
// whole approval chain (budget_approved) and no job posting exists yet — the
// label always reflects the REAL workflow state, never a guess.
function isReadyForJobCreation(r: Pick<Requisition, 'approvalStatus' | 'status' | 'jobPostingId'>): boolean {
  return r.approvalStatus === 'budget_approved' && r.status === 'approved' && !r.jobPostingId;
}
const READY_BADGE_CLS = 'inline-flex items-center gap-1 rounded-md bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-800 ring-1 ring-inset ring-emerald-200 whitespace-nowrap';

// Approval progress (mock: "2/4" green segments): maps the workflow status to
// the number of tiers already approved. pending = 0 done (tier 1 not yet
// approved), hr_approved = 1, tier_N_approved = N, budget_approved = all.
const STATUS_TO_TIER_INDEX: Record<string, number> = { pending: 0, hr_approved: 1, tier_2_approved: 2, tier_3_approved: 3, tier_4_approved: 4, tier_5_approved: 5, tier_6_approved: 6, tier_7_approved: 7, tier_8_approved: 8, tier_9_approved: 9 };
function tierProgress(status: string, totalTiers: number): number {
  if (status === 'budget_approved') return totalTiers;
  if (['draft', 'returned', 'rejected'].includes(status)) return 0;
  return Math.min(STATUS_TO_TIER_INDEX[status] ?? 0, totalTiers);
}

// A return is "mainly about the budget" when the approver's reason mentions
// money — that drives the highlighted Budget correction flow (Finance review
// returns are budget reviews by definition in this workflow).
const BUDGET_KEYWORDS = ['budget', 'salary', 'lpa', 'ctc', 'cost', 'compensation', 'pay', 'range', 'package'];
function isBudgetReturn(reason: string | null | undefined, nextTierLabel?: string): boolean {
  const text = `${reason || ''} ${nextTierLabel || ''}`.toLowerCase();
  return BUDGET_KEYWORDS.some((k) => text.includes(k));
}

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

// Detail mini-stat tile per the mock: white card, hairline border, small
// colored icon on top, gray label, bold value.
function StatTile({ label, value, icon, alert }: { label: string; value: string; icon: React.ReactNode; alert?: boolean }) {
  return (
    <div className={`min-w-0 rounded-lg border bg-white px-3 py-2 ${alert ? 'border-orange-300 bg-orange-50/60' : 'border-thb-border'}`}>
      <span className="flex h-4 items-center">{icon}</span>
      <p className="mt-0.5 text-xs text-slate-500">{label}</p>
      <p className="mt-px break-words text-sm font-bold text-slate-900" title={value}>{value}</p>
    </div>
  );
}

function DetailField({ label, value, capitalize = false }: { label: string; value: string; capitalize?: boolean }) {
  return <div className="min-w-0 rounded-lg border border-thb-border bg-white px-3 py-2"><p className="text-xs text-slate-500">{label}</p><p className={`mt-px break-words text-sm font-semibold text-thb-text-primary ${capitalize ? 'capitalize' : ''}`}>{value}</p></div>;
}

// --- Merged from mock form screen: input/badge helpers + salary range split ---
function parseSalaryRange(value: string | null | undefined): [string, string] {
  const raw = String(value || '').trim();
  if (!raw) return ['', ''];
  const idx = raw.indexOf('-');
  if (idx === -1) return [raw, ''];
  return [raw.slice(0, idx).trim(), raw.slice(idx + 1).trim()];
}
const INPUT_CLS = 'w-full rounded-lg border border-thb-border bg-white px-3 py-2 text-sm text-thb-text-primary outline-none transition placeholder:text-thb-text-muted focus:outline-none focus:ring-2 focus:ring-green-500/20 focus:border-green-400 disabled:bg-slate-50 disabled:text-thb-text-muted disabled:cursor-not-allowed';
const BADGE = 'inline-flex h-6 items-center rounded-md px-2 text-xs font-semibold';

// Console tab keys — the four Ops Console tabs from mock 4.
type ConsoleTab = 'requisitions' | 'reqinfo' | 'approval' | 'history';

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
  const canSeeAuditFeed = AUDIT_ROLES.includes(userRole);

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
  // 2026-12 Finance budget-correction flow: the budget value AS RETURNED (the
  // "previous" figure) so the highlighted Budget field can show what it was
  // versus what the requester changes it to before resubmitting.
  const [previousBudget, setPreviousBudget] = useState<string>('');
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
  const [listFilter, setListFilter] = useState<'all' | 'action' | 'pending' | 'draft' | 'approved' | 'rejected'>('all');
  // Ops Console (2026-12 mock 4): the four console tabs. Selecting a
  // requisition in the list opens the Req Info tab; Approval and History are
  // per-requisition tabs (disabled until one is selected).
  const [consoleTab, setConsoleTab] = useState<ConsoleTab>('requisitions');
  // Approval tab: the optional decision note (used by Approve / Return /
  // Reject — required for Return and Reject, optional for Approve).
  const [approvalNote, setApprovalNote] = useState('');
  const [acting, setActing] = useState(false);
  // Live Activity audit stream (right panel). Fetched from /api/audit for
  // audit-visible roles; other roles see the selected requisition's own
  // history in the feed instead.
  const [auditFeed, setAuditFeed] = useState<AuditFeedItem[]>([]);
  const [feedLoading, setFeedLoading] = useState(false);

  useEffect(() => {
    const view = searchParams.get('view');
    if (searchParams.get('new') === '1' || view === 'form') {
      setEditingId(null);
      setForm(initialForm);
      setSkillChips([]); setSkillInput(''); setSalaryMin(''); setSalaryMax('');
      setShowForm(true);
      setViewingId(null);
    } else if (view === 'list') {
      setShowForm(false);
      setViewingId(null);
    }
  }, [searchParams]);
  const [departments, setDepartments] = useState<Array<{ id: string; name: string; companyName?: string }>>([]);
  const [designations, setDesignations] = useState<Array<{ id: string; title: string; departmentId: string | null }>>([]);
  // 2026-11 requisition redesign — company-module master data (Location →
  // Branch, Shift timings → Shift, Grade → SalaryStructure names), all scoped
  // to the effective company.
  const [branches, setBranches] = useState<Array<{ id: string; name: string; city?: string | null }>>([]);
  const [shifts, setShifts] = useState<Array<{ id: string; name: string; startTime: string; endTime: string }>>([]);
  const [salaryStructures, setSalaryStructures] = useState<Array<{ id: string; name: string }>>([]);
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

  // Live Activity (audit stream): recent requisition events. Restricted to
  // audit-visible roles — for everyone else the feed falls back to the
  // selected requisition's own recorded history (see feedItems below).
  const fetchAuditFeed = useCallback(async () => {
    if (!canSeeAuditFeed) { setAuditFeed([]); return; }
    setFeedLoading(true);
    try {
      const res = await fetch('/api/audit?module=requisitions&limit=15', { headers: getAuthHeaders() });
      if (res.ok) {
        const data = await res.json();
        const rows = data.logs || data.auditLogs || data.data || [];
        setAuditFeed((Array.isArray(rows) ? rows : []).map(auditRowToFeedItem));
      } else { setAuditFeed([]); }
    } catch { setAuditFeed([]); }
    finally { setFeedLoading(false); }
  }, [canSeeAuditFeed]);

  useEffect(() => { queueMicrotask(() => fetchAuditFeed()); }, [fetchAuditFeed]);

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
    setPreviousBudget('');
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
    // Budget correction (2026-12): the value as it stood when Finance
    // returned it — shown next to the highlighted Budget field as the
    // "previous" figure while the requester corrects it.
    setPreviousBudget(item.approvalStatus === 'returned' ? (item.salaryBudget || '') : '');
    setShowForm(true);
    setViewingId(null);
    setTimeout(() => document.getElementById('crud-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
  };

  const handleCancelForm = () => {
    setShowForm(false);
    setEditingId(null);
    setEditingStatus('');
    setEditReturnReason('');
    setPreviousBudget('');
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
    // Budget-correction flow: when resubmitting a Finance return, the budget
    // must actually be revised — resubmitting the identical figure that was
    // returned would send it straight back.
    if (editingId && editingStatus === 'returned' && previousBudget && action === 'submit'
        && String(form.salaryBudget || '').trim() === String(previousBudget).trim()
        && isBudgetReturn(editReturnReason)) {
      toast.error('The budget was returned for correction — revise the highlighted Budget field before resubmitting.');
      document.getElementById('budget-correction-input')?.focus();
      return;
    }
    setSubmitting(true);
    try {
      if (editingId) {
        const res = await fetch(`/api/requisitions/${editingId}`, {
          method: 'PATCH',
          headers: getAuthHeaders(),
          body: JSON.stringify({ ...form, skillsRequired: skillChips.join(', '), action: action === 'submit' ? 'submit' : undefined }),
        });
        if (!res.ok) { const d = await res.json(); throw new Error(d.error || 'Failed'); }
        toast.success(action === 'draft' ? 'Draft saved' : (editingStatus === 'returned' ? 'Requisition corrected and resubmitted for approval' : 'Requisition submitted for HR approval'));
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
      fetchAuditFeed();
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
      if (viewingId === id) { setViewingId(null); setConsoleTab('requisitions'); }
      fetchData();
    } catch (err: unknown) { toast.error(err instanceof Error ? err.message : 'Failed to delete'); }
    finally { setDeleting(false); }
  };

  // Approval decision. `note` comes from the Approval tab's note box when
  // acting from there; quick list buttons pass undefined and reject/return
  // fall back to a required prompt.
  const handleApproval = async (id: string, action: string, note?: string) => {
    let comments = note ?? '';
    if (action === 'hr_reject' || action === 'finance_reject' || action === 'reject') {
      if (!comments.trim()) {
        comments = window.prompt('Rejection reason (required):') || '';
        if (!comments.trim()) { toast.error('Rejection reason is required'); return; }
      }
    } else if (action === 'return') {
      if (!comments.trim()) {
        comments = window.prompt('Reason for returning (required) — e.g. what the budget should be:') || '';
        if (!comments.trim()) { toast.error('Reason is required'); return; }
      }
    }
    try {
      setActing(true);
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
      setApprovalNote('');
      fetchData();
      fetchAuditFeed();
      if (viewingId === id) fetchHistory(id);
    } catch (err: unknown) { toast.error(err instanceof Error ? err.message : 'Action failed'); }
    finally { setActing(false); }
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

  // Console navigation: clicking a requisition selects it and opens Req Info.
  const handleView = (id: string) => {
    setViewingId(id);
    setApprovalNote('');
    setConsoleTab('reqinfo');
    fetchHistory(id);
  };

  const handleCreateJobPosting = async (r: Requisition) => {
    if (!isHr) { toast.error('Only HR can create job postings'); return; }
    // Req-2: only a requisition that finished its approval chain AND has no
    // job posting yet is eligible (badge and action share the same rule).
    if (!isReadyForJobCreation(r)) { toast.error('Requisition must be fully approved and not already converted to a job posting'); return; }
    // Route to the Create Jobs console in Recruitment — the console creates a
    // DRAFT job from the approved requisition, auto-filled end to end.
    router.push(`/recruitment?fromRequisition=${encodeURIComponent(r.id)}`);
    toast.success('Opening Create Jobs — a draft job is prepared from the requisition');
  };

  // Quick action buttons (list rows / My Approvals filter view)
  const getApprovalButtons = (r: Requisition) => {
    const buttons: React.ReactNode[] = [];
    const isRequester = r.hiringManagerId === user?.id;
    const nextTier: { approverType: string; label: string; eligible: boolean } | null = r.nextTier || null;

    if (nextTier?.eligible) {
      buttons.push(
        <button key="tier_approve" onClick={() => handleApproval(r.id, 'approve')} className="px-2 py-1 text-xs font-medium text-emerald-700 bg-emerald-50 rounded hover:bg-emerald-100 flex items-center gap-1">
          <FiCheck className="w-3 h-3" />Approve
        </button>,
        <button key="tier_return" onClick={() => handleApproval(r.id, 'return')} className="px-2 py-1 text-xs font-medium text-amber-700 bg-amber-50 rounded hover:bg-amber-100 flex items-center gap-1">
          <FiRotateCcw className="w-3 h-3" />Return
        </button>
      );
    } else if (isHr && r.approvalStatus === 'pending') {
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
    } else if (isFinance && r.approvalStatus === 'hr_approved') {
      buttons.push(
        <button key="fin_approve" onClick={() => handleApproval(r.id, 'finance_approve')} className="px-2 py-1 text-xs font-medium text-emerald-700 bg-emerald-50 rounded hover:bg-emerald-100 flex items-center gap-1">
          <FiCheck className="w-3 h-3" />Approve
        </button>,
        <button key="fin_reject" onClick={() => handleApproval(r.id, 'finance_reject')} className="px-2 py-1 text-xs font-medium text-red-700 bg-red-50 rounded hover:bg-red-100 flex items-center gap-1">
          <FiXCircle className="w-3 h-3" />Reject
        </button>
      );
    }

    if (isRequester && r.approvalStatus === 'returned') {
      buttons.push(
        <button key="edit_resubmit" onClick={() => handleEdit(r)} className="px-2 py-1 text-xs font-medium text-orange-700 bg-orange-50 rounded hover:bg-orange-100 flex items-center gap-1">
          <FiEdit2 className="w-3 h-3" />Fix &amp; Resubmit
        </button>
      );
    }

    return buttons.length > 0 ? <div className="flex items-center gap-1">{buttons}</div> : <span className="text-xs text-thb-text-muted">—</span>;
  };

  const needsAction = useCallback((r: Requisition) => {
    if (r.nextTier?.eligible) return true;
    if (isHr && r.approvalStatus === 'pending') return true;
    if (isFinance && r.approvalStatus === 'hr_approved') return true;
    return r.hiringManagerId === user?.id && ['draft', 'returned'].includes(r.approvalStatus);
  }, [isFinance, isHr, user?.id]);

  const filteredRequisitions = useMemo(() => {
    const query = search.trim().toLowerCase();
    return requisitions.filter((r) => {
      const matchesSearch = !query || [r.requisitionId, r.designation?.title, r.positionTitle, r.department?.name, r.managerName]
        .some((value) => String(value || '').toLowerCase().includes(query));
      const matchesFilter = listFilter === 'all'
        || (listFilter === 'action' && needsAction(r))
        || (listFilter === 'pending' && ['pending', 'hr_approved'].includes(r.approvalStatus))
        || (listFilter === 'draft' && ['draft', 'returned'].includes(r.approvalStatus))
        || (listFilter === 'approved' && r.approvalStatus === 'budget_approved')
        || (listFilter === 'rejected' && r.approvalStatus === 'rejected');
      return matchesSearch && matchesFilter;
    });
  }, [listFilter, needsAction, requisitions, search]);

  const selectedRequisition = viewingId ? (requisitions.find((r) => r.id === viewingId) || null) : null;
  const inApprovalCount = requisitions.filter((r) => ['pending', 'hr_approved'].includes(r.approvalStatus)).length;
  const approvedCount = requisitions.filter((r) => r.approvalStatus === 'budget_approved').length;
  const rejectedCount = requisitions.filter((r) => r.approvalStatus === 'rejected').length;
  const needsActionCount = requisitions.filter(needsAction).length;
  const draftCount = requisitions.filter((r) => ['draft', 'returned'].includes(r.approvalStatus)).length;

  // ─── Ops Console derived values ──────────────────────────────────────────
  const tierLabels = useMemo(() => wfTiers.map((t) => t.label || `Tier ${t.tier}`), [wfTiers]);
  const totalTiers = tierLabels.length;
  const chainText = useMemo(() => ['Draft', 'Submit', ...tierLabels, 'Approved → job posting goes live on the Jobs board'].join(' → '), [tierLabels]);

  // The audit feed: HR/Admin roles see the global requisition audit stream;
  // everyone else sees the selected requisition's own history (if any).
  const feedItems: AuditFeedItem[] = useMemo(() => {
    if (canSeeAuditFeed && auditFeed.length > 0) return auditFeed;
    if (selectedRequisition) {
      return approvalHistory.map((h) => ({
        id: h.id,
        title: h.label || h.details,
        actor: h.actorName || h.user?.name || null,
        at: h.createdAt ? new Date(h.createdAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '',
      }));
    }
    return [];
  }, [approvalHistory, auditFeed, canSeeAuditFeed, selectedRequisition]);
  const feedScope = canSeeAuditFeed && auditFeed.length > 0 ? 'all requisitions' : (selectedRequisition ? selectedRequisition.requisitionId : 'your requisitions');

  // Guide tips per console tab — the 3 mint cards from the mock, contextual
  // to what the user is looking at right now.
  const guideTips: GuideTipDef[] = useMemo(() => {
    if (consoleTab === 'requisitions') {
      return [
        { title: 'What happens:', body: chainText },
        { title: 'How to approve:', body: 'When it is your turn the row lights up with action buttons — add an optional note on the Approval tab, then Approve, Return or Reject.' },
        { title: 'Where history:', body: 'The History tab logs every action with actor, note and time — open any requisition to see its trail.' },
      ];
    }
    if (consoleTab === 'reqinfo') {
      return [
        { title: 'What happens:', body: 'This is everything the approvers review — budget, skills, rounds and dates. Drafts can be edited freely; once submitted, changes only happen through approval decisions.' },
        { title: 'Budget returns:', body: 'Finance returns are about the budget — the correction panel shows the previous figure and the approver’s note. Fix the budget and resubmit.' },
        { title: 'Where next:', body: 'Once fully approved, Create Job Posting publishes it to the Create Jobs console and it locks.' },
      ];
    }
    if (consoleTab === 'approval') {
      return [
        { title: 'How to approve:', body: 'Add an optional note and press Approve — it moves to the next tier automatically. The last approval marks it Approved.' },
        { title: 'How to return:', body: 'Returning sends it back to the requester with your note — for budget corrections, say what the figure should be. They fix it and resubmit.' },
        { title: 'How to reject:', body: 'Rejecting stops the requisition. The reviewer’s note is recorded in History for reference.' },
      ];
    }
    return [
      { title: 'Recorded automatically:', body: 'Created, submitted, approved, rejected, returned, job posting created — each event with actor, optional note and timestamp.' },
      { title: 'Who sees it:', body: 'The trail is per-requisition — approvers use it to see what already happened before deciding.' },
      { title: 'Tip:', body: 'Recent decisions also appear in the Live Activity panel on the right.' },
    ];
  }, [chainText, consoleTab]);

  // The contextual next-step guide: always tells the user what can be done
  // next based on the selected requisition, its live state and their role.
  const nextGuide: NextStepGuide | null = useMemo(() => {
    if (consoleTab === 'requisitions' || !selectedRequisition) {
      if (needsActionCount > 0) {
        return {
          headline: `${needsActionCount} requisition${needsActionCount > 1 ? 's' : ''} need${needsActionCount > 1 ? '' : 's'} your action`,
          detail: 'Open the "Needs my action" filter — approve, return or reject straight from the list, or open a requisition for the full decision bar.',
          steps: ['Filter "Needs my action"', 'Open the requisition', 'Decide on the Approval tab'],
          tone: 'action',
        };
      }
      return {
        headline: 'Pick a requisition to see its full picture',
        detail: 'Click any row to open its Req Info — details, approval timeline and history. Use New Requisition to raise one.',
        tone: 'info',
      };
    }
    const r = selectedRequisition;
    const isRequester = r.hiringManagerId === user?.id;
    const nextTier = r.nextTier || null;
    const returned = r.approvalStatus === 'returned';
    const budgetReturn = returned && isBudgetReturn(r.rejectionReason, 'budget');
    if (nextTier?.eligible) {
      const isLastTier = (STATUS_TO_TIER_INDEX[r.approvalStatus] ?? 0) >= totalTiers - 1;
      return {
        headline: `Your approval is required — ${nextTier.label}`,
        detail: isLastTier
          ? 'You are the final approver. Approving marks this requisition Approved and unlocks Create Job Posting.'
          : `Approve to send it to the next step, or Return for Changes to send it back to the requester.`,
        steps: ['Add an optional note', 'Approve — or Return with a reason'],
        tone: 'action',
      };
    }
    if (returned) {
      return {
        headline: budgetReturn ? 'Budget correction requested — update the budget and resubmit' : 'Returned for correction — update the details and resubmit',
        detail: budgetReturn
          ? `The approver returned this mainly because of the budget. Previous budget: ${r.salaryBudget || 'not specified'}. Open Edit, revise the highlighted Budget field and resubmit.`
          : `The approver returned this with a note. Open Edit, address the note and resubmit.`,
        steps: ['Open Edit', budgetReturn ? 'Fix the highlighted Budget field' : 'Fix the noted details', 'Resubmit for Approval'],
        tone: 'alert',
      };
    }
    if (r.approvalStatus === 'draft') {
      return {
        headline: isRequester ? 'Draft — submit it when ready' : 'Draft — waiting for the requester to submit',
        detail: isRequester ? 'Submit for Approval sends it to ' + (tierLabels[0] || 'the first approver') + '. You can keep editing or delete the draft.' : 'Nothing to approve yet — it has not been submitted.',
        tone: 'info',
      };
    }
    if (r.approvalStatus === 'budget_approved') {
      if (r.jobPostingId) {
        return {
          headline: 'Job posting created',
          detail: 'A job posting was already created from this requisition — continue in Recruitment → Create Jobs.',
          tone: 'info',
        };
      }
      return {
        headline: isHr ? 'Fully approved — create the job posting' : 'Fully approved',
        detail: isHr ? 'Create Job Posting converts this requisition into a draft job in the Create Jobs console — edit it there, then post it to the Portal Job Board.' : 'The job posting is created from the Create Jobs console by HR.',
        steps: isHr ? ['Create Job Posting', 'Edit the draft job', 'Post to Portal'] : undefined,
        tone: 'action',
      };
    }
    if (r.approvalStatus === 'rejected') {
      return {
        headline: 'Requisition rejected',
        detail: `The reviewer stopped this requisition${r.rejectionReason ? ` — "${r.rejectionReason}"` : ''}. The note is recorded in History for reference.`,
        tone: 'alert',
      };
    }
    // In flight, not this user's turn
    const waitingOn = r.nextTier?.label || (['pending'].includes(r.approvalStatus) ? (tierLabels[0] || 'HR') : 'the next approver');
    return {
      headline: `Waiting on ${waitingOn}`,
      detail: `It appears in the approver's queue — nothing for you to do right now. You will see the decision here and in History.`,
      tone: 'waiting',
    };
  }, [consoleTab, needsActionCount, selectedRequisition, tierLabels, totalTiers, user?.id, isHr]);

  if (showForm) {
    const roundRows = parseInterviewPlan(form.interviewPlan);
    const isBudgetEdit = editingId && editingStatus === 'returned' && isBudgetReturn(editReturnReason);
    return (
      <div className="-m-3 flex flex-col gap-2.5 bg-slate-50 p-2.5">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        {/* Breadcrumb */}
        <nav aria-label="Breadcrumb" className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-slate-500 [@media(max-height:760px)]:hidden">
          <Link href="/dashboard" className="text-slate-400 transition hover:text-green-700" aria-label="Home"><FiHome className="h-3.5 w-3.5" /></Link>
          <span className="text-slate-300">/</span>
          <Link href="/recruitment" className="transition hover:text-green-700">Recruitment</Link>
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
            requester must see WHY before they fix and resubmit. A budget return
            additionally points at the highlighted Budget field below. */}
        {editingId && editingStatus === 'returned' && (
          <div className="shrink-0 rounded-lg border border-red-200 bg-red-50 px-3 py-2 shadow-sm">
            <div className="flex items-start gap-2">
              <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-red-100 text-red-600"><FiAlertTriangle className="h-3.5 w-3.5" /></span>
              <div className="min-w-0">
                <p className="text-xs font-bold text-red-700">This requisition was returned for correction — please update it and resubmit.</p>
                <p className="mt-0.5 break-words text-xs text-red-600"><span className="font-semibold">Approver’s reason:</span> {editReturnReason || 'No reason was provided.'}</p>
                {isBudgetEdit && (
                  <p className="mt-1 rounded-md bg-white/70 px-2 py-1 text-xs font-semibold text-orange-700">
                    Budget correction: the figure when returned was <span className="font-bold">{previousBudget || 'not specified'}</span> — revise the highlighted Budget field below and resubmit.
                  </p>
                )}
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
              {isBudgetEdit && <span className="inline-flex h-6 items-center gap-1 rounded-md bg-orange-100 px-2 text-xs font-bold text-orange-700 ring-1 ring-orange-200"><FiAlertTriangle className="h-3 w-3" />Correction needed</span>}
            </div>
            <div className="mt-2 grid grid-cols-[118px_minmax(0,1fr)] items-center gap-x-2.5 gap-y-1">
              <label className={`text-xs font-semibold ${isBudgetEdit ? 'text-orange-700' : 'text-slate-600'}`}>Budget <span className="text-red-500">*</span>{isBudgetEdit && <span className="ml-1 rounded bg-orange-100 px-1.5 py-0.5 text-[10px] font-bold text-orange-700">Fix this</span>}</label>
              <div>
                {isBudgetEdit && (
                  /* Budget correction highlight (2026-12 Finance return flow):
                     previous figure + the approver's note, right where the
                     change happens — what it was vs. what it should be. */
                  <div id="budget-correction" className="mb-1.5 rounded-lg border border-orange-300 bg-orange-50 px-2.5 py-2">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="font-bold text-orange-800">Budget correction requested</span>
                      <span className="text-slate-500">·</span>
                      <span className="text-slate-600">Previous:</span>
                      <span className="rounded-md bg-white px-1.5 py-0.5 font-bold text-slate-700 line-through decoration-orange-400 decoration-2">{previousBudget || 'not specified'}</span>
                      <span className="text-slate-600">→</span>
                      <span className="rounded-md bg-white px-1.5 py-0.5 font-bold text-emerald-700">new figure</span>
                    </div>
                    {editReturnReason && <p className="mt-1 break-words text-xs text-orange-700"><span className="font-semibold">Approver’s note:</span> {editReturnReason}</p>}
                    <p className="mt-1 text-xs font-semibold text-orange-800">Enter the corrected budget below — resubmitting the same figure is blocked.</p>
                  </div>
                )}
                <input
                  id="budget-correction-input"
                  value={form.salaryBudget}
                  onChange={(e) => setForm({ ...form, salaryBudget: e.target.value })}
                  placeholder="e.g. 8-12 LPA"
                  aria-label="Budget"
                  className={isBudgetEdit
                    ? 'w-full rounded-lg border-2 border-orange-400 bg-orange-50/60 px-3 py-2 text-sm font-bold text-thb-text-primary outline-none ring-2 ring-orange-200 transition placeholder:font-normal placeholder:text-slate-400 focus:border-orange-500 focus:ring-orange-300'
                    : INPUT_CLS}
                />
                <p className={`mt-0.5 text-xs ${isBudgetEdit ? 'font-semibold text-orange-700' : 'text-slate-400'}`}>
                  {isBudgetEdit
                    ? `Was ${previousBudget || 'not specified'} when returned — revise it so Finance can approve.`
                    : `Single budget figure for this requisition (company context: ${branches.length ? 'linked' : 'company scope applies'}).`}
                </p>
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

  /* ─── Ops Console (2026-12 mock 4): green & white console — guide tips,
     tabbed Requisitions / Req Info / Approval / History workspace and the
     Live Activity audit stream on the right. ─── */
  return (
    <div className="-m-3 flex flex-col bg-slate-50 p-2.5">
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        {/* Breadcrumb */}
        <nav aria-label="Breadcrumb" className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-slate-500">
          <Link href="/dashboard" className="text-slate-400 transition hover:text-green-700" aria-label="Home"><FiHome className="h-3.5 w-3.5" /></Link>
          <span className="text-slate-300">/</span>
          <Link href="/recruitment" className="transition hover:text-green-700">Recruitment</Link>
          <span className="text-slate-300">/</span>
          <span className="font-semibold text-green-700">Requisitions</span>
        </nav>

        {/* Console header: title + records pill + search + New Requisition */}
        <div className="flex flex-col gap-2 rounded-xl border border-emerald-100 bg-white px-3 py-2.5 shadow-sm sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-600 font-bold text-white">3B</span>
            <div>
              <h1 className="text-xl font-bold leading-tight text-slate-900">Requisitions</h1>
              <p className="text-xs text-slate-500"><span className="rounded-full bg-emerald-50 px-1.5 py-0.5 font-bold text-emerald-700">{requisitions.length}</span> records · {needsActionCount} need{needsActionCount === 1 ? 's' : ''} your action</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[180px] flex-1 sm:w-56 sm:flex-none">
              <FiSearch className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search REQ, department, requester…"
                aria-label="Search requisitions"
                className="w-full rounded-lg border border-emerald-100 bg-emerald-50/50 py-2 pl-8 pr-3 text-sm text-thb-text-primary outline-none transition placeholder:text-slate-400 focus:border-emerald-400 focus:bg-white focus:ring-2 focus:ring-emerald-500/15"
              />
            </div>
            {(managerDepartment || isHr) && (
              <button type="button" onClick={handleAddNew} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700">
                <FiPlus className="h-4 w-4" />New Requisition
              </button>
            )}
          </div>
        </div>

        {/* Console tabs */}
        <div className="flex items-end gap-1 overflow-x-auto rounded-xl border border-emerald-100 bg-white px-2 pt-1.5 shadow-sm" role="tablist" aria-label="Console sections">
          {([
            ['requisitions', 'Requisitions'],
            ['reqinfo', 'Req Info'],
            ['approval', 'Approval'],
            ['history', 'History'],
          ] as Array<[ConsoleTab, string]>).map(([key, label]) => {
            const needsSelection = key !== 'requisitions';
            const disabled = needsSelection && !selectedRequisition;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={consoleTab === key}
                disabled={disabled}
                onClick={() => { setConsoleTab(key); if (selectedRequisition) fetchHistory(selectedRequisition.id); }}
                className={`whitespace-nowrap rounded-t-lg px-3.5 py-2 text-sm font-bold transition ${consoleTab === key
                  ? 'bg-emerald-50 text-emerald-700 shadow-[inset_0_-2px_0_0_#059669]'
                  : disabled
                    ? 'cursor-not-allowed text-slate-300'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}`}
              >
                {label}
                {key === 'requisitions' && needsActionCount > 0 && <span className="ml-1.5 rounded-full bg-emerald-600 px-1.5 py-0.5 text-[10px] font-bold text-white">{needsActionCount}</span>}
              </button>
            );
          })}
        </div>

        {/* Workspace: main column + Live Activity */}
        <div className="flex min-w-0 flex-1 flex-col gap-2.5 lg:flex-row">
          <div className="flex min-w-0 flex-1 flex-col gap-2.5">
            {/* Guide tips — 3 mint cards */}
            <OpsGuideTips tips={guideTips} />

            {/* Contextual next-step guide */}
            <NextStepGuideBar guide={nextGuide} />

            {/* ═══ REQUISITIONS TAB — the list ═══ */}
            {consoleTab === 'requisitions' && (
              <section aria-label="Requisition list" className="overflow-hidden rounded-xl border border-emerald-100 bg-white shadow-sm">
                {/* Filter pills */}
                <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-100 px-3 py-2">
                  {([['all', `All (${requisitions.length})`], ['action', `Needs my action (${needsActionCount})`], ['pending', `Pending (${inApprovalCount})`], ['draft', `Drafts (${draftCount})`], ['approved', `Approved (${approvedCount})`], ['rejected', `Rejected (${rejectedCount})`]] as Array<[typeof listFilter, string]>).map(([key, label]) => (
                    <button key={key} type="button" onClick={() => setListFilter(key)} className={`rounded-full px-2.5 py-1 text-xs font-semibold transition ${listFilter === key ? 'bg-emerald-600 text-white shadow-sm' : 'border border-thb-border bg-white text-slate-700 hover:border-emerald-400 hover:text-emerald-700'}`}>{label}</button>
                  ))}
                </div>
                {/* Table */}
                <div className="overflow-x-auto">
                  <div className="min-w-[880px]">
                    <div className={`grid ${listFilter === 'action' ? 'grid-cols-[96px_minmax(0,1fr)_150px_90px_110px_120px_150px]' : 'grid-cols-[96px_minmax(0,1fr)_150px_90px_110px_120px]'} items-center gap-2 border-b border-slate-100 bg-emerald-50/60 px-3 py-2 text-[11px] font-bold uppercase tracking-wide text-emerald-800`}>
                      <span>REQ ID</span><span>Position</span><span>Requested by</span><span className="text-center">Priority</span><span className="text-center">Approval</span><span className="text-center">Status</span>{listFilter === 'action' && <span className="text-center">Actions</span>}
                    </div>
                    <div className="divide-y divide-slate-50">
                      {loading ? Array.from({ length: 5 }).map((_, i) => <div key={i} className="h-14 animate-pulse bg-slate-50" />) : filteredRequisitions.length === 0 ? (
                        <div className="px-4 py-12 text-center">
                          <FiSearch className="mx-auto h-6 w-6 text-slate-300" />
                          <p className="mt-2 text-sm font-semibold text-slate-700">No matching requisitions</p>
                          <p className="mt-1 text-xs text-slate-400">Try another search or filter.</p>
                        </div>
                      ) : filteredRequisitions.map((r) => {
                        const selected = selectedRequisition?.id === r.id;
                        const pr = priorityDot(r.priority);
                        const ready = isReadyForJobCreation(r);
                        return (
                          <div
                            role="button" tabIndex={0} key={r.id}
                            onClick={() => handleView(r.id)}
                            onKeyDown={(e) => { if (e.key === 'Enter') handleView(r.id); }}
                            className={`grid min-h-[54px] w-full cursor-pointer ${listFilter === 'action' ? 'grid-cols-[96px_minmax(0,1fr)_150px_90px_110px_120px_150px]' : 'grid-cols-[96px_minmax(0,1fr)_150px_90px_110px_120px]'} items-center gap-2 px-3 py-2 text-left transition ${selected ? 'bg-emerald-50' : 'bg-white hover:bg-emerald-50/40'}`}
                          >
                            <span className="break-all text-xs font-bold text-emerald-700" title={r.requisitionId || '—'}>{r.requisitionId || '—'}</span>
                            <span className="min-w-0">
                              <span className="block truncate text-sm font-bold text-slate-900" title={r.designation?.title || r.positionTitle || 'Position not specified'}>{r.designation?.title || r.positionTitle || 'Position not specified'}</span>
                              <span className="block truncate text-xs text-slate-500">{r.department?.name || 'Department not specified'}</span>
                            </span>
                            <span className="flex min-w-0 items-center gap-1.5">
                              <Avatar name={r.managerName || '?'} size="sm" />
                              <span className="truncate text-xs font-semibold text-slate-700" title={r.managerName || '—'}>{r.managerName || '—'}</span>
                            </span>
                            <span className="flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-600"><span className={`h-2 w-2 rounded-full ${pr.cls}`} aria-hidden />{pr.label}</span>
                            <span className="flex justify-center"><ProgressSegments done={tierProgress(r.approvalStatus, totalTiers)} total={totalTiers} /></span>
                            <span className="flex flex-col items-center justify-center gap-0.5">
                              <StatusPill status={r.approvalStatus} label={getApprovalLabel(r.approvalStatus)} />
                              {ready && <span className={READY_BADGE_CLS}><FiBriefcase className="h-3 w-3" />Ready for Job</span>}
                            </span>
                            {listFilter === 'action' && <div className="flex flex-wrap items-center justify-center gap-1" onClick={(e) => e.stopPropagation()}>{getApprovalButtons(r)}</div>}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
                <div className="border-t border-slate-100 bg-emerald-50/40 px-3 py-2 text-[11px] font-semibold text-emerald-800">Click any row to open its Req Info — Req Info, Approval and History tabs fill with that requisition.</div>
              </section>
            )}

            {/* ═══ REQ INFO TAB — the detail screen ═══ */}
            {consoleTab === 'reqinfo' && (!selectedRequisition ? (
              <section aria-label="No requisition selected" className="rounded-xl border border-emerald-100 bg-white px-4 py-16 text-center shadow-sm">
                <FiFileText className="mx-auto h-8 w-8 text-slate-300" />
                <p className="mt-2 text-sm font-bold text-slate-700">No requisition selected</p>
                <p className="mt-1 text-xs text-slate-400">Go back to the Requisitions tab and click a row to open its full details here.</p>
                <button type="button" onClick={() => setConsoleTab('requisitions')} className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700"><FiArrowLeft className="h-3.5 w-3.5" />Back to the list</button>
              </section>
            ) : (() => {
              const r = selectedRequisition;
              const skillList = (r.skillsRequired || '').split(',').map(s => s.trim()).filter(Boolean);
              const rounds = parseInterviewPlan(r.interviewPlan || '[]');
              const returned = r.approvalStatus === 'returned';
              const budgetReturn = returned && isBudgetReturn(r.rejectionReason, 'budget');
              const isRequester = r.hiringManagerId === user?.id;
              return (
                <section aria-label="Requisition info" className="overflow-hidden rounded-xl border border-emerald-100 bg-white shadow-sm">
                  {/* Green header band */}
                  <div className="flex flex-col gap-2 bg-emerald-600 px-4 py-3 text-white sm:flex-row sm:items-start sm:justify-between">
                    <div className="flex min-w-0 items-start gap-2.5">
                      <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white/15 font-bold">3B</span>
                      <div className="min-w-0">
                        <p className="text-xs font-bold uppercase tracking-wide text-emerald-100">{r.requisitionId || 'REQUISITION'}</p>
                        <h2 className="break-words text-xl font-bold leading-tight">{r.designation?.title || r.positionTitle || 'Position not specified'}</h2>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-emerald-50">
                          <span className="inline-flex items-center gap-1.5"><Avatar name={r.managerName || '?'} size="sm" />Requested by {r.managerName || '—'}</span>
                          <span>{r.department?.name || 'Department not specified'}</span>
                        </div>
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center rounded-full bg-white/90 px-2.5 py-1 text-xs font-bold text-emerald-700">{getApprovalLabel(r.approvalStatus)}</span>
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-1 text-xs font-semibold capitalize"><span className={`h-2 w-2 rounded-full ${priorityDot(r.priority).cls}`} aria-hidden />{r.priority} Priority</span>
                      {isReadyForJobCreation(r) && <span className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-xs font-bold text-emerald-700"><FiBriefcase className="h-3 w-3" />Ready for Job</span>}
                    </div>
                  </div>

                  <div className="flex flex-col gap-3 p-3">
                    {/* Budget correction panel — Finance returned this mainly
                        for the budget: previous figure vs. what it should be. */}
                    {returned && (
                      <div className="rounded-lg border-2 border-orange-300 bg-orange-50 px-3 py-3">
                        <div className="flex items-start gap-2">
                          <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-orange-500 text-white"><FiAlertTriangle className="h-4 w-4" /></span>
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-bold text-orange-800">{budgetReturn ? 'Budget correction requested — Finance review' : 'Returned for correction'}</p>
                            <p className="mt-0.5 break-words text-xs text-orange-700"><span className="font-semibold">Approver’s note:</span> {r.rejectionReason || 'No reason was provided.'}</p>
                            {budgetReturn && (
                              <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-white px-2.5 py-2">
                                <span className="text-xs font-semibold text-slate-500">Previous budget:</span>
                                <span className="rounded-md bg-slate-100 px-2 py-0.5 text-sm font-bold text-slate-600 line-through decoration-orange-400 decoration-2">{r.salaryBudget || 'not specified'}</span>
                                <span className="text-slate-400">→</span>
                                <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-sm font-bold text-emerald-700 ring-1 ring-emerald-200">corrected figure goes here</span>
                                {isRequester && (
                                  <button type="button" onClick={() => handleEdit(r)} className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-orange-500 px-3 py-1.5 text-xs font-bold text-white shadow-sm hover:bg-orange-600">
                                    <FiEdit2 className="h-3.5 w-3.5" />Edit budget &amp; resubmit
                                  </button>
                                )}
                              </div>
                            )}
                            {!budgetReturn && isRequester && (
                              <button type="button" onClick={() => handleEdit(r)} className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-orange-500 px-3 py-1.5 text-xs font-bold text-white shadow-sm hover:bg-orange-600">
                                <FiEdit2 className="h-3.5 w-3.5" />Fix &amp; resubmit
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Mini stat tiles */}
                    <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                      <StatTile label="OPENINGS" value={String(r.numberOfOpenings)} icon={<FiUsers className="h-3.5 w-3.5 text-emerald-600" />} />
                      <StatTile label="BUDGET" value={r.salaryBudget || 'Not specified'} icon={<FiDollarSign className={`h-3.5 w-3.5 ${budgetReturn ? 'text-orange-500' : 'text-amber-500'}`} />} alert={budgetReturn} />
                      <StatTile label="CLOSING DATE" value={r.expectedJoiningDate ? new Date(r.expectedJoiningDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'Not specified'} icon={<FiCalendar className="h-3.5 w-3.5 text-emerald-600" />} />
                      <StatTile label="INTERVIEW ROUNDS" value={String(rounds.length)} icon={<FiLayers className="h-3.5 w-3.5 text-emerald-600" />} />
                    </div>

                    {/* Action row */}
                    <div className="flex flex-wrap items-center gap-2">
                      {isHr && isReadyForJobCreation(r) && (
                        <button type="button" onClick={() => handleCreateJobPosting(r)} className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700">
                          <FiPlus className="h-4 w-4" />Create Job Posting
                        </button>
                      )}
                      {(r.approvalStatus === 'draft' || r.approvalStatus === 'returned') && isRequester && (
                        <button type="button" onClick={() => handleEdit(r)} className="inline-flex items-center gap-2 rounded-lg border border-emerald-300 bg-white px-4 py-2 text-sm font-bold text-emerald-700 transition hover:bg-emerald-50">
                          <FiEdit2 className="h-4 w-4" />{r.approvalStatus === 'returned' ? 'Fix & Resubmit' : 'Edit draft'}
                        </button>
                      )}
                      {r.approvalStatus === 'draft' && isRequester && (
                        <button type="button" onClick={() => setDeleteConfirmId(r.id)} className="inline-flex items-center gap-2 rounded-lg border border-red-300 bg-white px-4 py-2 text-sm font-bold text-red-600 transition hover:bg-red-50">
                          <FiTrash2 className="h-4 w-4" />Delete Draft
                        </button>
                      )}
                      {r.jobPostingId && (
                        <Link href="/recruitment?tab=jobs" className="inline-flex items-center gap-1.5 rounded-lg border border-thb-border bg-white px-3 py-2 text-xs font-bold text-slate-600 transition hover:bg-slate-50">
                          <FiBriefcase className="h-3.5 w-3.5 text-emerald-600" />Job posting created — open Create Jobs
                        </Link>
                      )}
                    </div>
                    {deleteConfirmId === r.id && (
                      <div className="flex flex-col gap-2 rounded-lg border border-red-200 bg-red-50 p-2.5 sm:flex-row sm:items-center sm:justify-between">
                        <p className="text-xs font-semibold text-red-700">Delete this draft requisition permanently?</p>
                        <div className="flex gap-1.5">
                          <button type="button" onClick={() => setDeleteConfirmId(null)} className="rounded-md border border-thb-border bg-white px-2.5 py-1 text-xs font-semibold">Cancel</button>
                          <button type="button" onClick={() => handleDelete(r.id)} disabled={deleting} className="rounded-md bg-red-600 px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-50">{deleting ? 'Deleting…' : 'Delete Draft'}</button>
                        </div>
                      </div>
                    )}

                    {/* Required skills */}
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">REQUIRED SKILLS</h3>
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {skillList.length > 0 ? skillList.map((skill) => <span key={skill} className="rounded-md bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">{skill}</span>) : <span className="text-xs text-slate-400">Not specified</span>}
                      </div>
                    </div>

                    {/* Interview rounds */}
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">INTERVIEW ROUNDS</h3>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {rounds.length > 0 ? rounds.map((round, i) => (
                          <span key={i} className="inline-flex items-center gap-1.5 rounded-lg border border-thb-border bg-white px-2.5 py-1 text-xs font-semibold text-slate-700">
                            <span className="flex h-4 w-4 items-center justify-center rounded-full bg-emerald-600 text-[9px] font-bold text-white">{i + 1}</span>
                            {round.name} <span className="capitalize text-slate-400">· {round.type}</span>
                          </span>
                        )) : <span className="text-xs text-slate-400">Not specified</span>}
                      </div>
                    </div>

                    {/* Full details grid */}
                    <div className="grid auto-rows-fr gap-2 border-t border-slate-100 pt-3 sm:grid-cols-2 lg:grid-cols-4">
                      <DetailField label="Experience" value={r.experienceRequired || 'Not specified'} />
                      <DetailField label="Qualification" value={r.qualification || 'Not specified'} />
                      <DetailField label="Position Type" value={r.positionType || 'Not specified'} capitalize />
                      <DetailField label="Employment Type" value={r.employmentType || 'Not specified'} capitalize />
                      <DetailField label="Budget" value={r.salaryBudget || 'Not specified'} />
                      <DetailField label="Grade" value={r.grade || 'Not specified'} />
                      <DetailField label="Location" value={r.branch ? `${r.branch.name}${r.branch.city ? ` — ${r.branch.city}` : ''}` : 'Not specified'} />
                      <DetailField label="Shift Timings" value={r.shift ? `${r.shift.name} · ${r.shift.startTime}–${r.shift.endTime}` : 'Not specified'} />
                    </div>

                    {/* Tip banner */}
                    <p className="rounded-lg border border-emerald-100 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-900">
                      <span className="font-bold">Tip:</span> drafts can be edited freely — once submitted, details are locked and changes happen only through the approval decisions.
                    </p>
                  </div>
                </section>
              );
            })())}

            {/* ═══ APPROVAL TAB — decision bar + timeline + stage guide ═══ */}
            {consoleTab === 'approval' && (!selectedRequisition ? (
              <section aria-label="No requisition selected" className="rounded-xl border border-emerald-100 bg-white px-4 py-16 text-center shadow-sm">
                <FiCheckCircle className="mx-auto h-8 w-8 text-slate-300" />
                <p className="mt-2 text-sm font-bold text-slate-700">No requisition selected</p>
                <p className="mt-1 text-xs text-slate-400">Select a requisition first — its approval timeline and decision bar appear here.</p>
                <button type="button" onClick={() => setConsoleTab('requisitions')} className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700"><FiArrowLeft className="h-3.5 w-3.5" />Back to the list</button>
              </section>
            ) : (() => {
              const r = selectedRequisition;
              const nextTier = r.nextTier || null;
              const isRequester = r.hiringManagerId === user?.id;
              // Stage position follows the tenant's configured chain.
              const timelineLabels = ['Submitted', ...tierLabels, 'Job Posting'];
              const lastStage = timelineLabels.length - 1;
              const stageIndex = r.approvalStatus === 'budget_approved' ? lastStage : Math.min((STATUS_TO_TIER_INDEX[r.approvalStatus] ?? 0) + 1, lastStage);
              const isFailed = r.approvalStatus === 'rejected';
              const isReturned = r.approvalStatus === 'returned';
              // Resolve the most relevant history entry per step (keyword match
              // against the recorded audit trail, mock wording as fallback).
              const findH = (keywords: string[]) => approvalHistory.find((h) => keywords.some((k) => `${h.action} ${h.module} ${h.details}`.toLowerCase().includes(k)));
              return (
                <div className="flex flex-col gap-2.5">
                  {/* Decision bar — only for the current tier's approver */}
                  {nextTier?.eligible ? (
                    <div className="rounded-xl border-2 border-emerald-300 bg-emerald-50 px-3 py-3 shadow-sm">
                      <p className="text-sm font-bold text-emerald-900">Your approval is required — {nextTier.label}</p>
                      <p className="mt-0.5 text-xs text-emerald-800">Approve to send it to the next step, or Return for Changes to send it back to the requester with your note.</p>
                      <textarea
                        value={approvalNote}
                        onChange={(e) => setApprovalNote(e.target.value)}
                        placeholder="Approval note (optional — required for Return / Reject). For budget returns, say what the figure should be."
                        rows={2}
                        aria-label="Approval note"
                        className="mt-2 w-full rounded-lg border border-emerald-200 bg-white px-3 py-2 text-sm text-thb-text-primary outline-none transition placeholder:text-slate-400 focus:border-emerald-400 focus:ring-2 focus:ring-emerald-500/15"
                      />
                      <div className="mt-2 flex flex-wrap gap-2">
                        <button type="button" disabled={acting} onClick={() => handleApproval(r.id, 'approve', approvalNote)} className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-50"><FiCheck className="h-4 w-4" />Approve</button>
                        <button type="button" disabled={acting} onClick={() => handleApproval(r.id, 'return', approvalNote)} className="inline-flex items-center gap-2 rounded-lg border border-amber-300 bg-white px-4 py-2 text-sm font-bold text-amber-700 transition hover:bg-amber-50 disabled:opacity-50"><FiRotateCcw className="h-4 w-4" />Return for Changes</button>
                        <button type="button" disabled={acting} onClick={() => handleApproval(r.id, 'reject', approvalNote)} className="inline-flex items-center gap-2 rounded-lg border border-red-300 bg-white px-4 py-2 text-sm font-bold text-red-600 transition hover:bg-red-50 disabled:opacity-50"><FiXCircle className="h-4 w-4" />Reject</button>
                      </div>
                      <p className="mt-1.5 text-[11px] text-emerald-700">This bar appears when the current step's approver role matches yours — your decision is recorded in History with your note.</p>
                    </div>
                  ) : isReturned && isRequester ? (
                    <div className="rounded-xl border-2 border-orange-300 bg-orange-50 px-3 py-3 shadow-sm">
                      <p className="text-sm font-bold text-orange-900">Returned for correction — action needed on your side</p>
                      <p className="mt-0.5 break-words text-xs text-orange-800"><span className="font-semibold">Approver’s note:</span> {r.rejectionReason || 'No reason was provided.'}</p>
                      <button type="button" onClick={() => handleEdit(r)} className="mt-2 inline-flex items-center gap-2 rounded-lg bg-orange-500 px-4 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-orange-600">
                        <FiEdit2 className="h-4 w-4" />{isBudgetReturn(r.rejectionReason, 'budget') ? 'Fix the budget & resubmit' : 'Fix & resubmit'}
                      </button>
                    </div>
                  ) : (
                    <div className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 shadow-sm">
                      <p className="text-sm font-bold text-slate-800">{r.nextTier ? `Waiting on ${r.nextTier.label}` : 'No approval action available for your role at this stage.'}</p>
                      <p className="mt-0.5 text-xs text-slate-500">{r.nextTier ? 'It appears in the approver&rsquo;s queue — nothing for you to do right now.' : 'The stage guidance cards below explain where this requisition stands.'}</p>
                    </div>
                  )}

                  {/* Vertical timeline */}
                  <section aria-label="Approval timeline" className="rounded-xl border border-emerald-100 bg-white px-3 py-3 shadow-sm">
                    <h3 className="text-sm font-bold text-slate-900">APPROVAL TIMELINE</h3>
                    <ol className="mt-2 space-y-0">
                      {timelineLabels.map((label, index) => {
                        const done = index < stageIndex || (index === lastStage && r.approvalStatus === 'budget_approved');
                        const current = index === stageIndex && r.approvalStatus !== 'budget_approved' && !isFailed && !isReturned;
                        const failedHere = isFailed && current;
                        const returnedHere = isReturned && index === 1;
                        // Per-step history entry (Submitted step → submit entry;
                        // tier i → tier/HR/Finance approval entries; last → job posting).
                        const entry = index === 0
                          ? findH(['submit', 'created'])
                          : index === lastStage
                            ? findH(['job posting', 'job_posting'])
                            : findH(index === 1 ? ['hr', 'tier 1'] : index === 2 ? ['finance', 'budget', 'tier 2'] : [`tier ${index}`]);
                        const when = entry?.createdAt ? new Date(entry.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : null;
                        const desc = entry
                          ? `${entry.note || entry.details}${entry.actorName ? ` — ${entry.actorName}` : ''}${when ? ` · ${when}` : ''}`
                          : index === 0
                            ? 'Requested by ' + (r.managerName || 'the requester') + ' — left the draft stage'
                            : index === lastStage
                              ? r.jobPostingId ? 'Created — see Create Jobs' : 'Unlocked by final approval'
                              : done ? 'Approved' : current ? `Approver: ${label.includes('Finance') ? 'Finance Team' : label.includes('HR') ? 'HR Team' : label}` : 'Waiting';
                        return (
                          <li key={label + index} className="flex gap-2.5">
                            <div className="flex flex-col items-center">
                              <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px] font-bold ${failedHere ? 'border-red-500 bg-red-100 text-red-600' : returnedHere ? 'border-orange-500 bg-orange-100 text-orange-600' : done ? 'border-emerald-600 bg-emerald-600 text-white' : current ? 'border-emerald-500 bg-white text-emerald-600' : 'border-slate-200 bg-white text-slate-300'}`}>
                                {done ? <FiCheck className="h-3 w-3" /> : failedHere ? <FiXCircle className="h-3 w-3" /> : returnedHere ? <FiRotateCcw className="h-3 w-3" /> : index + 1}
                              </span>
                              {index < timelineLabels.length - 1 && <span className={`w-px flex-1 ${done ? 'bg-emerald-400' : 'bg-slate-200'}`} />}
                            </div>
                            <div className={`min-w-0 pb-3 ${index === timelineLabels.length - 1 ? 'pb-0' : ''}`}>
                              <p className={`text-sm font-bold ${current ? 'text-emerald-800' : done ? 'text-slate-900' : 'text-slate-500'}`}>{label}{failedHere ? ' — Rejected' : ''}{returnedHere ? ' — Returned' : ''}</p>
                              <p className="break-words text-xs text-slate-500">{desc}</p>
                            </div>
                          </li>
                        );
                      })}
                    </ol>
                  </section>

                  {/* Stage guidance cards */}
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div className="rounded-lg border border-thb-border bg-white px-3 py-2.5">
                      <p className="flex items-center gap-1.5 text-xs font-bold text-slate-800"><span className={`${BADGE} bg-slate-100 text-slate-600`}>Draft</span></p>
                      <p className="mt-1 text-xs leading-5 text-slate-600">Submit for Approval sends it to {tierLabels[0] || 'HR Review'}. Delete Draft removes it permanently.</p>
                    </div>
                    <div className="rounded-lg border border-thb-border bg-white px-3 py-2.5">
                      <p className="flex items-center gap-1.5 text-xs font-bold text-slate-800"><span className={`${BADGE} bg-sky-100 text-sky-700`}>Waiting</span></p>
                      <p className="mt-1 text-xs leading-5 text-slate-600">Waiting on {r.nextTier?.label || 'the current approver'} — it appears in their approval queue, nothing for you to do.</p>
                    </div>
                    <div className="rounded-lg border border-thb-border bg-white px-3 py-2.5">
                      <p className="flex items-center gap-1.5 text-xs font-bold text-slate-800"><span className={`${BADGE} bg-emerald-100 text-emerald-700`}>Final approval</span></p>
                      <p className="mt-1 text-xs leading-5 text-slate-600">Approving the last step marks it Approved and unlocks Create Job Posting.</p>
                    </div>
                    <div className="rounded-lg border border-thb-border bg-white px-3 py-2.5">
                      <p className="flex items-center gap-1.5 text-xs font-bold text-slate-800"><span className={`${BADGE} bg-red-100 text-red-700`}>Rejected</span></p>
                      <p className="mt-1 text-xs leading-5 text-slate-600">Requisition stops — the reviewer’s note is recorded in History for reference.</p>
                    </div>
                  </div>
                </div>
              );
            })())}

            {/* ═══ HISTORY TAB — the audit trail ═══ */}
            {consoleTab === 'history' && (
              <section aria-label="Requisition history" className="rounded-xl border border-emerald-100 bg-white shadow-sm">
                <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2.5">
                  <h3 className="text-sm font-bold text-slate-900">History {selectedRequisition ? `— ${selectedRequisition.requisitionId}` : ''}</h3>
                  {selectedRequisition && <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">{approvalHistory.length} EVENTS</span>}
                </div>
                <div className="max-h-[520px] space-y-1.5 overflow-y-auto p-2.5">
                  {!selectedRequisition ? (
                    <p className="px-2 py-8 text-center text-xs text-slate-400">Select a requisition in the Requisitions tab — its recorded events appear here.</p>
                  ) : loading ? (
                    Array.from({ length: 4 }).map((_, i) => <div key={i} className="h-12 animate-pulse rounded-lg bg-slate-100" />)
                  ) : approvalHistory.length === 0 ? (
                    <p className="px-2 py-8 text-center text-xs text-slate-400">No recorded events yet.</p>
                  ) : approvalHistory.map((h) => {
                    const ev = historyEventIcon(h.action);
                    return (
                      <div key={h.id} className="flex items-start gap-2 rounded-lg border border-slate-100 bg-white p-2.5">
                        <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${ev.cls}`}>{ev.icon}</span>
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-bold text-slate-800">{h.label || h.details}</p>
                          {h.note && <p className="mt-0.5 break-words text-xs text-slate-600"><span className="font-semibold">Note:</span> {h.note}</p>}
                          <p className="mt-0.5 text-[11px] text-slate-400">By <span className="font-medium text-slate-500">{h.actorName || h.user?.name || h.user?.email || 'System'}</span> · {new Date(h.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</p>
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="border-t border-slate-100 bg-emerald-50/40 px-3 py-2 text-[11px] font-semibold text-emerald-800">Recorded automatically — created, submitted, approved, rejected, returned, job posting created — each with actor, optional note and timestamp.</div>
              </section>
            )}
          </div>

          {/* Live Activity — audit stream */}
          <LiveActivityFeed items={feedItems} loading={feedLoading && canSeeAuditFeed} scopeLabel={feedScope} />
        </div>
      </div>
    </div>
  );
}
