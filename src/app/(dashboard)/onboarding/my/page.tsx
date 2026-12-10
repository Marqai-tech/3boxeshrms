'use client';

/**
 * My Onboarding — employee self-service view (BRD §9.6).
 * Employees see their own onboarding checklist, joining details, buddy,
 * agreements, follow-up check-ins and quick links — and can work their own
 * tasks forward (start → submit → complete). Server-side scoping in
 * /api/onboarding guarantees an employee only ever sees their own rows.
 *
 * Task 4-f additions (BRD §9.6 / §8.3 / §8.6A):
 *   • My Trainings panel        — GET /api/onboarding/trainings?employeeId=own
 *   • My Policies panel         — GET /api/onboarding/policy-assignments?employeeId=own
 *   • My Assets mini-section    — GET /api/onboarding/asset-allocations?employeeId=own
 *   • All window.prompt/confirm replaced with hand-rolled dialogs.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { FiUser, FiUsers, FiCalendar, FiBriefcase, FiCheckSquare, FiPlay, FiSend, FiCheckCircle, FiRefreshCw, FiFileText, FiShield, FiBookOpen, FiMonitor, FiMessageSquare, FiUserCheck, FiClock, FiMapPin, FiAward, FiHelpCircle, FiX } from 'react-icons/fi';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/store/authStore';
import { Panel } from '@/components/dashboard/smarthr-widgets';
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
}

interface AgreementRow {
  id: string;
  name: string;
  category: string;
  version: string;
  status: string;
  dueDate: string | null;
}

interface CheckinRow {
  id: string;
  task: string;
  status: string;
  dueDate: string | null;
  notes: string | null;
  ownerRole: string | null;
}

interface EmployeeRow {
  id: string;
  employeeId: string;
  firstName: string;
  lastName: string;
  email: string;
  designation?: { title?: string } | null;
  department?: { name?: string } | null;
  dateOfJoining: string;
  workMode?: string | null;
  buddyEmployeeId?: string | null;
  buddy?: { firstName: string; lastName: string } | null;
  reportingManager?: { firstName: string; lastName: string } | null;
  branch?: { name?: string } | null;
}

interface TrainingEnrollmentRow {
  id: string;
  status: string;
  score: number | null;
  feedback: string | null;
  completedDate: string | null;
  training: { title: string; category: string | null; trainer: string | null; mode: string | null } | null;
}

interface TrainingSummary {
  total: number;
  completed: number;
  enrolled: number;
  failed: number;
  tasksPending: number;
}

interface PolicyTaskRow {
  id: string;
  task: string;
  status: string;
  dueDate: string | null;
  notes: string | null;
}

interface PolicyAckRow {
  id: string;
  policyId: string;
  policyVersion: string | null;
  action: string;
  method: string;
  acknowledgedAt: string;
  comments: string | null;
}

interface AssetAssignmentRow {
  id: string;
  asset: { name: string; assetTag: string; category: string; serialNumber: string | null } | null;
  assignedDate: string | null;
  expectedReturn: string | null;
  condition: string | null;
  accessories: string | null;
  issuedByName: string | null;
  acknowledgedAt: string | null;
  acknowledgedByName: string | null;
  status: string;
  notes: string | null;
}

const CATEGORY_LABELS: Record<string, string> = {
  general: 'HR Formalities',
  hr_docs: 'HR Documents',
  documentation: 'Documentation',
  it_setup: 'IT Setup',
  training: 'Training',
  introduction: 'Introduction',
  buddy_setup: 'Buddy Support',
  payroll_setup: 'Payroll Setup',
  project_allocation: 'Project Allocation',
  compliance: 'Policy Acknowledgement',
  follow_up: 'Follow-up',
  checkin: 'Check-in',
};

function catLabel(key: string) {
  return CATEGORY_LABELS[key] || key.replace(/_/g, ' ');
}

function statusLabel(s: string) {
  return s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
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

/* Task 4-f — enrollment status chips (enrolled emerald / completed green / failed rose / dropped slate) */
const ENROLLMENT_STYLES: Record<string, string> = {
  enrolled: 'bg-emerald-50 text-emerald-700',
  completed: 'bg-green-50 text-green-700',
  failed: 'bg-rose-50 text-rose-700',
  dropped: 'bg-slate-100 text-slate-500',
};

const ASSET_STATUS_STYLES: Record<string, string> = {
  assigned: 'bg-sky-50 text-sky-700',
  returned: 'bg-slate-100 text-slate-500',
  lost: 'bg-rose-50 text-rose-700',
};

/* Task 4-f — hand-rolled dialog shell (consistent overlay across the page).
   Replaces every window.prompt / window.confirm usage. */
function ModalShell({ title, onClose, children, footer }: { title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="bg-white rounded-xl p-6 max-w-md w-full shadow-xl max-h-[85vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-sm font-bold text-thb-text-primary pr-2">{title}</h3>
          <button
            onClick={onClose}
            aria-label="Close dialog"
            className="min-h-[44px] min-w-[44px] -my-2 -mr-2 flex items-center justify-center rounded-lg text-thb-text-muted hover:bg-slate-100"
          >
            <FiX className="w-4 h-4" />
          </button>
        </div>
        <div className="mt-3">{children}</div>
        {footer && <div className="mt-5 flex items-center justify-end gap-2">{footer}</div>}
      </div>
    </div>
  );
}

const inputCls = 'w-full rounded-lg border border-thb-border px-3 py-2.5 text-sm text-thb-text-primary focus:border-green-400 focus:outline-none';

export default function MyOnboardingPage() {
  const { user } = useAuthStore();
  const [loading, setLoading] = useState(true);
  const [employee, setEmployee] = useState<EmployeeRow | null>(null);
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [agreements, setAgreements] = useState<AgreementRow[]>([]);
  const [checkins, setCheckins] = useState<CheckinRow[]>([]);

  /* Task 4-f — self-service sub-panel data */
  const [trainings, setTrainings] = useState<TrainingEnrollmentRow[]>([]);
  const [trainSummary, setTrainSummary] = useState<TrainingSummary | null>(null);
  const [policyTasks, setPolicyTasks] = useState<PolicyTaskRow[]>([]);
  const [policyAcks, setPolicyAcks] = useState<PolicyAckRow[]>([]);
  const [policySummary, setPolicySummary] = useState<{ assigned: number; acknowledged: number; pending: number } | null>(null);
  const [assets, setAssets] = useState<AssetAssignmentRow[]>([]);

  /* Task 4-f — hand-rolled dialog state (replaces window.prompt/confirm) */
  const [signDoc, setSignDoc] = useState<AgreementRow | null>(null);
  const [signName, setSignName] = useState('');
  const [feedbackCheckin, setFeedbackCheckin] = useState<CheckinRow | null>(null);
  const [feedbackText, setFeedbackText] = useState('');
  const [completeTraining, setCompleteTraining] = useState<TrainingEnrollmentRow | null>(null);
  const [completeScore, setCompleteScore] = useState('');
  const [completeFeedback, setCompleteFeedback] = useState('');
  const [ackPolicy, setAckPolicy] = useState<PolicyTaskRow | null>(null);
  const [askPolicy, setAskPolicy] = useState<PolicyTaskRow | null>(null);
  const [askQuestion, setAskQuestion] = useState('');
  const [dialogBusy, setDialogBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const headers = getAuthHeaders();
      const empRes = await fetch('/api/employees?own=1&limit=1', { headers });
      const empJson = await empRes.json();
      const rows = empJson?.employees || empJson?.rows || [];
      const emp: EmployeeRow | null = rows[0] || null;
      setEmployee(emp);

      if (emp?.id) {
        const [tasksRes, docsRes, followRes, trainRes, policyRes, assetRes] = await Promise.all([
          fetch(`/api/onboarding?employeeId=${emp.id}&limit=200`, { headers }),
          fetch(`/api/onboarding/joining-documents?employeeId=${emp.id}`, { headers }),
          fetch(`/api/onboarding/follow-ups?employeeId=${emp.id}`, { headers }),
          fetch(`/api/onboarding/trainings?employeeId=${emp.id}`, { headers }),
          fetch(`/api/onboarding/policy-assignments?employeeId=${emp.id}`, { headers }),
          fetch(`/api/onboarding/asset-allocations?employeeId=${emp.id}`, { headers }),
        ]);
        const tasksJson = await tasksRes.json();
        setTasks(tasksRes.ok ? tasksJson.tasks || [] : []);
        const docsJson = await docsRes.json();
        setAgreements(docsRes.ok ? docsJson.agreements || [] : []);
        const followJson = await followRes.json();
        setCheckins(followRes.ok ? followJson.tasks || [] : []);
        /* Task 4-f panels — supplementary, failures degrade to empty state */
        const trainJson = await trainRes.json();
        setTrainings(trainRes.ok ? trainJson.enrollments || [] : []);
        setTrainSummary(trainRes.ok ? trainJson.summary || null : null);
        const policyJson = await policyRes.json();
        setPolicyTasks(policyRes.ok ? policyJson.tasks || [] : []);
        setPolicyAcks(policyRes.ok ? policyJson.acknowledgments || [] : []);
        setPolicySummary(policyRes.ok ? policyJson.summary || null : null);
        const assetJson = await assetRes.json();
        setAssets(assetRes.ok ? assetJson.assignments || [] : []);
      }
    } catch {
      toast.error('Failed to load your onboarding');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!user?.id) return;
    const t = setTimeout(load, 0); // deferred — avoids sync setState in effect
    return () => clearTimeout(t);
  }, [load, user?.id]);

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

  const agreementAction = async (a: AgreementRow, action: string, extra: Record<string, unknown> = {}) => {
    try {
      const res = await fetch('/api/onboarding/joining-documents', {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ id: a.id, action, ...extra }),
      });
      const json = await res.json();
      if (res.ok) {
        toast.success(`Document ${action.replace(/-/g, ' ')}`);
        load();
      } else {
        toast.error(json?.error || 'Action failed');
      }
    } catch {
      toast.error('Action failed');
    }
  };

  /* ── Task 4-f actions ── */

  const submitCompleteTraining = async () => {
    if (!completeTraining) return;
    let score: number | undefined;
    if (completeScore.trim() !== '') {
      score = Number(completeScore);
      if (Number.isNaN(score) || score < 0 || score > 100) {
        toast.error('Score must be between 0 and 100');
        return;
      }
    }
    setDialogBusy(true);
    try {
      const res = await fetch('/api/onboarding/trainings', {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ enrollmentId: completeTraining.id, action: 'complete', score, feedback: completeFeedback.trim() || undefined }),
      });
      const json = await res.json();
      if (res.ok) {
        toast.success(json?.message || 'Training completed');
        setCompleteTraining(null);
        setCompleteScore('');
        setCompleteFeedback('');
        load();
      } else {
        toast.error(json?.error || 'Failed to complete training');
      }
    } catch {
      toast.error('Failed to complete training');
    } finally {
      setDialogBusy(false);
    }
  };

  const submitAckPolicy = async () => {
    if (!ackPolicy) return;
    setDialogBusy(true);
    try {
      const res = await fetch('/api/onboarding/policy-assignments', {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ taskId: ackPolicy.id, action: 'acknowledge' }),
      });
      const json = await res.json();
      if (res.ok) {
        toast.success('Policy acknowledged');
        setAckPolicy(null);
        load();
      } else {
        toast.error(json?.error || 'Failed to acknowledge policy');
      }
    } catch {
      toast.error('Failed to acknowledge policy');
    } finally {
      setDialogBusy(false);
    }
  };

  const submitAskQuestion = async () => {
    if (!askPolicy) return;
    if (!askQuestion.trim()) {
      toast.error('Type your question first');
      return;
    }
    setDialogBusy(true);
    try {
      const res = await fetch('/api/onboarding/policy-assignments', {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ taskId: askPolicy.id, action: 'clarify', comments: askQuestion.trim() }),
      });
      const json = await res.json();
      if (res.ok) {
        toast.success('Question sent to HR');
        setAskPolicy(null);
        setAskQuestion('');
        load();
      } else {
        toast.error(json?.error || 'Failed to send question');
      }
    } catch {
      toast.error('Failed to send question');
    } finally {
      setDialogBusy(false);
    }
  };

  const acknowledgeAsset = async (a: AssetAssignmentRow) => {
    try {
      const res = await fetch('/api/onboarding/asset-allocations', {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ assignmentId: a.id, action: 'acknowledge' }),
      });
      const json = await res.json();
      if (res.ok) {
        toast.success('Asset receipt acknowledged');
        load();
      } else {
        toast.error(json?.error || 'Failed to acknowledge asset');
      }
    } catch {
      toast.error('Failed to acknowledge asset');
    }
  };

  const submitCheckinFeedback = async () => {
    if (!feedbackCheckin) return;
    if (!feedbackText.trim()) {
      toast.error('Share a short feedback note first');
      return;
    }
    setDialogBusy(true);
    try {
      const res = await fetch('/api/onboarding/follow-ups', {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ id: feedbackCheckin.id, action: 'record-feedback', feedback: feedbackText.trim() }),
      });
      const json = await res.json();
      if (res.ok) {
        toast.success('Feedback recorded');
        setFeedbackCheckin(null);
        setFeedbackText('');
        load();
      } else {
        toast.error(json?.error || 'Failed to record feedback');
      }
    } catch {
      toast.error('Failed to record feedback');
    } finally {
      setDialogBusy(false);
    }
  };

  const submitSignDoc = async () => {
    if (!signDoc) return;
    if (signName.trim().length < 3) {
      toast.error('Type your full legal name (min 3 characters) to sign');
      return;
    }
    setDialogBusy(true);
    await agreementAction(signDoc, 'sign', { signedByName: signName.trim() });
    setDialogBusy(false);
    setSignDoc(null);
    setSignName('');
  };

  const isOverdue = (t: TaskRow) =>
    ['pending', 'in_progress', 'submitted', 'blocked'].includes(t.status) &&
    t.dueDate &&
    new Date(t.dueDate) < new Date(new Date().toDateString());

  const stats = useMemo(() => {
    const total = tasks.length;
    const completed = tasks.filter((t) => t.status === 'completed' || t.status === 'waived').length;
    const pending = tasks.filter((t) => ['pending', 'in_progress', 'submitted', 'blocked'].includes(t.status)).length;
    const docs = agreements.filter((a) => !['signed', 'acknowledged'].includes(a.status)).length;
    const pct = total ? Math.round((completed / total) * 100) : 0;
    return { total, completed, pending, docs, pct };
  }, [tasks, agreements]);

  /* Task 4-f — Trainings Pending / Policies Pending metric sources */
  const trainingsPending = trainSummary ? trainSummary.tasksPending : trainings.filter((e) => e.status === 'enrolled').length;
  const policiesPending = policySummary
    ? policySummary.pending
    : tasks.filter((t) => t.category === 'compliance' && !['completed', 'waived'].includes(t.status)).length;
  const assetsPendingAck = assets.filter((a) => a.status === 'assigned' && !a.acknowledgedAt).length;

  const fullName = employee ? `${employee.firstName} ${employee.lastName}` : user?.name || '';

  const quickLinks = [
    { label: 'Complete My Profile', href: '/my-profile', icon: FiUser },
    { label: 'Upload Documents', href: '/documents', icon: FiFileText },
    { label: 'Acknowledge Policies', href: '/policies-handbook', icon: FiShield },
    { label: 'Complete Training', href: '/learning', icon: FiBookOpen },
    { label: 'View Assets', href: '/assets', icon: FiMonitor },
    { label: 'Contact HR / Helpdesk', href: '/helpdesk', icon: FiMessageSquare },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-green-50 text-green-600">
            <FiCheckSquare className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-thb-text-primary">My Onboarding</h1>
            <p className="text-sm text-thb-text-secondary">
              Welcome to the team{fullName ? `, ${fullName.split(' ')[0]}` : ''}! Track your onboarding progress here.
            </p>
          </div>
        </div>
        <button
          onClick={load}
          className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50 transition-colors"
        >
          <FiRefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {loading ? (
        <div className="thb-card p-10 flex items-center justify-center">
          <FiRefreshCw className="w-6 h-6 animate-spin text-green-500" />
        </div>
      ) : !employee ? (
        <div className="thb-card p-10 text-center text-sm text-thb-text-muted">
          No employee record is linked to your account yet. Ask HR to provision your onboarding.
        </div>
      ) : (
        <>
          {/* Metric cards */}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
            <div className="thb-card p-4">
              <p className="text-xs font-medium text-thb-text-muted uppercase tracking-wide">My Progress</p>
              <div className="mt-2 flex items-center gap-2">
                <div className="flex-1 h-2 rounded-full bg-slate-100 overflow-hidden">
                  <div className="h-full bg-green-500 rounded-full" style={{ width: `${stats.pct}%` }} />
                </div>
                <span className="text-sm font-bold text-green-600">{stats.pct}%</span>
              </div>
            </div>
            <div className="thb-card p-4">
              <p className="text-xs font-medium text-thb-text-muted uppercase tracking-wide">Pending Tasks</p>
              <p className="mt-1.5 text-2xl font-bold text-amber-600">{stats.pending}</p>
            </div>
            <div className="thb-card p-4">
              <p className="text-xs font-medium text-thb-text-muted uppercase tracking-wide">Documents Pending</p>
              <p className="mt-1.5 text-2xl font-bold text-amber-600">{stats.docs}</p>
            </div>
            <div className="thb-card p-4">
              <p className="text-xs font-medium text-thb-text-muted uppercase tracking-wide">Trainings Pending</p>
              <p className="mt-1.5 text-2xl font-bold text-amber-600">{trainingsPending}</p>
            </div>
            <div className="thb-card p-4">
              <p className="text-xs font-medium text-thb-text-muted uppercase tracking-wide">Policies Pending</p>
              <p className="mt-1.5 text-2xl font-bold text-amber-600">{policiesPending}</p>
            </div>
            <div className="thb-card p-4">
              <p className="text-xs font-medium text-thb-text-muted uppercase tracking-wide">Completed Tasks</p>
              <p className="mt-1.5 text-2xl font-bold text-green-600">{stats.completed}</p>
            </div>
          </div>

          {/* Joining details + people */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="thb-card p-6">
              <h3 className="text-sm font-semibold text-thb-text-primary mb-4">My Joining Details</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                <div className="flex items-center gap-2">
                  <FiBriefcase className="w-4 h-4 text-green-600 shrink-0" />
                  <div>
                    <p className="text-xs text-thb-text-muted">Employee ID</p>
                    <p className="font-medium text-thb-text-primary">{employee.employeeId}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <FiCalendar className="w-4 h-4 text-green-600 shrink-0" />
                  <div>
                    <p className="text-xs text-thb-text-muted">Date of Joining</p>
                    <p className="font-medium text-thb-text-primary">{fmtDate(employee.dateOfJoining)}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <FiUser className="w-4 h-4 text-green-600 shrink-0" />
                  <div>
                    <p className="text-xs text-thb-text-muted">Department · Designation</p>
                    <p className="font-medium text-thb-text-primary">{employee.department?.name || '—'} · {employee.designation?.title || '—'}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <FiMapPin className="w-4 h-4 text-green-600 shrink-0" />
                  <div>
                    <p className="text-xs text-thb-text-muted">Work Mode · Branch</p>
                    <p className="font-medium text-thb-text-primary">{employee.workMode || '—'} · {employee.branch?.name || '—'}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <FiUsers className="w-4 h-4 text-green-600 shrink-0" />
                  <div>
                    <p className="text-xs text-thb-text-muted">Reporting Manager</p>
                    <p className="font-medium text-thb-text-primary">{employee.reportingManager ? `${employee.reportingManager.firstName} ${employee.reportingManager.lastName}` : '—'}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <FiUserCheck className="w-4 h-4 text-green-600 shrink-0" />
                  <div>
                    <p className="text-xs text-thb-text-muted">Onboarding Buddy</p>
                    <p className="font-medium text-thb-text-primary">{employee.buddy ? `${employee.buddy.firstName} ${employee.buddy.lastName}` : 'To be assigned'}</p>
                  </div>
                </div>
              </div>
            </div>

            {/* Quick actions */}
            <div className="thb-card p-6">
              <h3 className="text-sm font-semibold text-thb-text-primary mb-4">Quick Actions</h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {quickLinks.map((q) => (
                  <a
                    key={q.label}
                    href={q.href}
                    className="flex flex-col items-center gap-2 p-3 rounded-xl border border-thb-border text-center hover:border-green-300 hover:bg-green-50/40 transition-colors"
                  >
                    <q.icon className="w-5 h-5 text-green-600" />
                    <span className="text-xs font-medium text-thb-text-secondary leading-tight">{q.label}</span>
                  </a>
                ))}
              </div>
            </div>
          </div>

          {/* Task 4-f — My Trainings + My Policies */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            {/* My Trainings */}
            <Panel
              title="My Trainings"
              icon={<FiAward className="w-4 h-4" />}
              accent="text-emerald-500"
              action={
                trainSummary ? (
                  <span className="text-xs text-thb-text-muted">
                    {trainSummary.completed} completed · {trainSummary.enrolled} enrolled · {trainSummary.tasksPending} task{trainSummary.tasksPending === 1 ? '' : 's'} pending
                  </span>
                ) : null
              }
            >
              {trainings.length === 0 ? (
                <div className="py-6 text-center">
                  <FiAward className="mx-auto mb-2 w-8 h-8 text-slate-300" />
                  <p className="text-sm font-medium text-thb-text-secondary">No trainings assigned yet</p>
                  <p className="mt-1 text-xs text-thb-text-muted">HR will enrol you in orientation sessions — they will appear here.</p>
                </div>
              ) : (
                <div className="max-h-96 overflow-y-auto rounded-lg border border-thb-border">
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 bg-slate-50/95 backdrop-blur text-left text-xs uppercase tracking-wide text-thb-text-muted">
                      <tr>
                        <th className="px-3 py-2.5">Training</th>
                        <th className="px-3 py-2.5">Category</th>
                        <th className="px-3 py-2.5">Status</th>
                        <th className="px-3 py-2.5">Score</th>
                        <th className="px-3 py-2.5">Completed</th>
                        <th className="px-3 py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {trainings.map((e) => (
                        <tr key={e.id} className="border-t border-thb-border/60">
                          <td className="px-3 py-2.5">
                            <p className="font-medium text-thb-text-primary">{e.training?.title || 'Training'}</p>
                            {e.feedback && <p className="text-xs text-thb-text-muted">feedback: {e.feedback}</p>}
                          </td>
                          <td className="px-3 py-2.5 text-xs text-thb-text-secondary">{e.training?.category ? catLabel(e.training.category) : '—'}</td>
                          <td className="px-3 py-2.5">
                            <span className={`px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap ${ENROLLMENT_STYLES[e.status] || 'bg-slate-100 text-slate-600'}`}>{statusLabel(e.status)}</span>
                          </td>
                          <td className="px-3 py-2.5 text-xs text-thb-text-secondary">{e.score !== null && e.score !== undefined ? `${e.score}/100` : '—'}</td>
                          <td className="px-3 py-2.5 text-xs text-thb-text-secondary whitespace-nowrap">{e.completedDate ? fmtDate(e.completedDate) : '—'}</td>
                          <td className="px-3 py-2.5">
                            <div className="flex justify-end">
                              {e.status === 'enrolled' ? (
                                <button
                                  onClick={() => { setCompleteTraining(e); setCompleteScore(''); setCompleteFeedback(''); }}
                                  className="px-3 py-2 rounded-lg bg-green-600 text-white text-xs font-medium hover:bg-green-700 whitespace-nowrap"
                                >
                                  Complete Training
                                </button>
                              ) : (
                                <span className="text-xs text-green-600 font-medium">Done</span>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>

            {/* My Policies */}
            <Panel
              title="My Policies"
              icon={<FiShield className="w-4 h-4" />}
              accent="text-teal-500"
              action={
                <Link href="/policies-handbook" className="text-xs font-semibold text-green-600 hover:text-green-700 inline-flex items-center gap-1">
                  View Policies &amp; Handbook
                </Link>
              }
            >
              {policyTasks.length === 0 ? (
                <div className="py-6 text-center">
                  <FiShield className="mx-auto mb-2 w-8 h-8 text-slate-300" />
                  <p className="text-sm font-medium text-thb-text-secondary">No policies assigned yet</p>
                  <p className="mt-1 text-xs text-thb-text-muted">HR will assign the policies you must read and acknowledge.</p>
                </div>
              ) : (
                <div className="max-h-96 overflow-y-auto rounded-lg border border-thb-border">
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 bg-slate-50/95 backdrop-blur text-left text-xs uppercase tracking-wide text-thb-text-muted">
                      <tr>
                        <th className="px-3 py-2.5">Policy</th>
                        <th className="px-3 py-2.5">Due</th>
                        <th className="px-3 py-2.5">Status</th>
                        <th className="px-3 py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {policyTasks.map((p) => (
                        <tr key={p.id} className="border-t border-thb-border/60">
                          <td className="px-3 py-2.5">
                            <p className="font-medium text-thb-text-primary">{p.task}</p>
                            {p.notes && <p className="text-xs text-thb-text-muted">{p.notes.split('\n')[0]}</p>}
                          </td>
                          <td className="px-3 py-2.5 text-xs text-thb-text-secondary whitespace-nowrap">{fmtDate(p.dueDate)}</td>
                          <td className="px-3 py-2.5">
                            <span className={`px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap ${STATUS_STYLES[p.status] || 'bg-slate-100 text-slate-600'}`}>{statusLabel(p.status)}</span>
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="flex items-center justify-end gap-1.5">
                              {!['completed', 'waived', 'skipped'].includes(p.status) ? (
                                <>
                                  <button
                                    onClick={() => setAckPolicy(p)}
                                    className="px-3 py-2 rounded-lg bg-green-600 text-white text-xs font-medium hover:bg-green-700 whitespace-nowrap"
                                  >
                                    Acknowledge
                                  </button>
                                  <button
                                    onClick={() => { setAskPolicy(p); setAskQuestion(''); }}
                                    title="Ask HR a question about this policy"
                                    className="flex items-center gap-1 px-2.5 py-2 rounded-lg border border-thb-border text-xs font-medium text-thb-text-secondary hover:bg-slate-50 whitespace-nowrap"
                                  >
                                    <FiHelpCircle className="w-3.5 h-3.5" /> Ask Question
                                  </button>
                                </>
                              ) : (
                                <span className="text-xs text-green-600 font-medium">Acknowledged</span>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {/* Acknowledgment records mini-list */}
              {policyAcks.length > 0 && (
                <div className="mt-3">
                  <p className="text-xs font-semibold text-thb-text-secondary uppercase tracking-wide mb-2">Acknowledgment Records</p>
                  <div className="max-h-40 overflow-y-auto space-y-1.5">
                    {policyAcks.map((a) => (
                      <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 text-xs">
                        <span className="text-thb-text-secondary">
                          {a.policyVersion ? `Version ${a.policyVersion}` : 'Policy acknowledgement'}
                          <span className={`ml-2 px-2 py-0.5 rounded-full font-semibold ${a.action === 'rejected' ? 'bg-rose-50 text-rose-700' : 'bg-green-50 text-green-700'}`}>
                            {statusLabel(a.action)}
                          </span>
                        </span>
                        <span className="text-thb-text-muted">{fmtDate(a.acknowledgedAt)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </Panel>
          </div>

          {/* My checklist */}
          <div className="thb-card overflow-hidden">
            <div className="px-6 py-4 border-b border-thb-border flex items-center justify-between">
              <h3 className="text-sm font-semibold text-thb-text-primary">My Onboarding Checklist</h3>
              <span className="text-xs text-thb-text-muted">{tasks.length} tasks</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs uppercase tracking-wide text-thb-text-muted border-b border-thb-border bg-slate-50/60">
                    <th className="px-6 py-3">Task</th>
                    <th className="px-6 py-3">Category</th>
                    <th className="px-6 py-3">Due</th>
                    <th className="px-6 py-3">Status</th>
                    <th className="px-6 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {tasks.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-6 py-8 text-center text-thb-text-muted">
                        Your onboarding checklist is empty. HR will add tasks as your joining date approaches.
                      </td>
                    </tr>
                  ) : (
                    tasks.map((t) => (
                      <tr key={t.id} className="border-b border-thb-border/60 last:border-0">
                        <td className="px-6 py-3">
                          <p className="font-medium text-thb-text-primary">{t.task}</p>
                          {t.evidenceNote && <p className="text-xs text-thb-text-muted">evidence: {t.evidenceNote}</p>}
                        </td>
                        <td className="px-6 py-3">
                          <span className="px-2 py-0.5 rounded-full bg-slate-50 text-thb-text-secondary text-xs font-medium whitespace-nowrap">{catLabel(t.category)}</span>
                        </td>
                        <td className="px-6 py-3 whitespace-nowrap">
                          <span className={isOverdue(t) ? 'text-red-600 font-medium' : 'text-thb-text-secondary'}>{fmtDate(t.dueDate)}</span>
                          {isOverdue(t) && <span className="ml-2 px-2 py-0.5 rounded-full bg-red-50 text-red-700 text-xs font-semibold">Overdue</span>}
                        </td>
                        <td className="px-6 py-3">
                          <span className={`px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap ${STATUS_STYLES[t.status] || 'bg-slate-100 text-slate-600'}`}>{statusLabel(t.status)}</span>
                        </td>
                        <td className="px-6 py-3">
                          <div className="flex items-center justify-end gap-1.5">
                            {t.status === 'pending' && (
                              <button onClick={() => patchTask(t.id, { status: 'in_progress' }, 'Task started')} title="Start task" className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg hover:bg-sky-50 text-sky-600 text-xs font-medium">
                                <FiPlay className="w-3.5 h-3.5" /> Start
                              </button>
                            )}
                            {t.status === 'in_progress' && (
                              <button onClick={() => patchTask(t.id, { status: 'submitted', evidenceNote: t.notes || 'Completed by employee' }, 'Submitted for review')} title="Submit" className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg hover:bg-violet-50 text-violet-600 text-xs font-medium">
                                <FiSend className="w-3.5 h-3.5" /> Submit
                              </button>
                            )}
                            {(t.status === 'in_progress' || t.status === 'submitted') && (
                              <button onClick={() => patchTask(t.id, { status: 'completed' }, 'Marked complete')} title="Mark complete" className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg hover:bg-green-50 text-green-600 text-xs font-medium">
                                <FiCheckCircle className="w-3.5 h-3.5" /> Complete
                              </button>
                            )}
                            {['completed', 'waived'].includes(t.status) && (
                              <span className="text-xs text-green-600 font-medium">Done{t.completedDate ? ` · ${fmtDate(t.completedDate)}` : ''}</span>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Task 4-f — My Assets (employee receipt acknowledgement, BRD §8.6A) */}
          <Panel
            title="My Assets"
            icon={<FiMonitor className="w-4 h-4" />}
            accent="text-teal-500"
            action={
              assetsPendingAck > 0 ? (
                <span className="px-2.5 py-1 rounded-full bg-amber-50 text-amber-700 text-xs font-semibold">
                  {assetsPendingAck} awaiting your acknowledgement
                </span>
              ) : null
            }
          >
            {assets.length === 0 ? (
              <div className="py-6 text-center">
                <FiMonitor className="mx-auto mb-2 w-8 h-8 text-slate-300" />
                <p className="text-sm font-medium text-thb-text-secondary">No assets issued yet</p>
                <p className="mt-1 text-xs text-thb-text-muted">IT will allocate your equipment — issued assets and their receipt acknowledgement appear here.</p>
              </div>
            ) : (
              <div className="max-h-96 overflow-y-auto rounded-lg border border-thb-border">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-slate-50/95 backdrop-blur text-left text-xs uppercase tracking-wide text-thb-text-muted">
                    <tr>
                      <th className="px-3 py-2.5">Asset</th>
                      <th className="px-3 py-2.5">Tag</th>
                      <th className="px-3 py-2.5">Serial</th>
                      <th className="px-3 py-2.5">Issued</th>
                      <th className="px-3 py-2.5">Status</th>
                      <th className="px-3 py-2.5 text-right">Acknowledgement</th>
                    </tr>
                  </thead>
                  <tbody>
                    {assets.map((a) => (
                      <tr key={a.id} className="border-t border-thb-border/60">
                        <td className="px-3 py-2.5">
                          <p className="font-medium text-thb-text-primary">{a.asset?.name || 'Asset'}</p>
                          {a.accessories && <p className="text-xs text-thb-text-muted">accessories: {a.accessories}</p>}
                        </td>
                        <td className="px-3 py-2.5 text-xs font-mono text-thb-text-secondary">{a.asset?.assetTag || '—'}</td>
                        <td className="px-3 py-2.5 text-xs text-thb-text-secondary">{a.asset?.serialNumber || '—'}</td>
                        <td className="px-3 py-2.5 text-xs text-thb-text-secondary whitespace-nowrap">
                          {fmtDate(a.assignedDate)}
                          {a.issuedByName && <p className="text-[11px] text-thb-text-muted">by {a.issuedByName}</p>}
                        </td>
                        <td className="px-3 py-2.5">
                          <span className={`px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap ${ASSET_STATUS_STYLES[a.status] || 'bg-slate-100 text-slate-600'}`}>{statusLabel(a.status)}</span>
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex justify-end">
                            {a.acknowledgedAt ? (
                              <span className="text-xs text-green-600 font-medium">
                                Acknowledged{a.acknowledgedByName ? ` · ${a.acknowledgedByName}` : ''} · {fmtDate(a.acknowledgedAt)}
                              </span>
                            ) : a.status === 'assigned' ? (
                              <button
                                onClick={() => acknowledgeAsset(a)}
                                className="px-3 py-2 rounded-lg bg-green-600 text-white text-xs font-medium hover:bg-green-700 whitespace-nowrap"
                              >
                                Acknowledge Receipt
                              </button>
                            ) : (
                              <span className="text-xs text-thb-text-muted">—</span>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          {/* Agreements */}
          <div className="thb-card p-6">
            <h3 className="text-sm font-semibold text-thb-text-primary mb-4">My Joining Documents</h3>
            {agreements.length === 0 ? (
              <p className="text-sm text-thb-text-muted">No joining documents have been generated yet. HR will send your appointment letter and agreements here.</p>
            ) : (
              <div className="space-y-3">
                {agreements.map((a) => (
                  <div key={a.id} className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 p-3 rounded-lg border border-thb-border">
                    <div>
                      <p className="text-sm font-medium text-thb-text-primary">{a.name} <span className="text-xs text-thb-text-muted">({a.version})</span></p>
                      <p className="text-xs text-thb-text-muted">Status: {statusLabel(a.status)}{a.dueDate ? ` · due ${fmtDate(a.dueDate)}` : ''}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      {a.status === 'sent' && (
                        <button onClick={() => agreementAction(a, 'mark-viewed')} className="px-3 py-2 rounded-lg border border-thb-border text-xs font-medium text-thb-text-secondary hover:bg-slate-50">
                          Mark as viewed
                        </button>
                      )}
                      {['sent', 'viewed'].includes(a.status) && (
                        <button
                          onClick={() => { setSignDoc(a); setSignName(''); }}
                          className="px-3 py-2 rounded-lg bg-green-600 text-white text-xs font-medium hover:bg-green-700"
                        >
                          Sign
                        </button>
                      )}
                      {a.status === 'signed' && (
                        <button onClick={() => agreementAction(a, 'acknowledge')} className="px-3 py-2 rounded-lg bg-green-600 text-white text-xs font-medium hover:bg-green-700">
                          Acknowledge
                        </button>
                      )}
                      {a.status === 'acknowledged' && <span className="text-xs text-green-600 font-semibold">Signed &amp; acknowledged</span>}
                      {a.status === 'rejected' && <span className="text-xs text-red-600 font-semibold">Rejected — contact HR</span>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Follow-up check-ins */}
          <div className="thb-card p-6">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-thb-text-primary mb-4">
              <FiClock className="w-4 h-4 text-amber-500" /> My Check-ins (Day 1 / 7 / 15 / 30 / 60 / 90)
            </h3>
            {checkins.length === 0 ? (
              <p className="text-sm text-thb-text-muted">No check-ins scheduled yet.</p>
            ) : (
              <div className="space-y-3">
                {checkins.map((c) => (
                  <div key={c.id} className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 p-3 rounded-lg border border-thb-border">
                    <div>
                      <p className="text-sm font-medium text-thb-text-primary">{c.task}</p>
                      <p className="text-xs text-thb-text-muted">Due {fmtDate(c.dueDate)} · {statusLabel(c.status)}</p>
                      {c.notes && <p className="text-xs text-thb-text-muted mt-1">last note: {c.notes}</p>}
                    </div>
                    <div className="flex items-center gap-2">
                      {['in_progress', 'submitted'].includes(c.status) && (
                        <button
                          onClick={() => { setFeedbackCheckin(c); setFeedbackText(''); }}
                          className="px-3 py-2 rounded-lg bg-green-600 text-white text-xs font-medium hover:bg-green-700"
                        >
                          Record feedback
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* ══════════ Task 4-f — hand-rolled dialogs ══════════ */}

          {/* Sign joining document (replaces window.prompt) */}
          {signDoc && (
            <ModalShell
              title={`Sign "${signDoc.name}"`}
              onClose={() => { setSignDoc(null); setSignName(''); }}
              footer={
                <>
                  <button
                    onClick={() => { setSignDoc(null); setSignName(''); }}
                    className="min-h-[44px] px-4 py-2.5 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={submitSignDoc}
                    disabled={dialogBusy || signName.trim().length < 3}
                    className="min-h-[44px] px-4 py-2.5 rounded-lg bg-green-600 text-white text-sm font-semibold hover:bg-green-700 disabled:opacity-50"
                  >
                    Confirm Sign
                  </button>
                </>
              }
            >
              <p className="text-sm text-thb-text-secondary">
                You are signing <span className="font-semibold">{signDoc.name} ({signDoc.version})</span>. Type your full legal name below — minimum 3 characters — to record your electronic signature.
              </p>
              <input
                value={signName}
                onChange={(e) => setSignName(e.target.value)}
                placeholder="Full legal name"
                className={`mt-3 ${inputCls}`}
                autoFocus
              />
              {signName.trim().length > 0 && signName.trim().length < 3 && (
                <p className="mt-1.5 text-xs text-red-600">Name must be at least 3 characters.</p>
              )}
            </ModalShell>
          )}

          {/* Record check-in feedback (replaces window.prompt) */}
          {feedbackCheckin && (
            <ModalShell
              title={`Record Feedback — ${feedbackCheckin.task}`}
              onClose={() => { setFeedbackCheckin(null); setFeedbackText(''); }}
              footer={
                <>
                  <button
                    onClick={() => { setFeedbackCheckin(null); setFeedbackText(''); }}
                    className="min-h-[44px] px-4 py-2.5 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={submitCheckinFeedback}
                    disabled={dialogBusy || !feedbackText.trim()}
                    className="min-h-[44px] px-4 py-2.5 rounded-lg bg-green-600 text-white text-sm font-semibold hover:bg-green-700 disabled:opacity-50"
                  >
                    Submit Feedback
                  </button>
                </>
              }
            >
              <p className="text-sm text-thb-text-secondary">How is this check-in going? Your manager and HR will see this note.</p>
              <textarea
                value={feedbackText}
                onChange={(e) => setFeedbackText(e.target.value)}
                rows={4}
                placeholder="e.g. Settling in well — buddy helped me set up the repo access"
                className={`mt-3 ${inputCls}`}
                autoFocus
              />
            </ModalShell>
          )}

          {/* Complete training */}
          {completeTraining && (
            <ModalShell
              title={`Complete Training — ${completeTraining.training?.title || 'Training'}`}
              onClose={() => { setCompleteTraining(null); setCompleteScore(''); setCompleteFeedback(''); }}
              footer={
                <>
                  <button
                    onClick={() => { setCompleteTraining(null); setCompleteScore(''); setCompleteFeedback(''); }}
                    className="min-h-[44px] px-4 py-2.5 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={submitCompleteTraining}
                    disabled={dialogBusy}
                    className="min-h-[44px] px-4 py-2.5 rounded-lg bg-green-600 text-white text-sm font-semibold hover:bg-green-700 disabled:opacity-50"
                  >
                    Complete Training
                  </button>
                </>
              }
            >
              <p className="text-sm text-thb-text-secondary">
                Mark <span className="font-semibold">{completeTraining.training?.title || 'this training'}</span> as completed. Score is optional (0–100).
              </p>
              <label className="mt-3 block text-xs font-medium text-thb-text-muted">Assessment score (optional, 0–100)</label>
              <input
                type="number"
                min={0}
                max={100}
                value={completeScore}
                onChange={(e) => setCompleteScore(e.target.value)}
                placeholder="e.g. 85"
                className={`mt-1 ${inputCls}`}
              />
              <label className="mt-3 block text-xs font-medium text-thb-text-muted">Feedback (optional)</label>
              <textarea
                value={completeFeedback}
                onChange={(e) => setCompleteFeedback(e.target.value)}
                rows={3}
                placeholder="e.g. Great session on the code review process"
                className={`mt-1 ${inputCls}`}
              />
            </ModalShell>
          )}

          {/* Acknowledge policy (confirm) */}
          {ackPolicy && (
            <ModalShell
              title={`Acknowledge "${ackPolicy.task}"`}
              onClose={() => setAckPolicy(null)}
              footer={
                <>
                  <button
                    onClick={() => setAckPolicy(null)}
                    className="min-h-[44px] px-4 py-2.5 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={submitAckPolicy}
                    disabled={dialogBusy}
                    className="min-h-[44px] px-4 py-2.5 rounded-lg bg-green-600 text-white text-sm font-semibold hover:bg-green-700 disabled:opacity-50"
                  >
                    I Acknowledge
                  </button>
                </>
              }
            >
              <p className="text-sm text-thb-text-secondary">
                By acknowledging you confirm that you have <span className="font-semibold">read and understood</span> this policy and agree to comply with it. This is recorded with your name and the policy version.
              </p>
            </ModalShell>
          )}

          {/* Ask a question about a policy */}
          {askPolicy && (
            <ModalShell
              title={`Ask a Question — ${askPolicy.task}`}
              onClose={() => { setAskPolicy(null); setAskQuestion(''); }}
              footer={
                <>
                  <button
                    onClick={() => { setAskPolicy(null); setAskQuestion(''); }}
                    className="min-h-[44px] px-4 py-2.5 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={submitAskQuestion}
                    disabled={dialogBusy || !askQuestion.trim()}
                    className="min-h-[44px] px-4 py-2.5 rounded-lg bg-green-600 text-white text-sm font-semibold hover:bg-green-700 disabled:opacity-50"
                  >
                    Send Question
                  </button>
                </>
              }
            >
              <p className="text-sm text-thb-text-secondary">Unsure about something in this policy? HR will receive your question on the task.</p>
              <textarea
                value={askQuestion}
                onChange={(e) => setAskQuestion(e.target.value)}
                rows={4}
                placeholder="e.g. Does the hybrid policy apply to contractors as well?"
                className={`mt-3 ${inputCls}`}
                autoFocus
              />
            </ModalShell>
          )}
        </>
      )}
    </div>
  );
}
