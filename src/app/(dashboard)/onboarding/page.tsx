'use client';

/* eslint-disable react/no-children-prop -- ModuleDashboardShell's API takes
   `children` as a Record<tabKey, ReactNode> (keyed tab map), not nested JSX. */

/**
 * Task 4-a — Onboarding Dashboard rebuilt to BRD §8.1.
 *
 * Overview (top → bottom):
 *   1. Filters row (BRD C) — Department / Onboarding Status / Task Status /
 *      Employee Type. Applies to the Task Management table below (client-side).
 *   2. 10 clickable metric cards (BRD A) → navigate to their module screens.
 *   3. Quick Actions row (BRD D) — emerald outline buttons.
 *   4. Widgets grid (BRD B) — pipeline stepper, department bars, progress /
 *      policy / training / asset donuts, overdue tasks, new joiners, and
 *      Day 7/30/60/90 follow-ups.
 *   5. Existing "Task Management" CRUD panel (search/filter/add/edit/delete).
 *   6. Existing per-employee "Onboarding Progress" panel.
 *   7. ModuleTips + ModuleWorkflow.
 *
 * Data: single GET /api/onboarding/dashboard aggregate (+ the existing
 * /api/onboarding, /api/onboarding/progress, /api/employees and
 * /api/onboarding/templates feeds). Non-HR roles get a friendly restricted card.
 */

import { useEffect, useState, useCallback, useMemo, Suspense, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  FiUserPlus,
  FiPlus,
  FiX,
  FiEdit2,
  FiTrash2,
  FiSearch,
  FiFilter,
  FiCheck,
  FiClock,
  FiUserCheck,
  FiLink,
  FiGrid, FiFileText, FiSettings, FiBarChart2,
  FiUsers, FiActivity, FiCalendar, FiAlertTriangle,
  FiMonitor, FiBookOpen, FiShield, FiCheckCircle,
  FiList, FiBell, FiFlag, FiPlay, FiChevronRight,
  FiLock, FiAlertCircle, FiRefreshCw, FiPackage,
  FiPieChart, FiBriefcase,
} from 'react-icons/fi';
import ModuleDashboardShell, { DashboardTabConfig } from '@/components/ModuleDashboardShell';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/store/authStore';
import ModuleTips from '@/components/ModuleTips';
import ModuleWorkflow from '@/components/ModuleWorkflow';
/* Task 156-b — shared SmartHR widgets (white StatCards + Panels); the shell
   now renders the SmartHR gradient banner itself. */
import { Panel, StatCard } from '@/components/dashboard/smarthr-widgets';

/* ── Types ── */
interface OnboardingTask {
  id: string;
  task: string;
  category: string;
  status: string;
  dueDate: string | null;
  completedDate: string | null;
  notes: string | null;
  employeeId: string;
  assignedBy: string | null;
  // ─── REQ-ONB-08/09: cascade wiring ───
  preboardingCandidateId?: string | null;
  templateId?: string | null;
  buddyEmployeeId?: string | null;
  employee?: {
    id: string;
    firstName: string;
    lastName: string;
    employeeId: string;
    avatar?: string | null;
  };
}

interface OnboardingTaskTemplate {
  id: string;
  name: string;
  category: string;
}

interface Employee {
  id: string;
  employeeId: string;
  firstName: string;
  lastName: string;
  employeeType?: string | null;
  onboardingStatus?: string | null;
  department?: { id: string; name: string } | null;
}

/* ─── BRD §8.1 dashboard aggregate (GET /api/onboarding/dashboard) ─── */
interface DashboardData {
  cards: {
    totalOnboardings: number;
    inProgress: number;
    startedThisMonth: number;
    tasksPending: number;
    tasksOverdue: number;
    documentsPending: number;
    itSetupPending: number;
    trainingPending: number;
    policyPending: number;
    onboardingCompleted: number;
  };
  pipeline: { assigned: number; started: number; verificationPending: number; readyToJoin: number; joined: number };
  statuses: Record<string, number>;
  progress: { completed: number; inProgress: number; pending: number };
  byDepartment: Array<{ department: string; total: number; completed: number }>;
  pendingByDept: Array<{ department: string; count: number }>;
  overdueTasks: Array<{ id: string; task: string; category: string; employeeName: string; employeeId: string | null; dueDate: string | null; daysOverdue: number }>;
  upcomingFollowUps: Array<{ id: string; task: string; employeeName: string; employeeId: string | null; dueDate: string | null }>;
  newJoiners: Array<{ id: string; name: string; code: string; department: string; dateOfJoining: string | null; progress: number }>;
  newJoinersCount: number;
  assetStatus: { allocated: number; pending: number; acknowledged: number };
  policyStatus: { acknowledged: number; pending: number; rate: number };
  trainingStatus: { completed: number; inProgress: number; pending: number; rate: number };
}

const EMPTY_DASH: DashboardData = {
  cards: {
    totalOnboardings: 0, inProgress: 0, startedThisMonth: 0, tasksPending: 0,
    tasksOverdue: 0, documentsPending: 0, itSetupPending: 0, trainingPending: 0,
    policyPending: 0, onboardingCompleted: 0,
  },
  pipeline: { assigned: 0, started: 0, verificationPending: 0, readyToJoin: 0, joined: 0 },
  statuses: {},
  progress: { completed: 0, inProgress: 0, pending: 0 },
  byDepartment: [],
  pendingByDept: [],
  overdueTasks: [],
  upcomingFollowUps: [],
  newJoiners: [],
  newJoinersCount: 0,
  assetStatus: { allocated: 0, pending: 0, acknowledged: 0 },
  policyStatus: { acknowledged: 0, pending: 0, rate: 0 },
  trainingStatus: { completed: 0, inProgress: 0, pending: 0, rate: 0 },
};

/* ── Helpers ── */
function getAuthHeaders() {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

function formatDate(d: string | null | undefined) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

function getStatusBadge(status: string) {
  const map: Record<string, string> = {
    pending: 'thb-badge thb-badge-warning',
    in_progress: 'bg-cyan-50 text-cyan-700 thb-badge',
    completed: 'thb-badge thb-badge-success',
    skipped: 'bg-slate-100 text-slate-600 thb-badge',
  };
  const labels: Record<string, string> = {
    pending: 'Pending',
    in_progress: 'In Progress',
    completed: 'Completed',
    skipped: 'Skipped',
  };
  return { className: map[status] || 'thb-badge thb-badge-info', label: labels[status] || status };
}

function getCategoryBadge(category: string) {
  const map: Record<string, string> = {
    general: 'bg-slate-50 text-slate-700 thb-badge',
    documentation: 'bg-green-50 text-green-700 thb-badge',
    it_setup: 'bg-teal-50 text-teal-700 thb-badge',
    training: 'bg-amber-50 text-amber-700 thb-badge',
    compliance: 'bg-rose-50 text-rose-700 thb-badge',
    hr_docs: 'bg-indigo-50 text-indigo-700 thb-badge',
    introduction: 'bg-cyan-50 text-cyan-700 thb-badge',
    buddy_setup: 'bg-pink-50 text-pink-700 thb-badge',
    payroll_setup: 'bg-emerald-50 text-emerald-700 thb-badge',
    project_allocation: 'bg-violet-50 text-violet-700 thb-badge',
  };
  const labels: Record<string, string> = {
    general: 'General',
    documentation: 'Documentation',
    it_setup: 'IT Setup',
    training: 'Training',
    compliance: 'Compliance',
    hr_docs: 'HR Docs',
    introduction: 'Introduction',
    buddy_setup: 'Buddy Setup',
    payroll_setup: 'Payroll Setup',
    project_allocation: 'Project Allocation',
  };
  return { className: map[category] || 'thb-badge thb-badge-info', label: labels[category] || category };
}

/* Employee Type filter normaliser — "Full-time" / "full_time" / "FULLTIME" → fulltime */
function normEmpType(v: string | null | undefined): string {
  const s = String(v || '').toLowerCase().replace(/[^a-z]/g, '');
  if (s.includes('full')) return 'fulltime';
  if (s.includes('part')) return 'parttime';
  if (s.includes('contract')) return 'contract';
  if (s.includes('intern') || s.includes('trainee') || s.includes('apprentice')) return 'intern';
  return s;
}

function getInitials(name: string): string {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return parts.slice(0, 2).map(p => p[0]?.toUpperCase() || '').join('');
}

/* ── BRD A — 10 clickable metric cards ── */
interface MetricCardConfig {
  key: keyof DashboardData['cards'];
  label: string;
  sub: string;
  icon: ReactNode;
  bg: string;
  ring: string;
  href: string;
}

const METRIC_CARDS: MetricCardConfig[] = [
  { key: 'totalOnboardings', label: 'Total Onboardings', sub: 'All active onboarding records', icon: <FiUsers className="w-5 h-5" />, bg: 'bg-emerald-50 text-emerald-600', ring: 'ring-emerald-500/20', href: '/onboarding/list' },
  { key: 'inProgress', label: 'Onboarding In Progress', sub: 'Currently being onboarded', icon: <FiActivity className="w-5 h-5" />, bg: 'bg-amber-50 text-amber-600', ring: 'ring-amber-500/20', href: '/onboarding/list?status=in_progress' },
  { key: 'startedThisMonth', label: 'Started This Month', sub: 'New hires joined this month', icon: <FiCalendar className="w-5 h-5" />, bg: 'bg-violet-50 text-violet-600', ring: 'ring-violet-500/20', href: '/onboarding/list' },
  { key: 'tasksPending', label: 'Tasks Pending', sub: 'Open tasks across new hires', icon: <FiClock className="w-5 h-5" />, bg: 'bg-teal-50 text-teal-700', ring: 'ring-teal-500/20', href: '/onboarding/tasks' },
  { key: 'tasksOverdue', label: 'Tasks Overdue', sub: 'Past due — needs attention', icon: <FiAlertTriangle className="w-5 h-5" />, bg: 'bg-rose-50 text-rose-600', ring: 'ring-rose-500/20', href: '/onboarding/tasks' },
  { key: 'documentsPending', label: 'Documents Pending', sub: 'HR docs & verification open', icon: <FiFileText className="w-5 h-5" />, bg: 'bg-emerald-50 text-emerald-600', ring: 'ring-emerald-500/20', href: '/onboarding/joining-documents' },
  { key: 'itSetupPending', label: 'IT Setup Pending', sub: 'Accounts & hardware setup', icon: <FiMonitor className="w-5 h-5" />, bg: 'bg-amber-50 text-amber-600', ring: 'ring-amber-500/20', href: '/it-admin/provisioning' },
  { key: 'trainingPending', label: 'Training Pending', sub: 'Mandatory trainings open', icon: <FiBookOpen className="w-5 h-5" />, bg: 'bg-violet-50 text-violet-600', ring: 'ring-violet-500/20', href: '/onboarding/training' },
  { key: 'policyPending', label: 'Policy Ack Pending', sub: 'Policies awaiting sign-off', icon: <FiShield className="w-5 h-5" />, bg: 'bg-rose-50 text-rose-600', ring: 'ring-rose-500/20', href: '/onboarding/policies' },
  { key: 'onboardingCompleted', label: 'Onboarding Completed', sub: 'Fully onboarded employees', icon: <FiCheckCircle className="w-5 h-5" />, bg: 'bg-emerald-50 text-emerald-600', ring: 'ring-emerald-500/20', href: '/onboarding/completion' },
];

/* ── BRD D — quick actions ── */
const QUICK_ACTIONS: Array<{ label: string; href: string; icon: ReactNode }> = [
  { label: 'View Employees', href: '/onboarding/list', icon: <FiUsers className="w-4 h-4" /> },
  { label: 'Assign Onboarding Checklist', href: '/onboarding/templates', icon: <FiList className="w-4 h-4" /> },
  { label: 'Assign Buddy', href: '/onboarding/manager-buddy', icon: <FiUserCheck className="w-4 h-4" /> },
  { label: 'Schedule Induction', href: '/onboarding/training', icon: <FiCalendar className="w-4 h-4" /> },
  { label: 'Allocate Assets', href: '/onboarding/assets', icon: <FiMonitor className="w-4 h-4" /> },
  { label: 'Send Reminder', href: '/onboarding/tasks', icon: <FiBell className="w-4 h-4" /> },
  { label: 'Review Completion', href: '/onboarding/completion', icon: <FiCheckCircle className="w-4 h-4" /> },
];

const onboardingTips = [
  { title: 'Create Task Templates', description: 'Set up onboarding task templates for common roles to speed up new hire setup' },
  { title: 'Assign by Category', description: 'Categorize tasks as General, Documentation, IT Setup, Training, or Compliance for organized tracking' },
  { title: 'Set Due Dates', description: 'Always set due dates for onboarding tasks to ensure timely completion' },
  { title: 'Complete All Before Active', description: 'Ensure all onboarding tasks are completed before moving the employee to Active status' },
  { title: 'Use Notes for Context', description: 'Add notes to tasks to provide instructions or context for the assignee' },
];

const onboardingWorkflowSteps = [
  { step: 1, title: 'Create Employee', description: 'Add the new employee to the system with basic details', route: '/employees' },
  { step: 2, title: 'Setup Onboarding Tasks', description: 'Create onboarding tasks assigned to the new employee', route: '/onboarding' },
  { step: 3, title: 'Complete Documentation', description: 'Complete all documentation-related onboarding tasks' },
  { step: 4, title: 'Complete IT Setup', description: 'Set up email, workstation, and system access' },
  { step: 5, title: 'Complete Training', description: 'Finish all mandatory training tasks' },
  { step: 6, title: 'Complete Compliance', description: 'Verify all compliance and policy acknowledgements' },
  { step: 7, title: 'Mark All Complete', description: 'Ensure all tasks are marked as completed' },
  { step: 8, title: 'Activate Employee', description: 'Move employee status to Active after all tasks are done', route: '/employees' },
];

const initialForm = {
  employeeId: '',
  task: '',
  category: 'general',
  dueDate: '',
  notes: '',
  status: 'pending',
  priority: 'medium',
  kra: '',
  trainingModule: '',
  mentorEmployeeId: '',
};

/* ── Placeholder Tabs ── */

const onboardingTabs: DashboardTabConfig[] = [
  { label: 'Overview', key: 'overview', icon: <FiGrid className="w-4 h-4" /> },
  { label: 'Reports', key: 'reports', icon: <FiFileText className="w-4 h-4" />, isNew: true },
  { label: 'Settings', key: 'settings', icon: <FiSettings className="w-4 h-4" />, isNew: true },
];

function OnboardingReportsPlaceholder() {
  return (
    <div className="flex flex-col items-center py-8">
      <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-green-500 to-emerald-600 flex items-center justify-center shadow-lg mb-4">
        <FiFileText className="w-7 h-7 text-white" />
      </div>
      <h3 className="text-lg font-bold text-thb-text-primary mb-1">Reports & Analytics</h3>
      <p className="text-sm text-thb-text-secondary text-center max-w-md mb-4">
        Onboarding progress reports, completion rates, and analytics
      </p>
      <a href="/onboarding/reports" className="inline-flex items-center gap-2 px-5 py-2.5 bg-green-500 hover:bg-green-600 text-white rounded-lg text-sm font-medium transition-colors">
        <FiBarChart2 className="w-4 h-4" /> Go to Reports
      </a>
    </div>
  );
}

function OnboardingSettingsPlaceholder() {
  return (
    <div className="flex flex-col items-center py-8">
      <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-slate-500 to-slate-700 flex items-center justify-center shadow-lg mb-4">
        <FiSettings className="w-7 h-7 text-white" />
      </div>
      <h3 className="text-lg font-bold text-thb-text-primary mb-1">Settings & Configuration</h3>
      <p className="text-sm text-thb-text-secondary text-center max-w-md mb-4">
        Configure onboarding templates, task checklists, and buddy assignments
      </p>
      <a href="/onboarding/settings" className="inline-flex items-center gap-2 px-5 py-2.5 bg-green-500 hover:bg-green-600 text-white rounded-lg text-sm font-medium transition-colors">
        <FiSettings className="w-4 h-4" /> Go to Settings
      </a>
    </div>
  );
}

/* ── BRD B widget primitives ── */

/* Small inline SVG donut (stroke-dasharray circles) — reused by the progress,
   asset, policy and training widgets. */
function Donut({ segments, size = 140, strokeWidth = 16, centerValue, centerLabel }: {
  segments: Array<{ value: number; color: string }>;
  size?: number;
  strokeWidth?: number;
  centerValue: string;
  centerLabel: string;
}) {
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const total = segments.reduce((s, seg) => s + Math.max(0, seg.value), 0);
  let acc = 0;
  return (
    <div className="relative flex-shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="#F1F5F9" strokeWidth={strokeWidth} />
        {total > 0 && segments.filter(seg => seg.value > 0).map((seg, i) => {
          const len = (seg.value / total) * circumference;
          const offset = acc;
          acc += len;
          return (
            <circle
              key={i}
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke={seg.color}
              strokeWidth={strokeWidth}
              strokeDasharray={`${len} ${circumference - len}`}
              strokeDashoffset={-offset}
            />
          );
        })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
        <p className="text-2xl font-bold text-slate-900">{centerValue}</p>
        <p className="text-[10px] font-medium text-slate-500 text-center px-3">{centerLabel}</p>
      </div>
    </div>
  );
}

function LegendRow({ color, label, value }: { color: string; label: string; value: number }) {
  return (
    <div className="flex items-center justify-between gap-4 text-xs">
      <span className="flex items-center gap-2 text-slate-600">
        <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: color }} />
        {label}
      </span>
      <span className="font-bold text-slate-900">{value}</span>
    </div>
  );
}

function WidgetEmpty({ message }: { message: string }) {
  return <p className="text-xs text-slate-400 text-center py-6">{message}</p>;
}

function DashboardSkeleton() {
  return (
    <div className="space-y-4 animate-pulse" aria-label="Loading onboarding dashboard">
      <div className="bg-white rounded-xl border border-slate-100 p-4 h-[68px]" />
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4">
        {Array.from({ length: 10 }).map((_, i) => (
          <div key={i} className="bg-white rounded-2xl border border-slate-100 p-5 h-[124px]" />
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bg-white rounded-2xl border border-slate-100 p-6 h-[210px] lg:col-span-2" />
        <div className="bg-white rounded-2xl border border-slate-100 p-6 h-[210px]" />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="bg-white rounded-2xl border border-slate-100 p-6 h-[190px]" />
        ))}
      </div>
    </div>
  );
}

function RestrictedNotice() {
  return (
    <div className="bg-white rounded-xl border border-slate-200 p-8 text-center shadow-sm">
      <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center shadow-lg mx-auto mb-4">
        <FiLock className="w-7 h-7 text-white" />
      </div>
      <h3 className="text-lg font-bold text-slate-900 mb-1">Restricted Dashboard</h3>
      <p className="text-sm text-slate-500 max-w-md mx-auto">
        The onboarding dashboard is available to HR, Admin and Manager roles only. If you believe you
        should have access, please contact your HR administrator.
      </p>
    </div>
  );
}

function DashErrorNotice({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="bg-white rounded-xl border border-slate-200 p-8 text-center shadow-sm">
      <div className="w-14 h-14 rounded-2xl bg-rose-50 border border-rose-100 flex items-center justify-center mx-auto mb-4">
        <FiAlertCircle className="w-7 h-7 text-rose-500" />
      </div>
      <h3 className="text-lg font-bold text-slate-900 mb-1">Couldn&apos;t load the dashboard</h3>
      <p className="text-sm text-slate-500 max-w-md mx-auto mb-4">
        Something went wrong while fetching onboarding metrics. Please try again.
      </p>
      <button
        onClick={onRetry}
        className="inline-flex items-center gap-2 px-5 min-h-[44px] rounded-lg bg-gradient-to-r from-emerald-500 to-teal-600 text-white text-sm font-semibold shadow-sm hover:opacity-90 transition-all"
      >
        <FiRefreshCw className="w-4 h-4" /> Retry
      </button>
    </div>
  );
}

function OnboardingPageContent() {
  return (
    <ModuleDashboardShell
      moduleKey="onboarding"
      moduleLabel="Onboarding"
      title="Onboarding Dashboard"
      trail={['Onboarding', 'Dashboard']}
      moduleIcon={<FiUserPlus className="w-5 h-5 text-white" />}
      gradientColor="from-emerald-500 to-teal-600"
      tabs={onboardingTabs}
      overviewContent={<OnboardingContent />}
      children={{
        reports: <OnboardingReportsPlaceholder />,
        settings: <OnboardingSettingsPlaceholder />,
      }}
    />
  );
}

export default function OnboardingPage() {
  return (
    <Suspense fallback={<div className="flex items-center justify-center py-20"><div className="animate-spin w-8 h-8 border-2 border-emerald-500 border-t-transparent rounded-full" /></div>}>
      <OnboardingPageContent />
    </Suspense>
  );
}

/* ── Component ── */
function OnboardingContent() {
  const { user } = useAuthStore();
  const router = useRouter();
  const isAdmin = ['super_admin', 'tenant_admin', 'ceo', 'admin'].includes(user?.role || '');

  const [tasks, setTasks] = useState<OnboardingTask[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filterCategory, setFilterCategory] = useState('');
  const [filterStatus, setFilterStatus] = useState('');

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(initialForm);
  const [submitting, setSubmitting] = useState(false);

  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [completingId, setCompletingId] = useState<string | null>(null);
  const [templates, setTemplates] = useState<OnboardingTaskTemplate[]>([]);

  /* Captured when the task feed loads (not synchronously in an effect, to
     keep render pure) — a stable "now" for client-side overdue detection. */
  const [nowMs, setNowMs] = useState<number | null>(null);

  /* ── BRD §8.1 dashboard aggregate (single call) ── */
  const [dash, setDash] = useState<DashboardData>(EMPTY_DASH);
  const [dashLoading, setDashLoading] = useState(true);
  const [dashError, setDashError] = useState<null | 'restricted' | 'error'>(null);

  /* ── BRD C filters (apply to the Task Management table below) ── */
  const [filterDept, setFilterDept] = useState('');
  const [filterOnbStatus, setFilterOnbStatus] = useState('');
  const [filterTaskStatus, setFilterTaskStatus] = useState('');
  const [filterEmpType, setFilterEmpType] = useState('');

  /* Fetch dashboard data */
  const fetchDash = useCallback(async () => {
    setDashLoading(true);
    setDashError(null);
    try {
      const res = await fetch('/api/onboarding/dashboard', { headers: getAuthHeaders() });
      if (!res.ok) {
        let msg = '';
        try { const d = await res.json(); msg = String(d?.error || ''); } catch { /* body optional */ }
        if (res.status === 403 || msg.toLowerCase().includes('forbidden')) {
          setDashError('restricted');
        } else {
          setDashError('error');
        }
        return;
      }
      const data = await res.json();
      /* Merge over EMPTY_DASH so a sparse response (e.g. manager with no
         reports → { empty: true }) never produces undefined fields. */
      setDash({
        ...EMPTY_DASH,
        ...data,
        cards: { ...EMPTY_DASH.cards, ...(data.cards || {}) },
        pipeline: { ...EMPTY_DASH.pipeline, ...(data.pipeline || {}) },
        progress: { ...EMPTY_DASH.progress, ...(data.progress || {}) },
        assetStatus: { ...EMPTY_DASH.assetStatus, ...(data.assetStatus || {}) },
        policyStatus: { ...EMPTY_DASH.policyStatus, ...(data.policyStatus || {}) },
        trainingStatus: { ...EMPTY_DASH.trainingStatus, ...(data.trainingStatus || {}) },
        statuses: data.statuses || {},
        byDepartment: Array.isArray(data.byDepartment) ? data.byDepartment : [],
        pendingByDept: Array.isArray(data.pendingByDept) ? data.pendingByDept : [],
        overdueTasks: Array.isArray(data.overdueTasks) ? data.overdueTasks : [],
        upcomingFollowUps: Array.isArray(data.upcomingFollowUps) ? data.upcomingFollowUps : [],
        newJoiners: Array.isArray(data.newJoiners) ? data.newJoiners : [],
        newJoinersCount: Number(data.newJoinersCount || 0),
      });
    } catch {
      setDashError('error');
      toast.error('Failed to load onboarding dashboard');
    } finally {
      setDashLoading(false);
    }
  }, []);

  useEffect(() => { queueMicrotask(() => fetchDash()); }, [fetchDash]);

  /* Fetch data */
  const fetchData = useCallback(async () => {
    try {
      setLoading(true);
      setNowMs(Date.now());
      const headers = getAuthHeaders();

      const [tasksRes, empRes, tplRes] = await Promise.allSettled([
        fetch('/api/onboarding?limit=100', { headers }),
        fetch('/api/employees?limit=500', { headers }),
        fetch('/api/onboarding/templates?isActive=true', { headers }),
      ]);

      if (tasksRes.status === 'fulfilled' && tasksRes.value.ok) {
        const data = await tasksRes.value.json();
        setTasks(Array.isArray(data?.tasks) ? data.tasks : []);
      } else {
        setTasks([]);
      }

      if (empRes.status === 'fulfilled' && empRes.value.ok) {
        const data = await empRes.value.json();
        setEmployees(Array.isArray(data?.employees) ? data.employees : []);
      } else {
        setEmployees([]);
      }

      if (tplRes.status === 'fulfilled' && tplRes.value.ok) {
        const data = await tplRes.value.json();
        setTemplates(Array.isArray(data?.templates) ? data.templates : []);
      } else {
        setTemplates([]);
      }
    } catch (err) {
      console.error(err);
      toast.error('Failed to load onboarding data');
      setTasks([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { queueMicrotask(() => fetchData()); }, [fetchData]);

  /* Onboarding progress dashboard (per-employee completion) */
  const [progress, setProgress] = useState<{ summary: { newHires: number; avgCompletion: number; overdueTasks: number; fullyComplete: number }; rows: Array<{ employeeId: string; name: string; code: string; total: number; completed: number; overdue: number; completionPct: number; nextDue: { task: string; dueDate: string | null } | null; onboardingCompleted?: boolean; onboardingCompletedAt?: string | null }> }>({ summary: { newHires: 0, avgCompletion: 0, overdueTasks: 0, fullyComplete: 0 }, rows: [] });
  const fetchProgress = useCallback(async () => {
    try {
      const res = await fetch('/api/onboarding/progress', { headers: getAuthHeaders() });
      if (res.ok) {
        const data = await res.json();
        setProgress({ summary: data.summary, rows: data.rows || [] });
      }
    } catch { /* non-critical */ }
  }, []);
  useEffect(() => { queueMicrotask(() => fetchProgress()); }, [fetchProgress]);

  /* ── Derived dashboard figures (BRD B widgets) ── */
  const dprog = dash.progress;
  const ast = dash.assetStatus;
  const pol = dash.policyStatus;
  const trn = dash.trainingStatus;
  const assetAckRate = ast.allocated > 0 ? Math.round((ast.acknowledged / ast.allocated) * 100) : 0;
  const progressTotal = dprog.completed + dprog.inProgress + dprog.pending;
  const progressPct = progressTotal > 0 ? Math.round((dprog.completed / progressTotal) * 100) : 0;
  const maxPendingCount = Math.max(1, ...dash.pendingByDept.map(d => d.count));

  const pipelineSteps = [
    { label: 'Onboarding Assigned', count: dash.pipeline.assigned, icon: <FiUserPlus className="w-4 h-4" /> },
    { label: 'Onboarding Started', count: dash.pipeline.started, icon: <FiPlay className="w-4 h-4" /> },
    { label: 'Verification Pending', count: dash.pipeline.verificationPending, icon: <FiShield className="w-4 h-4" /> },
    { label: 'Ready to Join', count: dash.pipeline.readyToJoin, icon: <FiUserCheck className="w-4 h-4" /> },
    { label: 'Joined', count: dash.pipeline.joined, icon: <FiFlag className="w-4 h-4" /> },
  ];

  /* ── Filter helpers ── */
  const hasDashFilters = !!(filterDept || filterOnbStatus || filterTaskStatus || filterEmpType);
  const resetDashFilters = () => {
    setFilterDept('');
    setFilterOnbStatus('');
    setFilterTaskStatus('');
    setFilterEmpType('');
  };

  /* employeeId → { dept, empType, onboardingStatus } for the BRD-C filters */
  const empMetaById = useMemo(() => {
    const m = new Map<string, { dept: string; empType: string; onboardingStatus: string }>();
    for (const e of employees) {
      m.set(e.id, {
        dept: String(e.department?.name || 'Unassigned'),
        empType: normEmpType(e.employeeType),
        onboardingStatus: String(e.onboardingStatus || '').trim(),
      });
    }
    return m;
  }, [employees]);

  /* Employees whose onboarding is fully complete (from the progress feed) */
  const completedEmpIds = useMemo(
    () => new Set(progress.rows.filter(r => r.onboardingCompleted).map(r => r.employeeId)),
    [progress],
  );

  const isTaskOverdue = (t: OnboardingTask) => {
    if (!t.dueDate || nowMs === null) return false;
    if (['completed', 'skipped', 'waived'].includes(t.status)) return false;
    return new Date(t.dueDate).getTime() < nowMs;
  };

  /* Filtered tasks */
  const filteredTasks = tasks.filter(t => {
    const matchSearch = !search ||
      t.task.toLowerCase().includes(search.toLowerCase()) ||
      t.employee?.firstName?.toLowerCase().includes(search.toLowerCase()) ||
      t.employee?.lastName?.toLowerCase().includes(search.toLowerCase()) ||
      t.category.toLowerCase().includes(search.toLowerCase());
    const matchCategory = !filterCategory || t.category === filterCategory;
    const matchStatus = !filterStatus || t.status === filterStatus;
    const matchDashboardFilters = (() => {
      const meta = t.employeeId ? empMetaById.get(t.employeeId) : undefined;

      /* Department */
      if (filterDept) {
        const dept = meta?.dept || 'Unassigned';
        if (dept !== filterDept) return false;
      }

      /* Onboarding status — exact match when the employees feed exposes it,
         sensible fallbacks derived from the progress feed otherwise. */
      if (filterOnbStatus) {
        const explicit = meta?.onboardingStatus;
        if (explicit) {
          if (explicit !== filterOnbStatus) return false;
        } else if (filterOnbStatus === 'completed') {
          if (!t.employeeId || !completedEmpIds.has(t.employeeId)) return false;
        } else if (filterOnbStatus === 'in_progress') {
          if (t.employeeId && completedEmpIds.has(t.employeeId)) return false;
        } else {
          /* initiated / awaiting_* / on_hold / not_started need the explicit
             onboarding status which the employees feed may not expose. */
          return false;
        }
      }

      /* Task status (incl. derived overdue) */
      if (filterTaskStatus === 'pending' && t.status !== 'pending') return false;
      if (filterTaskStatus === 'overdue' && !isTaskOverdue(t)) return false;
      if (filterTaskStatus === 'completed' && t.status !== 'completed') return false;

      /* Employee type (client-side only) */
      if (filterEmpType && meta?.empType !== filterEmpType) return false;

      return true;
    })();
    return matchSearch && matchCategory && matchStatus && matchDashboardFilters;
  });

  /* Summary stats */
  const totalTasks = tasks.length;

  /* Show Add Form */
  const handleShowAddForm = () => {
    setForm(initialForm);
    setEditingId(null);
    setShowForm(true);
    setTimeout(() => {
      document.getElementById('crud-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 100);
  };

  /* Show Edit Form */
  const handleShowEditForm = (task: OnboardingTask) => {
    setForm({
      employeeId: task.employeeId,
      task: task.task,
      category: task.category,
      dueDate: task.dueDate ? new Date(task.dueDate).toISOString().split('T')[0] : '',
      notes: task.notes || '',
      status: task.status,
      priority: (task as unknown as Record<string, unknown>).priority as string || 'medium',
      kra: (task as unknown as Record<string, unknown>).kra as string || '',
      trainingModule: (task as unknown as Record<string, unknown>).trainingModule as string || '',
      mentorEmployeeId: (task as unknown as Record<string, unknown>).mentorEmployeeId as string || '',
    });
    setEditingId(task.id);
    setShowForm(true);
    setTimeout(() => {
      document.getElementById('crud-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 100);
  };

  /* Cancel Form */
  const handleCancelForm = () => {
    setShowForm(false);
    setEditingId(null);
    setForm(initialForm);
  };

  /* Submit Form */
  const handleSubmit = async () => {
    if (!form.task || !form.category) {
      toast.error('Please fill in required fields: Task, Category');
      return;
    }
    if (!editingId && !form.employeeId) {
      toast.error('Please select an employee');
      return;
    }

    try {
      setSubmitting(true);
      const headers = getAuthHeaders();

      if (editingId) {
        const res = await fetch(`/api/onboarding/${editingId}`, {
          method: 'PUT',
          headers,
          body: JSON.stringify({
            task: form.task,
            category: form.category,
            status: form.status,
            dueDate: form.dueDate || null,
            notes: form.notes || null,
            priority: form.priority,
            kra: form.kra || null,
            trainingModule: form.trainingModule || null,
            mentorEmployeeId: form.mentorEmployeeId || null,
          }),
        });
        if (!res.ok) { const d = await res.json(); throw new Error(d.error || 'Failed'); }
        toast.success('Task updated successfully');
      } else {
        const res = await fetch('/api/onboarding', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            employeeId: form.employeeId,
            task: form.task,
            category: form.category,
            dueDate: form.dueDate || null,
            notes: form.notes || null,
            assignedBy: user?.name,
            priority: form.priority,
            kra: form.kra || null,
            trainingModule: form.trainingModule || null,
            mentorEmployeeId: form.mentorEmployeeId || null,
          }),
        });
        if (!res.ok) { const d = await res.json(); throw new Error(d.error || 'Failed'); }
        toast.success('Task created successfully');
      }

      handleCancelForm();
      fetchData();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Operation failed');
    } finally {
      setSubmitting(false);
    }
  };

  /* Delete Task */
  const handleDelete = async (id: string) => {
    try {
      setDeleting(true);
      const res = await fetch(`/api/onboarding/${id}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      if (!res.ok) { const d = await res.json(); throw new Error(d.error || 'Failed'); }
      toast.success('Task deleted successfully');
      setDeleteConfirmId(null);
      fetchData();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete task');
    } finally {
      setDeleting(false);
    }
  };

  /* Mark Complete */
  const handleMarkComplete = async (id: string) => {
    try {
      setCompletingId(id);
      const res = await fetch(`/api/onboarding/${id}`, {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ status: 'completed' }),
      });
      if (!res.ok) throw new Error('Failed');
      toast.success('Task marked as completed');
      fetchData();
    } catch {
      toast.error('Failed to complete task');
    } finally {
      setCompletingId(null);
    }
  };

  const colCount = 7;

  return (
    <div className="space-y-6">
      {/* ═══════════ BRD §8.1 — Onboarding Dashboard overview ═══════════ */}
      {dashLoading ? (
        <DashboardSkeleton />
      ) : dashError === 'restricted' ? (
        <RestrictedNotice />
      ) : dashError === 'error' ? (
        <DashErrorNotice onRetry={() => { fetchDash(); }} />
      ) : (
        <>
          {/* 1 — Filters row (BRD C): applies to the Task Management table below */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 uppercase tracking-wide mr-1">
                <FiFilter className="w-4 h-4 text-emerald-600" /> Filters
              </span>
              <select
                value={filterDept}
                onChange={e => setFilterDept(e.target.value)}
                aria-label="Filter by department"
                className="px-3 py-2.5 rounded-lg border border-slate-200 text-sm text-slate-700 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-400"
              >
                <option value="">All Departments</option>
                {dash.byDepartment.map(d => (
                  <option key={d.department} value={d.department}>{d.department}</option>
                ))}
              </select>
              <select
                value={filterOnbStatus}
                onChange={e => setFilterOnbStatus(e.target.value)}
                aria-label="Filter by onboarding status"
                className="px-3 py-2.5 rounded-lg border border-slate-200 text-sm text-slate-700 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-400"
              >
                <option value="">All Onboarding Status</option>
                <option value="in_progress">In Progress</option>
                <option value="initiated">Initiated</option>
                <option value="awaiting_employee">Awaiting Employee</option>
                <option value="awaiting_hr">Awaiting HR</option>
                <option value="awaiting_manager">Awaiting Manager</option>
                <option value="awaiting_it">Awaiting IT</option>
                <option value="awaiting_finance">Awaiting Finance</option>
                <option value="on_hold">On Hold</option>
                <option value="completed">Completed</option>
                <option value="not_started">Not Started</option>
              </select>
              <select
                value={filterTaskStatus}
                onChange={e => setFilterTaskStatus(e.target.value)}
                aria-label="Filter by task status"
                className="px-3 py-2.5 rounded-lg border border-slate-200 text-sm text-slate-700 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-400"
              >
                <option value="">All Task Status</option>
                <option value="pending">Pending</option>
                <option value="overdue">Overdue</option>
                <option value="completed">Completed</option>
              </select>
              <select
                value={filterEmpType}
                onChange={e => setFilterEmpType(e.target.value)}
                aria-label="Filter by employee type"
                className="px-3 py-2.5 rounded-lg border border-slate-200 text-sm text-slate-700 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-400"
              >
                <option value="">All Employee Types</option>
                <option value="fulltime">Full-time</option>
                <option value="parttime">Part-time</option>
                <option value="contract">Contract</option>
                <option value="intern">Intern</option>
              </select>
              {hasDashFilters && (
                <button
                  onClick={resetDashFilters}
                  className="inline-flex items-center gap-1.5 px-3 min-h-[44px] rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 transition-colors"
                >
                  <FiX className="w-3.5 h-3.5" /> Clear
                </button>
              )}
              <span className="ml-auto text-xs font-medium text-slate-500">
                {filteredTasks.length} of {totalTasks} tasks shown below
              </span>
            </div>
          </div>

          {/* 2 — 10 metric cards (BRD A): click → navigate */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4">
            {METRIC_CARDS.map(c => (
              <StatCard
                key={c.label}
                label={c.label}
                value={dash.cards[c.key]}
                sub={c.sub}
                icon={c.icon}
                bg={c.bg}
                ring={c.ring}
                onClick={() => router.push(c.href)}
              />
            ))}
          </div>

          {/* 3 — Quick actions (BRD D) */}
          <div className="flex items-center gap-2.5 flex-wrap">
            {QUICK_ACTIONS.map(a => (
              <Link
                key={a.label}
                href={a.href}
                className="inline-flex items-center gap-2 px-4 min-h-[44px] rounded-xl border border-emerald-200 bg-emerald-50/60 hover:bg-emerald-100 text-emerald-700 text-sm font-semibold shadow-sm transition-colors"
              >
                {a.icon} {a.label}
              </Link>
            ))}
          </div>

          {/* 4 — Widgets grid (BRD B): pipeline + progress donut prominent */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2">
              <Panel
                title="Onboarding Pipeline"
                icon={<FiActivity className="w-4 h-4" />}
                accent="text-emerald-500"
                action={(
                  <span className="text-[10px] px-2 py-1 rounded-full bg-emerald-50 text-emerald-700 font-medium">
                    {dash.pipeline.joined}/{dash.pipeline.assigned} joined
                  </span>
                )}
              >
                <div className="overflow-x-auto pb-1">
                  <div className="flex items-center gap-1.5 min-w-[640px]">
                    {pipelineSteps.map((s, i) => (
                      <div key={s.label} className="flex items-center gap-1.5 flex-1 min-w-0">
                        <div className={`flex-1 min-w-0 rounded-xl px-2.5 py-4 flex flex-col items-center justify-center gap-1.5 text-center ${s.count > 0 ? 'bg-gradient-to-br from-emerald-500 to-teal-600 shadow-md shadow-emerald-500/20' : 'bg-slate-50 border border-slate-100'}`}>
                          <span className={s.count > 0 ? 'text-white' : 'text-slate-400'}>{s.icon}</span>
                          <p className={`text-xl font-bold leading-none ${s.count > 0 ? 'text-white' : 'text-slate-400'}`}>{s.count}</p>
                          <p className={`text-[10px] font-semibold leading-tight ${s.count > 0 ? 'text-emerald-50' : 'text-slate-500'}`}>{s.label}</p>
                        </div>
                        {i < pipelineSteps.length - 1 && <FiChevronRight className="w-5 h-5 text-slate-300 flex-shrink-0" />}
                      </div>
                    ))}
                  </div>
                </div>
              </Panel>
            </div>
            <Panel
              title="Employee Onboarding Progress"
              icon={<FiPieChart className="w-4 h-4" />}
              accent="text-emerald-500"
              action={(
                <span className="text-[10px] px-2 py-1 rounded-full bg-emerald-50 text-emerald-700 font-medium">
                  {progressPct}% complete
                </span>
              )}
            >
              <div className="flex items-center gap-6 flex-wrap justify-center">
                <Donut
                  size={148}
                  strokeWidth={17}
                  centerValue={`${progressPct}%`}
                  centerLabel="completed"
                  segments={[
                    { value: dprog.completed, color: '#10B981' },
                    { value: dprog.inProgress, color: '#F59E0B' },
                    { value: dprog.pending, color: '#CBD5E1' },
                  ]}
                />
                <div className="space-y-2.5 min-w-[130px] flex-1">
                  <LegendRow color="#10B981" label="Completed" value={dprog.completed} />
                  <LegendRow color="#F59E0B" label="In Progress" value={dprog.inProgress} />
                  <LegendRow color="#CBD5E1" label="Pending" value={dprog.pending} />
                </div>
              </div>
            </Panel>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Department-wise Onboarding */}
            <Panel
              title="Department-wise Onboarding"
              icon={<FiBriefcase className="w-4 h-4" />}
              accent="text-emerald-500"
              href="/onboarding/list"
            >
              <div className="max-h-96 overflow-y-auto pr-1">
                {dash.byDepartment.length === 0 ? (
                  <WidgetEmpty message="No onboarding data by department yet" />
                ) : (
                  dash.byDepartment.map(d => {
                    const pct = d.total > 0 ? Math.round((d.completed / d.total) * 100) : 0;
                    return (
                      <div key={d.department} className="mb-3 last:mb-0">
                        <div className="flex items-center justify-between gap-2 text-xs mb-1.5">
                          <span className="font-semibold text-slate-700 truncate">{d.department}</span>
                          <span className="text-slate-500 flex-shrink-0">
                            <span className="font-bold text-emerald-600">{d.completed}</span>/{d.total} completed
                          </span>
                        </div>
                        <div className="h-2.5 rounded-full bg-slate-100 overflow-hidden">
                          <div className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-500 transition-all" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </Panel>

            {/* Pending Tasks by Department */}
            <Panel
              title="Pending Tasks by Department"
              icon={<FiBarChart2 className="w-4 h-4" />}
              accent="text-emerald-500"
            >
              <div className="max-h-96 overflow-y-auto pr-1">
                {dash.pendingByDept.length === 0 ? (
                  <WidgetEmpty message="No open tasks — all clear!" />
                ) : (
                  dash.pendingByDept.map(d => (
                    <div key={d.department} className="mb-3 last:mb-0">
                      <div className="flex items-center justify-between gap-2 text-xs mb-1.5">
                        <span className="font-semibold text-slate-700 truncate">{d.department}</span>
                        <span className="text-slate-500 flex-shrink-0"><span className="font-bold text-emerald-600">{d.count}</span> open</span>
                      </div>
                      <div className="h-2.5 rounded-full bg-slate-100 overflow-hidden">
                        <div className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-teal-500" style={{ width: `${Math.round((d.count / maxPendingCount) * 100)}%` }} />
                      </div>
                    </div>
                  ))
                )}
              </div>
            </Panel>

            {/* Overdue Tasks */}
            <Panel
              title="Overdue Tasks"
              icon={<FiAlertTriangle className="w-4 h-4" />}
              accent="text-rose-500"
              href="/onboarding/tasks"
            >
              <div className="max-h-96 overflow-y-auto space-y-2 pr-1">
                {dash.overdueTasks.length === 0 ? (
                  <WidgetEmpty message="Nothing overdue — great job!" />
                ) : (
                  dash.overdueTasks.map(o => (
                    <div key={o.id} className="flex items-center justify-between gap-3 rounded-lg border border-slate-100 bg-slate-50/50 px-3 py-2.5">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 truncate">{o.employeeName}</p>
                        <p className="text-[11px] text-slate-500 truncate">{o.task}</p>
                      </div>
                      <div className="flex items-center gap-2 flex-shrink-0">
                        <span className="hidden sm:inline text-[10px] text-slate-400">{formatDate(o.dueDate)}</span>
                        <span className="text-[10px] font-bold px-2 py-1 rounded-full bg-rose-50 text-rose-600 border border-rose-100 whitespace-nowrap">
                          {o.daysOverdue}d overdue
                        </span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </Panel>

            {/* New Joiners This Month */}
            <Panel
              title="New Joiners This Month"
              icon={<FiUserPlus className="w-4 h-4" />}
              accent="text-emerald-500"
              action={(
                <span className="text-[10px] px-2 py-1 rounded-full bg-emerald-50 text-emerald-700 font-medium">
                  {dash.newJoinersCount} joined
                </span>
              )}
            >
              <div className="max-h-96 overflow-y-auto space-y-2 pr-1">
                {dash.newJoiners.length === 0 ? (
                  <WidgetEmpty message="No new joiners this month yet" />
                ) : (
                  dash.newJoiners.map(n => (
                    <div key={n.id} className="flex items-center gap-3 rounded-lg border border-slate-100 px-3 py-2.5">
                      <div className="w-9 h-9 rounded-full bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center text-white text-xs font-bold flex-shrink-0">
                        {getInitials(n.name)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-semibold text-slate-900 truncate">{n.name}</p>
                          <span className={`text-xs font-bold flex-shrink-0 ${n.progress === 100 ? 'text-emerald-600' : n.progress >= 50 ? 'text-amber-600' : 'text-slate-500'}`}>
                            {n.progress}%
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 truncate">{n.department} · DOJ {formatDate(n.dateOfJoining)}</p>
                        <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden mt-1.5">
                          <div
                            className={`h-full rounded-full ${n.progress === 100 ? 'bg-emerald-500' : n.progress >= 50 ? 'bg-amber-400' : 'bg-teal-400'}`}
                            style={{ width: `${n.progress}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </Panel>

            {/* Asset Allocation Status */}
            <Panel
              title="Asset Allocation Status"
              icon={<FiPackage className="w-4 h-4" />}
              accent="text-teal-500"
              href="/onboarding/assets"
            >
              <div className="flex items-center gap-5 flex-wrap justify-center">
                <Donut
                  size={120}
                  strokeWidth={14}
                  centerValue={`${assetAckRate}%`}
                  centerLabel="ack rate"
                  segments={[
                    { value: ast.allocated, color: '#10B981' },
                    { value: ast.pending, color: '#F59E0B' },
                    { value: ast.acknowledged, color: '#7C3AED' },
                  ]}
                />
                <div className="space-y-2.5 min-w-[120px] flex-1">
                  <LegendRow color="#10B981" label="Allocated" value={ast.allocated} />
                  <LegendRow color="#F59E0B" label="Pending" value={ast.pending} />
                  <LegendRow color="#7C3AED" label="Acknowledged" value={ast.acknowledged} />
                </div>
              </div>
              <p className="text-[11px] text-slate-500 mt-3 text-center">
                {ast.allocated > 0
                  ? `${ast.acknowledged} of ${ast.allocated} allocated assets acknowledged by employees`
                  : 'No assets allocated yet'}
              </p>
            </Panel>

            {/* Policy Acknowledgement Status */}
            <Panel
              title="Policy Acknowledgement Status"
              icon={<FiShield className="w-4 h-4" />}
              accent="text-emerald-500"
              href="/onboarding/policies"
            >
              <div className="flex items-center gap-5 flex-wrap justify-center">
                <Donut
                  size={130}
                  strokeWidth={15}
                  centerValue={`${pol.rate}%`}
                  centerLabel="acknowledged"
                  segments={[
                    { value: pol.acknowledged, color: '#10B981' },
                    { value: pol.pending, color: '#F43F5E' },
                  ]}
                />
                <div className="space-y-2.5 min-w-[120px] flex-1">
                  <LegendRow color="#10B981" label="Acknowledged" value={pol.acknowledged} />
                  <LegendRow color="#F43F5E" label="Pending" value={pol.pending} />
                </div>
              </div>
              <p className="text-[11px] text-slate-500 mt-3 text-center">
                {pol.pending > 0 ? `${pol.pending} policy acknowledgement(s) pending` : 'All policies acknowledged'}
              </p>
            </Panel>

            {/* Training Completion Status */}
            <Panel
              title="Training Completion Status"
              icon={<FiBookOpen className="w-4 h-4" />}
              accent="text-emerald-500"
              href="/onboarding/training"
            >
              <div className="flex items-center gap-5 flex-wrap justify-center">
                <Donut
                  size={130}
                  strokeWidth={15}
                  centerValue={`${trn.rate}%`}
                  centerLabel="completed"
                  segments={[
                    { value: trn.completed, color: '#10B981' },
                    { value: trn.inProgress, color: '#F59E0B' },
                    { value: trn.pending, color: '#CBD5E1' },
                  ]}
                />
                <div className="space-y-2.5 min-w-[120px] flex-1">
                  <LegendRow color="#10B981" label="Completed" value={trn.completed} />
                  <LegendRow color="#F59E0B" label="In Progress" value={trn.inProgress} />
                  <LegendRow color="#CBD5E1" label="Pending" value={trn.pending} />
                </div>
              </div>
              <p className="text-[11px] text-slate-500 mt-3 text-center">
                {trn.completed + trn.inProgress + trn.pending > 0
                  ? `${trn.completed} of ${trn.completed + trn.inProgress + trn.pending} trainings completed`
                  : 'No training enrollments yet'}
              </p>
            </Panel>

            {/* Upcoming Day 7/30/60/90 Follow-ups */}
            <Panel
              title="Upcoming Day 7/30/60/90 Follow-ups"
              icon={<FiClock className="w-4 h-4" />}
              accent="text-violet-500"
              href="/onboarding/tasks"
            >
              <div className="max-h-96 overflow-y-auto space-y-2 pr-1">
                {dash.upcomingFollowUps.length === 0 ? (
                  <WidgetEmpty message="No follow-ups due in the next 14 days" />
                ) : (
                  dash.upcomingFollowUps.map(f => (
                    <div key={f.id} className="flex items-center justify-between gap-3 rounded-lg border border-slate-100 bg-slate-50/50 px-3 py-2.5">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 truncate">{f.employeeName}</p>
                        <p className="text-[11px] text-slate-500 truncate">{f.task}</p>
                      </div>
                      <span className="flex-shrink-0 text-[10px] font-semibold px-2 py-1 rounded-full bg-violet-50 text-violet-700 border border-violet-100 whitespace-nowrap">
                        due {formatDate(f.dueDate)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </Panel>
          </div>
        </>
      )}

      {/* ═══════════ Task Management (existing CRUD, now BRD-filtered) ═══════════ */}

      {/* Search & Filters */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <FiSearch className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-thb-text-muted" />
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search tasks, employees..."
            className="w-full pl-10 pr-4 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-green-500/20 focus:border-green-400"
          />
        </div>
        <div className="flex items-center gap-2">
          <FiFilter className="w-4 h-4 text-thb-text-muted" />
          <select value={filterCategory} onChange={e => setFilterCategory(e.target.value)} className="px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-green-500/20 focus:border-green-400">
            <option value="">All Categories</option>
            <option value="general">General</option>
            <option value="documentation">Documentation</option>
            <option value="it_setup">IT Setup</option>
            <option value="training">Training</option>
            <option value="compliance">Compliance</option>
            <option value="hr_docs">HR Docs</option>
            <option value="introduction">Introduction</option>
            <option value="buddy_setup">Buddy Setup</option>
            <option value="payroll_setup">Payroll Setup</option>
            <option value="project_allocation">Project Allocation</option>
          </select>
          <select value={filterStatus} onChange={e => setFilterStatus(e.target.value)} className="px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-green-500/20 focus:border-green-400">
            <option value="">All Status</option>
            <option value="pending">Pending</option>
            <option value="in_progress">In Progress</option>
            <option value="completed">Completed</option>
            <option value="skipped">Skipped</option>
          </select>
        </div>
      </div>

      {/* Embedded CRUD Form */}
      {showForm && (
        <div id="crud-form" className="thb-card border-l-4 border-l-green-500 animate-slide-in-down">
          <div className="p-6">
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-lg font-semibold text-thb-text-primary">
                {editingId ? 'Edit Task' : 'Add New Task'}
              </h2>
              <button onClick={handleCancelForm} className="p-2 rounded-lg text-thb-text-muted hover:text-thb-text-primary hover:bg-slate-100 transition-colors">
                <FiX className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-thb-text-secondary mb-1">Employee {!editingId && '*'}</label>
                <select
                  value={form.employeeId}
                  onChange={e => setForm(p => ({ ...p, employeeId: e.target.value }))}
                  disabled={!!editingId}
                  className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-green-500/20 focus:border-green-400 disabled:bg-slate-50 disabled:text-thb-text-muted"
                >
                  <option value="">Select Employee</option>
                  {employees.map(emp => (
                    <option key={emp.id} value={emp.id}>
                      {emp.firstName} {emp.lastName} ({emp.employeeId})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-thb-text-secondary mb-1">Task <span className="text-red-500 font-bold">*</span></label>
                <input
                  type="text"
                  value={form.task}
                  onChange={e => setForm(p => ({ ...p, task: e.target.value }))}
                  placeholder="e.g., Complete IT orientation"
                  className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-green-500/20 focus:border-green-400"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-thb-text-secondary mb-1">Category <span className="text-red-500 font-bold">*</span></label>
                <select
                  value={form.category}
                  onChange={e => setForm(p => ({ ...p, category: e.target.value }))}
                  className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-green-500/20 focus:border-green-400"
                >
                  <option value="general">General</option>
                  <option value="documentation">Documentation</option>
                  <option value="it_setup">IT Setup</option>
                  <option value="training">Training</option>
                  <option value="compliance">Compliance</option>
                  <option value="hr_docs">HR Docs</option>
                  <option value="introduction">Introduction</option>
                  <option value="buddy_setup">Buddy Setup</option>
                  <option value="payroll_setup">Payroll Setup</option>
                  <option value="project_allocation">Project Allocation</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-thb-text-secondary mb-1">Due Date</label>
                <input
                  type="date"
                  value={form.dueDate}
                  onChange={e => setForm(p => ({ ...p, dueDate: e.target.value }))}
                  className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-green-500/20 focus:border-green-400"
                />
              </div>
              {editingId && (
                <div>
                  <label className="block text-xs font-medium text-thb-text-secondary mb-1">Status</label>
                  <select
                    value={form.status}
                    onChange={e => setForm(p => ({ ...p, status: e.target.value }))}
                    className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-green-500/20 focus:border-green-400"
                  >
                    <option value="pending">Pending</option>
                    <option value="in_progress">In Progress</option>
                    <option value="completed">Completed</option>
                    <option value="skipped">Skipped</option>
                  </select>
                </div>
              )}
              <div className={editingId ? '' : 'sm:col-span-2'}>
                <label className="block text-xs font-medium text-thb-text-secondary mb-1">Notes</label>
                <input
                  type="text"
                  value={form.notes}
                  onChange={e => setForm(p => ({ ...p, notes: e.target.value }))}
                  placeholder="Optional notes..."
                  className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-green-500/20 focus:border-green-400"
                />
              </div>
              {/* ── Role Alignment ── */}
              <div>
                <label className="block text-xs font-medium text-thb-text-secondary mb-1">Priority</label>
                <select
                  value={form.priority}
                  onChange={e => setForm(p => ({ ...p, priority: e.target.value }))}
                  className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm bg-white"
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-thb-text-secondary mb-1">Training Module</label>
                <input
                  type="text"
                  value={form.trainingModule}
                  onChange={e => setForm(p => ({ ...p, trainingModule: e.target.value }))}
                  placeholder="e.g. Security Basics 101"
                  className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-green-500/20 focus:border-green-400"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-thb-text-secondary mb-1">KRA (Key Responsibility Area)</label>
                <input
                  type="text"
                  value={form.kra}
                  onChange={e => setForm(p => ({ ...p, kra: e.target.value }))}
                  placeholder="e.g. Own the release pipeline"
                  className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-green-500/20 focus:border-green-400"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-thb-text-secondary mb-1">Mentor / Check-in Owner</label>
                <select
                  value={form.mentorEmployeeId}
                  onChange={e => setForm(p => ({ ...p, mentorEmployeeId: e.target.value }))}
                  className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm bg-white"
                >
                  <option value="">None</option>
                  {(employees as unknown as Array<Record<string, unknown>>).map(emp => (
                    <option key={String(emp.id)} value={String(emp.id)}>{String(emp.firstName || '')} {String(emp.lastName || '')}{emp.employeeId ? ` (${String(emp.employeeId)})` : ''}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex items-center justify-end gap-3 mt-6 pt-4 border-t border-thb-border">
              <button onClick={handleCancelForm} className="px-4 py-2.5 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50 transition-colors">Cancel</button>
              <button onClick={handleSubmit} disabled={submitting} className="px-6 py-2.5 rounded-lg bg-green-500 text-white text-sm font-medium hover:bg-green-600 disabled:opacity-50 shadow-sm shadow-green-500/25 transition-colors">
                {submitting ? 'Saving...' : editingId ? 'Update' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Tasks Table — SmartHR Panel (Task 156-b / Task 4-a) */}
      <Panel
        title="Task Management"
        icon={<FiFileText className="w-4 h-4" />}
        accent="text-emerald-500"
        action={isAdmin ? (
          <button
            onClick={handleShowAddForm}
            className="inline-flex items-center gap-2 px-4 min-h-[44px] rounded-lg bg-gradient-to-r from-emerald-500 to-teal-600 text-white text-sm font-semibold shadow-sm hover:opacity-90 transition-all"
          >
            <FiPlus className="w-4 h-4" />
            Add Task
          </button>
        ) : undefined}
      >
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-thb-border bg-slate-50/50">
                <th className="text-left px-4 py-3 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">Employee</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">Task</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">Category</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">Due Date</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">Status</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">Notes</th>
                {isAdmin && (
                  <th className="text-right px-4 py-3 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">Actions</th>
                )}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i} className="border-b border-thb-border/50 animate-pulse">
                    <td className="px-4 py-3"><div className="h-3 w-24 bg-slate-200 rounded" /></td>
                    <td className="px-4 py-3"><div className="h-3 w-32 bg-slate-200 rounded" /></td>
                    <td className="px-4 py-3"><div className="h-5 w-16 bg-slate-200 rounded-full" /></td>
                    <td className="px-4 py-3"><div className="h-3 w-20 bg-slate-200 rounded" /></td>
                    <td className="px-4 py-3"><div className="h-5 w-16 bg-slate-200 rounded-full" /></td>
                    <td className="px-4 py-3"><div className="h-3 w-20 bg-slate-200 rounded" /></td>
                    {isAdmin && <td className="px-4 py-3"><div className="h-3 w-16 bg-slate-200 rounded ml-auto" /></td>}
                  </tr>
                ))
              ) : filteredTasks.length === 0 ? (
                <tr>
                  <td colSpan={colCount} className="px-4 py-12 text-center">
                    <FiUserPlus className="w-10 h-10 text-thb-text-muted mx-auto mb-3" />
                    <p className="text-thb-text-secondary font-medium">No onboarding tasks found</p>
                    <p className="text-sm text-thb-text-muted mt-1">Create tasks to track new employee onboarding</p>
                  </td>
                </tr>
              ) : (
                filteredTasks.map(t => {
                  const statusBadge = getStatusBadge(t.status);
                  const categoryBadge = getCategoryBadge(t.category);
                  return (
                    <tr key={t.id} className="border-b border-thb-border/50 hover:bg-slate-50/50 transition-colors">
                      {deleteConfirmId === t.id ? (
                        <td colSpan={colCount} className="px-4 py-3 bg-red-50">
                          <div className="flex items-center justify-between">
                            <span className="text-sm text-red-700 font-medium">Are you sure you want to delete &quot;{t.task}&quot;?</span>
                            <div className="flex items-center gap-2">
                              <button onClick={() => handleDelete(t.id)} disabled={deleting} className="px-3 py-1.5 bg-red-500 text-white text-xs font-medium rounded-lg hover:bg-red-600 disabled:opacity-50 transition-colors">
                                {deleting ? 'Deleting...' : 'Confirm'}
                              </button>
                              <button onClick={() => setDeleteConfirmId(null)} className="px-3 py-1.5 border border-thb-border text-xs font-medium rounded-lg hover:bg-slate-50 transition-colors">Cancel</button>
                            </div>
                          </div>
                        </td>
                      ) : (
                        <>
                          <td className="px-4 py-3">
                            <p className="text-sm font-medium text-thb-text-primary">
                              {t.employee ? `${t.employee.firstName} ${t.employee.lastName}` : '—'}
                            </p>
                            {t.employee && <p className="text-xs text-thb-text-muted">{t.employee.employeeId}</p>}
                            {t.buddyEmployeeId && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded mt-1">
                                <FiUserCheck className="w-2.5 h-2.5" />
                                Buddy: {t.buddyEmployeeId.slice(0, 8)}...
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-sm text-thb-text-primary">
                            {t.task}
                            {t.templateId && (() => {
                              const tplName = templates.find((tpl) => tpl.id === t.templateId)?.name;
                              return (
                                <span
                                  className="ml-2 inline-flex items-center gap-0.5 text-[9px] font-medium text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded"
                                  title={`Generated from template ${t.templateId}`}
                                >
                                  <FiLink className="w-2.5 h-2.5" />
                                  {tplName ? `from: ${tplName}` : 'template'}
                                </span>
                              );
                            })()}
                            {t.preboardingCandidateId && (
                              <p className="text-[10px] text-thb-text-muted mt-0.5" title="Originating preboarding candidate">
                                preboarding: {t.preboardingCandidateId.slice(0, 8)}...
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-3"><span className={categoryBadge.className}>{categoryBadge.label}</span></td>
                          <td className="px-4 py-3 text-sm text-thb-text-secondary">{formatDate(t.dueDate)}</td>
                          <td className="px-4 py-3"><span className={statusBadge.className}>{statusBadge.label}</span></td>
                          <td className="px-4 py-3 text-sm text-thb-text-secondary truncate max-w-[150px]">{t.notes || '—'}</td>
                          {isAdmin && (
                            <td className="px-4 py-3">
                              <div className="flex items-center justify-end gap-1">
                                {t.status !== 'completed' && (
                                  <button onClick={() => handleMarkComplete(t.id)} disabled={completingId === t.id} className="p-2 rounded-lg text-thb-text-muted hover:text-emerald-500 hover:bg-emerald-50 transition-colors" title="Mark Complete">
                                    <FiCheck className="w-4 h-4" />
                                  </button>
                                )}
                                <button onClick={() => handleShowEditForm(t)} className="p-2 rounded-lg text-thb-text-muted hover:text-green-500 hover:bg-green-50 transition-colors" title="Edit">
                                  <FiEdit2 className="w-4 h-4" />
                                </button>
                                <button onClick={() => setDeleteConfirmId(t.id)} className="p-2 rounded-lg text-thb-text-muted hover:text-red-500 hover:bg-red-50 transition-colors" title="Delete">
                                  <FiTrash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </td>
                          )}
                        </>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </Panel>

      {/* Onboarding Progress Dashboard — per-employee (GET /api/onboarding/progress) */}
      {progress.rows.length > 0 && (
        <Panel
          title="Onboarding Progress"
          icon={<FiBarChart2 className="w-4 h-4" />}
          accent="text-emerald-500"
          action={
            <span className="text-[10px] px-2 py-1 rounded-full bg-emerald-50 text-emerald-700 font-medium">
              {progress.summary.fullyComplete}/{progress.summary.newHires} fully onboarded
            </span>
          }
        >
          <p className="text-xs text-slate-400 -mt-2 mb-4">
            Real-time completion for every new hire — {progress.summary.avgCompletion}% average, {progress.summary.overdueTasks} overdue task(s)
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {progress.rows.slice(0, 8).map((r) => (
              <div key={r.employeeId} className="rounded-lg border border-thb-border p-3">
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <p className="text-xs font-semibold text-thb-text-primary truncate">{r.name} <span className="text-thb-text-muted font-normal">· {r.code}</span></p>
                  <span className={`text-xs font-bold ${r.completionPct === 100 ? 'text-emerald-600' : r.completionPct >= 50 ? 'text-amber-600' : 'text-slate-500'}`}>{r.completionPct}%</span>
                </div>
                <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                  <div className={`h-full rounded-full ${r.completionPct === 100 ? 'bg-emerald-500' : r.completionPct >= 50 ? 'bg-amber-400' : 'bg-teal-400'}`} style={{ width: `${r.completionPct}%` }} />
                </div>
                <p className="text-[10px] text-thb-text-muted mt-1.5">
                  {r.completed}/{r.total} done{r.overdue ? ` · ${r.overdue} overdue` : ''}{r.nextDue ? ` · next: ${r.nextDue.task.slice(0, 40)}${r.nextDue.task.length > 40 ? '…' : ''}` : ''}
                </p>
                {r.onboardingCompleted ? (
                  <p className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full px-2 py-0.5 mt-1.5 w-max" title={r.onboardingCompletedAt ? `All tasks completed ${new Date(r.onboardingCompletedAt).toLocaleDateString('en-IN')}` : 'All tasks completed'}>
                    ✓ Onboarding completed{r.onboardingCompletedAt ? ` · ${new Date(r.onboardingCompletedAt).toLocaleDateString('en-IN')}` : ''}
                  </p>
                ) : null}
              </div>
            ))}
          </div>
        </Panel>
      )}

      {/* Module Tips */}
      <ModuleTips
        moduleKey="onboarding"
        title="Onboarding Tips"
        tips={onboardingTips}
        userRole={user?.role}
      />

      {/* Module Workflow */}
      <ModuleWorkflow
        moduleKey="onboarding"
        title="How to Onboard a New Employee"
        subtitle="Follow this workflow to set up a new hire for success"
        steps={onboardingWorkflowSteps}
        accentColor="emerald"
        userRole={user?.role}
      />
    </div>
  );
}
