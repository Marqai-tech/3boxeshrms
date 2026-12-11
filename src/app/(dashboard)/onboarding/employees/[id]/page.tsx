'use client';

/**
 * TASK 2-d1 (C) — EMPLOYEE ONBOARDING PROFILE · 360° (BRD 4.3).
 *
 * Full-page profile with tabs: Overview, Employee Details, Joining Documents,
 * Onboarding Checklist, Assets & IT, Orientation & Training, Policy
 * Acknowledgement, Manager Feedback, Activity Timeline.
 *
 * Backend contracts used (verified against the API sources):
 *   GET  /api/onboarding/employees/[id]      — profile (employee, preboarding,
 *          tasks grouped by category, agreements, documents, bgv, closure,
 *          auditTimeline, completionPct). Also read defensively from the
 *          alternate shapes (byCategory / bgvCase / audit).
 *   PATCH /api/onboarding/employees/[id]     — assign-buddy, assign-manager,
 *          update-joining-date (reason mandatory), generate-agreements,
 *          open-closure.
 *   GET/POST/PATCH /api/onboarding/joining-documents — agreement lifecycle
 *          (send / mark-viewed / sign / acknowledge / reject); 409 state
 *          machine errors are surfaced verbatim.
 *   GET/POST /api/onboarding/follow-ups      — check-ins; POST { employeeId, day }.
 *   /api/onboarding (+ [id] PATCH/PUT)       — checklist task actions:
 *          start, submit (evidence), complete, waive (reason >= 5), edit (PUT),
 *          create (POST).
 *
 * Task 4-f — Profile 360° upgrades (BRD §8.3 / §8.6A / §8.6B):
 *   GET/PATCH /api/onboarding/asset-allocations?employeeId= — allocations sub-panel
 *          (HR/IT acknowledge / return) + summary chips, 403 hides the panel.
 *   GET /api/onboarding/it-provisioning?employeeId= — provisioning info card.
 *   GET/PATCH /api/onboarding/trainings?employeeId= — training sessions sub-panel
 *          (HR complete action with score + feedback dialog).
 *   GET/PATCH /api/onboarding/policy-assignments?employeeId= — acknowledgment records
 *          sub-list + acknowledge action on pending compliance tasks (HR/self).
 *   Manager Review Form dialog on feedback tasks — PUT { notes: manager_review JSON }
 *          + PATCH { status:'completed', evidenceNote }; completed reviews render as
 *          structured read-only cards (stars + sections).
 */
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import toast from 'react-hot-toast';
import {
  AlertTriangle, ArrowLeft, BellRing, Check, CheckCircle2, ClipboardList, ExternalLink,
  FileCheck2, GraduationCap, History, Loader2, MonitorSmartphone, Pencil,
  MoreHorizontal, Plus, RefreshCw, ShieldCheck, Star, UserCheck, Users, X,
} from 'lucide-react';
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { useAuthStore } from '@/store/authStore';

function getAuthHeaders() {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

function fmtDate(d: string | null | undefined) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}
function fmtDateTime(d: string | null | undefined) {
  if (!d) return '—';
  return new Date(d).toLocaleString('en-US', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/* ── Shapes (defensive — server may return either variant) ── */
interface ProfileTask {
  id: string;
  task: string;
  category?: string;
  status: string;
  dueDate: string | null;
  completedDate?: string | null;
  priority?: string | null;
  ownerRole?: string | null;
  notes?: string | null;
  evidenceNote?: string | null;
  trainingModule?: string | null;
  assignedBy?: string | null;
  submittedAt?: string | null;
  waivedReason?: string | null;
  waivedByName?: string | null;
  rescheduleHistory?: unknown;
}

interface Agreement {
  id: string;
  name: string;
  category: string | null;
  version: string | null;
  source: string | null;
  status: string;
  dueDate: string | null;
  generatedAt: string | null;
  sentAt: string | null;
  viewedAt: string | null;
  signedAt: string | null;
  signedByName: string | null;
  acknowledgedAt: string | null;
  notes: string | null;
  fileUrl?: string | null;
}

interface PreboardingDoc {
  id: string;
  documentType: string | null;
  documentLabel: string | null;
  status: string;
  required: boolean | null;
  version?: string | number | null;
  updatedAt: string | null;
  fileName?: string | null;
}

interface Profile360 {
  employee: {
    id: string; employeeId: string; name: string; email: string | null; personalEmail?: string | null;
    phone?: string | null; avatar?: string | null; department: string | null; designation: string | null;
    branch?: string | null; company?: string | null; manager: string | null; reportingManagerId?: string | null;
    buddy: string | null; buddyEmployeeId?: string | null; dateOfJoining: string | null;
    employeeStatus?: string | null; employeeType?: string | null; workMode?: string | null;
    status?: string | null; onboardingStatus: string;
  };
  preboarding?: {
    preboardingId?: string; preboardingCode?: string | null; candidateName?: string | null;
    candidateEmail?: string | null; stage?: string | null; backgroundCheckStatus?: string | null;
    onboardingStatus?: string | null; joinedFinalizedAt?: string | null; readyToJoinAt?: string | null;
    joiningDate?: string | null; portalDetails?: Record<string, unknown>;
  } | null;
  accessTier?: string;
  tasks?: {
    total: number; completed: number; pending: number; overdue: number; completionPct: number;
    categories?: Array<{ category: string; total: number; completed: number; waived?: number; overdue: number; progressPct?: number; tasks: ProfileTask[] }>;
  };
  byCategory?: Array<{ category: string; total: number; completed: number; overdue: number; waived?: number; tasks?: ProfileTask[] }>;
  allTasks?: ProfileTask[];
  agreements?: Agreement[];
  documents?: PreboardingDoc[];
  bgv?: { caseNumber?: string | null; status?: string | null } | null;
  bgvCase?: { caseNumber?: string | null; status?: string | null } | null;
  closure?: { id: string; status: string; progressPercent?: number | null; closedAt?: string | null; closedByName?: string | null; readOnly?: boolean } | null;
  auditTimeline?: Array<{ id: string; action: string; details: string | null; createdAt: string }>;
  audit?: Array<{ id: string; action: string; details: string | null; createdAt: string }>;
  completionPct?: number;
}

interface PickerEmployee { id: string; employeeId: string; firstName: string; lastName: string; }
interface FollowUp { id: string; task: string; status: string; dueDate: string | null; completedDate?: string | null; notes?: string | null; ownerRole?: string | null; }

/* Task 4-f — supplementary sub-panel shapes */
interface AssetAllocRow {
  id: string;
  asset: { name: string; assetTag: string; category: string; serialNumber?: string | null } | null;
  assignedDate?: string | null;
  expectedReturn?: string | null;
  condition?: string | null;
  accessories?: string | null;
  issuedByName?: string | null;
  acknowledgedAt?: string | null;
  acknowledgedByName?: string | null;
  status: string;
  notes?: string | null;
}
interface AssetAllocSummary { allocated: number; acknowledged: number; returned?: number; tasksOpen?: number; }
interface ItProvisioningRecord {
  id: string;
  emailId?: string | null;
  loginUsername?: string | null;
  applicationAccess?: string | null;
  roleProfile?: string | null;
  vpnAccess?: string | null;
  softwareAccess?: string | null;
  accessStartDate?: string | null;
  provisionedByName?: string | null;
  status?: string | null;
  notes?: string | null;
}
interface TrainEnrollmentRow {
  id: string;
  status: string;
  score?: number | null;
  feedback?: string | null;
  completedDate?: string | null;
  training: { title: string; category?: string | null; trainer?: string | null; mode?: string | null } | null;
}
interface TrainSummary { total: number; completed: number; enrolled: number; failed: number; tasksPending: number; }
interface PolicyAckRow {
  id: string;
  policyId: string;
  policyVersion?: string | null;
  action: string;
  method?: string | null;
  acknowledgedAt: string;
  comments?: string | null;
}
interface ManagerReviewNotes {
  type: 'manager_review';
  ratings: { workUnderstanding: number; trainingProgress: number; teamIntegration: number; taskCompletion: number; communication: number };
  strengths?: string;
  improvements?: string;
  remarks?: string;
  recommendedActions?: string;
}

type TabKey = 'overview' | 'details' | 'documents' | 'checklist' | 'assets' | 'training' | 'policies' | 'feedback' | 'activity';

const TABS: Array<{ key: TabKey; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { key: 'overview', label: 'Overview', icon: ClipboardList },
  { key: 'details', label: 'Employee Details', icon: Users },
  { key: 'documents', label: 'Joining Documents', icon: FileCheck2 },
  { key: 'checklist', label: 'Onboarding Checklist', icon: CheckCircle2 },
  { key: 'assets', label: 'Assets & IT', icon: MonitorSmartphone },
  { key: 'training', label: 'Orientation & Training', icon: GraduationCap },
  { key: 'policies', label: 'Policy Acknowledgement', icon: ShieldCheck },
  { key: 'feedback', label: 'Manager Feedback', icon: UserCheck },
  { key: 'activity', label: 'Activity Timeline', icon: History },
];

const HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin', 'hrhead'];
const OPEN_STATUSES = ['pending', 'in_progress', 'submitted', 'blocked'];

function statusChip(status: string) {
  const map: Record<string, { label: string; cls: string }> = {
    pending: { label: 'Pending', cls: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200' },
    in_progress: { label: 'In Progress', cls: 'bg-cyan-50 text-cyan-700 ring-1 ring-cyan-200' },
    submitted: { label: 'Submitted', cls: 'bg-violet-50 text-violet-700 ring-1 ring-violet-200' },
    completed: { label: 'Completed', cls: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' },
    skipped: { label: 'Skipped', cls: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200' },
    blocked: { label: 'Blocked', cls: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200' },
    waived: { label: 'Waived', cls: 'bg-slate-100 text-slate-500 ring-1 ring-slate-200' },
    /* agreement lifecycle */
    sent: { label: 'Sent', cls: 'bg-sky-50 text-sky-700 ring-1 ring-sky-200' },
    viewed: { label: 'Viewed', cls: 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200' },
    signed: { label: 'Signed', cls: 'bg-teal-50 text-teal-700 ring-1 ring-teal-200' },
    acknowledged: { label: 'Acknowledged', cls: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' },
    rejected: { label: 'Rejected', cls: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200' },
    /* document review */
    approved: { label: 'Approved', cls: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' },
    /* Task 4-f — training enrollments */
    enrolled: { label: 'Enrolled', cls: 'bg-sky-50 text-sky-700 ring-1 ring-sky-200' },
    failed: { label: 'Failed', cls: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200' },
    dropped: { label: 'Dropped', cls: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200' },
    /* Task 4-f — asset assignment lifecycle */
    assigned: { label: 'Assigned', cls: 'bg-sky-50 text-sky-700 ring-1 ring-sky-200' },
    returned: { label: 'Returned', cls: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200' },
    lost: { label: 'Lost', cls: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200' },
  };
  return map[status] || { label: status, cls: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200' };
}

function onboardingStateChip(status: string) {
  const map: Record<string, { label: string; cls: string }> = {
    not_started: { label: 'Not Started', cls: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200' },
    in_progress: { label: 'In Progress', cls: 'bg-cyan-50 text-cyan-700 ring-1 ring-cyan-200' },
    provisional: { label: 'Provisional', cls: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200' },
    completed: { label: 'Completed', cls: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' },
  };
  return map[status] || { label: status, cls: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200' };
}

function bgvChip(status: string | null | undefined) {
  const s = String(status || '').toLowerCase();
  if (!status) return { label: 'No BGV link', cls: 'bg-slate-100 text-slate-500 ring-1 ring-slate-200' };
  if (['cleared', 'approved', 'passed', 'completed'].includes(s)) return { label: 'BGV Cleared', cls: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' };
  if (['failed', 'rejected'].includes(s)) return { label: 'BGV Failed', cls: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200' };
  return { label: 'BGV In Progress', cls: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200' };
}

function accessChip(tier: string | null | undefined) {
  const map: Record<string, { label: string; cls: string }> = {
    full: { label: 'Full Access', cls: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' },
    full_employee: { label: 'Full Access', cls: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' },
    pending_joining: { label: 'Joining Gate Pending', cls: 'bg-sky-50 text-sky-700 ring-1 ring-sky-200' },
    pending_joining_gate: { label: 'Joining Gate Pending', cls: 'bg-sky-50 text-sky-700 ring-1 ring-sky-200' },
    onboarding_only: { label: 'Onboarding Only', cls: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200' },
  };
  return (tier && map[tier]) || { label: 'Direct Hire', cls: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200' };
}

/* Task 4-f — parse a task's notes as a structured manager review (defensive). */
function parseManagerReview(notes?: string | null): ManagerReviewNotes | null {
  if (!notes) return null;
  try {
    const parsed = JSON.parse(notes) as ManagerReviewNotes;
    if (parsed && parsed.type === 'manager_review' && parsed.ratings && typeof parsed.ratings === 'object') return parsed;
    return null;
  } catch {
    return null;
  }
}

const RATING_FIELDS: Array<{ key: 'workUnderstanding' | 'trainingProgress' | 'teamIntegration' | 'taskCompletion' | 'communication'; label: string }> = [
  { key: 'workUnderstanding', label: 'Work Understanding' },
  { key: 'trainingProgress', label: 'Training Progress' },
  { key: 'teamIntegration', label: 'Team Integration' },
  { key: 'taskCompletion', label: 'Task Completion' },
  { key: 'communication', label: 'Communication' },
];

function ReviewStars({ value }: { value: number }) {
  const v = Math.min(5, Math.max(0, Math.round(value)));
  return (
    <span className="inline-flex items-center gap-0.5">
      {[1, 2, 3, 4, 5].map(i => (
        <Star key={i} className={`h-3.5 w-3.5 ${i <= v ? 'fill-amber-400 text-amber-400' : 'text-slate-200'}`} />
      ))}
      <span className="ml-1 text-[11px] font-semibold text-slate-500">{v}/5</span>
    </span>
  );
}

function CompletionRing({ pct }: { pct: number }) {
  const r = 26;
  const c = 2 * Math.PI * r;
  const off = c - (Math.min(100, Math.max(0, pct)) / 100) * c;
  const color = pct === 100 ? '#10b981' : pct >= 50 ? '#f59e0b' : '#0ea5e9';
  return (
    <div className="relative h-16 w-16 flex-shrink-0">
      <svg viewBox="0 0 64 64" className="h-16 w-16 -rotate-90">
        <circle cx="32" cy="32" r={r} fill="none" stroke="#e2e8f0" strokeWidth="6" />
        <circle cx="32" cy="32" r={r} fill="none" stroke={color} strokeWidth="6" strokeDasharray={c} strokeDashoffset={off} strokeLinecap="round" />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-xs font-bold text-slate-700">{pct}%</span>
    </div>
  );
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-slate-100 py-2 last:border-0">
      <span className="text-xs font-medium text-slate-500">{label}</span>
      <span className="text-right text-sm font-medium text-slate-700">{value || '—'}</span>
    </div>
  );
}

function Chip({ children, cls }: { children: React.ReactNode; cls: string }) {
  return <span className={`inline-block rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${cls}`}>{children}</span>;
}

/* ═══════════════════════════ PAGE ═══════════════════════════ */

function ProfileInner() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const employeePkId = String(params?.id || '');
  const { user } = useAuthStore();

  const isHr = HR_ROLES.includes(user?.role || '');
  const isManagerial = isHr || user?.role === 'manager';
  const ownEmployeeId = user?.employee?.id || null;
  const isOwner = Boolean(ownEmployeeId && ownEmployeeId === employeePkId);

  const initialTab = (searchParams.get('tab') || 'overview') as TabKey;
  const [tab, setTab] = useState<TabKey>(TABS.some(t => t.key === initialTab) ? initialTab : 'overview');

  const [data, setData] = useState<Profile360 | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  /* secondary data */
  const [agreements, setAgreements] = useState<Agreement[]>([]);
  const [preDocs, setPreDocs] = useState<PreboardingDoc[]>([]);
  const [checklist, setChecklist] = useState<ProfileTask[]>([]);
  const [followUps, setFollowUps] = useState<FollowUp[]>([]);
  const [docsLoading, setDocsLoading] = useState(true);

  /* dialogs */
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerKind, setPickerKind] = useState<'buddy' | 'manager'>('buddy');
  const [pickerList, setPickerList] = useState<PickerEmployee[]>([]);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerPick, setPickerPick] = useState('');
  const [pickerSearch, setPickerSearch] = useState('');
  const [assigning, setAssigning] = useState(false);

  const [jdOpen, setJdOpen] = useState(false);
  const [jdDate, setJdDate] = useState('');
  const [jdReason, setJdReason] = useState('');
  const [jdSaving, setJdSaving] = useState(false);

  const [evidenceTask, setEvidenceTask] = useState<ProfileTask | null>(null);
  const [evidence, setEvidence] = useState('');
  const [evidenceBusy, setEvidenceBusy] = useState(false);

  const [waiveTask, setWaiveTask] = useState<ProfileTask | null>(null);
  const [waiveReason, setWaiveReason] = useState('');
  const [waiveBusy, setWaiveBusy] = useState(false);

  const [editTask, setEditTask] = useState<ProfileTask | null>(null);
  const [editForm, setEditForm] = useState({ task: '', category: 'general', status: 'pending', dueDate: '', notes: '', priority: 'medium', trainingModule: '' });
  const [editBusy, setEditBusy] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({ task: '', category: 'general', dueDate: '', notes: '', priority: 'medium', trainingModule: '' });
  const [createBusy, setCreateBusy] = useState(false);

  const [signAgreement, setSignAgreement] = useState<Agreement | null>(null);
  const [signName, setSignName] = useState('');
  const [signBusy, setSignBusy] = useState(false);

  const [rejectAgreement, setRejectAgreement] = useState<Agreement | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectBusy, setRejectBusy] = useState(false);

  const [addAgreementOpen, setAddAgreementOpen] = useState(false);
  const [addAgreement, setAddAgreement] = useState({ name: '', category: 'joining_document', dueDate: '' });
  const [addAgreementBusy, setAddAgreementBusy] = useState(false);

  const [checkinDay, setCheckinDay] = useState('7');
  const [checkinBusy, setCheckinBusy] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);

  const [checklistCat, setChecklistCat] = useState('');

  /* Task 4-f — sub-panel data (assets / IT provisioning / trainings / policy acks) */
  const [assetAllocs, setAssetAllocs] = useState<AssetAllocRow[]>([]);
  const [assetAllocSummary, setAssetAllocSummary] = useState<AssetAllocSummary | null>(null);
  const [assetAllocHidden, setAssetAllocHidden] = useState(false);
  const [itProv, setItProv] = useState<ItProvisioningRecord | null>(null);
  const [itProvHidden, setItProvHidden] = useState(false);
  const [trainEnrollments, setTrainEnrollments] = useState<TrainEnrollmentRow[]>([]);
  const [trainSummary, setTrainSummary] = useState<TrainSummary | null>(null);
  const [trainHidden, setTrainHidden] = useState(false);
  const [policyAcks, setPolicyAcks] = useState<PolicyAckRow[]>([]);
  const [policyAckHidden, setPolicyAckHidden] = useState(false);

  /* Task 4-f — HR training-complete dialog */
  const [completeEnroll, setCompleteEnroll] = useState<TrainEnrollmentRow | null>(null);
  const [completeScore, setCompleteScore] = useState('');
  const [completeFeedback, setCompleteFeedback] = useState('');
  const [completeBusy, setCompleteBusy] = useState(false);

  /* Task 4-f — policy acknowledge (HR/self) confirm dialog */
  const [policyAckTask, setPolicyAckTask] = useState<ProfileTask | null>(null);
  const [policyAckComments, setPolicyAckComments] = useState('');
  const [policyAckBusy, setPolicyAckBusy] = useState(false);

  /* Task 4-f — structured Manager Review Form dialog */
  const [reviewTask, setReviewTask] = useState<ProfileTask | null>(null);
  const [reviewForm, setReviewForm] = useState({ workUnderstanding: 4, trainingProgress: 4, teamIntegration: 4, taskCompletion: 4, communication: 4, strengths: '', improvements: '', remarks: '', recommendedActions: '' });
  const [reviewBusy, setReviewBusy] = useState(false);

  /* ── Loaders ── */
  const loadProfile = useCallback(async () => {
    if (!employeePkId) return;
    setRefreshing(true);
    setError(null);
    try {
      const res = await fetch(`/api/onboarding/employees/${encodeURIComponent(employeePkId)}`, { headers: getAuthHeaders() });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load onboarding profile');
      setData(json as Profile360);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to load onboarding profile';
      setError(msg);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [employeePkId]);

  const loadDocs = useCallback(async () => {
    if (!employeePkId) return;
    setDocsLoading(true);
    try {
      const res = await fetch(`/api/onboarding/joining-documents?employeeId=${encodeURIComponent(employeePkId)}`, { headers: getAuthHeaders() });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load joining documents');
      setAgreements((json.agreements || []) as Agreement[]);
      setPreDocs((json.preboardingDocuments || []) as PreboardingDoc[]);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to load joining documents');
    } finally {
      setDocsLoading(false);
    }
  }, [employeePkId]);

  const loadChecklist = useCallback(async () => {
    if (!employeePkId) return;
    try {
      const res = await fetch(`/api/onboarding?employeeId=${encodeURIComponent(employeePkId)}&limit=200`, { headers: getAuthHeaders() });
      const json = await res.json();
      if (res.ok) setChecklist((json.tasks || []) as ProfileTask[]);
    } catch { /* checklist is supplementary */ }
  }, [employeePkId]);

  const loadFollowUps = useCallback(async () => {
    if (!employeePkId) return;
    try {
      const res = await fetch(`/api/onboarding/follow-ups?employeeId=${encodeURIComponent(employeePkId)}`, { headers: getAuthHeaders() });
      const json = await res.json();
      if (res.ok) setFollowUps((json.tasks || []) as FollowUp[]);
    } catch { /* follow-ups are supplementary */ }
  }, [employeePkId]);

  /* Task 4-f — asset allocations (BRD §8.6A); 403 (non-HR/IT/non-self) hides the panel */
  const loadAssetAllocs = useCallback(async () => {
    if (!employeePkId) return;
    try {
      const res = await fetch(`/api/onboarding/asset-allocations?employeeId=${encodeURIComponent(employeePkId)}`, { headers: getAuthHeaders() });
      if (res.status === 403) { setAssetAllocHidden(true); return; }
      const json = await res.json();
      if (res.ok) {
        setAssetAllocs((json.assignments || []) as AssetAllocRow[]);
        setAssetAllocSummary(json.summary || null);
      }
    } catch { /* supplementary panel */ }
  }, [employeePkId]);

  /* Task 4-f — IT provisioning record (BRD §8.6B); 403 hides the card */
  const loadItProv = useCallback(async () => {
    if (!employeePkId) return;
    try {
      const res = await fetch(`/api/onboarding/it-provisioning?employeeId=${encodeURIComponent(employeePkId)}`, { headers: getAuthHeaders() });
      if (res.status === 403) { setItProvHidden(true); return; }
      const json = await res.json();
      if (res.ok) setItProv(json.record || null);
    } catch { /* supplementary panel */ }
  }, [employeePkId]);

  /* Task 4-f — training enrollments; 403 hides the panel */
  const loadTrainings = useCallback(async () => {
    if (!employeePkId) return;
    try {
      const res = await fetch(`/api/onboarding/trainings?employeeId=${encodeURIComponent(employeePkId)}`, { headers: getAuthHeaders() });
      if (res.status === 403) { setTrainHidden(true); return; }
      const json = await res.json();
      if (res.ok) {
        setTrainEnrollments((json.enrollments || []) as TrainEnrollmentRow[]);
        setTrainSummary(json.summary || null);
      }
    } catch { /* supplementary panel */ }
  }, [employeePkId]);

  /* Task 4-f — policy acknowledgment records; 403 hides the panel */
  const loadPolicyAcks = useCallback(async () => {
    if (!employeePkId) return;
    try {
      const res = await fetch(`/api/onboarding/policy-assignments?employeeId=${encodeURIComponent(employeePkId)}`, { headers: getAuthHeaders() });
      if (res.status === 403) { setPolicyAckHidden(true); return; }
      const json = await res.json();
      if (res.ok) setPolicyAcks((json.acknowledgments || []) as PolicyAckRow[]);
    } catch { /* supplementary panel */ }
  }, [employeePkId]);

  useEffect(() => {
    const t = setTimeout(loadProfile, 0); // deferred — avoids sync setState in effect
    return () => clearTimeout(t);
  }, [loadProfile]);
  useEffect(() => {
    const t = setTimeout(() => { loadDocs(); loadChecklist(); loadFollowUps(); loadAssetAllocs(); loadItProv(); loadTrainings(); loadPolicyAcks(); }, 0);
    return () => clearTimeout(t);
  }, [loadDocs, loadChecklist, loadFollowUps, loadAssetAllocs, loadItProv, loadTrainings, loadPolicyAcks]);

  /* ── Derived data ── */
  const emp = data?.employee;
  const pbc = data?.preboarding || null;
  const bgv = data?.bgv || data?.bgvCase || null;

  const categories = useMemo(() => {
    if (data?.tasks?.categories?.length) return data.tasks.categories;
    if (data?.byCategory?.length) return data.byCategory;
    return [];
  }, [data]);

  const allTasks: ProfileTask[] = useMemo(() => {
    if (checklist.length) return checklist;
    return categories.flatMap(c => (c.tasks || []).map(t => ({ ...t, category: t.category || c.category })));
  }, [checklist, categories]);

  const completionPct = data?.tasks?.completionPct ?? data?.completionPct ?? (
    allTasks.length ? Math.round((allTasks.filter(t => ['completed', 'waived'].includes(t.status)).length / allTasks.length) * 100) : 0
  );
  const completedCount = data?.tasks?.completed ?? allTasks.filter(t => ['completed', 'waived'].includes(t.status)).length;
  const pendingCount = data?.tasks?.pending ?? allTasks.filter(t => OPEN_STATUSES.includes(t.status)).length;
  const overdueCount = data?.tasks?.overdue ?? allTasks.filter(t =>
    t.dueDate && new Date(t.dueDate).getTime() < new Date().getTime() && !['completed', 'waived', 'skipped'].includes(t.status)).length;

  const audit = data?.auditTimeline || data?.audit || [];

  /* Onboarding stepper (derived from preboarding fields). */
  const steps = useMemo(() => {
    const stage = String(pbc?.stage || '').toLowerCase();
    const portalDone = Boolean(pbc?.portalDetails && Object.keys(pbc.portalDetails).length > 0);
    const docsApproved = preDocs.length > 0 && preDocs.filter(d => d.required !== false).every(d => d.status === 'approved') && preDocs.some(d => d.required !== false);
    const bgvOk = ['cleared', 'approved', 'passed', 'completed'].includes(String(pbc?.backgroundCheckStatus || '').toLowerCase());
    const ready = Boolean(pbc?.readyToJoinAt);
    const joined = Boolean(pbc?.joinedFinalizedAt) || String(emp?.employeeStatus || '') === 'active_employee';
    const idx = joined ? 6
      : ready ? 5
      : bgvOk ? 5
      : docsApproved ? 4
      : portalDone ? 2
      : stage ? 1
      : 0;
    return { joined, ready, bgvOk, docsApproved, portalDone, idx };
  }, [pbc, preDocs, emp]);
  const STEPS = ['Offer Accepted', 'Details Submitted', 'Documents Uploaded', 'Verification', 'Ready to Join', 'Joined'];

  const itTasks = allTasks.filter(t => t.category === 'it_setup');
  const trainingTasks = allTasks.filter(t => t.category === 'training');
  const policyTasks = allTasks.filter(t => t.category === 'compliance');
  const feedbackTasks = allTasks.filter(t => t.category === 'introduction' || t.category === 'buddy_setup');
  const checklistTasks = checklistCat ? allTasks.filter(t => t.category === checklistCat) : allTasks;
  const checklistCats = useMemo(() => Array.from(new Set(allTasks.map(t => t.category || 'general'))).sort(), [allTasks]);

  /* Task 4-f — role gates + parsed manager reviews */
  const canManagerReview = isHr || (user?.role === 'manager' && (!emp?.reportingManagerId || emp.reportingManagerId === ownEmployeeId));
  const canManageAssets = isHr || user?.role === 'it_admin';
  const managerReviews = feedbackTasks.filter(t => t.status === 'completed' && parseManagerReview(t.notes));

  const isTaskOverdue = (t: ProfileTask) =>
    Boolean(t.dueDate) && new Date(t.dueDate as string).getTime() < new Date().getTime() && !['completed', 'waived', 'skipped'].includes(t.status);

  /* ── Actions ── */
  const openPicker = async (kind: 'buddy' | 'manager') => {
    setPickerKind(kind);
    setPickerPick('');
    setPickerSearch('');
    setPickerOpen(true);
    setPickerLoading(true);
    try {
      const res = await fetch('/api/employees?limit=500', { headers: getAuthHeaders() });
      const json = await res.json();
      const list: PickerEmployee[] = Array.isArray(json?.employees) ? json.employees : (Array.isArray(json) ? json : []);
      setPickerList(list.filter(e => e.id !== employeePkId));
    } catch {
      setPickerList([]);
      toast.error('Could not load the employee picker');
    } finally {
      setPickerLoading(false);
    }
  };

  const submitAssign = async () => {
    if (!pickerPick) { toast.error(`Select an employee to assign as ${pickerKind}`); return; }
    try {
      setAssigning(true);
      const res = await fetch(`/api/onboarding/employees/${employeePkId}`, {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify(pickerKind === 'buddy' ? { action: 'assign-buddy', buddyEmployeeId: pickerPick } : { action: 'assign-manager', reportingManagerId: pickerPick }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to assign');
      toast.success(json.message || 'Assigned');
      setPickerOpen(false);
      loadProfile();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to assign');
    } finally {
      setAssigning(false);
    }
  };

  const submitJoiningDate = async () => {
    if (!jdDate) { toast.error('Pick the new joining date'); return; }
    if (!jdReason.trim()) { toast.error('A reason is required to change the joining date'); return; }
    try {
      setJdSaving(true);
      const res = await fetch(`/api/onboarding/employees/${employeePkId}`, {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ action: 'update-joining-date', dateOfJoining: jdDate, reason: jdReason.trim() }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to update joining date');
      toast.success(json.message || 'Joining date updated');
      setJdOpen(false);
      setJdReason('');
      loadProfile();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to update joining date');
    } finally {
      setJdSaving(false);
    }
  };

  const generateAgreements = async () => {
    try {
      const res = await fetch(`/api/onboarding/employees/${employeePkId}`, {
        method: 'PATCH', headers: getAuthHeaders(), body: JSON.stringify({ action: 'generate-agreements' }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to generate agreements');
      toast.success(json.message || 'Agreements generated');
      loadDocs();
      loadProfile();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to generate agreements');
    }
  };

  const openClosure = async () => {
    try {
      const res = await fetch(`/api/onboarding/employees/${employeePkId}`, {
        method: 'PATCH', headers: getAuthHeaders(), body: JSON.stringify({ action: 'open-closure' }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to open closure');
      toast.success(json.message || 'Closure opened');
      loadProfile();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to open closure');
    }
  };

  const sendReminder = async () => {
    if (!emp) return;
    try {
      const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const res = await fetch('/api/onboarding', {
        method: 'POST', headers: getAuthHeaders(),
        body: JSON.stringify({ employeeId: employeePkId, task: 'Onboarding reminder — complete pending items', category: 'general', dueDate: tomorrow, notes: 'reminder — sent from onboarding profile', priority: 'medium', assignedBy: 'Onboarding Profile' }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to send reminder');
      toast.success('Reminder task created (due tomorrow)');
      loadChecklist();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to send reminder');
    }
  };

  /* Task actions */
  const patchTask = async (t: ProfileTask, body: Record<string, unknown>, successMsg: string) => {
    try {
      const res = await fetch(`/api/onboarding/${t.id}`, { method: 'PATCH', headers: getAuthHeaders(), body: JSON.stringify(body) });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed');
      toast.success(successMsg);
      loadChecklist();
      loadProfile();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed');
    }
  };

  const putTask = async (taskId: string, body: Record<string, unknown>, successMsg: string) => {
    try {
      const res = await fetch(`/api/onboarding/${taskId}`, { method: 'PUT', headers: getAuthHeaders(), body: JSON.stringify(body) });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed');
      toast.success(successMsg);
      loadChecklist();
      loadProfile();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed');
    }
  };

  const submitEvidence = async () => {
    if (!evidenceTask) return;
    if (!evidence.trim()) { toast.error('Add a short evidence note'); return; }
    setEvidenceBusy(true);
    await patchTask(evidenceTask, { status: 'submitted', evidenceNote: evidence.trim() }, 'Submitted for approval');
    setEvidenceBusy(false);
    setEvidenceTask(null);
    setEvidence('');
  };

  const submitWaive = async () => {
    if (!waiveTask) return;
    if (waiveReason.trim().length < 5) { toast.error('A meaningful waiver reason (min 5 characters) is required'); return; }
    setWaiveBusy(true);
    await putTask(waiveTask.id, { status: 'waived', waivedReason: waiveReason.trim(), waivedByName: user?.name || 'HR' }, 'Task waived');
    setWaiveBusy(false);
    setWaiveTask(null);
    setWaiveReason('');
  };

  const submitEdit = async () => {
    if (!editTask) return;
    if (!editForm.task.trim()) { toast.error('Task text is required'); return; }
    setEditBusy(true);
    await putTask(editTask.id, {
      task: editForm.task.trim(),
      category: editForm.category,
      status: editForm.status,
      dueDate: editForm.dueDate || null,
      notes: editForm.notes || null,
      priority: editForm.priority,
      trainingModule: editForm.trainingModule || null,
    }, 'Task updated');
    setEditBusy(false);
    setEditTask(null);
  };

  const submitCreate = async () => {
    if (!createForm.task.trim()) { toast.error('Task text is required'); return; }
    setCreateBusy(true);
    try {
      const res = await fetch('/api/onboarding', {
        method: 'POST', headers: getAuthHeaders(),
        body: JSON.stringify({
          employeeId: employeePkId,
          task: createForm.task.trim(),
          category: createForm.category,
          dueDate: createForm.dueDate || null,
          notes: createForm.notes || null,
          priority: createForm.priority,
          trainingModule: createForm.trainingModule || null,
          assignedBy: user?.name || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to create task');
      toast.success('Task created');
      setCreateOpen(false);
      setCreateForm({ task: '', category: 'general', dueDate: '', notes: '', priority: 'medium', trainingModule: '' });
      loadChecklist();
      loadProfile();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to create task');
    } finally {
      setCreateBusy(false);
    }
  };

  /* Agreement actions (409 errors surfaced verbatim) */
  const patchAgreement = async (a: Agreement, body: Record<string, unknown>, successMsg: string) => {
    try {
      const res = await fetch('/api/onboarding/joining-documents', { method: 'PATCH', headers: getAuthHeaders(), body: JSON.stringify({ agreementId: a.id, ...body }) });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed');
      toast.success(successMsg);
      loadDocs();
      loadProfile();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed');
    }
  };

  const submitSign = async () => {
    if (!signAgreement) return;
    if (signName.trim().length < 3) { toast.error('Signed-by name must be at least 3 characters'); return; }
    setSignBusy(true);
    await patchAgreement(signAgreement, { action: 'sign', signedByName: signName.trim() }, 'Agreement signed');
    setSignBusy(false);
    setSignAgreement(null);
    setSignName('');
  };

  const submitReject = async () => {
    if (!rejectAgreement) return;
    if (!rejectReason.trim()) { toast.error('A rejection reason is required'); return; }
    setRejectBusy(true);
    await patchAgreement(rejectAgreement, { action: 'reject', reason: rejectReason.trim() }, 'Agreement rejected');
    setRejectBusy(false);
    setRejectAgreement(null);
    setRejectReason('');
  };

  const submitAddAgreement = async () => {
    if (!addAgreement.name.trim()) { toast.error('Agreement name is required'); return; }
    setAddAgreementBusy(true);
    try {
      const res = await fetch('/api/onboarding/joining-documents', {
        method: 'POST', headers: getAuthHeaders(),
        body: JSON.stringify({ employeeId: employeePkId, name: addAgreement.name.trim(), category: addAgreement.category, dueDate: addAgreement.dueDate || null }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to create agreement');
      toast.success(json.message || 'Agreement created');
      setAddAgreementOpen(false);
      setAddAgreement({ name: '', category: 'joining_document', dueDate: '' });
      loadDocs();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to create agreement');
    } finally {
      setAddAgreementBusy(false);
    }
  };

  const scheduleCheckin = async () => {
    setCheckinBusy(true);
    try {
      const res = await fetch('/api/onboarding/follow-ups', {
        method: 'POST', headers: getAuthHeaders(),
        body: JSON.stringify({ employeeId: employeePkId, day: Number(checkinDay) }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to schedule check-in');
      toast.success(json.message || `Day ${checkinDay} check-in scheduled`);
      loadFollowUps();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to schedule check-in');
    } finally {
      setCheckinBusy(false);
    }
  };

  /* ── Task 4-f actions ── */

  /* Asset allocation acknowledge (HR/IT on behalf) / return (HR/IT) — BRD §8.6A */
  const patchAssetAlloc = async (assignmentId: string, action: 'acknowledge' | 'return', successMsg: string) => {
    try {
      const res = await fetch('/api/onboarding/asset-allocations', {
        method: 'PATCH', headers: getAuthHeaders(),
        body: JSON.stringify({ assignmentId, action }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed');
      toast.success(successMsg);
      loadAssetAllocs();
      loadProfile();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed');
    }
  };

  /* HR completes a training enrollment (score 0-100 optional + feedback) */
  const submitCompleteEnrollment = async () => {
    if (!completeEnroll) return;
    let score: number | undefined;
    if (completeScore.trim() !== '') {
      score = Number(completeScore);
      if (Number.isNaN(score) || score < 0 || score > 100) {
        toast.error('Score must be between 0 and 100');
        return;
      }
    }
    setCompleteBusy(true);
    try {
      const res = await fetch('/api/onboarding/trainings', {
        method: 'PATCH', headers: getAuthHeaders(),
        body: JSON.stringify({ enrollmentId: completeEnroll.id, action: 'complete', score, feedback: completeFeedback.trim() || undefined }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to complete training');
      toast.success(json.message || 'Training completed');
      setCompleteEnroll(null);
      setCompleteScore('');
      setCompleteFeedback('');
      loadTrainings();
      loadChecklist();
      loadProfile();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to complete training');
    } finally {
      setCompleteBusy(false);
    }
  };

  /* HR/self acknowledges a pending compliance task (versioned record) */
  const submitPolicyAck = async () => {
    if (!policyAckTask) return;
    setPolicyAckBusy(true);
    try {
      const res = await fetch('/api/onboarding/policy-assignments', {
        method: 'PATCH', headers: getAuthHeaders(),
        body: JSON.stringify({ taskId: policyAckTask.id, action: 'acknowledge', comments: policyAckComments.trim() || undefined }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to acknowledge');
      toast.success(json.message || 'Policy acknowledged');
      setPolicyAckTask(null);
      setPolicyAckComments('');
      loadPolicyAcks();
      loadChecklist();
      loadProfile();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to acknowledge');
    } finally {
      setPolicyAckBusy(false);
    }
  };

  /* Structured Manager Review — PUT manager_review JSON into notes, then PATCH completed */
  const submitManagerReview = async () => {
    if (!reviewTask) return;
    setReviewBusy(true);
    const { workUnderstanding, trainingProgress, teamIntegration, taskCompletion, communication, strengths, improvements, remarks, recommendedActions } = reviewForm;
    const ratings = { workUnderstanding, trainingProgress, teamIntegration, taskCompletion, communication };
    const notes = JSON.stringify({ type: 'manager_review', ratings, strengths: strengths.trim(), improvements: improvements.trim(), remarks: remarks.trim(), recommendedActions: recommendedActions.trim() });
    await putTask(reviewTask.id, { notes }, 'Manager review recorded');
    const evidenceNote = `Manager review submitted (Work ${workUnderstanding}/5, Training ${trainingProgress}/5, Team ${teamIntegration}/5, Tasks ${taskCompletion}/5, Communication ${communication}/5)`;
    await patchTask(reviewTask, { status: 'completed', evidenceNote }, 'Manager review completed');
    setReviewBusy(false);
    setReviewTask(null);
  };

  /* ── Loading / error screens ── */
  if (loading && !data) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center gap-2 text-sm text-slate-400">
        <Loader2 className="h-5 w-5 animate-spin" /> Loading onboarding profile…
      </div>
    );
  }
  if (error && !data) {
    return (
      <div className="space-y-4">
        <button onClick={() => router.push('/onboarding/list')} className="inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-600 hover:text-emerald-700">
          <ArrowLeft className="h-4 w-4" /> Back to List
        </button>
        <div className="flex flex-col items-center gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-10 text-center">
          <AlertTriangle className="h-6 w-6 text-rose-500" />
          <span className="text-sm font-medium text-rose-700">{error}</span>
          <button onClick={loadProfile} className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700">Retry</button>
        </div>
      </div>
    );
  }
  if (!emp) return null;

  const st = onboardingStateChip(emp.onboardingStatus);
  const bg = bgvChip(pbc?.backgroundCheckStatus);
  const ac = accessChip(data?.accessTier);

  const renderTaskRow = (t: ProfileTask, opts?: { hideComplete?: boolean; showManagerReview?: boolean; showPolicyAck?: boolean }) => {
    const chip = statusChip(t.status);
    const overdue = isTaskOverdue(t);
    const canStart = ['pending'].includes(t.status) && (isManagerial || isOwner);
    const canSubmit = ['pending', 'in_progress', 'blocked'].includes(t.status) && (isManagerial || isOwner);
    const canComplete = ['completed'].includes(t.status) === false && !opts?.hideComplete && isManagerial && t.status !== 'waived' && t.status !== 'skipped';
    const canWaive = isHr && !['completed', 'waived', 'skipped'].includes(t.status);
    return (
      <tr key={t.id} className="hover:bg-slate-50/60">
        <td className="px-3 py-2.5">
          <p className="text-sm font-medium text-slate-800">{t.task}</p>
          {t.evidenceNote && <p className="mt-0.5 text-[11px] text-violet-600">Evidence: {t.evidenceNote}</p>}
          {t.waivedReason && <p className="mt-0.5 text-[11px] text-slate-400">Waived by {t.waivedByName || 'HR'} — {t.waivedReason}</p>}
          {t.notes && !parseManagerReview(t.notes) && <p className="mt-0.5 text-[11px] text-slate-400">{t.notes}</p>}
        </td>
        <td className="px-3 py-2.5 text-xs text-slate-600">{t.category || 'general'}</td>
        <td className="px-3 py-2.5 text-xs">
          <span className={overdue ? 'font-semibold text-rose-600' : 'text-slate-600'}>{fmtDate(t.dueDate)}</span>
        </td>
        <td className="px-3 py-2.5"><Chip cls={chip.cls}>{chip.label}</Chip></td>
        <td className="px-3 py-2.5 text-xs capitalize text-slate-600">{t.priority || '—'}</td>
        <td className="px-3 py-2.5 text-xs text-slate-600">{t.ownerRole || t.assignedBy || '—'}</td>
        {(isManagerial || isOwner) && (
          <td className="px-3 py-2.5">
            <div className="flex flex-wrap items-center justify-end gap-1">
              {canStart && (
                <button onClick={() => patchTask(t, { status: 'in_progress' }, 'Task started')}
                  className="rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50">Start</button>
              )}
              {canSubmit && (
                <button onClick={() => { setEvidenceTask(t); setEvidence(t.evidenceNote || ''); }}
                  className="rounded-lg bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700">Submit</button>
              )}
              {canComplete && (
                <button onClick={() => patchTask(t, { status: 'completed' }, 'Task completed')}
                  className="rounded-lg border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100">Complete</button>
              )}
              {canWaive && (
                <button onClick={() => { setWaiveTask(t); setWaiveReason(''); }}
                  className="rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-500 hover:bg-slate-50">Waive</button>
              )}
              {opts?.showPolicyAck && (isHr || isOwner) && !['completed', 'waived', 'skipped'].includes(t.status) && (
                <button onClick={() => { setPolicyAckTask(t); setPolicyAckComments(''); }}
                  className="rounded-lg border border-teal-300 bg-teal-50 px-2 py-1 text-[11px] font-semibold text-teal-700 hover:bg-teal-100">Acknowledge</button>
              )}
              {opts?.showManagerReview && canManagerReview && !['completed', 'waived', 'skipped'].includes(t.status) && (
                <button onClick={() => { setReviewTask(t); setReviewForm({ workUnderstanding: 4, trainingProgress: 4, teamIntegration: 4, taskCompletion: 4, communication: 4, strengths: '', improvements: '', remarks: '', recommendedActions: '' }); }}
                  className="rounded-lg border border-teal-300 bg-teal-50 px-2 py-1 text-[11px] font-semibold text-teal-700 hover:bg-teal-100">Manager Review</button>
              )}
              {isManagerial && (
                <button onClick={() => { setEditTask(t); setEditForm({ task: t.task, category: t.category || 'general', status: t.status, dueDate: t.dueDate ? new Date(t.dueDate).toISOString().slice(0, 10) : '', notes: t.notes || '', priority: t.priority || 'medium', trainingModule: t.trainingModule || '' }); }}
                  className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50" title="Edit task"><Pencil className="h-3 w-3" /></button>
              )}
            </div>
          </td>
        )}
      </tr>
    );
  };

  const taskTableHeader = (showActions: boolean) => (
    <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500">
      <tr>
        <th className="px-3 py-2">Task</th>
        <th className="px-3 py-2">Category</th>
        <th className="px-3 py-2">Due</th>
        <th className="px-3 py-2">Status</th>
        <th className="px-3 py-2">Priority</th>
        <th className="px-3 py-2">Owner</th>
        {showActions && <th className="px-3 py-2 text-right">Actions</th>}
      </tr>
    </thead>
  );

  const emptyTasks = (msg: string) => (
    <tr><td colSpan={7} className="px-3 py-8 text-center text-sm text-slate-400">{msg}</td></tr>
  );

  const taskActionCount = (list: ProfileTask[]) => {
    const open = list.filter(t => OPEN_STATUSES.includes(t.status)).length;
    const overdue = list.filter(isTaskOverdue).length;
    return { open, overdue, done: list.filter(t => t.status === 'completed').length };
  };

  return (
    <div className="space-y-4">
      {/* Top bar */}
      <div className="flex flex-wrap items-center gap-3">
        <button onClick={() => router.push('/onboarding/list')} className="inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-600 hover:text-emerald-700">
          <ArrowLeft className="h-4 w-4" /> Back to List
        </button>
        <span className="text-slate-300">/</span>
        <span className="text-sm text-slate-500">Employee Onboarding Profile</span>
        <div className="ml-auto flex items-center gap-2">
          <button onClick={() => { loadProfile(); loadDocs(); loadChecklist(); loadFollowUps(); loadAssetAllocs(); loadItProv(); loadTrainings(); loadPolicyAcks(); }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50">
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} /> Refresh
          </button>
          {isHr && (
            <div className="relative">
              <button onClick={() => setActionsOpen(o => !o)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700">
                Actions <MoreHorizontal className="h-3.5 w-3.5" />
              </button>
              {actionsOpen && (
                <>
                  <button aria-hidden tabIndex={-1} onClick={() => setActionsOpen(false)} className="fixed inset-0 z-40 cursor-default" />
                  <div className="absolute right-0 z-50 mt-1 w-60 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-lg">
                    <button onClick={() => { setActionsOpen(false); openPicker('buddy'); }} className="block w-full px-4 py-2 text-left text-sm text-slate-700 hover:bg-emerald-50">Assign buddy</button>
                    <button onClick={() => { setActionsOpen(false); openPicker('manager'); }} className="block w-full px-4 py-2 text-left text-sm text-slate-700 hover:bg-emerald-50">Assign manager</button>
                    <button onClick={() => { setActionsOpen(false); setJdOpen(true); setJdDate(emp?.dateOfJoining ? new Date(emp.dateOfJoining).toISOString().slice(0, 10) : ''); setJdReason(''); }} className="block w-full px-4 py-2 text-left text-sm text-slate-700 hover:bg-emerald-50">Update joining date</button>
                    <button onClick={() => { setActionsOpen(false); sendReminder(); }} className="block w-full px-4 py-2 text-left text-sm text-slate-700 hover:bg-emerald-50">Send reminder</button>
                    <div className="my-1 border-t border-slate-100" />
                    <button onClick={() => { setActionsOpen(false); generateAgreements(); }} className="block w-full px-4 py-2 text-left text-sm text-slate-700 hover:bg-emerald-50">Generate standard agreements</button>
                    <button onClick={() => { setActionsOpen(false); openClosure(); }} className="block w-full px-4 py-2 text-left text-sm text-slate-700 hover:bg-emerald-50">{data?.closure ? 'Closure record exists' : 'Open onboarding closure'}</button>
                    <div className="my-1 border-t border-slate-100" />
                    <button onClick={() => { setActionsOpen(false); setCreateOpen(true); }} className="block w-full px-4 py-2 text-left text-sm text-slate-700 hover:bg-emerald-50">Create onboarding task</button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Employee overview header */}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="h-1.5 bg-gradient-to-r from-emerald-500 via-teal-400 to-sky-400" />
        <div className="p-5 sm:p-6">
          <div className="flex flex-wrap items-start gap-4">
            <div className="flex h-16 w-16 flex-shrink-0 items-center justify-center rounded-2xl bg-emerald-50 text-xl font-bold text-emerald-700 ring-1 ring-emerald-100">
              {(emp.name || '?').split(/\s+/).map(part => part[0]).slice(0, 2).join('').toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">{emp.name}</h1>
                <span className="rounded-md bg-slate-100 px-2 py-1 font-mono text-[11px] font-semibold text-slate-600">{emp.employeeId}</span>
              </div>
              <p className="mt-1.5 text-sm font-medium text-slate-700">{emp.designation || 'Role not assigned'} <span className="px-1 text-slate-300">·</span> {emp.department || 'Department not assigned'}</p>
              <div className="mt-3 flex flex-wrap gap-1.5">
                <Chip cls={st.cls}>{st.label}</Chip><Chip cls={bg.cls}>BGV: {bg.label}</Chip><Chip cls={ac.cls}>{ac.label}</Chip>
              </div>
            </div>
            <div className="flex min-w-[170px] items-center gap-3 rounded-xl bg-slate-50 px-3.5 py-3">
              <CompletionRing pct={completionPct} />
              <div><p className="text-xs font-bold text-slate-800">Onboarding progress</p><p className="mt-0.5 text-[11px] text-slate-500">{data?.tasks?.completed ?? allTasks.filter(t => ['completed', 'waived'].includes(t.status)).length} of {allTasks.length} tasks complete</p></div>
            </div>
          </div>
          <div className="mt-5 grid grid-cols-2 gap-2 border-t border-slate-100 pt-4 sm:grid-cols-4 sm:gap-4">
            <div><p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Joining date</p><p className="mt-1 text-xs font-semibold text-slate-700">{fmtDate(emp.dateOfJoining)}</p></div>
            <div><p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Manager</p><p className="mt-1 truncate text-xs font-semibold text-slate-700">{emp.manager || 'Not assigned'}</p></div>
            <div><p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Buddy</p><p className="mt-1 truncate text-xs font-semibold text-slate-700">{emp.buddy || 'Not assigned'}</p></div>
            <div><p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Tasks to do</p><p className="mt-1 text-xs font-semibold text-amber-700">{pendingCount} pending <span className="text-slate-300">·</span> <span className={overdueCount ? 'text-rose-700' : 'text-slate-500'}>{overdueCount} overdue</span></p></div>
          </div>
        {data?.closure && (
          <p className="mt-4 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">
            Onboarding closure: <span className="font-semibold text-slate-700">{data.closure.status}</span>
            {typeof data.closure.progressPercent === 'number' ? ` at ${data.closure.progressPercent}%` : ''}
            {data.closure.closedAt ? ` — closed ${fmtDateTime(data.closure.closedAt)} by ${data.closure.closedByName || 'HR'}` : ' — still open'}
            {data.closure.readOnly ? ' (immutable once closed)' : ''}
          </p>
        )}
        </div>
      </section>

      {/* Tabs */}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-sm">
        <div className="flex min-w-max items-center gap-1">
        {TABS.map(t => {
          const Icon = t.icon;
          return (
            <button key={t.key} onClick={() => setTab(t.key)}
              className={`inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-xs font-semibold transition ${tab === t.key ? 'bg-emerald-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-50'}`}>
              <Icon className="h-4 w-4" /> {t.label}
            </button>
          );
        })}
        </div>
      </div>

      {/* ── OVERVIEW ── */}
      {tab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-sm font-bold text-slate-700">Onboarding Summary</h2>
            <div className="mt-3">
              <Field label="Onboarding internal ID" value={<span className="font-mono text-xs">{data?.closure?.id || pbc?.preboardingId || '—'}</span>} />
              <Field label="Department" value={emp.department} />
              <Field label="Designation" value={emp.designation} />
              <Field label="Joining date" value={fmtDate(emp.dateOfJoining)} />
              <Field label="Manager" value={emp.manager} />
              <Field label="Buddy" value={emp.buddy} />
              <Field label="Status" value={<Chip cls={st.cls}>{st.label}</Chip>} />
              <Field label="Completion" value={
                <span className="inline-flex items-center gap-2">
                  <span className="h-2 w-24 overflow-hidden rounded-full bg-slate-100">
                    <span className={`block h-full rounded-full ${completionPct === 100 ? 'bg-emerald-500' : completionPct >= 50 ? 'bg-amber-400' : 'bg-sky-400'}`} style={{ width: `${completionPct}%` }} />
                  </span>
                  <span className="font-bold">{completionPct}%</span>
                </span>
              } />
            </div>
            {isHr && (
              <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-4">
                <button onClick={() => openPicker('buddy')} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"><UserCheck className="h-3.5 w-3.5" /> Assign buddy</button>
                <button onClick={() => openPicker('manager')} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"><Users className="h-3.5 w-3.5" /> Assign manager</button>
                <button onClick={sendReminder} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"><BellRing className="h-3.5 w-3.5" /> Send reminder</button>
              </div>
            )}
          </div>

          <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-sm font-bold text-slate-700">Cross-reference IDs</h2>
              <div className="mt-3">
                <Field label="Employee ID" value={<span className="font-mono text-xs">{emp.employeeId}</span>} />
                <Field label="Preboarding ID" value={pbc?.preboardingCode || pbc?.preboardingId || '—'} />
                <Field label="BGV case number" value={bgv?.caseNumber || '—'} />
                <Field label="BGV status" value={pbc?.backgroundCheckStatus || '—'} />
              </div>
              {pbc && (
                <Link href="/preboarding/candidates" className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 hover:underline">
                  Open preboarding <ExternalLink className="h-3 w-3" />
                </Link>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-sm font-bold text-slate-700">Onboarding Progress</h2>
              <ol className="mt-4 space-y-0">
                {STEPS.map((label, i) => {
                  const done = steps.idx > i + 1 || (label === 'Joined' && steps.joined) || (label === 'Ready to Join' && steps.ready);
                  const current = steps.idx === i + 1;
                  return (
                    <li key={label} className="flex items-start gap-3">
                      <span className={`mt-0.5 flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${done ? 'bg-emerald-500 text-white' : current ? 'bg-sky-500 text-white' : 'bg-slate-200 text-slate-500'}`}>
                        {done ? <Check className="h-3 w-3" /> : i + 1}
                      </span>
                      <span className={`pb-3 text-sm ${done || current ? 'font-semibold text-slate-700' : 'text-slate-400'}`}>{label}</span>
                    </li>
                  );
                })}
              </ol>
              <p className="text-[11px] text-slate-400">
                Derived from the linked preboarding record: profile submission, document approvals, BGV state and joining finalization.
              </p>
            </div>
          </div>

          {/* Category progress */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-2">
            <h2 className="text-sm font-bold text-slate-700">Checklist by Category</h2>
            {categories.length === 0 ? (
              <p className="mt-3 text-sm text-slate-400">No onboarding tasks yet — generate them from templates or add tasks manually.</p>
            ) : (
              <div className="mt-3 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
                {categories.map(c => (
                  <div key={c.category} className="rounded-lg border border-slate-100 p-3">
                    <p className="text-xs font-semibold capitalize text-slate-700">{String(c.category).replace(/_/g, ' ')}</p>
                    <p className="mt-1 text-sm font-bold text-slate-800">{c.completed}/{c.total}</p>
                    {c.overdue > 0 && <p className="text-[10px] font-semibold text-rose-600">{c.overdue} overdue</p>}
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100">
                      <div className="h-full rounded-full bg-emerald-500" style={{ width: `${c.total ? Math.round(((c.completed + (c.waived || 0)) / c.total) * 100) : 0}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── EMPLOYEE DETAILS ── */}
      {tab === 'details' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-sm font-bold text-slate-700">Organisation</h2>
            <div className="mt-3">
              <Field label="Employee ID" value={emp.employeeId} />
              <Field label="Company" value={emp.company} />
              <Field label="Department" value={emp.department} />
              <Field label="Designation" value={emp.designation} />
              <Field label="Branch" value={emp.branch} />
              <Field label="Reporting Manager" value={emp.manager} />
              <Field label="Onboarding Buddy" value={emp.buddy} />
              <Field label="Joining Date" value={fmtDate(emp.dateOfJoining)} />
            </div>
            {!isHr && (
              <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-[11px] font-medium text-amber-700">
                Role-limited view — only HR/Admin can change reporting lines and joining dates.
              </p>
            )}
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-sm font-bold text-slate-700">Contact</h2>
            <div className="mt-3">
              <Field label="Work Email" value={emp.email} />
              <Field label="Personal Email" value={emp.personalEmail} />
              <Field label="Phone" value={emp.phone} />
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-sm font-bold text-slate-700">Employment</h2>
            <div className="mt-3">
              <Field label="Employee Status" value={emp.employeeStatus} />
              <Field label="Employment Status" value={emp.status} />
              <Field label="Employee Type" value={emp.employeeType} />
              <Field label="Work Mode" value={emp.workMode} />
              <Field label="Onboarding State" value={<Chip cls={st.cls}>{st.label}</Chip>} />
            </div>
            {isHr && (
              <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-4">
                <button onClick={() => openPicker('buddy')} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"><UserCheck className="h-3.5 w-3.5" /> Assign buddy</button>
                <button onClick={() => openPicker('manager')} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"><Users className="h-3.5 w-3.5" /> Assign manager</button>
                <button onClick={() => { setJdOpen(true); setJdDate(emp?.dateOfJoining ? new Date(emp.dateOfJoining).toISOString().slice(0, 10) : ''); setJdReason(''); }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50">Update joining date</button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── JOINING DOCUMENTS ── */}
      {tab === 'documents' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
              <h2 className="text-sm font-bold text-slate-700">Agreements</h2>
              <div className="flex items-center gap-2">
                {isHr && (
                  <>
                    <button onClick={generateAgreements} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50">Generate standard set</button>
                    <button onClick={() => setAddAgreementOpen(true)} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"><Plus className="h-3.5 w-3.5" /> Add agreement</button>
                  </>
                )}
              </div>
            </div>
            {docsLoading ? (
              <div className="flex items-center justify-center gap-2 py-8 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading agreements…</div>
            ) : agreements.length === 0 ? (
              <div className="py-8 text-center">
                <FileCheck2 className="mx-auto mb-2 h-8 w-8 text-slate-300" />
                <p className="text-sm font-medium text-slate-600">No agreements yet</p>
                <p className="mt-1 text-xs text-slate-400">{isHr ? 'Generate the standard set (Employment Agreement, NDA, Code of Conduct) or add a custom agreement.' : 'HR has not generated your joining agreements yet.'}</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-100 text-sm">
                  <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5">Agreement</th>
                      <th className="px-4 py-2.5">Version</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Timeline</th>
                      <th className="px-4 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {agreements.map(a => {
                      const chip = statusChip(a.status);
                      const canSend = isHr && a.status === 'pending';
                      const canView = a.status === 'sent' && (isHr || isOwner);
                      const canSign = ['sent', 'viewed'].includes(a.status) && (isHr || isOwner);
                      const canAck = a.status === 'signed' && (isHr || isOwner);
                      const canReject = isHr && !['acknowledged', 'rejected'].includes(a.status);
                      return (
                        <tr key={a.id} className="hover:bg-slate-50/60">
                          <td className="px-4 py-2.5">
                            <p className="font-medium text-slate-800">{a.name}</p>
                            <p className="text-[11px] text-slate-400">{a.category || 'joining_document'} · {a.source || 'generated'}</p>
                          </td>
                          <td className="px-4 py-2.5 text-xs text-slate-600">{a.version || '—'}</td>
                          <td className="px-4 py-2.5"><Chip cls={chip.cls}>{chip.label}</Chip></td>
                          <td className="px-4 py-2.5 text-[11px] text-slate-500">
                            {a.sentAt && <div>Sent {fmtDateTime(a.sentAt)}</div>}
                            {a.viewedAt && <div>Viewed {fmtDateTime(a.viewedAt)}</div>}
                            {a.signedAt && <div>Signed by {a.signedByName || '—'} {fmtDateTime(a.signedAt)}</div>}
                            {a.acknowledgedAt && <div>Acknowledged {fmtDateTime(a.acknowledgedAt)}</div>}
                            {!a.sentAt && <div>Generated {fmtDateTime(a.generatedAt)}</div>}
                            {a.status === 'rejected' && a.notes && <div className="text-rose-600">Reason: {a.notes}</div>}
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="flex flex-wrap items-center justify-end gap-1">
                              {canSend && (
                                <button onClick={() => patchAgreement(a, { action: 'send' }, 'Agreement sent for signature')}
                                  className="rounded-lg bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700">Send</button>
                              )}
                              {canView && (
                                <button onClick={() => patchAgreement(a, { action: 'mark-viewed' }, 'Marked as viewed')}
                                  className="rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50">Mark viewed</button>
                              )}
                              {canSign && (
                                <button onClick={() => { setSignAgreement(a); setSignName(emp?.name || user?.name || ''); }}
                                  className="rounded-lg border border-teal-300 bg-teal-50 px-2 py-1 text-[11px] font-semibold text-teal-700 hover:bg-teal-100">Sign</button>
                              )}
                              {canAck && (
                                <button onClick={() => patchAgreement(a, { action: 'acknowledge' }, 'Agreement acknowledged')}
                                  className="rounded-lg border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100">Acknowledge</button>
                              )}
                              {canReject && (
                                <button onClick={() => { setRejectAgreement(a); setRejectReason(''); }}
                                  className="rounded-lg border border-rose-200 px-2 py-1 text-[11px] font-semibold text-rose-600 hover:bg-rose-50">Reject</button>
                              )}
                              {!canSend && !canView && !canSign && !canAck && !canReject && <span className="text-[11px] text-slate-300">—</span>}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-100 px-4 py-3">
              <h2 className="text-sm font-bold text-slate-700">Preboarding Documents (read-only)</h2>
              <p className="text-[11px] text-slate-400">Uploaded through the candidate portal — approve or reject them from Document Review.</p>
            </div>
            {preDocs.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-400">No preboarding documents linked to this employee.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-100 text-sm">
                  <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5">Document</th>
                      <th className="px-4 py-2.5">Type</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Required</th>
                      <th className="px-4 py-2.5">Version</th>
                      <th className="px-4 py-2.5">Updated</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {preDocs.map(d => {
                      const chip = statusChip(d.status);
                      return (
                        <tr key={d.id} className="hover:bg-slate-50/60">
                          <td className="px-4 py-2.5 font-medium text-slate-700">{d.documentLabel || d.documentType || d.id}</td>
                          <td className="px-4 py-2.5 text-xs text-slate-500">{d.documentType || '—'}</td>
                          <td className="px-4 py-2.5"><Chip cls={chip.cls}>{chip.label}</Chip></td>
                          <td className="px-4 py-2.5 text-xs text-slate-500">{d.required === false ? 'Optional' : 'Required'}</td>
                          <td className="px-4 py-2.5 text-xs text-slate-500">{d.version ? `v${d.version}` : '—'}</td>
                          <td className="px-4 py-2.5 text-xs text-slate-500">{fmtDate(d.updatedAt)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── ONBOARDING CHECKLIST ── */}
      {tab === 'checklist' && (
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
            <h2 className="text-sm font-bold text-slate-700">Onboarding Checklist ({checklistTasks.length})</h2>
            <div className="flex items-center gap-2">
              <select value={checklistCat} onChange={e => setChecklistCat(e.target.value)} className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs">
                <option value="">All categories</option>
                {checklistCats.map(c => <option key={c} value={c}>{c.replace(/_/g, ' ')}</option>)}
              </select>
              {isManagerial && (
                <button onClick={() => setCreateOpen(true)} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"><Plus className="h-3.5 w-3.5" /> Create task</button>
              )}
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-100 text-sm">
              {taskTableHeader(isManagerial || isOwner)}
              <tbody className="divide-y divide-slate-100">
                {checklistTasks.length === 0 ? emptyTasks('No onboarding tasks for this employee yet.') : checklistTasks.map(t => renderTaskRow(t))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── ASSETS & IT ── */}
      {tab === 'assets' && (
        <div className="space-y-4">
          {/* Task 4-f — Asset Allocations (BRD §8.6A); hidden on 403 */}
          {!assetAllocHidden && (
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
                <div className="flex items-center gap-2 text-sm">
                  <MonitorSmartphone className="h-4 w-4 text-teal-600" />
                  <span className="font-bold text-slate-700">Asset Allocations</span>
                  {assetAllocSummary && (
                    <span className="text-xs text-slate-400">{assetAllocSummary.allocated} allocated · {assetAllocSummary.acknowledged} acknowledged</span>
                  )}
                </div>
                <Link href={`/onboarding/assets?employeeId=${employeePkId}`} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50">
                  Open asset queue <ExternalLink className="h-3 w-3" />
                </Link>
              </div>
              <div className="max-h-96 overflow-y-auto">
                <table className="min-w-full divide-y divide-slate-100 text-sm">
                  <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5">Asset</th>
                      <th className="px-4 py-2.5">Category</th>
                      <th className="px-4 py-2.5">Tag</th>
                      <th className="px-4 py-2.5">Serial</th>
                      <th className="px-4 py-2.5">Issued</th>
                      <th className="px-4 py-2.5">Issued By</th>
                      <th className="px-4 py-2.5">Condition</th>
                      <th className="px-4 py-2.5">Acknowledgement</th>
                      {canManageAssets && <th className="px-4 py-2.5 text-right">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {assetAllocs.length === 0 ? (
                      <tr><td colSpan={canManageAssets ? 9 : 8} className="px-4 py-6 text-center text-sm text-slate-400">No assets allocated to this employee yet.</td></tr>
                    ) : assetAllocs.map(al => {
                      const ackChip = al.acknowledgedAt
                        ? { label: 'Acknowledged', cls: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' }
                        : { label: 'Pending Ack', cls: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200' };
                      return (
                        <tr key={al.id} className="hover:bg-slate-50/60">
                          <td className="px-4 py-2.5">
                            <p className="font-medium text-slate-800">{al.asset?.name || 'Asset'}</p>
                            {al.accessories && <p className="text-[11px] text-slate-400">accessories: {al.accessories}</p>}
                          </td>
                          <td className="px-4 py-2.5 text-xs capitalize text-slate-600">{al.asset?.category || '—'}</td>
                          <td className="px-4 py-2.5 font-mono text-xs text-slate-600">{al.asset?.assetTag || '—'}</td>
                          <td className="px-4 py-2.5 text-xs text-slate-600">{al.asset?.serialNumber || '—'}</td>
                          <td className="px-4 py-2.5 text-xs text-slate-600">{fmtDate(al.assignedDate)}</td>
                          <td className="px-4 py-2.5 text-xs text-slate-600">{al.issuedByName || '—'}</td>
                          <td className="px-4 py-2.5 text-xs capitalize text-slate-600">{al.condition || '—'}</td>
                          <td className="px-4 py-2.5">
                            <Chip cls={ackChip.cls}>{ackChip.label}</Chip>
                            {al.acknowledgedAt && <p className="mt-1 text-[10px] text-slate-400">{al.acknowledgedByName || '—'} · {fmtDate(al.acknowledgedAt)}</p>}
                          </td>
                          {canManageAssets && (
                            <td className="px-4 py-2.5">
                              <div className="flex flex-wrap items-center justify-end gap-1">
                                {al.status === 'assigned' && !al.acknowledgedAt && (
                                  <button onClick={() => patchAssetAlloc(al.id, 'acknowledge', 'Asset receipt acknowledged')}
                                    className="rounded-lg bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700">Acknowledge</button>
                                )}
                                {al.status === 'assigned' && (
                                  <button onClick={() => patchAssetAlloc(al.id, 'return', 'Asset return recorded')}
                                    className="rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50">Return</button>
                                )}
                                {al.status !== 'assigned' && <span className="text-[11px] text-slate-300">—</span>}
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Task 4-f — IT Provisioning record (BRD §8.6B); hidden on 403 */}
          {!itProvHidden && (
            <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
                <div className="flex items-center gap-2 text-sm">
                  <MonitorSmartphone className="h-4 w-4 text-sky-600" />
                  <span className="font-bold text-slate-700">IT Provisioning</span>
                </div>
                {itProv && <Chip cls={statusChip(String(itProv.status || 'pending')).cls}>{statusChip(String(itProv.status || 'pending')).label}</Chip>}
              </div>
              {itProv ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 px-4 py-3">
                  <Field label="Corporate Email" value={itProv.emailId || '—'} />
                  <Field label="Login Username" value={itProv.loginUsername || '—'} />
                  <Field label="Application Access" value={itProv.applicationAccess || '—'} />
                  <Field label="Role Profile" value={itProv.roleProfile || '—'} />
                  <Field label="VPN Access" value={itProv.vpnAccess || '—'} />
                  <Field label="Software Access" value={itProv.softwareAccess || '—'} />
                  <Field label="Access Start Date" value={fmtDate(itProv.accessStartDate)} />
                  <Field label="Provisioned By" value={itProv.provisionedByName || '—'} />
                </div>
              ) : (
                <div className="px-4 py-6 text-center">
                  <p className="text-sm font-medium text-slate-600">No provisioning record yet</p>
                  <p className="mt-1 text-xs text-slate-400">Corporate email, login username and application access will appear here once IT provisions the accounts.</p>
                  {canManageAssets && (
                    <Link href={`/onboarding/assets?employeeId=${employeePkId}`} className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 hover:underline">
                      Record provisioning from the asset queue <ExternalLink className="h-3 w-3" />
                    </Link>
                  )}
                </div>
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm">
              <MonitorSmartphone className="h-4 w-4 text-teal-600" />
              <span className="font-bold text-slate-700">IT Setup ({itTasks.length})</span>
              <span className="text-xs text-slate-400">{taskActionCount(itTasks).open} open · {taskActionCount(itTasks).overdue} overdue</span>
            </div>
            <Link href={`/onboarding/assets?employeeId=${employeePkId}`} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50">
              Open asset queue <ExternalLink className="h-3 w-3" />
            </Link>
          </div>
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
            <table className="min-w-full divide-y divide-slate-100 text-sm">
              {taskTableHeader(isManagerial || isOwner)}
              <tbody className="divide-y divide-slate-100">
                {itTasks.length === 0 ? emptyTasks('No IT setup tasks for this employee.') : itTasks.map(t => renderTaskRow(t))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── ORIENTATION & TRAINING ── */}
      {tab === 'training' && (
        <div className="space-y-4">
          {/* Task 4-f — Training Sessions (enrollments); hidden on 403 */}
          {!trainHidden && (
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
                <div className="flex items-center gap-2 text-sm">
                  <GraduationCap className="h-4 w-4 text-emerald-600" />
                  <span className="font-bold text-slate-700">Training Sessions</span>
                  {trainSummary && (
                    <span className="text-xs text-slate-400">{trainSummary.completed} completed · {trainSummary.enrolled} enrolled · {trainSummary.tasksPending} linked task{trainSummary.tasksPending === 1 ? '' : 's'} pending</span>
                  )}
                </div>
              </div>
              <div className="max-h-96 overflow-y-auto">
                <table className="min-w-full divide-y divide-slate-100 text-sm">
                  <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5">Training</th>
                      <th className="px-4 py-2.5">Category</th>
                      <th className="px-4 py-2.5">Trainer</th>
                      <th className="px-4 py-2.5">Mode</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Score</th>
                      <th className="px-4 py-2.5">Completed</th>
                      {isHr && <th className="px-4 py-2.5 text-right">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {trainEnrollments.length === 0 ? (
                      <tr><td colSpan={isHr ? 8 : 7} className="px-4 py-6 text-center text-sm text-slate-400">No training sessions assigned to this employee yet.</td></tr>
                    ) : trainEnrollments.map(e => {
                      const chip = statusChip(e.status);
                      return (
                        <tr key={e.id} className="hover:bg-slate-50/60">
                          <td className="px-4 py-2.5">
                            <p className="font-medium text-slate-800">{e.training?.title || 'Training'}</p>
                            {e.feedback && <p className="text-[11px] text-slate-400">feedback: {e.feedback}</p>}
                          </td>
                          <td className="px-4 py-2.5 text-xs capitalize text-slate-600">{e.training?.category || '—'}</td>
                          <td className="px-4 py-2.5 text-xs text-slate-600">{e.training?.trainer || '—'}</td>
                          <td className="px-4 py-2.5 text-xs capitalize text-slate-600">{e.training?.mode || '—'}</td>
                          <td className="px-4 py-2.5"><Chip cls={chip.cls}>{chip.label}</Chip></td>
                          <td className="px-4 py-2.5 text-xs text-slate-600">{e.score !== null && e.score !== undefined ? `${e.score}/100` : '—'}</td>
                          <td className="px-4 py-2.5 text-xs text-slate-600">{e.completedDate ? fmtDate(e.completedDate) : '—'}</td>
                          {isHr && (
                            <td className="px-4 py-2.5">
                              <div className="flex justify-end">
                                {e.status === 'enrolled' ? (
                                  <button onClick={() => { setCompleteEnroll(e); setCompleteScore(''); setCompleteFeedback(''); }}
                                    className="rounded-lg bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700">Complete</button>
                                ) : (
                                  <span className="text-[11px] text-slate-300">—</span>
                                )}
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm">
              <GraduationCap className="h-4 w-4 text-amber-600" />
              <span className="font-bold text-slate-700">Training ({trainingTasks.length})</span>
              <span className="text-xs text-slate-400">{taskActionCount(trainingTasks).open} open · {taskActionCount(trainingTasks).overdue} overdue</span>
            </div>
            <Link href={`/onboarding/training?employeeId=${employeePkId}`} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50">
              Open training <ExternalLink className="h-3 w-3" />
            </Link>
          </div>
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
            <table className="min-w-full divide-y divide-slate-100 text-sm">
              {taskTableHeader(isManagerial || isOwner)}
              <tbody className="divide-y divide-slate-100">
                {trainingTasks.length === 0 ? emptyTasks('No training tasks for this employee.') : trainingTasks.map(t => renderTaskRow(t))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── POLICY ACKNOWLEDGEMENT ── */}
      {tab === 'policies' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm">
              <ShieldCheck className="h-4 w-4 text-rose-600" />
              <span className="font-bold text-slate-700">Compliance & Policies ({policyTasks.length})</span>
              <span className="text-xs text-slate-400">{taskActionCount(policyTasks).open} open · {taskActionCount(policyTasks).overdue} overdue</span>
            </div>
            <Link href={`/onboarding/policies?employeeId=${employeePkId}`} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50">
              Open policies <ExternalLink className="h-3 w-3" />
            </Link>
          </div>
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
            <table className="min-w-full divide-y divide-slate-100 text-sm">
              {taskTableHeader(isManagerial || isOwner)}
              <tbody className="divide-y divide-slate-100">
                {policyTasks.length === 0 ? emptyTasks('No policy acknowledgement tasks for this employee.') : policyTasks.map(t => renderTaskRow(t, { showPolicyAck: true }))}
              </tbody>
            </table>
          </div>

          {/* Task 4-f — versioned acknowledgment records; hidden on 403 */}
          {!policyAckHidden && (
            <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-100 px-4 py-3">
                <h2 className="text-sm font-bold text-slate-700">Acknowledgment Records ({policyAcks.length})</h2>
                <p className="text-[11px] text-slate-400">Versioned acknowledgements recorded from Policies &amp; Handbook or onboarding compliance tasks.</p>
              </div>
              <div className="max-h-96 overflow-y-auto">
                <table className="min-w-full divide-y divide-slate-100 text-sm">
                  <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5">Version</th>
                      <th className="px-4 py-2.5">Action</th>
                      <th className="px-4 py-2.5">Method</th>
                      <th className="px-4 py-2.5">Date</th>
                      <th className="px-4 py-2.5">Comments</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {policyAcks.length === 0 ? (
                      <tr><td colSpan={5} className="px-4 py-6 text-center text-sm text-slate-400">No acknowledgements recorded yet.</td></tr>
                    ) : policyAcks.map(a => (
                      <tr key={a.id} className="hover:bg-slate-50/60">
                        <td className="px-4 py-2.5 text-xs text-slate-600">{a.policyVersion ? `v${a.policyVersion}` : '—'}</td>
                        <td className="px-4 py-2.5">
                          <Chip cls={a.action === 'rejected' ? 'bg-rose-50 text-rose-700 ring-1 ring-rose-200' : 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'}>
                            {a.action === 'rejected' ? 'Rejected' : 'Accepted'}
                          </Chip>
                        </td>
                        <td className="px-4 py-2.5 text-xs text-slate-600">{String(a.method || 'self_service').replace(/_/g, ' ')}</td>
                        <td className="px-4 py-2.5 text-xs text-slate-600">{fmtDate(a.acknowledgedAt)}</td>
                        <td className="px-4 py-2.5 max-w-[240px] truncate text-xs text-slate-500">{a.comments || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── MANAGER FEEDBACK ── */}
      {tab === 'feedback' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-100 px-4 py-3">
              <h2 className="text-sm font-bold text-slate-700">Introduction & Buddy Setup ({feedbackTasks.length})</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-100 text-sm">
                {taskTableHeader(isManagerial || isOwner)}
                <tbody className="divide-y divide-slate-100">
                  {feedbackTasks.length === 0 ? emptyTasks('No introduction or buddy setup tasks for this employee.') : feedbackTasks.map(t => renderTaskRow(t, { showManagerReview: true }))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Task 4-f — structured manager reviews (read-only cards parsed from task notes) */}
          {managerReviews.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-100 px-4 py-3">
                <h2 className="text-sm font-bold text-slate-700">Manager Reviews ({managerReviews.length})</h2>
                <p className="text-[11px] text-slate-400">Structured reviews recorded by HR or the reporting manager on introduction tasks.</p>
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 p-4">
                {managerReviews.map(t => {
                  const review = parseManagerReview(t.notes);
                  if (!review) return null;
                  return (
                    <div key={t.id} className="rounded-lg border border-slate-100 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm font-semibold text-slate-800">{t.task}</p>
                        <Chip cls={statusChip(t.status).cls}>{statusChip(t.status).label}</Chip>
                      </div>
                      {t.completedDate && <p className="text-[11px] text-slate-400">Completed {fmtDate(t.completedDate)}</p>}
                      <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1">
                        {RATING_FIELDS.map(f => (
                          <div key={f.key} className="flex items-center justify-between gap-2 text-xs">
                            <span className="text-slate-500">{f.label}</span>
                            <ReviewStars value={Number(review.ratings?.[f.key] ?? 0)} />
                          </div>
                        ))}
                      </div>
                      <div className="mt-2 space-y-1.5 border-t border-slate-100 pt-2">
                        {[
                          { label: 'Strengths', text: review.strengths },
                          { label: 'Improvement Areas', text: review.improvements },
                          { label: 'Manager Remarks', text: review.remarks },
                          { label: 'Recommended Actions', text: review.recommendedActions },
                        ].map(sec => (
                          <div key={sec.label}>
                            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{sec.label}</p>
                            <p className="whitespace-pre-wrap text-xs text-slate-700">{sec.text?.trim() || '—'}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
              <div>
                <h2 className="text-sm font-bold text-slate-700">Follow-up Check-ins ({followUps.length})</h2>
                <p className="text-[11px] text-slate-400">Day 1 / 7 / 15 / 30 / 60 / 90 check-ins — outcomes never auto-decide probation.</p>
              </div>
              {isManagerial && (
                <div className="flex items-center gap-2">
                  <select value={checkinDay} onChange={e => setCheckinDay(e.target.value)} className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs">
                    {[1, 7, 15, 30, 60, 90].map(d => <option key={d} value={d}>Day {d}</option>)}
                  </select>
                  <button onClick={scheduleCheckin} disabled={checkinBusy}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
                    {checkinBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />} Schedule check-in
                  </button>
                </div>
              )}
            </div>
            {followUps.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-400">No check-ins scheduled yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-100 text-sm">
                  <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5">Check-in</th>
                      <th className="px-4 py-2.5">Due</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Owner</th>
                      <th className="px-4 py-2.5">Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {followUps.map(f => {
                      const chip = statusChip(f.status);
                      const overdue = f.dueDate && new Date(f.dueDate).getTime() < new Date().getTime() && !['completed', 'waived', 'skipped'].includes(f.status);
                      return (
                        <tr key={f.id} className="hover:bg-slate-50/60">
                          <td className="px-4 py-2.5 font-medium text-slate-700">{f.task}</td>
                          <td className={`px-4 py-2.5 text-xs ${overdue ? 'font-semibold text-rose-600' : 'text-slate-600'}`}>{fmtDate(f.dueDate)}</td>
                          <td className="px-4 py-2.5"><Chip cls={chip.cls}>{chip.label}</Chip></td>
                          <td className="px-4 py-2.5 text-xs text-slate-600">{f.ownerRole || 'manager'}</td>
                          <td className="px-4 py-2.5 max-w-[220px] truncate text-xs text-slate-500">{f.notes || '—'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── ACTIVITY TIMELINE ── */}
      {tab === 'activity' && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-sm font-bold text-slate-700">Activity Timeline</h2>
          <p className="text-[11px] text-slate-400">Append-only audit trail of onboarding actions for this employee.</p>
          {audit.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-400">No onboarding activity recorded yet.</p>
          ) : (
            <ol className="mt-4 space-y-0">
              {audit.map(a => (
                <li key={a.id} className="flex items-start gap-3 border-l-2 border-slate-100 pb-4 pl-4 last:pb-0 relative">
                  <span className="absolute -left-[7px] top-1 h-3 w-3 rounded-full bg-emerald-500" />
                  <div className="min-w-0">
                    <p className="text-xs font-bold uppercase tracking-wide text-slate-500">{String(a.action || '').replace(/_/g, ' ')}</p>
                    <p className="mt-0.5 text-sm text-slate-700">{a.details || '—'}</p>
                    <p className="mt-0.5 text-[11px] text-slate-400">{fmtDateTime(a.createdAt)}</p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}

      {/* ══════════ Dialogs ══════════ */}

      {/* Assign picker */}
      <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Assign {pickerKind === 'buddy' ? 'Buddy' : 'Reporting Manager'}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-slate-500">
            {pickerKind === 'buddy'
              ? <>Pick a buddy for <span className="font-semibold text-slate-700">{emp.name}</span>. Open day-1 buddy tasks stay in sync with the new assignment.</>
              : <>Pick the reporting manager for <span className="font-semibold text-slate-700">{emp.name}</span>.</>}
          </p>
          <input value={pickerSearch} onChange={e => setPickerSearch(e.target.value)} placeholder="Search employees…"
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-400 focus:outline-none" />
          <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-200">
            {pickerLoading ? (
              <div className="flex items-center justify-center gap-2 py-8 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading employees…</div>
            ) : pickerList.filter(e => `${e.firstName} ${e.lastName} ${e.employeeId}`.toLowerCase().includes(pickerSearch.toLowerCase())).length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-400">No employees found</p>
            ) : (
              pickerList
                .filter(e => `${e.firstName} ${e.lastName} ${e.employeeId}`.toLowerCase().includes(pickerSearch.toLowerCase()))
                .slice(0, 50)
                .map(e => (
                  <button key={e.id} onClick={() => setPickerPick(e.id)}
                    className={`flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-emerald-50 ${pickerPick === e.id ? 'bg-emerald-50 font-semibold text-emerald-800' : 'text-slate-700'}`}>
                    <span>{e.firstName} {e.lastName}</span>
                    <span className="font-mono text-[11px] text-slate-400">{e.employeeId}</span>
                  </button>
                ))
            )}
          </div>
          <DialogFooter>
            <button onClick={() => setPickerOpen(false)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
            <button onClick={submitAssign} disabled={assigning || !pickerPick}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
              {assigning ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Assign
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Update joining date */}
      <Dialog open={jdOpen} onOpenChange={setJdOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Update Joining Date</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-slate-500">The prior date is preserved in the audit trail. A reason is mandatory.</p>
          <label className="text-xs font-medium text-slate-500">New joining date</label>
          <input type="date" value={jdDate} onChange={e => setJdDate(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          <label className="text-xs font-medium text-slate-500">Reason (required)</label>
          <textarea value={jdReason} onChange={e => setJdReason(e.target.value)} rows={3} placeholder="e.g. Candidate requested a two-week delay for relocation"
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          <DialogFooter>
            <button onClick={() => setJdOpen(false)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
            <button onClick={submitJoiningDate} disabled={jdSaving}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
              {jdSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Update
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Evidence note (submit) */}
      <Dialog open={!!evidenceTask} onOpenChange={o => { if (!o) setEvidenceTask(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Submit &quot;{evidenceTask?.task}&quot;</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-slate-500">Add a short evidence note of what you completed. HR or the manager reviews and approves.</p>
          <textarea value={evidence} onChange={e => setEvidence(e.target.value)} rows={4} placeholder="e.g. Laptop received; email account working"
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          <DialogFooter>
            <button onClick={() => setEvidenceTask(null)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
            <button onClick={submitEvidence} disabled={evidenceBusy}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
              {evidenceBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Submit
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Waive task */}
      <Dialog open={!!waiveTask} onOpenChange={o => { if (!o) setWaiveTask(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Waive &quot;{waiveTask?.task}&quot;</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-slate-500">Waiving marks the task as not applicable. A meaningful reason (min 5 characters) is recorded with your name for audit.</p>
          <textarea value={waiveReason} onChange={e => setWaiveReason(e.target.value)} rows={3} placeholder="e.g. Employee joins as a contractor — payroll setup handled by vendor"
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          <DialogFooter>
            <button onClick={() => setWaiveTask(null)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
            <button onClick={submitWaive} disabled={waiveBusy}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-700 px-5 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50">
              {waiveBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Waive task
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit task */}
      <Dialog open={!!editTask} onOpenChange={o => { if (!o) setEditTask(null); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Edit Task</DialogTitle>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <label className="text-xs font-medium text-slate-500">Task</label>
              <input value={editForm.task} onChange={e => setEditForm(p => ({ ...p, task: e.target.value }))} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-500">Category</label>
              <select value={editForm.category} onChange={e => setEditForm(p => ({ ...p, category: e.target.value }))} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm">
                {['general', 'documentation', 'it_setup', 'training', 'compliance', 'hr_docs', 'introduction', 'buddy_setup', 'payroll_setup', 'project_allocation', 'follow_up'].map(c => <option key={c} value={c}>{c.replace(/_/g, ' ')}</option>)}
              </select>
            </div>
            <div>
              <label className="text-xs font-medium text-slate-500">Status</label>
              <select value={editForm.status} onChange={e => setEditForm(p => ({ ...p, status: e.target.value }))} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm">
                {['pending', 'in_progress', 'completed', 'skipped', 'blocked', 'submitted'].map(s => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}
              </select>
            </div>
            <div>
              <label className="text-xs font-medium text-slate-500">Due date</label>
              <input type="date" value={editForm.dueDate} onChange={e => setEditForm(p => ({ ...p, dueDate: e.target.value }))} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-500">Priority</label>
              <select value={editForm.priority} onChange={e => setEditForm(p => ({ ...p, priority: e.target.value }))} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm">
                {['low', 'medium', 'high'].map(p => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>
            <div className="col-span-2">
              <label className="text-xs font-medium text-slate-500">Training module</label>
              <input value={editForm.trainingModule} onChange={e => setEditForm(p => ({ ...p, trainingModule: e.target.value }))} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </div>
            <div className="col-span-2">
              <label className="text-xs font-medium text-slate-500">Notes</label>
              <textarea value={editForm.notes} onChange={e => setEditForm(p => ({ ...p, notes: e.target.value }))} rows={2} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </div>
          </div>
          <DialogFooter>
            <button onClick={() => setEditTask(null)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
            <button onClick={submitEdit} disabled={editBusy}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
              {editBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Save
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Create task */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Create Onboarding Task</DialogTitle>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <label className="text-xs font-medium text-slate-500">Task</label>
              <input value={createForm.task} onChange={e => setCreateForm(p => ({ ...p, task: e.target.value }))} placeholder="e.g. Provision laptop and email account" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-500">Category</label>
              <select value={createForm.category} onChange={e => setCreateForm(p => ({ ...p, category: e.target.value }))} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm">
                {['general', 'documentation', 'it_setup', 'training', 'compliance', 'hr_docs', 'introduction', 'buddy_setup', 'payroll_setup', 'project_allocation', 'follow_up'].map(c => <option key={c} value={c}>{c.replace(/_/g, ' ')}</option>)}
              </select>
            </div>
            <div>
              <label className="text-xs font-medium text-slate-500">Priority</label>
              <select value={createForm.priority} onChange={e => setCreateForm(p => ({ ...p, priority: e.target.value }))} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm">
                {['low', 'medium', 'high'].map(p => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>
            <div>
              <label className="text-xs font-medium text-slate-500">Due date</label>
              <input type="date" value={createForm.dueDate} onChange={e => setCreateForm(p => ({ ...p, dueDate: e.target.value }))} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-500">Training module</label>
              <input value={createForm.trainingModule} onChange={e => setCreateForm(p => ({ ...p, trainingModule: e.target.value }))} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </div>
            <div className="col-span-2">
              <label className="text-xs font-medium text-slate-500">Notes</label>
              <textarea value={createForm.notes} onChange={e => setCreateForm(p => ({ ...p, notes: e.target.value }))} rows={2} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </div>
          </div>
          <DialogFooter>
            <button onClick={() => setCreateOpen(false)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
            <button onClick={submitCreate} disabled={createBusy}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
              {createBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Create
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Sign agreement */}
      <Dialog open={!!signAgreement} onOpenChange={o => { if (!o) setSignAgreement(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Sign &quot;{signAgreement?.name}&quot;</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-slate-500">This records an electronic acknowledgement of receipt — a checkbox or typed name is not a legally binding signature. Never share credentials through this flow.</p>
          <label className="text-xs font-medium text-slate-500">Signed by (full name, min 3 characters)</label>
          <input value={signName} onChange={e => setSignName(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          <DialogFooter>
            <button onClick={() => setSignAgreement(null)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
            <button onClick={submitSign} disabled={signBusy}
              className="inline-flex items-center gap-2 rounded-lg bg-teal-600 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-50">
              {signBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Sign
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reject agreement */}
      <Dialog open={!!rejectAgreement} onOpenChange={o => { if (!o) setRejectAgreement(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reject &quot;{rejectAgreement?.name}&quot;</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-slate-500">A rejection reason is required and is stored on the agreement record.</p>
          <textarea value={rejectReason} onChange={e => setRejectReason(e.target.value)} rows={3} placeholder="e.g. Wrong template version attached — regenerate"
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          <DialogFooter>
            <button onClick={() => setRejectAgreement(null)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
            <button onClick={submitReject} disabled={rejectBusy}
              className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-5 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50">
              {rejectBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />} Reject
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add agreement */}
      <Dialog open={addAgreementOpen} onOpenChange={setAddAgreementOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add Agreement</DialogTitle>
          </DialogHeader>
          <label className="text-xs font-medium text-slate-500">Name</label>
          <input value={addAgreement.name} onChange={e => setAddAgreement(p => ({ ...p, name: e.target.value }))} placeholder="e.g. Internship Agreement" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          <label className="text-xs font-medium text-slate-500">Category</label>
          <select value={addAgreement.category} onChange={e => setAddAgreement(p => ({ ...p, category: e.target.value }))} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm">
            <option value="joining_document">joining_document</option>
            <option value="policy">policy</option>
            <option value="other">other</option>
          </select>
          <label className="text-xs font-medium text-slate-500">Due date (optional)</label>
          <input type="date" value={addAgreement.dueDate} onChange={e => setAddAgreement(p => ({ ...p, dueDate: e.target.value }))} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          <DialogFooter>
            <button onClick={() => setAddAgreementOpen(false)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
            <button onClick={submitAddAgreement} disabled={addAgreementBusy}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
              {addAgreementBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Create
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Task 4-f — structured Manager Review Form (HR or reporting manager) */}
      <Dialog open={!!reviewTask} onOpenChange={o => { if (!o) setReviewTask(null); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Manager Review — &quot;{reviewTask?.task}&quot;</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-slate-500">
            Structured review for <span className="font-semibold text-slate-700">{emp?.name || 'the employee'}</span>. Ratings use a 1–5 scale; the outcome is stored on the task and rendered as a structured review card.
          </p>
          <div className="space-y-2 rounded-lg border border-slate-100 p-3">
            {RATING_FIELDS.map(f => (
              <div key={f.key} className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-500">{f.label}</span>
                <div className="flex items-center gap-0.5">
                  {[1, 2, 3, 4, 5].map(v => (
                    <button key={v} type="button" onClick={() => setReviewForm(p => ({ ...p, [f.key]: v }))} aria-label={`${f.label}: ${v} of 5`}
                      className="rounded-md p-1 transition hover:scale-110">
                      <Star className={`h-5 w-5 ${reviewForm[f.key] >= v ? 'fill-amber-400 text-amber-400' : 'text-slate-200'}`} />
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <div className="grid grid-cols-1 gap-3">
            {([
              { key: 'strengths' as const, label: 'Strengths', ph: 'e.g. Quick learner, proactive communication' },
              { key: 'improvements' as const, label: 'Improvement Areas', ph: 'e.g. Needs deeper domain context' },
              { key: 'remarks' as const, label: 'Manager Remarks', ph: 'Overall remarks on the onboarding period' },
              { key: 'recommendedActions' as const, label: 'Recommended Actions', ph: 'e.g. Pair with a senior engineer for the next sprint' },
            ]).map(f => (
              <div key={f.key}>
                <label className="text-xs font-medium text-slate-500">{f.label}</label>
                <textarea value={reviewForm[f.key]} onChange={e => setReviewForm(p => ({ ...p, [f.key]: e.target.value }))} rows={2} placeholder={f.ph} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
              </div>
            ))}
          </div>
          <DialogFooter>
            <button onClick={() => setReviewTask(null)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
            <button onClick={submitManagerReview} disabled={reviewBusy}
              className="inline-flex items-center gap-2 rounded-lg bg-teal-600 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-50">
              {reviewBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Submit Review
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Task 4-f — HR completes a training enrollment */}
      <Dialog open={!!completeEnroll} onOpenChange={o => { if (!o) setCompleteEnroll(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Complete Training — &quot;{completeEnroll?.training?.title || 'Training'}&quot;</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-slate-500">Records the completion for this enrollment (and evidences the linked training task). Score is optional (0–100); feedback is stored with the enrollment.</p>
          <label className="text-xs font-medium text-slate-500">Assessment score (optional, 0–100)</label>
          <input type="number" min={0} max={100} value={completeScore} onChange={e => setCompleteScore(e.target.value)} placeholder="e.g. 85" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          <label className="text-xs font-medium text-slate-500">Feedback (optional)</label>
          <textarea value={completeFeedback} onChange={e => setCompleteFeedback(e.target.value)} rows={3} placeholder="e.g. Completed the security awareness module" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          <DialogFooter>
            <button onClick={() => setCompleteEnroll(null)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
            <button onClick={submitCompleteEnrollment} disabled={completeBusy}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
              {completeBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Complete
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Task 4-f — acknowledge compliance task (HR/self) */}
      <Dialog open={!!policyAckTask} onOpenChange={o => { if (!o) setPolicyAckTask(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Acknowledge &quot;{policyAckTask?.task}&quot;</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-slate-500">Records a versioned acknowledgement for this employee — confirming the policy has been read and understood. An optional comment is stored with the record.</p>
          <textarea value={policyAckComments} onChange={e => setPolicyAckComments(e.target.value)} rows={2} placeholder="Optional comment (e.g. Walked through the policy on call)" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          <DialogFooter>
            <button onClick={() => setPolicyAckTask(null)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
            <button onClick={submitPolicyAck} disabled={policyAckBusy}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
              {policyAckBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />} Acknowledge
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function EmployeeOnboardingProfilePage() {
  return (
    <Suspense fallback={
      <div className="flex min-h-[40vh] items-center justify-center gap-2 text-sm text-slate-400">
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-slate-300 border-t-emerald-500" /> Loading profile…
      </div>
    }>
      <ProfileInner />
    </Suspense>
  );
}
