'use client';

// ============================================================================
// Manpower Requisitions — 2026-12 redesign (from the approved mock:
// requisitions_redesign.html). Indigo design language, collapsible hiring
// journey stepper, collapsible 5-tips card, full-screen Raise form and
// full-screen detail with the Approve / Return / Reject bar pinned to the
// TOP, "approved by whom" history, Finance return-for-correction with
// highlighted budget fields, and recruiter assignment after full approval.
// Class names are prefixed rq- to avoid collisions with app-wide styles.
// ============================================================================

import { useEffect, useState, useCallback, useMemo, Fragment, Suspense, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { FiArrowLeft } from 'react-icons/fi';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/store/authStore';
import { useCompanyContextStore } from '@/store/companyContextStore';

function getAuthHeaders() {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

interface Requisition {
  id: string; requisitionId: string; positionType: string; numberOfOpenings: number; employmentType: string; priority: string; approvalStatus: string; status: string;
  skillsRequired: string | null; experienceRequired: string | null; qualification: string | null; salaryBudget: string | null;
  expectedJoiningDate: string | null; interviewPlan?: string | null; companyId?: string; hiringManagerId?: string; positionTitle?: string;
  grade?: string | null; reason?: string | null; createdAt?: string;
  returnFields?: { proposedBudget?: string | null; proposedGrade?: string | null; reason?: string | null; returnedBy?: string; returnedByRole?: string; returnedAt?: string; originalBudget?: string | null; originalGrade?: string | null } | string | null;
  assignedRecruiterId?: string | null; assignedRecruiter?: { id: string; name: string; email: string } | null;
  jobPostingId?: string | null;
  // Resolved server-side (Req-4): the requesting manager's display name
  managerName?: string | null;
  nextTier?: { approverType: string; label: string; eligible: boolean; withName?: string | null; approverRoleLabel?: string; approverRole?: string } | null;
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
  user?: { name?: string; email?: string; role?: string } | null;
}

interface RecruiterOption { id: string; name: string; email: string; userId?: string | null; loginPending?: boolean }

const HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin'];
const FINANCE_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'finance_admin'];
const HIST_LABEL: Record<string, string> = { done: '✓ Completed', approved: '✓ Approved', pending: '⏳ Pending', rejected: '✕ Rejected', returned: '↩ Returned', submitted: '➔ Submitted', updated: '✎ Updated' };

// 5 tips card (from the mock — verbatim copy, collapsible)
const TIPS = [
  { icon: '✅', title: 'Job Requisition Approval', body: 'All requisitions follow a multi-level approval workflow: Manager → HR → Budget approval before posting.' },
  { icon: '💰', title: 'Budget Alignment', body: 'Ensure salary budgets align with approved departmental budgets and grade-level ranges. The form warns you live if you step outside.' },
  { icon: '📅', title: 'Timeline Planning', body: 'Set realistic tentative joining dates accounting for notice periods and interview pipeline duration.' },
  { icon: '🚦', title: 'Priority Levels', body: 'Use Low / Medium / High / Critical to signal urgency and influence recruitment timelines.' },
  { icon: '🤝', title: 'Hiring Manager Coordination', body: "Keep hiring managers informed at each approval stage to avoid delays. They're notified automatically at every step." },
];

const initialForm = {
  departmentId: '', designationId: '', positionTitle: '', positionType: 'new', numberOfOpenings: 1, employmentType: 'full-time',
  skillsRequired: '', experienceRequired: '', qualification: '', salaryBudget: '', priority: 'medium', expectedJoiningDate: '', reason: '',
  hiringManagerId: '',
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

function parseSalaryRange(value: string | null | undefined): [string, string] {
  const raw = String(value || '').trim();
  if (!raw) return ['', ''];
  const idx = raw.indexOf('-');
  if (idx === -1) return [raw, ''];
  return [raw.slice(0, idx).trim(), raw.slice(idx + 1).trim()];
}

// ─── Journey stage computation (dynamic: Submitted → configured tiers →
// Create Job Posting → Track Applications → Close Requisition) ───
const STATUS_TO_TIER: Record<string, number> = { pending: 0, hr_approved: 1, tier_2_approved: 2, tier_3_approved: 3, tier_4_approved: 4, tier_5_approved: 5, tier_6_approved: 6, tier_7_approved: 7, tier_8_approved: 8, tier_9_approved: 9 };
function journeyStages(tierLabels: string[]): string[] {
  return ['Submitted', ...tierLabels, 'Create Job Posting', 'Track Applications', 'Close Requisition'];
}
function stageIndexOf(r: Requisition, tierCount: number, total: number): number {
  const s = r.approvalStatus || 'pending';
  if (s === 'rejected') return 0; // shown with a red step chip + rejected dots
  if (['draft', 'returned', 'pending'].includes(s)) return 0;
  const tierDone = STATUS_TO_TIER[s] ?? 0;
  if (s === 'budget_approved') {
    if (r.status === 'filled' || r.status === 'closed') return total - 1;
    if (r.status === 'in_progress' || r.jobPostingId) return tierCount + 2;
    return tierCount + 1; // status 'approved' — awaiting posting creation / recruiter assignment
  }
  return Math.min(tierDone, tierCount);
}

export default function RequisitionsPage() {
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
  const { scopeQuery, effectiveCompanyId } = useCompanyContextStore();
  const companyId = effectiveCompanyId() || user?.company?.id || '';
  const userRole = user?.role || '';
  const isHr = HR_ROLES.includes(userRole);
  const isFinance = FINANCE_ROLES.includes(userRole);
  const isRecruiter = userRole === 'recruiter';
  // BUG-REC-RAISE-BUTTON (QA 2026-12): the API rejects requisition creation
  // from anyone who is not a department head/manager or HR/Admin (403), but
  // the UI still painted "+ Raise Requisition" and the "Raise your first
  // requisition" chip for recruiters/employees — a dead control that only
  // produced an error toast. Gate both on the same rule the API enforces.
  const canRaiseRequisition = isHr || userRole === 'manager';

  const [requisitions, setRequisitions] = useState<Requisition[]>([]);
  const [wfTiers, setWfTiers] = useState<Array<{ tier: number; approverType?: string; label?: string }>>([
    { tier: 1, approverType: 'hr_admin', label: 'HR Approval' },
    { tier: 2, approverType: 'finance', label: 'Finance Approval' },
  ]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [viewingId, setViewingId] = useState<string | null>(null);
  // BUG-REQ-DETAIL-LOOP (QA 2026-12): openDetailById calls router.replace with
  // ?detail=<id>; every replace hands back a NEW useSearchParams instance, so
  // the URL effect re-runs and called openDetailById again — an infinite
  // reset→fetch→replace loop that pinned the detail screen on "Loading approval
  // status…" forever (API kept 200-ing, UI never painted). The ref mirrors
  // viewingId synchronously so the effect + openDetailById can no-op when the
  // same requisition is already on screen.
  const viewingIdRef = useRef<string | null>(null);
  const [approvalHistory, setApprovalHistory] = useState<ApprovalHistoryEntry[]>([]);
  const [detailRequisition, setDetailRequisition] = useState<Requisition | null>(null);
  // Req-fix (issue 3): while the FRESH detail is being fetched we render a
  // fixed skeleton — never the stale list-row cache. This is what removed the
  // "content loads, then suddenly changes" flash when opening a requisition.
  const [detailLoading, setDetailLoading] = useState(false);
  const [form, setForm] = useState(initialForm);
  const [skillChips, setSkillChips] = useState<string[]>([]);
  const [skillInput, setSkillInput] = useState('');
  const [search, setSearch] = useState('');
  // Journey stepper: collapsible (open by default, like the mock) + step filter
  const [journeyOpen, setJourneyOpen] = useState(true);
  const [howOpen, setHowOpen] = useState(true);
  const [onbVisible, setOnbVisible] = useState(true);
  const [stepFilter, setStepFilter] = useState<number | null>(null);
  // Return-for-correction dialog state. 2026-12 (user requirement): the dialog
  // is tier-aware — Finance approval returns with proposedBudget + reason;
  // HR approval (and every other tier) returns with a comment ONLY.
  const [returnDialogId, setReturnDialogId] = useState<string | null>(null);
  const [returnDialogTier, setReturnDialogTier] = useState<string>('');
  const [returnBudget, setReturnBudget] = useState('');
  const [returnReason, setReturnReason] = useState('');
  // Recruiter assignment (HR, after full approval)
  const [recruiters, setRecruiters] = useState<RecruiterOption[]>([]);
  const [assignPickerId, setAssignPickerId] = useState('');
  const [assigning, setAssigning] = useState(false);
  const [showAssignPicker, setShowAssignPicker] = useState(false);
  // Company-module master data for the redesign dropdowns
  const [branches, setBranches] = useState<Array<{ id: string; name: string; city?: string | null }>>([]);
  const [shifts, setShifts] = useState<Array<{ id: string; name: string; startTime: string; endTime: string }>>([]);
  const [salaryStructures, setSalaryStructures] = useState<Array<{ id: string; name: string }>>([]);
  const [departments, setDepartments] = useState<Array<{ id: string; name: string; companyName?: string }>>([]);
  const [designations, setDesignations] = useState<Array<{ id: string; title: string; departmentId: string | null }>>([]);
  const [managerDepartment, setManagerDepartment] = useState<{ id: string; name: string } | null>(null);
  // 2026-12: Hiring-manager dropdown — every department head (all managers)
  const [managers, setManagers] = useState<Array<{ id: string; name: string; departmentName: string }>>([]);
  // List filters: search + department + priority + quick status chips
  const [deptFilter, setDeptFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [quickFilter, setQuickFilter] = useState<'' | 'awaiting' | 'returned' | 'mine' | 'approved'>('');

  // URL-driven views: ?new=1 opens the full-screen Raise form, ?detail=<id>
  // opens the full-screen detail. Plain /requisitions shows the list.
  useEffect(() => {
    const detailParam = searchParams.get('detail');
    if (searchParams.get('new') === '1') {
      setEditingId(null); setForm(initialForm); setSkillChips([]); setSkillInput('');
      setShowForm(true); viewingIdRef.current = null; setViewingId(null); setDetailRequisition(null);
    } else if (searchParams.get('edit') === '1') {
      // BUG-REQ-EDIT-WIPE: show the prefilled edit form without resetting it —
      // handleEdit already loaded the requisition values into state.
      setShowForm(true); viewingIdRef.current = null; setViewingId(null); setDetailRequisition(null);
    } else if (detailParam) {
      setShowForm(false); openDetailById(detailParam);
    } else if (searchParams.get('view') === 'list') {
      setShowForm(false); viewingIdRef.current = null; setViewingId(null); setDetailRequisition(null);
    }
  }, [searchParams]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!user?.id) return;
      try {
        // 2026-12 (user requirement): the Hiring-manager dropdown lists ALL
        // managers — not just department heads. Three sources are merged
        // (same qualification the Management List page uses):
        //   1. every department head (headId on the department)
        //   2. employees designated as Management (isManagement=true)
        //   3. management-level login roles (manager/admin/tenant_admin/ceo/
        //      hr_admin/super_admin)
        // The value stays the person's USER id (the approval chain addresses
        // managers by user id), with their department for the label.
        const allRows: any[] = [];
        let page = 1;
        for (;;) {
          const r = await fetch(`/api/departments?limit=500&page=${page}&noDedupe=1`, { headers: getAuthHeaders() });
          const json = await r.json().catch(() => null);
          const rows: any[] = json?.data || [];
          if (!r.ok || rows.length === 0) break;
          allRows.push(...rows);
          const total = Number(json?.pagination?.total ?? 0);
          if (rows.length < 500 || allRows.length >= total) break;
          page += 1;
        }
        const mine = allRows.find((d) => d?.head?.userId === user.id);
        if (!cancelled && mine) setManagerDepartment({ id: mine.id, name: mine.name });

        const seenMgr = new Set<string>();
        const mgrs: Array<{ id: string; name: string; departmentName: string }> = [];
        const addMgr = (id: string, name: string, departmentName: string) => {
          if (!id || seenMgr.has(id)) return;
          seenMgr.add(id);
          mgrs.push({ id, name: name || 'Manager', departmentName: departmentName || '' });
        };
        // 1) department heads
        for (const d of allRows) {
          const h = d?.head;
          if (h?.userId) addMgr(h.userId, h.name || h.email, d?.name || '');
        }
        // 2) + 3) designated-management employees & management-level roles
        try {
          const sq = scopeQuery();
          const em = await fetch(`/api/employees?limit=500${sq ? `&${sq}` : ''}`, { headers: getAuthHeaders() });
          if (em.ok) {
            const ej = await em.json().catch(() => null);
            const emps: any[] = ej?.employees || [];
            const MGMT_ROLES = ['manager', 'admin', 'tenant_admin', 'ceo', 'hr_admin', 'super_admin'];
            for (const e of emps) {
              if (e.status && !['active', 'on_leave'].includes(e.status)) continue; // separated staff never manage
              const designated = e.isManagement === true;
              const roleManager = e.user?.id && MGMT_ROLES.includes(e.user?.role || '');
              if (!designated && !roleManager) continue;
              const name = [e.firstName, e.lastName].filter(Boolean).join(' ') || e.user?.email || e.email || 'Manager';
              addMgr(e.user?.id || e.id, name, e.department?.name || '');
            }
          }
        } catch { /* employee list unavailable — heads alone still populate */ }
        // Sort alphabetically so the list is easy to scan for a name.
        mgrs.sort((a, b) => a.name.localeCompare(b.name));
        if (!cancelled) setManagers(mgrs);
      } catch { /* non-fatal */ }
    })();
    return () => { cancelled = true };
  }, [user?.id, scopeQuery]);

  useEffect(() => {
    if (managerDepartment && showForm && !editingId && form.departmentId !== managerDepartment.id) {
      setForm(prev => ({ ...prev, departmentId: managerDepartment.id }));
    }
  }, [managerDepartment, showForm, editingId, form.departmentId]);

  const fetchDeptDesignations = useCallback(async () => {
    try {
      const sq = scopeQuery();
      const scopeParam = sq ? `&${sq}` : '';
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
          dedupedDepts.sort((a, b) => a.name.localeCompare(b.name));
          setDepartments(dedupedDepts);
        } catch { anyFailed = true; }
      } else anyFailed = true;
      if (desigRes?.ok) {
        try {
          const desigData = await desigRes.json();
          const desigList = desigData.designations || desigData.data || (Array.isArray(desigData) ? desigData : []);
          const seenDesig = new Set<string>();
          const dedupedDesigs: Array<{ id: string; title: string; departmentId: string | null }> = [];
          for (const d of desigList) {
            if (!d?.id || !d?.title) continue;
            if (seenDesig.has(d.id)) continue;
            seenDesig.add(d.id);
            dedupedDesigs.push({ id: d.id, title: d.title, departmentId: d.departmentId || d.department?.id || null });
          }
          dedupedDesigs.sort((a, b) => a.title.localeCompare(b.title));
          setDesignations(dedupedDesigs);
        } catch { anyFailed = true; }
      } else anyFailed = true;
      if (anyFailed) toast.error('Could not load departments/positions. Please refresh the page and try again.');
    } catch {
      toast.error('Could not load departments/positions. Please refresh the page and try again.');
    }
  }, [scopeQuery]);

  useEffect(() => { queueMicrotask(() => fetchDeptDesignations()); }, [fetchDeptDesignations]);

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
        if (sRes?.ok) setShifts(pick(await sRes.json().catch(() => null), ['shifts', 'data']).filter((s: any) => s?.id && s?.name));
        if (gRes?.ok) setSalaryStructures(pick(await gRes.json().catch(() => null), ['salaryStructures', 'data']).filter((g: any) => g?.id && g?.name));
      } catch { /* non-fatal */ }
    })();
    return () => { cancelled = true };
  }, [companyId]);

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

  // Recruiters for the assignment dropdown (HR only, active recruiter logins)
  const fetchRecruiters = useCallback(async () => {
    if (!isHr) return;
    try {
      const sq = scopeQuery();
      const res = await fetch(`/api/employees?role=recruiter&limit=100${sq ? `&${sq}` : ''}`, { headers: getAuthHeaders() });
      if (!res.ok) return;
      const json = await res.json().catch(() => null);
      const rows: any[] = json?.employees || json?.data || [];
      // loginPending = the recruiter employee exists but has no login yet —
      // shown in the picker with an explanation (assignment needs their userId
      // for candidate ownership, which only exists once credentials are made).
      const opts: RecruiterOption[] = rows
        .filter((e: any) => e?.user?.id || e?.loginPending)
        .map((e: any) => ({
          id: e.user?.id || e.id,
          userId: e.user?.id || null,
          loginPending: !e.user?.id,
          name: [e.firstName, e.lastName].filter(Boolean).join(' ') || e.email || 'Recruiter',
          email: e.email || e.user?.email || '',
        }));
      setRecruiters(opts);
    } catch { /* non-fatal */ }
  }, [isHr, scopeQuery]);

  useEffect(() => { if (isHr) fetchRecruiters(); }, [isHr, fetchRecruiters]);

  const tierLabels = useMemo(() => wfTiers.map((t) => t.label || `Tier ${t.tier}`), [wfTiers]);
  const stages = useMemo(() => journeyStages(tierLabels), [tierLabels]);
  // Fix-2 (2026-12): the workflow config labels tiers "HR Approval" /
  // "Finance Approval" (the STEP). Once a tier is DONE the journey must read
  // "HR Approved" / "Finance Approved" (the RESULT) — the user's explicit
  // requirement. Derive the done-form from the configured label, whatever the
  // tier is called (works for "Manager Approval" → "Manager Approved" too).
  const doneLabelFor = (label: string): string => {
    const l = label.trim();
    if (/approval$/i.test(l)) return l.replace(/approval$/i, 'Approved');
    if (/approve$/i.test(l)) return `${l}d`.replace(/eed$/, 'ed');
    return `${l} ✓`;
  };
  // Stage names AS DISPLAYED for a given requisition: for the stage the
  // requisition is currently WAITING on, the configured label ("HR Approval");
  // for stages already passed, the done form ("HR Approved"). Used by the
  // list "Current step" chip and the detail stage chip.
  const stageDisplay = (r: Requisition, stageName: string, stageIdx: number, tierCount: number): string => {
    const s = r.approvalStatus || 'pending';
    const tierDone = STATUS_TO_TIER[s] ?? 0;
    const stageIsTierStage = stageIdx >= 1 && stageIdx <= tierCount;
    if (!stageIsTierStage) return stageName;
    const isWaiting = stageIdx === tierDone + 1 && !['draft', 'returned', 'rejected', 'budget_approved'].includes(s);
    return isWaiting ? stageName : doneLabelFor(stageName);
  };

  // Hiring-manager dropdown options: all department heads; the current user
  // is always included (so anyone can raise in their own name even before
  // department heads sync in).
  const mgrOptions = useMemo(() => {
    const list = [...managers];
    if (user?.id && !list.some(m => m.id === user.id)) {
      list.unshift({ id: user.id, name: user.name || user.email || 'You', departmentName: managerDepartment?.name || '' });
    }
    return list;
  }, [managers, user, managerDepartment]);

  const resetFormExtras = () => { setSkillChips([]); setSkillInput(''); };

  const openRaiseForm = () => {
    const base = { ...initialForm, hiringManagerId: user?.id || initialForm.hiringManagerId };
    setForm(managerDepartment ? { ...base, departmentId: managerDepartment.id } : base);
    resetFormExtras();
    setEditingId(null);
    setShowForm(true);
    setViewingId(null); setDetailRequisition(null);
    router.replace('/requisitions?new=1');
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
      reason: item.reason || '',
      hiringManagerId: item.hiringManagerId || user?.id || '',
      branchId: item.branch?.id || '',
      grade: item.grade || '',
      shiftId: item.shift?.id || '',
      interviewPlan: item.interviewPlan || initialForm.interviewPlan,
    });
    setSkillChips((item.skillsRequired || '').split(',').map(s => s.trim()).filter(Boolean));
    setSkillInput('');
    setEditingId(item.id);
    setShowForm(true);
    setViewingId(null); setDetailRequisition(null);
    // BUG-REQ-EDIT-WIPE (QA 2026-12): this previously navigated to ?new=1,
    // whose URL effect RESET the form to initialForm and cleared editingId —
    // so Fix & Resubmit / Resume draft / Edit fields always opened a BLANK
    // form (and would have created a duplicate requisition on save). Navigate
    // with a dedicated edit flag the URL effect preserves.
    router.replace('/requisitions?edit=1');
  };

  const closeForm = () => {
    setShowForm(false);
    setEditingId(null);
    setForm(initialForm);
    resetFormExtras();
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
    const el = document.getElementById(`rq-round-name-${i}`) as HTMLInputElement | null;
    if (el) { el.focus(); el.select(); }
  };

  const handleSave = async (action: 'draft' | 'submit') => {
    if (!form.departmentId) { toast.error('Department is required'); return; }
    if (!form.hiringManagerId) { toast.error('Hiring manager is required'); return; }
    if (!form.designationId && !form.positionTitle) { toast.error('Position/Designation is required'); return; }
    if (skillChips.length === 0) { toast.error('Add at least one required skill'); return; }
    const interviewRounds = parseInterviewPlan(form.interviewPlan);
    if (interviewRounds.length === 0 || interviewRounds.some(round => !round.name.trim())) { toast.error('Add at least one interview round and enter a name for every round'); return; }
    setSubmitting(true);
    try {
      if (editingId) {
        const res = await fetch(`/api/requisitions/${editingId}`, {
          method: 'PATCH', headers: getAuthHeaders(),
          body: JSON.stringify({ ...form, skillsRequired: skillChips.join(', '), action: action === 'submit' ? 'submit' : undefined }),
        });
        if (!res.ok) { const d = await res.json(); throw new Error(d.error || 'Failed'); }
        toast.success(action === 'draft' ? 'Draft saved' : 'Requisition submitted for approval');
      } else {
        const res = await fetch('/api/requisitions', {
          method: 'POST', headers: getAuthHeaders(),
          body: JSON.stringify({ ...form, skillsRequired: skillChips.join(', '), companyId, action }),
        });
        if (!res.ok) { const d = await res.json(); throw new Error(d.error || 'Failed'); }
        toast.success(action === 'draft' ? 'Draft saved' : 'Requisition submitted for approval');
      }
      closeForm();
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
      if (viewingId === id) { viewingIdRef.current = null; setViewingId(null); setDetailRequisition(null); }
      fetchData();
    } catch (err: unknown) { toast.error(err instanceof Error ? err.message : 'Failed to delete'); }
    finally { setDeleting(false); }
  };

  const fetchDetail = async (id: string) => {
    try {
      const res = await fetch(`/api/requisitions/${id}`, { headers: getAuthHeaders() });
      if (res.ok) {
        const data = await res.json();
        setApprovalHistory(data.approvalHistory || []);
        if (data.requisition) {
          // Fix-1 (2026-12): never resurrect a STALE list-row nextTier on a
          // successful detail fetch. The old fallback copied the pre-action
          // tier back onto the fresh row, so after Approve the bar kept
          // showing the OLD tier's Approve/Return/Reject buttons. The list
          // snapshot is not a fallback at all here — the detail endpoint
          // already retries tier resolution internally, and a successful 200
          // with nextTier: null means "no pending tier" (fully approved /
          // returned / rejected), which must be honoured.
          const fresh = data.requisition as Requisition;
          setDetailRequisition(fresh);
          setRequisitions(prev => prev.map(r => (r.id === id ? { ...r, ...fresh } : r)));
        }
      }
    } catch { /* non-fatal */ }
    finally { setDetailLoading(false); }
  };

  const openDetailById = async (id: string) => {
    // BUG-REQ-DETAIL-LOOP: if this requisition is already on screen, just
    // refresh its data — do NOT reset to the skeleton and do NOT touch the URL
    // (that re-fires the searchParams effect and loops forever).
    if (viewingIdRef.current === id) { fetchDetail(id); return; }
    viewingIdRef.current = id;
    // Req-fix (issue 3): do NOT paint the list-cache row into the full-screen
    // detail — show the skeleton until the fresh detail arrives so nothing on
    // screen "changes" a second later.
    setViewingId(id);
    setDetailRequisition(null);
    setDetailLoading(true);
    setShowAssignPicker(false);
    fetchDetail(id);
    router.replace(`/requisitions?detail=${encodeURIComponent(id)}`);
  };

  const closeDetail = () => {
    viewingIdRef.current = null;
    setViewingId(null);
    setDetailRequisition(null);
    router.replace('/requisitions');
    fetchData();
  };

  const handleApproval = async (id: string, action: string, extra?: Record<string, unknown>) => {
    try {
      const res = await fetch(`/api/requisitions/${id}`, {
        method: 'PATCH', headers: getAuthHeaders(),
        body: JSON.stringify({ action, ...extra }),
      });
      if (!res.ok) { const d = await res.json(); throw new Error(d.error || 'Failed'); }
      toast.success(action === 'assign_recruiter' ? 'Recruiter assigned — they own this requisition now' : `Requisition ${action.replace('_', ' ')} done`);
      setReturnDialogId(null); setReturnBudget(''); setReturnReason(''); setReturnDialogTier('');
      setShowAssignPicker(false); setAssignPickerId('');
      fetchData();
      fetchDetail(id);
    } catch (err: unknown) { toast.error(err instanceof Error ? err.message : 'Action failed'); }
  };

  const openReturnDialog = (r: Requisition) => {
    setReturnBudget('');
    setReturnReason('');
    setReturnDialogId(r.id);
    // Remember WHICH tier is returning so the dialog shows the right fields:
    // finance → budget + reason; anything else (HR approval, …) → comment only.
    setReturnDialogTier(r.nextTier?.approverType || '');
  };

  // 2026-12: rejection needs a reason — shared by the list row and the detail
  // action bar so the ✕ Reject button works from either view.
  const rejectWithPrompt = (r: Requisition) => {
    const reason = window.prompt('Rejection reason (required):') || '';
    if (!reason.trim()) { toast.error('Rejection reason is required'); return; }
    handleApproval(r.id, 'reject', { comments: reason.trim() });
  };

  const submitReturn = () => {
    if (!returnDialogId) return;
    if (!returnReason.trim()) { toast.error('Return reason is required'); return; }
    // 2026-12 (user requirement): the return fields depend on WHO is
    // returning. Finance approval returns with proposedBudget + reason; every
    // other tier (HR approval, manager, …) returns with the COMMENT only.
    const tier = returnDialogTier;
    const isFinanceTier = tier === 'finance';
    if (isFinanceTier && !returnBudget.trim()) { toast.error('Proposed budget is required — Finance returns WITH the budget fields'); return; }
    handleApproval(returnDialogId, 'return', {
      comments: returnReason.trim(),
      ...(isFinanceTier
        ? { returnFields: { proposedBudget: returnBudget.trim(), reason: returnReason.trim() } }
        : {}),
    });
  };

  // 2026-12 (user requirement): shared return-for-correction dialog — rendered
  // from the detail top bar AND the list rows. The FIELDS depend on the tier
  // doing the return:
  //   • Finance approval → Proposed budget + Reason (the requester sees the
  //     budget highlighted old → new and can fix & resubmit)
  //   • HR approval / any other tier → a comment ONLY (no budget fields)
  const renderReturnDialog = (rr: Requisition) => {
    const isFinanceTier = (rr.nextTier?.approverType || '') === 'finance';
    return (
    <div className="rq-retdlg">
      <h4>{isFinanceTier
        ? '↩ Return for correction — propose the changes you want (Finance)'
        : '↩ Return for correction — leave a comment for the requester'}</h4>
      {isFinanceTier && (
      <div className="rq-r2" style={{ marginBottom: 10 }}>
        <div className="rq-f"><label>Proposed budget <span className="req">*</span></label>
          <input value={returnBudget} onChange={(e) => setReturnBudget(e.target.value)} placeholder={rr.salaryBudget ? `e.g. ${rr.salaryBudget} → your revised figure` : 'e.g. 11 LPA'} className="rq-inp" />
          <div className="rq-hint2">Current on the requisition: <b>{rr.salaryBudget || 'not set'}</b>. The requester sees this highlighted.</div>
        </div>
      </div>
      )}
      <div className="rq-f"><label>Reason / comment <span className="req">*</span></label>
        <input value={returnReason} onChange={(e) => setReturnReason(e.target.value)} placeholder={isFinanceTier
          ? 'e.g. Above band ceiling for contract roles — reduce or re-grade'
          : 'e.g. Job description missing — add reporting lines and re-submit'} className="rq-inp" />
        {isFinanceTier
          ? null
          : <div className="rq-hint2">HR approval returns with a comment only — the requester sees this message, fixes the details and resubmits.</div>}
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 10, justifyContent: 'flex-end' }}>
        <button className="rq-btn" onClick={() => { setReturnDialogId(null); setReturnBudget(''); setReturnReason(''); setReturnDialogTier(''); }}>Cancel</button>
        <button className="rq-btn warnb" onClick={submitReturn}>{isFinanceTier ? '↩ Return with these changes' : '↩ Return with this comment'}</button>
      </div>
    </div>
    );
  };

  const submitAssignRecruiter = (r: Requisition) => {
    if (!assignPickerId) { toast.error('Pick a recruiter first'); return; }
    handleApproval(r.id, 'assign_recruiter', { recruiterId: assignPickerId });
    // Close the picker immediately — the ownership panel refreshes from the
    // PATCH response; leaving it open looked like the assignment had failed.
    setShowAssignPicker(false);
  };

  const handleCreateJobPosting = (r: Requisition) => {
    const canPost = isHr || r.assignedRecruiterId === user?.id;
    if (!canPost) { toast.error('Only HR or the assigned recruiter can create job postings'); return; }
    if (r.approvalStatus !== 'budget_approved') { toast.error('Requisition must be fully approved'); return; }
    // 2026-12 (user requirement): the Post Job / Create job posting button
    // must land on the NEW Post Jobs screen (JobsToPostFlow — the wizard with
    // the role-based advert template), NOT the old ATS job form. The new
    // screen handles the fromRequisition deep-link itself: it opens the
    // requisition preselected in the Post wizard.
    router.push(`/recruitment?tab=jobs&single=jobs&fromRequisition=${encodeURIComponent(r.id)}`);
    toast.success('Opening Post Jobs — the requisition is preselected with details auto-filled');
  };

  // ─── Derived list data ───
  const rejectedCount = requisitions.filter((r) => r.approvalStatus === 'rejected').length;
  const stageCounts = useMemo(() => {
    const counts = stages.map(() => 0);
    for (const r of requisitions) {
      const idx = stageIndexOf(r, tierLabels.length, stages.length);
      if (idx >= 0 && idx < counts.length) counts[idx] += 1;
    }
    return counts;
  }, [requisitions, stages, tierLabels]);

  const filteredRequisitions = useMemo(() => {
    const query = search.trim().toLowerCase();
    return requisitions.filter((r) => {
      const matchesSearch = !query || [r.requisitionId, r.designation?.title, r.positionTitle, r.department?.name]
        .some((value) => String(value || '').toLowerCase().includes(query));
      const matchesStep = stepFilter === null || stageIndexOf(r, tierLabels.length, stages.length) === stepFilter;
      const matchesDept = !deptFilter || r.department?.id === deptFilter;
      const matchesPriority = !priorityFilter || r.priority === priorityFilter;
      const s = r.approvalStatus || 'pending';
      let matchesQuick = true;
      if (quickFilter === 'awaiting') matchesQuick = !!r.nextTier?.eligible;
      else if (quickFilter === 'returned') matchesQuick = s === 'returned';
      else if (quickFilter === 'mine') matchesQuick = r.hiringManagerId === user?.id;
      else if (quickFilter === 'approved') matchesQuick = s === 'budget_approved';
      return matchesSearch && matchesStep && matchesDept && matchesPriority && matchesQuick;
    });
  }, [requisitions, search, stepFilter, deptFilter, priorityFilter, quickFilter, stages.length, tierLabels.length, user?.id]);

  const hasActiveFilters = !!(search || deptFilter || priorityFilter || quickFilter || stepFilter !== null);
  const clearAllFilters = () => { setSearch(''); setDeptFilter(''); setPriorityFilter(''); setQuickFilter(''); setStepFilter(null); };

  const isRequesterOf = (r: Requisition) => r.hiringManagerId === user?.id;
  // 2026-12 (user requirement): the Create-posting button is visible to the
  // ASSIGNED RECRUITER only — HR assigns ownership, the recruiter posts the job.
  const canPost = (r: Requisition) => !!r.assignedRecruiterId && r.assignedRecruiterId === user?.id;

  // ─── Mock design CSS (rq- prefixed, from requisitions_redesign.html) ───
  const rqCss = `
.rq-page{--rqink:#0f172a;--rqink2:#334155;--rqmut:#64748b;--rqline:#e2e8f0;--rqbg:transparent;--rqbrand:#16a34a;--rqbrand2:#15803d;--rqbrandsoft:#f0fdf4;--rqok:#0e9f6e;--rqoksoft:#e3f7ef;--rqwarn:#b45309;--rqwarnsoft:#fdf3e0;--rqbad:#c2373b;--rqbadsoft:#fdeaea;--rqinfo:#0b6fb8;--rqinfosoft:#e5f2fb;--rqviolet:#16a34a;--rqvioletsoft:#f0fdf4;background:var(--rqbg);color:var(--rqink);max-width:1180px;margin:0 auto;padding:20px 24px 60px;font-family:Inter,system-ui,-apple-system,sans-serif;}
.rq-page h1{font-size:24px;letter-spacing:-.2px;font-weight:700;color:#0f172a;}
.rq-mut{color:var(--rqmut);}
.rq-btn{border-radius:9px;padding:9px 16px;font-size:13px;font-weight:600;border:1px solid var(--rqline);background:#fff;cursor:pointer;color:var(--rqink);transition:.15s;}
.rq-btn.pri{background:var(--rqbrand);border-color:var(--rqbrand);color:#fff;}
.rq-btn.pri:hover{background:var(--rqbrand2);}
.rq-btn.ok{background:var(--rqok);border-color:var(--rqok);color:#fff;}
.rq-btn.ok:hover{filter:brightness(.94);}
.rq-btn.warnb{background:#fff;border-color:#f3dfb6;color:var(--rqwarn);}
.rq-btn.warnb:hover{background:var(--rqwarnsoft);}
.rq-btn.bad{background:#fff;border-color:#f0caca;color:var(--rqbad);}
.rq-btn.bad:hover{background:var(--rqbadsoft);}
.rq-btn.sm{padding:6px 12px;font-size:12px;border-radius:8px;}
.rq-btn:disabled{opacity:.55;cursor:not-allowed;}
/* Issue 2/4 (list rows): one-line Approve / Return / Reject button group —
   never wraps to a second line, role-labelled, compact */
.rq-rowact{display:inline-flex;align-items:center;gap:6px;flex-wrap:nowrap;white-space:nowrap;}
.rq-rowact .rq-btn{padding:5px 10px;font-size:11.5px;border-radius:8px;line-height:1.2;}
.rq-waitlbl{display:inline-flex;align-items:center;gap:5px;font-size:11.5px;font-weight:600;color:var(--rqmut);white-space:nowrap;}
.rq-card{background:#fff;border:1px solid var(--rqline);border-radius:12px;overflow:hidden;margin-bottom:16px;box-shadow:0 1px 3px 0 rgba(0,0,0,.04),0 1px 2px -1px rgba(0,0,0,.04);}
.rq-onb{display:flex;gap:16px;align-items:center;background:linear-gradient(120deg,#f0fdf4 0%,#dcfce7 100%);border:1px solid #bbf7d0;border-radius:12px;padding:14px 18px;margin:0 0 18px;}
.rq-onb .ic{width:40px;height:40px;border-radius:12px;background:#fff;display:flex;align-items:center;justify-content:center;font-size:19px;flex-shrink:0;box-shadow:0 1px 3px rgba(15,23,42,.08);}
.rq-onb b{font-size:13.5px;} .rq-onb p{font-size:12px;color:var(--rqink2);margin-top:3px;line-height:1.5;}
.rq-onb .mini3{display:flex;gap:8px;margin-top:9px;flex-wrap:wrap;}
.rq-onb .m3{background:#fff;border:1px solid var(--rqline);border-radius:8px;padding:5px 11px;font-size:11.5px;font-weight:600;color:var(--rqbrand2);cursor:pointer;}
.rq-onb .x{margin-left:auto;color:var(--rqmut);cursor:pointer;font-size:15px;align-self:flex-start;background:none;border:none;}
.rq-stepper{background:#fff;border:1px solid var(--rqline);border-radius:12px;padding:0;margin-bottom:16px;}
.rq-stepper .st-h{display:flex;align-items:center;gap:10px;padding:14px 20px;cursor:pointer;user-select:none;}
.rq-stepper .st-h b{font-size:13.5px;}
.rq-stepper .st-h span{font-size:11.5px;color:var(--rqmut);}
.rq-stepper .st-h .tg{margin-left:auto;color:var(--rqmut);transition:.2s;font-size:13px;}
.rq-stepper.open .st-h .tg{transform:rotate(180deg);}
.rq-stepper .st-body{display:none;padding:0 20px 16px;}
.rq-stepper.open .st-body{display:block;}
.rq-steps{display:flex;align-items:flex-start;flex-wrap:nowrap;overflow-x:auto;padding-bottom:4px;}
.rq-stp{display:flex;flex-direction:column;align-items:center;gap:6px;width:86px;flex-shrink:0;cursor:pointer;}
.rq-stp .b{width:34px;height:34px;border-radius:50%;border:2px solid var(--rqline);background:#fff;color:var(--rqmut);display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:800;transition:.15s;}
.rq-stp .t{font-size:10.5px;color:var(--rqmut);text-align:center;line-height:1.25;font-weight:600;}
.rq-stp .c{font-size:9.5px;background:#f8fafc;color:var(--rqink2);border-radius:9px;padding:1px 7px;font-weight:700;}
.rq-stp:hover .b{border-color:var(--rqbrand);color:var(--rqbrand);}
.rq-stp.sel .b{background:var(--rqbrand);border-color:var(--rqbrand);color:#fff;}
.rq-stp.sel .t{color:var(--rqbrand2);}
.rq-sbar{height:2px;background:var(--rqline);flex:1;margin-top:16px;min-width:8px;}
.rq-sbar.f{background:var(--rqbrand);}
.rq-chead{display:flex;align-items:center;gap:10px;padding:14px 18px;border-bottom:1px solid var(--rqline);flex-wrap:wrap;}
.rq-chead h3{font-size:14px;}
.rq-fchip{border:1px solid var(--rqline);border-radius:18px;padding:5px 12px;font-size:11.5px;background:#f8fafc;color:var(--rqink2);}
.rq-fchip.on{background:var(--rqbrandsoft);border-color:#86efac;color:var(--rqbrand2);font-weight:600;}
/* 2026-12: list filter bar — search + department + priority + quick status chips */
.rq-fltbar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:14px;padding:12px 14px;background:#fff;border:1px solid var(--rqline);border-radius:12px;}
.rq-fltbar .rq-inp{width:auto;}
.rq-fltbar .rq-fchip{cursor:pointer;user-select:none;transition:.15s;}
.rq-fltbar .rq-fchip:hover{border-color:#86efac;color:var(--rqbrand2);}
.rq-fltbar .rq-chead.ml{margin-left:auto;}
.rq-chead .ml{margin-left:auto;font-size:11.5px;color:var(--rqmut);}
.rq-twrap{overflow-x:auto;}
.rq-tbl{width:100%;border-collapse:collapse;font-size:12.5px;}
.rq-tbl th{text-align:left;padding:9px 16px;background:#f8fafc;color:var(--rqmut);font-size:10px;text-transform:uppercase;letter-spacing:.5px;border-bottom:1px solid var(--rqline);}
.rq-tbl td{padding:11px 16px;border-bottom:1px solid #f8fafc;vertical-align:middle;}
.rq-row{cursor:pointer;} .rq-row:hover{background:#f8fafc;} .rq-row.sel{background:var(--rqbrandsoft);}
.rq-rid{font-weight:700;color:var(--rqbrand2);font-size:12px;}
.rq-sub{display:block;font-size:10.5px;color:var(--rqmut);margin-top:1px;font-weight:400;}
.rq-chip{font-size:10px;font-weight:700;border-radius:12px;padding:3px 9px;white-space:nowrap;display:inline-block;}
.rq-c-p{background:var(--rqbadsoft);color:var(--rqbad);} .rq-c-h{background:var(--rqwarnsoft);color:var(--rqwarn);}
.rq-c-m{background:var(--rqinfosoft);color:var(--rqinfo);} .rq-c-l{background:#f8fafc;color:var(--rqink2);}
.rq-c-ok{background:var(--rqoksoft);color:var(--rqok);} .rq-c-info{background:var(--rqinfosoft);color:var(--rqinfo);} .rq-c-vio{background:var(--rqvioletsoft);color:var(--rqviolet);}
.rq-pdots{display:inline-flex;gap:3px;vertical-align:middle;}
.rq-pd{width:7px;height:7px;border-radius:50%;background:#e4e2f0;}
.rq-pd.on{background:var(--rqbrand);}
.rq-pd.cur{background:var(--rqwarn);box-shadow:0 0 0 2px var(--rqwarnsoft);}
.rq-pd.rej{background:var(--rqbad);}
.rq-how .h-head{display:flex;align-items:center;gap:10px;cursor:pointer;padding:14px 18px;user-select:none;}
.rq-how .h-head b{font-size:13.5px;} .rq-how .h-head span{font-size:11.5px;color:var(--rqmut);}
.rq-how .h-head .tg{margin-left:auto;color:var(--rqmut);transition:.2s;font-size:13px;}
.rq-how.open .h-head .tg{transform:rotate(180deg);}
.rq-how .h-body{display:none;padding:0 18px 16px;}
.rq-how.open .h-body{display:block;}
.rq-tips{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;}
.rq-tip{border:1px solid var(--rqline);border-radius:11px;padding:11px 13px;background:#f8fafc;}
.rq-tip .tn{display:flex;align-items:center;gap:7px;font-size:12px;font-weight:700;margin-bottom:5px;}
.rq-tip .tn .ic{width:22px;height:22px;border-radius:7px;background:#fff;border:1px solid var(--rqline);display:flex;align-items:center;justify-content:center;font-size:11px;}
.rq-tip p{font-size:11px;color:var(--rqink2);line-height:1.5;}
.rq-backrow{display:flex;align-items:center;gap:10px;margin-bottom:12px;}
.rq-stagechip{display:inline-block;margin-top:6px;font-size:11px;font-weight:700;background:var(--rqwarnsoft);color:var(--rqwarn);border-radius:12px;padding:3px 10px;}
.rq-stagechip.ok{background:var(--rqoksoft);color:var(--rqok);}
.rq-stagechip.bad{background:var(--rqbadsoft);color:var(--rqbad);}
.rq-stagechip.info{background:var(--rqinfosoft);color:var(--rqinfo);}
.rq-stagechip.vio{background:var(--rqvioletsoft);color:var(--rqviolet);}
.rq-approver{display:flex;align-items:center;gap:9px;background:var(--rqwarnsoft);border:1px solid #f3dfb6;border-radius:11px;padding:10px 13px;margin-top:12px;font-size:12px;}
.rq-approver.bad{background:var(--rqbadsoft);border-color:#f0caca;color:var(--rqbad);}
.rq-approver.ok{background:var(--rqoksoft);border-color:#bfe8d7;color:var(--rqok);}
.rq-approver.brand{background:var(--rqbrandsoft);border-color:#86efac;color:var(--rqbrand2);}
.rq-approver .pulse{width:9px;height:9px;border-radius:50%;background:var(--rqwarn);flex-shrink:0;animation:rq-pulse 1.6s infinite;}
.rq-approver.bad .pulse{background:var(--rqbad);}
.rq-approver.ok .pulse{background:var(--rqok);}
.rq-approver.brand .pulse{background:var(--rqbrand);}
@keyframes rq-pulse{0%,100%{opacity:1;}50%{opacity:.35;}}
.rq-dmeta{display:flex;gap:7px;margin-top:12px;flex-wrap:wrap;}
.rq-dm{flex:1;min-width:110px;background:#f8fafc;border:1px solid var(--rqline);border-radius:10px;padding:8px 10px;}
.rq-dm .l{font-size:9px;font-weight:800;letter-spacing:.5px;text-transform:uppercase;color:var(--rqmut);}
.rq-dm .v{font-size:12px;font-weight:600;margin-top:2px;}
.rq-dm .v.old{color:var(--rqbad);text-decoration:line-through;font-weight:500;}
.rq-dm .v.new{color:var(--rqbad);font-weight:800;background:var(--rqbadsoft);border-radius:6px;padding:1px 6px;display:inline-block;margin-left:4px;}
.rq-tl{border-left:2px solid var(--rqline);margin:14px 0 0 7px;padding-left:15px;}
.rq-te{position:relative;margin-bottom:14px;font-size:12px;line-height:1.5;color:var(--rqink2);}
.rq-te::before{content:'';position:absolute;left:-21.5px;top:4px;width:9px;height:9px;border-radius:50%;background:#86efac;}
.rq-te.done::before{background:var(--rqok);}
.rq-te.now::before{background:var(--rqwarn);}
.rq-te.rej::before{background:var(--rqbad);}
.rq-te b{color:var(--rqink);font-size:12.5px;}
.rq-te .tt{font-size:10.5px;color:var(--rqmut);display:block;margin-top:1px;}
.rq-hst{font-size:9px;font-weight:800;border-radius:9px;padding:1px 7px;white-space:nowrap;}
.rq-hs-done,.rq-hs-approved{background:var(--rqoksoft);color:var(--rqok);}
.rq-hs-pending{background:var(--rqwarnsoft);color:var(--rqwarn);}
.rq-hs-rejected{background:var(--rqbadsoft);color:var(--rqbad);}
.rq-hs-returned,.rq-hs-submitted,.rq-hs-updated{background:#f8fafc;color:var(--rqink2);}
.rq-note2{font-size:10.5px;color:var(--rqink2);font-style:italic;margin-top:3px;}
.rq-actions{display:flex;gap:8px;margin-top:16px;flex-wrap:wrap;}
.rq-actbar{position:sticky;top:0;z-index:20;display:flex;align-items:center;gap:10px;flex-wrap:nowrap;border-radius:12px;padding:12px 16px;margin-bottom:14px;border:1px solid #f3dfb6;background:linear-gradient(90deg,var(--rqwarnsoft),#fffdf6);box-shadow:0 4px 14px rgba(180,83,9,.10);overflow-x:auto;}
.rq-skel{border-radius:9px;background:linear-gradient(100deg,#f0fdf4 40%,#f7fdfa 50%,#f0fdf4 60%);background-size:200% 100%;animation:rqSkelPulse 1.2s ease-in-out infinite;}
@keyframes rqSkelPulse{0%{background-position:120% 0}100%{background-position:-40% 0}}
.rq-actbar .t{font-size:12.5px;font-weight:700;color:var(--rqwarn);margin-right:auto;}
.rq-actbar.approve-mode{border-color:#bfe8d7;background:linear-gradient(90deg,var(--rqoksoft),#f7fdfa);}
.rq-actbar.approve-mode .t{color:var(--rqok);}
.rq-fsec{margin-bottom:16px;}
.rq-fsec .fs-t{display:flex;align-items:center;gap:8px;font-size:11px;font-weight:800;letter-spacing:.6px;text-transform:uppercase;color:var(--rqbrand2);margin-bottom:10px;}
.rq-fsec .fs-t .n{width:18px;height:18px;border-radius:50%;background:var(--rqbrandsoft);color:var(--rqbrand2);display:flex;align-items:center;justify-content:center;font-size:10px;}
.rq-r3{display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px;}
.rq-r2{display:grid;grid-template-columns:1fr 1fr;gap:12px;}
@media (max-width:760px){.rq-r3,.rq-r2{grid-template-columns:1fr;}}
.rq-f label{display:block;font-size:11.5px;font-weight:600;margin-bottom:5px;}
.rq-f label .req{color:var(--rqbad);}
.rq-inp{border:1px solid var(--rqline);border-radius:9px;padding:9px 12px;font-size:13px;background:#fff;width:100%;color:var(--rqink);outline:none;}
.rq-inp:focus{border-color:#86efac;box-shadow:0 0 0 2px var(--rqbrandsoft);}
.rq-hint2{font-size:10.5px;color:var(--rqmut);margin-top:4px;line-height:1.4;}
.rq-legend{display:flex;gap:8px;margin-top:8px;flex-wrap:wrap;}
.rq-lg2{display:flex;align-items:center;gap:5px;font-size:10.5px;color:var(--rqink2);}
.rq-lg2 .dot{width:8px;height:8px;border-radius:50%;}
.rq-band{display:flex;align-items:center;gap:8px;background:var(--rqoksoft);border:1px solid #bfe8d7;border-radius:8px;padding:7px 11px;font-size:11px;color:var(--rqok);margin-top:4px;}
.rq-mfoot{display:flex;justify-content:flex-end;gap:10px;padding:14px 0 0;border-top:1px solid var(--rqline);align-items:center;margin-top:18px;flex-wrap:wrap;}
.rq-mfoot .safe{margin-right:auto;font-size:11px;color:var(--rqmut);}
.rq-skillbox{display:flex;min-height:38px;flex-wrap:wrap;align-items:center;gap:6px;border:1px solid var(--rqline);border-radius:9px;background:#fff;padding:5px 8px;width:100%;}
.rq-skill{display:inline-flex;align-items:center;gap:4px;background:var(--rqbrandsoft);color:var(--rqbrand2);border-radius:7px;padding:2px 8px;font-size:11px;font-weight:600;}
.rq-skill button{background:none;border:none;color:var(--rqbrand2);cursor:pointer;font-size:11px;}
.rq-roundgrid{display:grid;grid-template-columns:36px minmax(0,1fr) 150px 80px;gap:8px;align-items:center;}
.rq-retdlg{border:1px solid #f3dfb6;background:#fffdf6;border-radius:12px;padding:14px;margin-top:12px;}
.rq-retdlg h4{font-size:12.5px;color:var(--rqwarn);margin-bottom:10px;}
.rq-hl{background:var(--rqbadsoft);color:var(--rqbad);border-radius:6px;padding:1px 6px;font-weight:800;}
@media (max-width:760px){.rq-page{padding:14px 12px 40px;}}
/* ─── 2026-12: 3D illustration art (pastel mint palette, matching reference set) ─── */
.rq-art{border-radius:14px;object-fit:cover;display:block;}
.rq-heroart{width:300px;height:176px;border-radius:16px;box-shadow:0 10px 26px rgba(15,63,30,.12);border:1px solid var(--rqline);flex-shrink:0;}
.rq-secart{width:62px;height:62px;border-radius:14px;box-shadow:0 4px 12px rgba(15,63,30,.10);border:1px solid var(--rqline);margin-left:auto;flex-shrink:0;}
.rq-onbart{width:220px;height:118px;border-radius:14px;box-shadow:0 8px 20px rgba(15,63,30,.12);flex-shrink:0;}
.rq-emptyart{width:150px;height:150px;object-fit:contain;margin:0 auto 8px;}
.rq-tipart{width:74px;height:74px;border-radius:14px;box-shadow:0 4px 12px rgba(15,63,30,.10);flex-shrink:0;}
.rq-dtlart{width:200px;height:140px;border-radius:14px;box-shadow:0 8px 20px rgba(15,63,30,.12);border:1px solid var(--rqline);flex-shrink:0;}
.rq-ownart{width:56px;height:56px;border-radius:12px;flex-shrink:0;background:#fff;border:1px solid var(--rqline);}
.rq-hstart{width:44px;height:44px;border-radius:11px;flex-shrink:0;background:#fff;border:1px solid var(--rqline);}
.rq-nextstrip{display:flex;align-items:center;gap:14px;flex-wrap:wrap;background:linear-gradient(120deg,#f0fdf4 0%,#f5f3ff 100%);border:1px solid #bbf7d0;border-radius:12px;padding:14px 16px;margin-top:16px;}
.rq-nextstrip .ns-art{width:92px;height:70px;border-radius:12px;box-shadow:0 6px 16px rgba(15,63,30,.10);flex-shrink:0;}
@media (max-width:900px){.rq-heroart{display:none;}}
@media (max-width:760px){.rq-secart,.rq-onbart,.rq-dtlart,.rq-nextstrip .ns-art{display:none;}}
`;

  if (showForm) {
    const roundRows = parseInterviewPlan(form.interviewPlan);
    const visibleDesignations = form.departmentId ? designations.filter(d => d.departmentId === form.departmentId) : [];
    return (
      <div className="rq-page">
        <style dangerouslySetInnerHTML={{ __html: rqCss }} />
        {/* Back + title */}
        <div className="rq-backrow">
          <button type="button" className="rq-btn" onClick={closeForm}><FiArrowLeft style={{ display: 'inline', marginRight: 6 }} />Back to Requisitions</button>
          <span className="rq-fchip">{editingId ? '✎ Editing existing requisition' : '✍ New requisition'}</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 20, flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 300px', minWidth: 260 }}>
            <h1>{editingId ? 'Edit Requisition' : 'Raise New Requisition'}</h1>
            <p className="rq-mut" style={{ fontSize: 13, marginTop: 4 }}>Three short sections · approvers are picked by your approval chain · progress is saved as a draft automatically.</p>
          </div>
        </div>

        {/* Section 1 — Who is needed */}
        <div className="rq-card" style={{ padding: 18, marginTop: 16 }}>
          <div className="rq-fsec">
            <div className="fs-t"><span className="n">1</span>Who is needed</div>
            <div className="rq-r3">
              <div className="rq-f"><label>Department <span className="req">*</span></label>
                {managerDepartment ? (
                  <div>
                    <select disabled value={managerDepartment.id} className="rq-inp"><option>{managerDepartment.name} (your department)</option></select>
                    <div className="rq-hint2">Department heads raise only for their own department.</div>
                  </div>
                ) : departments.length > 0 ? (
                  <select required value={form.departmentId} onChange={(e) => {
                    const newDeptId = e.target.value;
                    const nextDesigs = newDeptId ? designations.filter(d => d.departmentId === newDeptId) : [];
                    const stillValid = visibleDesignations.some(d => d.id === form.designationId);
                    const auto = !stillValid && nextDesigs.length === 1 ? nextDesigs[0] : null;
                    setForm({ ...form, departmentId: newDeptId, designationId: stillValid ? form.designationId : (auto ? auto.id : ''), positionTitle: stillValid ? form.positionTitle : (auto ? auto.title : '') });
                  }} className="rq-inp">
                    <option value="">Select department…</option>
                    {departments.map(d => <option key={d.id} value={d.id}>{d.name}{d.companyName ? ` — ${d.companyName}` : ''}</option>)}
                  </select>
                ) : (
                  <div>
                    <select disabled value="" className="rq-inp"><option>No departments found</option></select>
                    <div className="rq-hint2">Create departments under Company → Departments first.</div>
                  </div>
                )}
              </div>
              <div className="rq-f"><label>Designation <span className="req">*</span></label>
                {designations.length > 0 ? (
                  <select value={form.designationId} disabled={!form.departmentId} onChange={(e) => {
                    const desig = visibleDesignations.find(d => d.id === e.target.value);
                    setForm({ ...form, designationId: e.target.value, positionTitle: desig?.title || form.positionTitle });
                  }} className="rq-inp">
                    <option value="">{form.departmentId ? 'Select designation…' : 'Pick a department first…'}</option>
                    {visibleDesignations.map(d => <option key={d.id} value={d.id}>{d.title}</option>)}
                  </select>
                ) : (
                  <input value={form.positionTitle} onChange={(e) => setForm({ ...form, positionTitle: e.target.value, designationId: e.target.value })} placeholder="e.g. Senior Backend Engineer" className="rq-inp" />
                )}
                <div className="rq-hint2">Titles come from your grade structure.</div>
              </div>
              <div className="rq-f"><label>Position Type</label>
                <select value={form.positionType} onChange={(e) => setForm({ ...form, positionType: e.target.value })} className="rq-inp">
                  <option value="new">New position</option><option value="replacement">Replacement</option>
                </select>
              </div>
            </div>
            <div className="rq-r3" style={{ marginTop: 12 }}>
              <div className="rq-f"><label>Openings</label><input type="number" min={1} value={form.numberOfOpenings} onChange={(e) => setForm({ ...form, numberOfOpenings: parseInt(e.target.value) || 1 })} className="rq-inp" /></div>
              <div className="rq-f"><label>Employment</label>
                <select value={form.employmentType} onChange={(e) => setForm({ ...form, employmentType: e.target.value })} className="rq-inp">
                  <option value="full-time">Full-time</option><option value="part-time">Part-time</option><option value="contract">Contract</option><option value="internship">Internship</option>
                </select>
              </div>
              <div className="rq-f"><label>Experience</label><input value={form.experienceRequired} onChange={(e) => setForm({ ...form, experienceRequired: e.target.value })} placeholder="e.g. 3–5 years" list="rq-exp-suggestions" className="rq-inp" />
                <datalist id="rq-exp-suggestions"><option value="0-1 years" /><option value="1-3 years" /><option value="3-5 years" /><option value="5-8 years" /><option value="8+ years" /></datalist>
              </div>
            </div>
            <div className="rq-r3" style={{ marginTop: 12 }}>
              <div className="rq-f"><label>Grade</label>
                <select value={form.grade} onChange={(e) => setForm({ ...form, grade: e.target.value })} className="rq-inp">
                  <option value="">{salaryStructures.length ? 'Select grade…' : 'No grades in company module'}</option>
                  {salaryStructures.map(g => <option key={g.id} value={g.name}>{g.name}</option>)}
                </select>
                <div className="rq-hint2">Grades come from Company → Salary Structures.</div>
              </div>
              <div className="rq-f"><label>Location</label>
                <select value={form.branchId} onChange={(e) => setForm({ ...form, branchId: e.target.value })} className="rq-inp">
                  <option value="">{branches.length ? 'Select location…' : 'No locations in company module'}</option>
                  {branches.map(b => <option key={b.id} value={b.id}>{b.name}{b.city ? ` — ${b.city}` : ''}</option>)}
                </select>
              </div>
              <div className="rq-f"><label>Shift Timings</label>
                <select value={form.shiftId} onChange={(e) => setForm({ ...form, shiftId: e.target.value })} className="rq-inp">
                  <option value="">{shifts.length ? 'Select shift…' : 'No shifts in company module'}</option>
                  {shifts.map(s => <option key={s.id} value={s.id}>{s.name} · {s.startTime}–{s.endTime}</option>)}
                </select>
              </div>
            </div>
          </div>
        </div>

        {/* Section 2 — What it takes */}
        <div className="rq-card" style={{ padding: 18 }}>
          <div className="rq-fsec">
            <div className="fs-t"><span className="n">2</span>What it takes</div>
            <div className="rq-r2">
              <div className="rq-f"><label>Skills required <span className="req">*</span></label>
                <div className="rq-skillbox">
                  {skillChips.map(chip => (
                    <span key={chip} className="rq-skill">{chip}<button type="button" onClick={() => removeSkillChip(chip)}>✕</button></span>
                  ))}
                  <input value={skillInput} onChange={(e) => setSkillInput(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addSkillChips(skillInput); } else if (e.key === 'Backspace' && !skillInput && skillChips.length > 0) { removeSkillChip(skillChips[skillChips.length - 1]); } }}
                    onBlur={() => { if (skillInput.trim()) addSkillChips(skillInput); }}
                    placeholder={skillChips.length === 0 ? 'Type a skill and press Enter' : 'Add skill…'}
                    style={{ border: 'none', outline: 'none', flex: 1, minWidth: 120, fontSize: 13, background: 'transparent' }} />
                </div>
                <div className="rq-hint2">These become the AI screening criteria on the job posting.</div>
              </div>
              <div className="rq-f"><label>Qualification <span className="req">*</span></label>
                <input value={form.qualification} onChange={(e) => setForm({ ...form, qualification: e.target.value })} placeholder="e.g. B.Tech" list="rq-qual-suggestions" className="rq-inp" />
                <datalist id="rq-qual-suggestions"><option value="B.E. / B.Tech" /><option value="M.Tech" /><option value="MBA" /><option value="Any Graduate" /><option value="Post Graduate" /></datalist>
              </div>
            </div>
          </div>
        </div>

        {/* Section 3 — Money & timing */}
        <div className="rq-card" style={{ padding: 18 }}>
          <div className="rq-fsec" style={{ marginBottom: 0 }}>
            <div className="fs-t"><span className="n">3</span>Money &amp; timing</div>
            <div className="rq-r3">
              <div className="rq-f"><label>Salary budget <span className="req">*</span></label>
                <input value={form.salaryBudget} onChange={(e) => setForm({ ...form, salaryBudget: e.target.value })} placeholder="₹ per year (e.g. 8-12 LPA)" className="rq-inp" />
                <div className="rq-band">✓ {form.grade ? `Grade ${form.grade} selected — Finance validates against its band` : 'Finance validates against the department budget headroom'}</div>
              </div>
              <div className="rq-f"><label>Priority</label>
                <select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} className="rq-inp">
                  <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="critical">Critical</option>
                </select>
                <div className="rq-legend">
                  <span className="rq-lg2"><span className="dot" style={{ background: '#8b87a3' }} />Low · fill when possible</span>
                  <span className="rq-lg2"><span className="dot" style={{ background: '#0b6fb8' }} />Medium · normal</span>
                  <span className="rq-lg2"><span className="dot" style={{ background: '#b45309' }} />High · this quarter</span>
                  <span className="rq-lg2"><span className="dot" style={{ background: '#c2373b' }} />Critical · blocks delivery</span>
                </div>
              </div>
              <div className="rq-f"><label>Tentative joining date</label>
                <input type="date" value={form.expectedJoiningDate} onChange={(e) => setForm({ ...form, expectedJoiningDate: e.target.value })} className="rq-inp" />
                <div className="rq-hint2">Allow ~45–60 days for notice periods + interviews.</div>
              </div>
            </div>
            <div className="rq-r2" style={{ marginTop: 12 }}>
              <div className="rq-f"><label>Hiring manager <span className="req">*</span></label>
                <select value={form.hiringManagerId} onChange={(e) => setForm({ ...form, hiringManagerId: e.target.value })} className="rq-inp">
                  <option value="">Select hiring manager…</option>
                  {mgrOptions.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}{m.id === user?.id ? ' (you)' : ''}{m.departmentName ? ` — ${m.departmentName} head` : ''}
                    </option>
                  ))}
                </select>
                <div className="rq-hint2">The requisition is raised for this manager — every department head is listed; approvers follow the configured chain.</div>
              </div>
              <div className="rq-f"><label>Justification (optional)</label>
                <input value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="Why this hire, in one line" className="rq-inp" />
              </div>
            </div>
          </div>
        </div>

        {/* Section 4 — Interview rounds */}
        <div className="rq-card" style={{ padding: 18 }}>
          <div className="rq-fsec" style={{ marginBottom: 0 }}>
            <div className="fs-t"><span className="n">4</span>Interview rounds <span className="req">*</span></div>
            <div className="rq-roundgrid" style={{ background: '#f8fafc', borderRadius: 9, padding: '6px 10px', fontSize: 11, fontWeight: 700, color: 'var(--rqink2)' }}>
              <span>#</span><span>Round Name</span><span>Round Type</span><span style={{ textAlign: 'center' }}>Actions</span>
            </div>
            {roundRows.map((row, i) => (
              <div key={i} className="rq-roundgrid" style={{ borderTop: '1px solid #f8fafc', padding: '6px 10px' }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--rqmut)' }}>{i + 1}</span>
                <input id={`rq-round-name-${i}`} value={row.name} placeholder="Enter round name"
                  onChange={e => { const next = [...roundRows]; next[i] = { ...row, name: e.target.value }; setForm({ ...form, interviewPlan: serializeInterviewPlan(next) }); }}
                  className="rq-inp" />
                <select value={row.type} onChange={e => { const next = [...roundRows]; next[i] = { ...row, type: e.target.value as InterviewPlanRow['type'] }; setForm({ ...form, interviewPlan: serializeInterviewPlan(next) }); }} className="rq-inp">
                  <option value="technical">Technical</option><option value="hr">HR</option><option value="client">Client</option><option value="ai">AI</option>
                </select>
                <div style={{ display: 'flex', gap: 4, justifyContent: 'center' }}>
                  <button type="button" className="rq-btn sm" onClick={() => focusRoundName(i)}>Edit</button>
                  <button type="button" className="rq-btn sm bad" onClick={() => setForm({ ...form, interviewPlan: serializeInterviewPlan(roundRows.filter((_, index) => index !== i)) })}>✕</button>
                </div>
              </div>
            ))}
            {roundRows.length === 0 && <div style={{ padding: 12, fontSize: 12, color: 'var(--rqbad)', borderTop: '1px solid #f8fafc' }}>No interview rounds configured. Click <b>Add Round</b> and enter a round name.</div>}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 10 }}>
              <button type="button" className="rq-btn sm pri" style={{ background: '#fff', color: 'var(--rqbrand2)' }} onClick={() => { const next = [...roundRows, { name: '', type: 'technical' as const }]; setForm({ ...form, interviewPlan: serializeInterviewPlan(next) }); setTimeout(() => { document.getElementById(`rq-round-name-${next.length - 1}`)?.focus(); }, 50); }}>+ Add Round</button>
              <span className="rq-hint2">{roundRows.length} round(s) configured · at least one named round is required</span>
            </div>
          </div>
        </div>

        {/* What happens after submit — journey preview strip */}
        <div className="rq-nextstrip">
          <div style={{ flex: '1 1 240px', minWidth: 220 }}>
            <b style={{ fontSize: 12.5 }}>What happens after you submit</b>
            <div className="rq-mut" style={{ fontSize: 11.5, marginTop: 2 }}>Approvers sign off in order → Finance validates the budget → a recruiter is assigned and creates the job posting. Track every step from the requisition list.</div>
          </div>
        </div>

        {/* Footer actions */}
        <div className="rq-mfoot">
          <span className="safe">💾 Draft autosaves · you can finish later</span>
          <button className="rq-btn" onClick={closeForm}>Cancel</button>
          <button className="rq-btn" disabled={submitting} onClick={() => handleSave('draft')}>{submitting ? 'Saving…' : 'Save as Draft'}</button>
          <button className="rq-btn pri" disabled={submitting} onClick={() => handleSave('submit')}>{submitting ? 'Submitting…' : 'Submit for approval →'}</button>
        </div>
      </div>
    );
  }

  const stageChip = (r: Requisition) => {
    const s = r.approvalStatus || 'pending';
    if (s === 'rejected') return <span className="rq-chip rq-c-p">✕ Rejected — with requester</span>;
    if (s === 'returned') {
      const rfx = (r.returnFields && typeof r.returnFields === 'object') ? r.returnFields : null;
      return rfx?.proposedBudget
        ? <span className="rq-chip rq-c-p" title={`Finance proposed budget: ${rfx.originalBudget || 'not set'} → ${rfx.proposedBudget}`}>↩ Returned — proposed budget {rfx.originalBudget || '—'} → <b>{rfx.proposedBudget}</b></span>
        : <span className="rq-chip rq-c-p">↩ Returned — needs your action</span>;
    }
    if (s === 'draft') return <span className="rq-chip rq-c-l">Draft</span>;
    if (s === 'budget_approved') {
      if (r.status === 'filled' || r.status === 'closed') return <span className="rq-chip rq-c-ok">✓ Closed — filled</span>;
      if (r.status === 'in_progress') return <span className="rq-chip rq-c-vio">Tracking · collecting applications</span>;
      if (r.assignedRecruiter) return <span className="rq-chip rq-c-vio">👑 {r.assignedRecruiter.name} owns this</span>;
      return <span className="rq-chip rq-c-info">Ready to publish</span>;
    }
    const idx = stageIndexOf(r, tierLabels.length, stages.length);
    const tier = r.nextTier;
    return (
      <span>
        <span className="rq-chip" style={{ background: 'var(--rqwarnsoft)', color: 'var(--rqwarn)' }}>Step {idx + 1} · {stageDisplay(r, stages[idx], idx, tierLabels.length)}</span>
        {tier && <span className="rq-sub">next approval: {tier.approverRole || tier.label}</span>}
      </span>
    );
  };

  const raisedSub = (r: Requisition) => r.createdAt ? new Date(r.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '';

  // Req-fix (issue 1 + user follow-up): the highlighted "awaiting YOUR approval"
  // bar at the top of the LIST view stays removed. Per the user's follow-up,
  // the inline Approvals COLUMN is also removed from the list — approvals now
  // happen on the detail screen, reached via the status-based Action button.
  // ─── 2026-12 status-based navigation: ONE contextual action at the end of
  // every row, derived purely from its EXISTING workflow state (no new
  // screens — every target is an existing screen loaded with this id):
  //   draft                    → Resume          (saved draft, prefilled form)
  //   returned (requester)     → Fix & Resubmit  (prefilled form)
  //   awaiting a signature     → View / ✓ Review & Approve (detail = approval screen)
  //   approved, no posting     → Post Job        (recruitment?fromRequisition=<id>)
  //   applications in progress → Dashboard       (recruitment jobs board)
  //   closed / filled          → Summary         (read-only detail)
  const viewBtn = (r: Requisition, note?: string) => (
    <button className="rq-btn" title={note || 'Open this requisition — current stage, history and pending actions'} onClick={() => openDetailById(r.id)}>View</button>
  );
  const rowNavAction = (r: Requisition) => {
    const s = r.approvalStatus || 'pending';
    const rStatus = r.status || '';
    if (s === 'draft') {
      return <span className="rq-rowact"><button className="rq-btn pri" title="Continue this saved draft — all details are prefilled" onClick={() => handleEdit(r)}>➔ Resume</button></span>;
    }
    if (s === 'returned') {
      if (!isRequesterOf(r)) return <span className="rq-rowact">{viewBtn(r, 'Returned to the requester — open to view the proposed changes')}</span>;
      return <span className="rq-rowact"><button className="rq-btn warnb" title="Open the prefilled form, apply the proposed changes and resubmit" onClick={() => handleEdit(r)}>✎ Fix & Resubmit</button></span>;
    }
    if (s === 'rejected') {
      return <span className="rq-rowact">{viewBtn(r, 'Open this requisition — rejection details are in the history')}</span>;
    }
    if (s === 'budget_approved') {
      if (rStatus === 'filled' || rStatus === 'closed') {
        return <span className="rq-rowact"><button className="rq-btn" title="Read-only requisition summary — outcomes and full approval history" onClick={() => openDetailById(r.id)}>Summary</button></span>;
      }
      if (rStatus === 'in_progress' || r.jobPostingId) {
        // Fix-7 (2026-12, user requirement): "Dashboard" on a requisition row
        // must open the REQUISITION-RELATED Post Jobs screen (JobsToPostFlow —
        // the wizard this requisition's job came from, with the posting's
        // applicants), NOT the old ATS recruitment board. Same deep-link the
        // Post Job button uses, so the flow lands on this requisition's card.
        return <span className="rq-rowact"><button className="rq-btn" title="Open the Post Jobs screen for this requisition — posting status and applicants" onClick={() => router.push(`/recruitment?tab=jobs&single=jobs&fromRequisition=${encodeURIComponent(r.id)}`)}>▦ Dashboard</button></span>;
      }
      if (isHr || r.assignedRecruiterId === user?.id) {
        return <span className="rq-rowact"><button className="rq-btn pri" title="Create the job posting — details auto-filled from this requisition" onClick={() => handleCreateJobPosting(r)}>➔ Post Job</button></span>;
      }
      return <span className="rq-rowact">{viewBtn(r)}</span>;
    }
    // Awaiting a signature (Manager → HR → Finance → …): the detail screen IS
    // the approval screen — its top bar carries Approve / Return / Reject.
    if (r.nextTier?.eligible) {
      const role = r.nextTier.approverRole || r.nextTier.label || 'approver';
      return <span className="rq-rowact"><button className="rq-btn ok" title={`Open the approval screen — you can approve/return/reject as ${role}`} onClick={() => openDetailById(r.id)}>✓ Review & Approve</button></span>;
    }
    return <span className="rq-rowact">{viewBtn(r)}</span>;
  };

  // ═══ DETAIL LOADING SKELETON (Req-fix issue 3) ═══
  // Fixed shell rendered while the fresh detail is fetched — identical layout
  // to the real detail (back row + highlighted top bar slot + content blocks)
  // so when data arrives nothing visually "changes": content simply appears
  // in place. No list-cache paint, no reflow, no flash.
  if (viewingId && detailLoading && !detailRequisition) {
    return (
      <div className="rq-page" aria-busy="true" aria-label="Loading requisition details">
        <style dangerouslySetInnerHTML={{ __html: rqCss }} />
        <div className="rq-backrow">
          <button type="button" className="rq-btn" onClick={closeDetail}><FiArrowLeft style={{ display: 'inline', marginRight: 6 }} />Back to Requisitions</button>
          <span className="rq-fchip on" style={{ opacity: .6 }}>…</span>
        </div>
        <div className="rq-actbar" style={{ minHeight: 54 }}>
          <span className="t" style={{ opacity: .5 }}>Loading approval status…</span>
        </div>
        <div className="rq-card" style={{ display: 'grid', gap: 10 }}>
          <div className="rq-skel" style={{ height: 26, width: '42%' }} />
          <div className="rq-skel" style={{ height: 13, width: '28%' }} />
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
            {[0, 1, 2].map(i => <div key={i} className="rq-skel" style={{ height: 64 }} />)}
          </div>
          <div className="rq-skel" style={{ height: 120 }} />
          <div className="rq-skel" style={{ height: 120 }} />
        </div>
      </div>
    );
  }

  // ═══ FULL-SCREEN DETAIL ═══
  if (viewingId && detailRequisition) {
    const r = detailRequisition;
    const s = r.approvalStatus || 'pending';
    const stageIdx = stageIndexOf(r, tierLabels.length, stages.length);
    const isRejected = s === 'rejected';
    const isReturned = s === 'returned';
    const isRequester = isRequesterOf(r);
    const rf = (r.returnFields && typeof r.returnFields === 'object') ? r.returnFields : null;
    const nextTier = r.nextTier;
    // Req-fix (issue 2): buttons are labelled with the approving ROLE
    // ("Approve (HR)" / "(Finance)" / "(Manager)" / "(CEO)") — never a
    // person's name.
    const approverRoleLabel = nextTier?.approverRole || nextTier?.approverRoleLabel || nextTier?.label || 'Approver';
    const isApprovedStage = s === 'budget_approved';
    const skillList = (r.skillsRequired || '').split(',').map(x => x.trim()).filter(Boolean);
    const histOf = (h: ApprovalHistoryEntry) => {
      const a = (h.action || '').toUpperCase();
      if (a.includes('REJECT')) return 'rejected';
      if (a.includes('RETURN')) return 'returned';
      if (a.includes('APPROVE')) return 'approved';
      if (a.includes('SUBMIT') || a.includes('CREATE')) return 'submitted';
      return 'updated';
    };
    // 2026-12 (user requirement): after full approval the top bar shows the
    // Create-posting button to the ASSIGNED RECRUITER only; HR (before
    // assigning) still gets the Assign-recruiter affordance here.
    const isAssignedRecruiter = !!r.assignedRecruiterId && r.assignedRecruiterId === user?.id;
    // Req-fix (issue 4, hardened): a requisition is "in the approval flow"
    // whenever it sits at an approval step — not draft, not rejected/returned,
    // not fully approved. In that state the Approve / Return / Reject buttons
    // are ALWAYS rendered at the very top (highlighted, one line, no wrap).
    // If the current user is not this step's approver the buttons stay visible
    // but disabled with a "waiting on {role}" note — they never disappear.
    const inApprovalFlow = !!nextTier && !isRejected && !isReturned && s !== 'draft' && !isApprovedStage;
    const showTopBar = inApprovalFlow || (isReturned && isRequester) || (isApprovedStage && (isAssignedRecruiter || (isHr && !r.assignedRecruiter)));
    return (
      <div className="rq-page">
        <style dangerouslySetInnerHTML={{ __html: rqCss }} />
        <div className="rq-backrow">
          <button type="button" className="rq-btn" onClick={closeDetail}><FiArrowLeft style={{ display: 'inline', marginRight: 6 }} />Back to Requisitions</button>
          <span className="rq-fchip on">{r.requisitionId}</span>
        </div>

        {/* ═══ TOP HIGHLIGHTED ACTION BAR (Approve / Return / Reject) ═══ */}
        {showTopBar && (
          <div className={`rq-actbar ${nextTier?.eligible ? 'approve-mode' : ''}`}>
            <span className="t">
              {inApprovalFlow
                ? (nextTier?.eligible
                    ? `⏳ Your approval is needed — ${nextTier.label} (as ${approverRoleLabel})`
                    : `⏳ Approval in progress — currently waiting on ${approverRoleLabel}`)
                : isReturned && isRequester
                  ? (rf?.proposedBudget
                      ? `↩ Returned — Finance proposed budget ${rf.originalBudget || 'not set'} → ${rf.proposedBudget} — review, edit & resubmit`
                      : "↩ Returned to you for correction — review the proposed changes below, then edit & resubmit")
                  : isAssignedRecruiter
                    ? '🎉 Fully approved — you own this requisition; create the job posting'
                    : '🎉 Fully approved — assign a recruiter; the assigned recruiter creates the job posting'}
            </span>
            {inApprovalFlow && (
              <>
                <button className="rq-btn ok" disabled={!nextTier?.eligible} title={nextTier?.eligible ? `Approve as ${approverRoleLabel}` : `Disabled — only ${approverRoleLabel} can approve this step`} onClick={() => handleApproval(r.id, 'approve')}>✓ Approve ({approverRoleLabel})</button>
                <button className="rq-btn warnb" disabled={!nextTier?.eligible} title={nextTier?.eligible ? 'Return for changes' : `Disabled — only ${approverRoleLabel} can return this step`} onClick={() => openReturnDialog(r)}>↩ Return for changes</button>
                <button className="rq-btn bad" disabled={!nextTier?.eligible} title={nextTier?.eligible ? 'Reject' : `Disabled — only ${approverRoleLabel} can reject this step`} onClick={() => rejectWithPrompt(r)}>✕ Reject</button>
              </>
            )}
            {isReturned && isRequester && (
              <>
                <button className="rq-btn pri" onClick={() => handleApproval(r.id, 'submit')}>➔ Resubmit after edits</button>
                <button className="rq-btn" onClick={() => handleEdit(r)}>✎ Edit fields</button>
              </>
            )}
            {isApprovedStage && (isAssignedRecruiter || (isHr && !r.assignedRecruiter)) && (
              <>
                {isAssignedRecruiter && <button className="rq-btn pri" onClick={() => handleCreateJobPosting(r)}>➔ Create job posting</button>}
                {isHr && !r.assignedRecruiter && (
                  <>
                    <button className="rq-btn" onClick={() => { setShowAssignPicker(v => !v); fetchRecruiters(); }}>👤 Assign recruiter</button>
                    <span className="rq-sub" style={{ fontWeight: 400 }}>the recruiter you assign will create the job posting</span>
                  </>
                )}
              </>
            )}
          </div>
        )}

        {/* Inline return-for-correction dialog — Finance tier shows the budget
            fields; HR approval (and other tiers) shows a comment only */}
        {returnDialogId === r.id && nextTier?.eligible && renderReturnDialog(r)}

        {/* Header */}
        <div className="rq-card" style={{ padding: 20 }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 280px' }}>
              <h1 style={{ fontSize: 20 }}>{r.requisitionId} · {r.designation?.title || r.positionTitle || 'Position'}</h1>
              <div className="rq-mut" style={{ fontSize: 12, marginTop: 2 }}>{r.department?.name || '—'} · {r.numberOfOpenings} opening(s) · {r.employmentType} · raised {r.managerName ? `by ${r.managerName} on ` : ''}{raisedSub(r)}</div>
              <span
                className={`rq-stagechip ${isRejected ? 'bad' : isReturned ? 'bad' : s === 'budget_approved' ? (r.status === 'in_progress' ? 'vio' : 'ok') : s === 'draft' ? '' : ''}`}
                style={{ marginTop: 8 }}>
                {isRejected ? '✕ Rejected — returned to requester'
                  : isReturned ? '↩ Returned for correction — changes requested'
                  : s === 'draft' ? 'Draft — not submitted yet'
                  : s === 'budget_approved' ? (r.status === 'in_progress' ? 'Tracking applications' : '✓ Fully approved')
                  : `Currently at Step ${stageIdx + 1} · ${stageDisplay(r, stages[stageIdx], stageIdx, tierLabels.length)}`}
              </span>
            </div>
            <span className={`rq-chip ${r.priority === 'critical' || r.priority === 'high' ? 'rq-c-p' : r.priority === 'medium' ? 'rq-c-m' : 'rq-c-l'}`} style={{ fontSize: 11 }}>
              {r.priority.toUpperCase()} PRIORITY
            </span>
          </div>

          {/* Waiting-on / returned / rejected banner */}
          {nextTier && !nextTier.eligible && !isRejected && !isReturned && (
            <div className="rq-approver">
              <div className="pulse" />
              <div>Waiting on <b>{nextTier.approverRole || nextTier.label}</b>
                <span className="rq-sub" style={{ fontWeight: 400 }}>They were notified · the requester can nudge from the history below.</span>
              </div>
            </div>
          )}
          {isRejected && (
            <div className="rq-approver bad">
              <div className="pulse" />
              <div><b>Requisition rejected</b> — see the rejection in the history below. Raise a new requisition if the hire is still needed.</div>
            </div>
          )}
          {isReturned && (
            <div className="rq-approver bad" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
              {/* Tier-aware returned banner (2026-12): Finance returns lead
                  with the PROPOSED BUDGET (old → new); HR approval (and other
                  tiers) return with a COMMENT only — the banner then leads
                  with the approver's message. */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                <div className="pulse" />
                <div>
                  {rf?.proposedBudget
                    ? <b>↩ Returned — Proposed budget: {rf.originalBudget || 'not set'} → <span style={{ color: 'var(--rqwarn)' }}>{rf.proposedBudget}</span></b>
                    : <b>↩ Returned — {rf?.returnedByRole || 'the approver'} left a comment: “{(rf?.reason || r.rejectionReason || 'see the reason in the history below').slice(0, 140)}”</b>}
                  {rf?.proposedGrade ? <span style={{ fontWeight: 600 }}> · Grade: {rf.originalGrade || 'not set'} → {rf.proposedGrade}</span> : null}
                  <span className="rq-sub" style={{ fontWeight: 400, display: 'block' }}>{rf?.returnedBy || 'The approver'}{rf?.returnedByRole ? ` · ${rf.returnedByRole}` : ''} returned this requisition — {rf?.proposedBudget ? 'update the budget and resubmit' : 'fix the details and resubmit'}; all past approvals are kept.</span>
                </div>
              </div>
              {rf && (rf.proposedBudget || rf.proposedGrade) && (
                <div className="rq-dmeta" style={{ marginTop: 10 }}>
                  {rf.proposedBudget && (
                    <div className="rq-dm">
                      <div className="l">Proposed budget</div>
                      <div className="v old">{rf.originalBudget || 'not set'}</div>
                      <div className="v new">→ {rf.proposedBudget}</div>
                    </div>
                  )}
                  {rf.proposedGrade && (
                    <div className="rq-dm">
                      <div className="l">Proposed grade</div>
                      <div className="v old">{rf.originalGrade || 'not set'}</div>
                      <div className="v new">→ {rf.proposedGrade}</div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
          {s === 'pending' && !nextTier && (
            <div className="rq-approver"><div className="pulse" /><div>Submitted — waiting on the first approval tier.</div></div>
          )}

          {/* Meta cards */}
          <div className="rq-dmeta">
            <div className="rq-dm"><div className="l">Priority</div><div className="v" style={{ textTransform: 'capitalize' }}>{r.priority}</div></div>
            <div className="rq-dm"><div className="l">Budget</div><div className="v">{r.salaryBudget || 'Not specified'}</div></div>
            <div className="rq-dm"><div className="l">Grade</div><div className="v">{r.grade || '—'}</div></div>
            <div className="rq-dm"><div className="l">Tentative joining date</div><div className="v">{r.expectedJoiningDate ? new Date(r.expectedJoiningDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}</div></div>
            <div className="rq-dm"><div className="l">Location</div><div className="v">{r.branch ? `${r.branch.name}${r.branch.city ? ` — ${r.branch.city}` : ''}` : '—'}</div></div>
            <div className="rq-dm"><div className="l">Shift</div><div className="v">{r.shift ? `${r.shift.name} · ${r.shift.startTime}–${r.shift.endTime}` : '—'}</div></div>
          </div>
          {r.reason && <div style={{ marginTop: 10, fontSize: 11.5, color: 'var(--rqink2)' }}><b>Why:</b> {r.reason}</div>}
          {skillList.length > 0 && (
            <div style={{ marginTop: 10, display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <span className="rq-mut" style={{ fontSize: 11, fontWeight: 700 }}>SKILLS:</span>
              {skillList.map(sk => <span key={sk} className="rq-chip rq-c-m">{sk}</span>)}
            </div>
          )}

          {/* ─── Recruiter ownership panel ─── */}
          {isApprovedStage && (
            <div className={`rq-approver ${r.assignedRecruiter ? 'ok' : 'brand'}`} style={{ marginTop: 14 }}>
              <div className="pulse" />
              <div style={{ flex: 1 }}>
                {isHr && showAssignPicker ? (
                  /* BUG-REC-REASSIGN (QA 2026-12): the picker previously only
                     opened for UNASSIGNED requisitions — HR could never correct
                     a wrong assignment (the API always allowed re-assigning a
                     fully-approved requisition). Same picker now also serves
                     reassignment from the ownership panel. */
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <b>{r.assignedRecruiter ? 'Reassign — pick the recruiter who will own this requisition:' : 'Pick the recruiter who will own this requisition:'}</b>
                      <select value={assignPickerId} onChange={(e) => setAssignPickerId(e.target.value)} className="rq-inp" style={{ maxWidth: 360 }}>
                        <option value="">Select recruiter…</option>
                        {recruiters.filter(rc => !rc.loginPending).map(rc => <option key={rc.id} value={rc.id}>{rc.name}{rc.email ? ` · ${rc.email}` : ''}</option>)}
                      </select>
                      <button className="rq-btn pri sm" disabled={assigning || !assignPickerId} onClick={() => submitAssignRecruiter(r)}>{r.assignedRecruiter ? 'Reassign' : 'Assign'}</button>
                      <button className="rq-btn sm" onClick={() => setShowAssignPicker(false)}>Cancel</button>
                    </div>
                    {recruiters.filter(rc => rc.loginPending).length > 0 && (
                      <span className="rq-hint2">⚠ {recruiters.filter(rc => rc.loginPending).length} recruiter employee(s) exist but have no login yet — create their credentials under <b>Employees → Login Credentials</b>, then reload this page to assign them.</span>
                    )}
                    {recruiters.length === 0 && (
                      <span className="rq-hint2">No recruiters yet — 1) create employees with the <b>Recruiter (Talent Acquisition)</b> role under Employees, 2) generate their <b>Login Credentials</b>, 3) reload this page.</span>
                    )}
                  </div>
                ) : r.assignedRecruiter ? (
                  <>
                    <b>👑 {r.assignedRecruiter.name}</b> owns this requisition — the job posting created from it, every candidate who applies, their interviews and offer all flow under them until hired.
                    <span className="rq-sub" style={{ fontWeight: 400 }}>{r.assignedRecruiter.email}</span>
                    {isHr && (
                      <button className="rq-btn sm" style={{ marginLeft: 12 }} disabled={assigning} onClick={() => { setAssignPickerId(''); setShowAssignPicker(true); fetchRecruiters(); }}>👤 Reassign recruiter</button>
                    )}
                  </>
                ) : isHr ? (
                  <>No recruiter assigned yet — <b>assign one so they can create the job posting and own every candidate</b> that applies.
                    <span className="rq-sub" style={{ fontWeight: 400 }}>Use “Assign recruiter” in the top bar.</span>
                  </>
                ) : (
                  <>Waiting for HR to assign a recruiter — the recruiter will own the posting, candidates, interviews and offer.</>
                )}
              </div>
            </div>
          )}

          {/* History timeline — every action, dated, with who did it */}
          <div style={{ marginTop: 16, fontSize: 12.5, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span>History of this request</span>
            <span style={{ fontWeight: 400, fontSize: 11, color: 'var(--rqmut)' }}>— every action, dated, with who did it</span>
          </div>
          <div className="rq-tl">
            {approvalHistory.length === 0 && <div className="rq-te"><span className="rq-sub">History loads from the audit trail…</span></div>}
            {approvalHistory.slice().reverse().map((h) => {
              const st = histOf(h);
              const who = h.actorName || h.user?.name || h.user?.email || 'System';
              const when = new Date(h.createdAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
              return (
                <div key={h.id} className={`rq-te ${st === 'rejected' ? 'rej' : st === 'returned' ? 'now' : 'done'}`}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <b>{h.label || h.details || h.action}</b>
                    <span className={`rq-hst rq-hs-${st}`}>{HIST_LABEL[st] || st}</span>
                  </div>
                  <span className="tt">by {who} · {when}</span>
                  {h.note && <div className="rq-note2">“{h.note}”</div>}
                </div>
              );
            })}
          </div>

          {/* Actions row */}
          <div className="rq-actions">
            {(s === 'draft' || (isReturned && isRequester)) && <button className="rq-btn" onClick={() => handleEdit(r)}>✎ Edit {(s === 'draft' ? 'draft' : 'fields & resubmit')}</button>}
            {(s === 'draft') && isRequester && <button className="rq-btn pri" onClick={() => handleApproval(r.id, 'submit')}>➔ Submit for approval</button>}
            {isApprovedStage && canPost(r) && <button className="rq-btn pri" onClick={() => handleCreateJobPosting(r)}>➔ Create job posting</button>}
            {s === 'draft' && isRequester && <button className="rq-btn bad" onClick={() => setDeleteConfirmId(r.id)}>🗑 Delete draft</button>}
          </div>
          {deleteConfirmId === r.id && (
            <div className="rq-retdlg" style={{ borderColor: '#f0caca', background: 'var(--rqbadsoft)' }}>
              <h4 style={{ color: 'var(--rqbad)' }}>Delete this draft requisition permanently?</h4>
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <button className="rq-btn" onClick={() => setDeleteConfirmId(null)}>Cancel</button>
                <button className="rq-btn bad" disabled={deleting} onClick={() => handleDelete(r.id)}>{deleting ? 'Deleting…' : 'Delete Draft'}</button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // ═══ LIST VIEW ═══
  return (
    <div className="rq-page">
      <style dangerouslySetInnerHTML={{ __html: rqCss }} />

      {/* Onboarding banner */}
      {onbVisible && (
        <div className="rq-onb">
          <div className="ic">👋</div>
          <div>
            <b>First time here? Requisitions in 30 seconds.</b>
            <p>A <b>requisition</b> is an approved request to hire. You raise it, the configured approvers sign it off (e.g. manager → HR → finance), then a recruiter is assigned and it becomes a job posting. <b>The {stages.length}-step journey below is the whole story</b> — click any step to see its requisitions.</p>
            <div className="mini3">
              {canRaiseRequisition && <span className="m3" onClick={openRaiseForm}>✍ Raise your first requisition</span>}
              <span className="m3" onClick={() => setHowOpen(true)}>💡 Read the 5 tips</span>
              {requisitions[0] && <span className="m3" onClick={() => openDetailById(requisitions[0].id)}>🔎 See a live example</span>}
            </div>
          </div>
          <button className="x" onClick={() => setOnbVisible(false)}>✕</button>
        </div>
      )}

      {/* Req-fix (issue 1): the "awaiting YOUR approval" bar that used to sit
          at the top of the list view was REMOVED per user request. */}

      {/* Title row */}
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h1>Manpower Requisitions</h1>
          <div className="rq-mut" style={{ fontSize: 13, marginTop: 4 }}>Raise hiring requests, get them approved, assign a recruiter, and turn them into job postings.</div>
        </div>
        {canRaiseRequisition && <button className="rq-btn pri" style={{ marginLeft: 'auto' }} onClick={openRaiseForm}>+ Raise Requisition</button>}
      </div>

      {/* ─── The hiring request journey (COLLAPSIBLE stepper) ─── */}
      <div className={`rq-stepper ${journeyOpen ? 'open' : ''}`} style={{ marginTop: 16 }}>
        <div className="st-h" onClick={() => setJourneyOpen(v => !v)}>
          <b>📋 The hiring request journey</b>
          <span>{stages.length} steps · click a step to filter · each requisition carries its current step with it</span>
          <span className="tg">▾</span>
        </div>
        <div className="st-body">
          <div className="rq-steps">
            {stages.map((sName, i) => {
              const badge = i < stages.length - 1 ? i + 1 : '✓';
              return (
                <Fragment key={sName}>
                  <div className={`rq-stp ${stepFilter === i ? 'sel' : ''}`} onClick={() => setStepFilter(stepFilter === i ? null : i)}>
                    <div className="b">{badge}</div>
                    <div className="t">{sName}</div>
                    <div className="c">{stageCounts[i]}</div>
                  </div>
                  {i < stages.length - 1 && <div className={`rq-sbar ${stepFilter !== null && i < stepFilter ? 'f' : ''}`} />}
                </Fragment>
              );
            })}
            <div style={{ fontSize: 11, color: 'var(--rqmut)', alignSelf: 'center', marginLeft: 12, whiteSpace: 'nowrap' }}>
              {stepFilter === null
                ? <>showing all steps · {rejectedCount} rejected</>
                : <>filtered — <b style={{ cursor: 'pointer', color: 'var(--rqbrand)' }} onClick={() => setStepFilter(null)}>clear ✕</b></>}
            </div>
          </div>
        </div>
      </div>

      {/* ─── All requisitions table ─── */}
      {/* ─── Filters: search + department + priority + quick status chips ─── */}
      <div className="rq-fltbar">
        <input
          className="rq-inp"
          style={{ flex: '1 1 210px', maxWidth: 320, width: 'auto' }}
          placeholder="🔍 Search REQ ID, position, department…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Search requisitions"
        />
        <select
          className="rq-inp"
          style={{ flex: '0 0 190px', width: 'auto' }}
          value={deptFilter}
          onChange={(e) => setDeptFilter(e.target.value)}
          aria-label="Filter by department"
        >
          <option value="">All departments</option>
          {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <select
          className="rq-inp"
          style={{ flex: '0 0 150px', width: 'auto' }}
          value={priorityFilter}
          onChange={(e) => setPriorityFilter(e.target.value)}
          aria-label="Filter by priority"
        >
          <option value="">All priorities</option>
          <option value="critical">Critical</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>
        <span
          className={`rq-fchip ${quickFilter === 'awaiting' ? 'on' : ''}`}
          style={{ cursor: 'pointer' }}
          onClick={() => setQuickFilter(quickFilter === 'awaiting' ? '' : 'awaiting')}
          title="Requisitions waiting for YOUR approval right now"
        >⏳ Awaiting my approval</span>
        <span
          className={`rq-fchip ${quickFilter === 'returned' ? 'on' : ''}`}
          style={{ cursor: 'pointer' }}
          onClick={() => setQuickFilter(quickFilter === 'returned' ? '' : 'returned')}
          title="Requisitions returned for changes"
        >↩ Returned</span>
        <span
          className={`rq-fchip ${quickFilter === 'mine' ? 'on' : ''}`}
          style={{ cursor: 'pointer' }}
          onClick={() => setQuickFilter(quickFilter === 'mine' ? '' : 'mine')}
          title="Requisitions you raised"
        >🙋 My requests</span>
        <span
          className={`rq-fchip ${quickFilter === 'approved' ? 'on' : ''}`}
          style={{ cursor: 'pointer' }}
          onClick={() => setQuickFilter(quickFilter === 'approved' ? '' : 'approved')}
          title="Fully approved requisitions"
        >✓ Approved</span>
        {hasActiveFilters && (
          <button
            className="rq-btn"
            style={{ padding: '5px 12px', fontSize: 11.5 }}
            onClick={clearAllFilters}
            title="Reset every filter back to showing all requisitions"
          >✕ Clear filters</button>
        )}
        <span className="rq-chead ml">{filteredRequisitions.length} shown</span>
      </div>
      <div className="rq-card">
        <div className="rq-chead">
          <h3>All requisitions</h3>
          <span className="rq-chead ml">{filteredRequisitions.length} requisitions · {stepFilter === null ? `showing all steps · ${rejectedCount} rejected` : `filtered to Step ${(stepFilter ?? 0) + 1}`}</span>
        </div>
        <div className="rq-twrap">
          <table className="rq-tbl">
            <thead><tr>
              <th>REQ ID</th><th>Department · Designation</th><th>Openings</th><th>Type</th><th>Priority</th>
              <th style={{ textAlign: 'left' }}>Current step</th>
              <th style={{ textAlign: 'left' }}>Action</th>
            </tr></thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={7} style={{ padding: 24, textAlign: 'center', color: 'var(--rqmut)' }}>Loading requisitions…</td></tr>
              ) : filteredRequisitions.length === 0 ? (
                <tr><td colSpan={7} style={{ padding: 18, textAlign: 'center' }}>
                  <div className="rq-mut">No matching requisitions — adjust the filters above or click ✕ Clear filters.</div>
                </td></tr>
              ) : filteredRequisitions.map((r) => {
                return (
                  <tr key={r.id} className={`rq-row ${viewingId === r.id ? 'sel' : ''}`} onClick={() => openDetailById(r.id)}>
                    <td><span className="rq-rid">{r.requisitionId || '—'}</span><span className="rq-sub">raised {raisedSub(r)}</span></td>
                    <td><b>{r.designation?.title || r.positionTitle || 'Position not specified'}</b><span className="rq-sub">{r.department?.name || 'Department not specified'}</span></td>
                    <td>{r.numberOfOpenings}</td>
                    <td style={{ textTransform: 'capitalize' }}>{r.employmentType}</td>
                    <td>{r.priority === 'critical' ? <span className="rq-chip rq-c-p">Critical</span> : r.priority === 'high' ? <span className="rq-chip rq-c-h">High</span> : r.priority === 'medium' ? <span className="rq-chip rq-c-m">Medium</span> : <span className="rq-chip rq-c-l">Low</span>}</td>
                    <td>{stageChip(r)}</td>
                    <td onClick={(e) => e.stopPropagation()} style={{ whiteSpace: 'nowrap' }}>{rowNavAction(r)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* ─── How to process requisitions — 5 tips (COLLAPSIBLE, open by default) ─── */}
      <div className={`rq-card rq-how ${howOpen ? 'open' : ''}`}>
        <div className="h-head" onClick={() => setHowOpen(v => !v)}>
          <span style={{ fontSize: 16 }}>💡</span><b>How to process requisitions — 5 tips from the process team</b>
          <span>· written for new users, no jargon</span>
          <span className="tg" style={{ marginLeft: 0 }}>▾</span>
        </div>
        <div className="h-body">
          <div className="rq-tips">
            {TIPS.map(t => (
              <div key={t.title} className="rq-tip">
                <div className="tn"><span className="ic">{t.icon}</span>{t.title}</div>
                <p>{t.body}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}


