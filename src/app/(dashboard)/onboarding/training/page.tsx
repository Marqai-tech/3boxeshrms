'use client';

/**
 * TASK 4-b — INDUCTION & TRAINING (BRD §8.7) — full rebuild per mock screen.
 *
 * HR overview:
 *   • Full-width searchable training catalogue with category/status filters.
 *   • Upcoming sessions revealed on demand from the catalogue toolbar.
 *   • Employee progress and enrollment actions below the catalogue.
 *
 * Employee panel:
 *   • EmployeePicker (or ?employeeId= deep link; employees see their own plan
 *     resolved via GET /api/employees?own=1, same pattern as /onboarding/my).
 *   • SVG progress donut (completed / enrolled / failed / pending tasks).
 *   • Enrollments table with Complete (score 0–100 + feedback), Drop (HR) and
 *     Schedule (HR — reschedules the underlying session via the enrollment).
 *   • Pending training-tasks strip with due dates.
 *
 * API (all with getAuthHeaders()):
 *   GET  /api/onboarding/trainings[?employeeId=]   → catalog / employee slice
 *   POST /api/onboarding/trainings                 → assign (enrollment + task)
 *   PATCH /api/onboarding/trainings                → complete | drop | schedule
 *     (action=schedule needs enrollmentId — the API resolves the training
 *      from it, so the dialog always resolves an enrollment first).
 */
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import type { ComponentType } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import toast from 'react-hot-toast';
import {
  FiBookOpen, FiCalendar, FiCheckCircle,
  FiClipboard, FiClock, FiCpu, FiDollarSign, FiExternalLink, FiEyeOff, FiFileText,
  FiHome, FiLifeBuoy, FiLink2, FiLoader, FiLock, FiMapPin, FiMonitor,
  FiPlus, FiRefreshCw, FiSearch, FiShield, FiUserCheck, FiUserPlus, FiUsers,
  FiWifi, FiX,
} from 'react-icons/fi';
import { Panel } from '@/components/dashboard/smarthr-widgets';
import { EmployeePicker, getAuthHeaders, fmtDate } from '@/components/onboarding/employee-picker';
import { useAuthStore } from '@/store/authStore';

const HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin', 'hrhead'];

/* ── the 12 BRD training categories ── */
const TRAINING_CATEGORIES = [
  'company_introduction', 'hr_policies', 'attendance_leave', 'payroll_overview',
  'code_of_conduct', 'information_security', 'data_privacy', 'workplace_guidelines',
  'department_introduction', 'role_technical', 'tools_applications', 'safety',
];
const CATEGORY_SET = new Set(TRAINING_CATEGORIES);
const CATEGORY_META: Record<string, { label: string; icon: ComponentType<{ className?: string }> }> = {
  company_introduction: { label: 'Company Introduction', icon: FiHome },
  hr_policies: { label: 'HR Policies', icon: FiFileText },
  attendance_leave: { label: 'Attendance & Leave', icon: FiCalendar },
  payroll_overview: { label: 'Payroll Overview', icon: FiDollarSign },
  code_of_conduct: { label: 'Code of Conduct', icon: FiShield },
  information_security: { label: 'Information Security', icon: FiLock },
  data_privacy: { label: 'Data Privacy', icon: FiEyeOff },
  workplace_guidelines: { label: 'Workplace Guidelines', icon: FiClipboard },
  department_introduction: { label: 'Department Introduction', icon: FiUsers },
  role_technical: { label: 'Role-specific Technical Training', icon: FiCpu },
  tools_applications: { label: 'Tools & Applications', icon: FiMonitor },
  safety: { label: 'Safety Training', icon: FiLifeBuoy },
};

/* ── types (mirroring /api/onboarding/trainings) ── */
interface CatalogTraining {
  id: string;
  title: string;
  description?: string | null;
  category?: string | null;
  trainer?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  mode?: string | null;
  status?: string | null;
  location?: string | null;
  assigned?: number;
  completed?: number;
  inProgress?: number;
  failed?: number;
}
interface Enrollment {
  id: string;
  trainingId: string;
  status: string;
  score?: number | null;
  feedback?: string | null;
  completedDate?: string | null;
  training?: {
    title?: string | null;
    category?: string | null;
    trainer?: string | null;
    mode?: string | null;
    startDate?: string | null;
    location?: string | null;
  } | null;
}
interface EmployeeTask {
  id: string;
  task: string;
  status: string;
  dueDate?: string | null;
  trainingModule?: string | null;
}
interface EmployeeSummary {
  total: number;
  completed: number;
  enrolled: number;
  failed: number;
  tasksPending: number;
}
interface EmployeeViewData {
  empId: string;
  enrollments: Enrollment[];
  tasks: EmployeeTask[];
  summary: EmployeeSummary;
  enrolledTitles: string[];
}
interface OwnEmployeeRow { id?: string; firstName?: string; lastName?: string; employeeId?: string }

/* ── helpers ── */
function prettify(s?: string | null) {
  if (!s) return 'General';
  return String(s).replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

function trainStatusChip(status?: string | null) {
  const s = String(status || '').toLowerCase();
  const map: Record<string, string> = {
    upcoming: 'bg-teal-50 text-teal-700 ring-teal-200',
    ongoing: 'bg-green-50 text-green-700 ring-green-200',
    completed: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
    cancelled: 'bg-rose-50 text-rose-700 ring-rose-200',
  };
  return {
    label: s ? prettify(s) : '—',
    cls: map[s] || 'bg-slate-100 text-slate-600 ring-slate-200',
  };
}

function enrollChip(status: string) {
  const s = String(status || '').toLowerCase();
  if (s === 'enrolled') return { label: 'Enrolled', cls: 'bg-emerald-50 text-emerald-700 ring-emerald-200', pulse: true };
  if (s === 'completed') return { label: 'Completed', cls: 'bg-green-50 text-green-700 ring-green-200', pulse: false };
  if (s === 'failed') return { label: 'Failed', cls: 'bg-rose-50 text-rose-700 ring-rose-200', pulse: false };
  if (s === 'dropped') return { label: 'Dropped', cls: 'bg-slate-100 text-slate-500 ring-slate-200', pulse: false };
  return { label: prettify(status), cls: 'bg-slate-100 text-slate-600 ring-slate-200', pulse: false };
}

function modeChip(mode?: string | null) {
  const m = String(mode || '').toLowerCase();
  if (m === 'online') return { label: 'Online', cls: 'bg-sky-50 text-sky-700 ring-sky-200', Icon: FiWifi as ComponentType<{ className?: string }> | null };
  if (m === 'offline') return { label: 'Offline', cls: 'bg-violet-50 text-violet-700 ring-violet-200', Icon: FiMapPin as ComponentType<{ className?: string }> | null };
  if (m === 'hybrid') return { label: 'Hybrid', cls: 'bg-amber-50 text-amber-700 ring-amber-200', Icon: FiLink2 as ComponentType<{ className?: string }> | null };
  return { label: mode ? prettify(mode) : '—', cls: 'bg-slate-100 text-slate-600 ring-slate-200', Icon: null };
}

function hasTime(d?: string | null) {
  if (!d) return false;
  const t = new Date(d);
  return !Number.isNaN(t.getTime()) && (t.getHours() !== 0 || t.getMinutes() !== 0);
}

function fmtTime(d?: string | null) {
  if (!d) return '';
  const t = new Date(d);
  if (Number.isNaN(t.getTime())) return '';
  return t.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
}

function toDateInput(d?: string | null) {
  if (!d) return '';
  const t = new Date(d);
  if (Number.isNaN(t.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
}

/* ── SVG progress donut ── */
function ProgressDonut({ completed, enrolled, failed, pending }: { completed: number; enrolled: number; failed: number; pending: number }) {
  const R = 38;
  const C = 2 * Math.PI * R;
  const total = completed + enrolled + failed + pending;
  const segs: { v: number; color: string }[] = [
    { v: completed, color: '#10b981' },
    { v: enrolled, color: '#06b6d4' },
    { v: failed, color: '#f43f5e' },
    { v: pending, color: '#f59e0b' },
  ];
  let acc = 0;
  const arcs = segs.map(s => {
    const len = total > 0 ? (s.v / total) * C : 0;
    const arc = { ...s, dash: `${len} ${Math.max(0, C - len)}`, offset: -acc };
    acc += len;
    return arc;
  });
  const pct = total > 0 ? Math.round((completed / total) * 100) : 0;
  return (
    <div className="relative h-28 w-28 flex-shrink-0">
      <svg viewBox="0 0 100 100" className="h-28 w-28 -rotate-90">
        <circle cx="50" cy="50" r={R} fill="none" stroke="#f1f5f9" strokeWidth="12" />
        {total > 0 && arcs.filter(a => a.v > 0).map((a, i) => (
          <circle key={i} cx="50" cy="50" r={R} fill="none" stroke={a.color} strokeWidth="12" strokeDasharray={a.dash} strokeDashoffset={a.offset} />
        ))}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <p className="text-xl font-bold text-slate-900">{pct}%</p>
        <p className="text-[10px] font-medium text-slate-400">complete</p>
      </div>
    </div>
  );
}

/* ── screen ── */
function TrainingInner() {
  const searchParams = useSearchParams();
  const { user } = useAuthStore();
  const role = String(user?.role || '');
  const isHr = HR_ROLES.includes(role);
  const isManager = role === 'manager';
  const isEmployeeOnly = !isHr && !isManager;

  const [employeeId, setEmployeeId] = useState('');
  const [selectedEmpName, setSelectedEmpName] = useState('');

  const [catalog, setCatalog] = useState<CatalogTraining[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogErr, setCatalogErr] = useState<string | null>(null);

  const [empView, setEmpView] = useState<EmployeeViewData | null>(null);
  const [empLoading, setEmpLoading] = useState(false);

  /* filters */
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [showUpcoming, setShowUpcoming] = useState(false);

  /* assign dialog */
  const [assignOpen, setAssignOpen] = useState(false);
  const [assignTrainingId, setAssignTrainingId] = useState('');
  const [assignDue, setAssignDue] = useState('');
  const [assignBusy, setAssignBusy] = useState(false);

  /* schedule dialog */
  const [sched, setSched] = useState<null | { enrollmentId?: string; trainingId?: string; title?: string; employeeId?: string }>(null);
  const [schedForm, setSchedForm] = useState({ startDate: '', endDate: '', mode: 'online', location: '', trainer: '' });
  const [schedChoices, setSchedChoices] = useState<Enrollment[]>([]);
  const [schedChoicesLoading, setSchedChoicesLoading] = useState(false);
  const [schedBusy, setSchedBusy] = useState(false);

  /* complete dialog */
  const [completeCtx, setCompleteCtx] = useState<Enrollment | null>(null);
  const [score, setScore] = useState('');
  const [feedback, setFeedback] = useState('');
  const [completeBusy, setCompleteBusy] = useState(false);

  /* ── data loads ── */
  const loadCatalog = useCallback(async () => {
    setCatalogLoading(true);
    try {
      const res = await fetch('/api/onboarding/trainings', { headers: getAuthHeaders() });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load training catalog');
      setCatalog((json.catalog || []) as CatalogTraining[]);
      setCatalogErr(null);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to load training catalog';
      setCatalogErr(msg);
      if (isHr) toast.error(msg);
    } finally {
      setCatalogLoading(false);
    }
  }, [isHr]);

  const loadEmployeeView = useCallback(async (id: string) => {
    setEmpLoading(true);
    try {
      const res = await fetch(`/api/onboarding/trainings?employeeId=${encodeURIComponent(id)}`, { headers: getAuthHeaders() });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load training status');
      setEmpView({
        empId: id,
        enrollments: (json.enrollments || []) as Enrollment[],
        tasks: (json.tasks || []) as EmployeeTask[],
        summary: { total: 0, completed: 0, enrolled: 0, failed: 0, tasksPending: 0, ...(json.summary || {}) },
        enrolledTitles: (json.enrolledTitles || []) as string[],
      });
      /* Managers (and HR before the overview loads) get the catalog through
         the employee-scoped GET — fill an empty catalog from it. */
      if (Array.isArray(json.catalog)) setCatalog(prev => (prev.length ? prev : (json.catalog as CatalogTraining[])));
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to load training status';
      toast.error(msg);
      setEmpView(null);
    } finally {
      setEmpLoading(false);
    }
  }, []);

  const refreshAll = useCallback(async () => {
    const jobs: Promise<void>[] = [];
    if (employeeId) jobs.push(loadEmployeeView(employeeId));
    if (!isEmployeeOnly) jobs.push(loadCatalog());
    await Promise.all(jobs);
  }, [employeeId, loadEmployeeView, loadCatalog, isEmployeeOnly]);

  /* deep link ?employeeId= */
  useEffect(() => {
    const t = setTimeout(() => {
      const fromUrl = searchParams.get('employeeId');
      if (fromUrl) setEmployeeId(fromUrl);
    }, 0); // deferred — avoids sync setState in effect
    return () => clearTimeout(t);
  }, [searchParams]);

  /* HR/manager: load the catalog overview */
  useEffect(() => {
    if (isEmployeeOnly) return;
    const t = setTimeout(() => { void loadCatalog(); }, 0); // deferred
    return () => clearTimeout(t);
  }, [loadCatalog, isEmployeeOnly]);

  /* Employee role: resolve own employee record (same pattern as /onboarding/my) */
  useEffect(() => {
    if (!isEmployeeOnly) return;
    let cancelled = false;
    const run = async () => {
      try {
        const res = await fetch('/api/employees?own=1&limit=1', { headers: getAuthHeaders() });
        const json = await res.json();
        const row = ((json?.employees || json?.rows || []) as OwnEmployeeRow[])[0];
        if (!cancelled && row?.id) setEmployeeId(row.id);
      } catch { /* restricted notice is rendered instead */ }
    };
    const t = setTimeout(run, 0); // deferred
    return () => { cancelled = true; clearTimeout(t); };
  }, [isEmployeeOnly]);

  /* employee selection → load that employee's slice */
  useEffect(() => {
    const t = setTimeout(() => {
      if (!employeeId) { setEmpView(null); return; }
      void loadEmployeeView(employeeId);
    }, 0); // deferred — avoids sync setState in effect
    return () => clearTimeout(t);
  }, [employeeId, loadEmployeeView]);

  /* ── derived ── */
  const extraCats = useMemo(() => Array.from(new Set(catalog.map(t => String(t.category || 'general').toLowerCase()))).filter(c => !CATEGORY_SET.has(c)), [catalog]);
  const allCats = [...TRAINING_CATEGORIES, ...extraCats];

  const filteredCatalog = useMemo(() => {
    const q = search.trim().toLowerCase();
    return catalog.filter(t => {
      if (catFilter !== 'all' && String(t.category || '').toLowerCase() !== catFilter) return false;
      if (statusFilter !== 'all' && String(t.status || '').toLowerCase() !== statusFilter) return false;
      if (!q) return true;
      return [t.title, t.trainer, t.location, t.description].some(v => String(v || '').toLowerCase().includes(q));
    });
  }, [catalog, search, catFilter, statusFilter]);

  const upcoming = useMemo(
    () => catalog
      .filter(t => String(t.status || '').toLowerCase() === 'upcoming')
      .sort((a, b) => new Date(a.startDate || 0).getTime() - new Date(b.startDate || 0).getTime())
      .slice(0, 5),
    [catalog],
  );

  const pendingTasks = useMemo(
    () => (empView?.tasks || []).filter(t => !['completed', 'waived', 'skipped'].includes(String(t.status))),
    [empView],
  );

  /* assign options exclude trainings the selected employee already holds */
  const assignOptions = useMemo(() => {
    if (empView && empView.empId === employeeId) {
      return catalog.filter(t => !empView.enrolledTitles.includes(t.title));
    }
    return catalog;
  }, [catalog, empView, employeeId]);

  const schedTrainingId = sched ? sched.trainingId : undefined;
  const schedEnrollOptions = schedTrainingId
    ? schedChoices.filter(e => e.trainingId === schedTrainingId)
    : schedChoices;

  /* ── dialog openers ── */
  const openAssign = (trainingId?: string) => {
    if (!employeeId) { toast.error('Select an employee first'); return; }
    setAssignTrainingId(trainingId || '');
    setAssignDue('');
    setAssignOpen(true);
  };

  const openScheduleForTraining = (t: CatalogTraining) => {
    setSchedForm({
      startDate: toDateInput(t.startDate),
      endDate: toDateInput(t.endDate),
      mode: String(t.mode || 'online').toLowerCase(),
      location: t.location || '',
      trainer: t.trainer || '',
    });
    /* If the currently selected employee already holds an enrollment for this
       training we can schedule right away; otherwise the dialog resolves one. */
    const mine = empView && employeeId && empView.empId === employeeId
      ? empView.enrollments.find(e => e.trainingId === t.id)
      : undefined;
    if (mine) {
      setSched({ enrollmentId: mine.id, trainingId: t.id, title: t.title });
    } else {
      setSched({ trainingId: t.id, title: t.title, employeeId: employeeId || '' });
      setSchedChoices([]);
      if (employeeId) void resolveSchedEnrollments(employeeId);
    }
  };

  const openScheduleForEnrollment = (enr: Enrollment) => {
    setSchedForm({
      startDate: toDateInput(enr.training?.startDate),
      endDate: toDateInput(enr.training?.endDate),
      mode: String(enr.training?.mode || 'online').toLowerCase(),
      location: enr.training?.location || '',
      trainer: enr.training?.trainer || '',
    });
    setSched({ enrollmentId: enr.id, trainingId: enr.trainingId, title: enr.training?.title || 'Training' });
  };

  const openScheduleQuick = () => {
    if (!employeeId) { toast.error('Select an employee first'); return; }
    setSchedForm({ startDate: '', endDate: '', mode: 'online', location: '', trainer: '' });
    setSched({ employeeId });
    void resolveSchedEnrollments(employeeId);
  };

  const resolveSchedEnrollments = useCallback(async (empId: string) => {
    if (!empId) { setSchedChoices([]); return; }
    if (empView && empView.empId === empId) { setSchedChoices(empView.enrollments); return; }
    setSchedChoicesLoading(true);
    try {
      const res = await fetch(`/api/onboarding/trainings?employeeId=${encodeURIComponent(empId)}`, { headers: getAuthHeaders() });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load enrollments');
      setSchedChoices((json.enrollments || []) as Enrollment[]);
    } catch (e: unknown) {
      setSchedChoices([]);
      toast.error(e instanceof Error ? e.message : 'Failed to load enrollments');
    } finally {
      setSchedChoicesLoading(false);
    }
  }, [empView]);

  /* ── actions ── */
  const saveAssign = async () => {
    if (!employeeId) { toast.error('Select an employee first'); return; }
    if (!assignTrainingId) { toast.error('Choose a training from the catalog'); return; }
    setAssignBusy(true);
    try {
      const res = await fetch('/api/onboarding/trainings', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ employeeId, trainingId: assignTrainingId, dueDate: assignDue || undefined }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to assign training');
      if (json.alreadyAssigned) {
        toast('Already assigned to this employee', { icon: 'ℹ️' });
      } else {
        toast.success('Training assigned — enrollment + task created');
      }
      setAssignOpen(false);
      void refreshAll();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to assign training');
    } finally {
      setAssignBusy(false);
    }
  };

  const saveSchedule = async () => {
    if (!sched?.enrollmentId) { toast.error('Choose the enrollment whose session to reschedule'); return; }
    if (!schedForm.startDate) { toast.error('Start date is required'); return; }
    setSchedBusy(true);
    try {
      const res = await fetch('/api/onboarding/trainings', {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          enrollmentId: sched.enrollmentId,
          action: 'schedule',
          startDate: schedForm.startDate,
          endDate: schedForm.endDate || undefined,
          mode: schedForm.mode,
          location: schedForm.location || undefined,
          trainer: schedForm.trainer || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to schedule session');
      toast.success('Training session scheduled');
      setSched(null);
      void refreshAll();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to schedule session');
    } finally {
      setSchedBusy(false);
    }
  };

  const saveComplete = async () => {
    if (!completeCtx) return;
    const trimmed = score.trim();
    let scoreVal: number | undefined;
    if (trimmed) {
      const n = Number(trimmed);
      if (Number.isNaN(n) || n < 0 || n > 100) { toast.error('Score must be between 0 and 100'); return; }
      scoreVal = n;
    }
    setCompleteBusy(true);
    try {
      const res = await fetch('/api/onboarding/trainings', {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          enrollmentId: completeCtx.id,
          action: 'complete',
          score: scoreVal,
          feedback: feedback.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to complete training');
      toast.success('Training marked completed — linked task completed too');
      setCompleteCtx(null);
      setScore('');
      setFeedback('');
      void refreshAll();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to complete training');
    } finally {
      setCompleteBusy(false);
    }
  };

  const dropEnrollment = async (enr: Enrollment) => {
    try {
      const res = await fetch('/api/onboarding/trainings', {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ enrollmentId: enr.id, action: 'drop' }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to drop enrollment');
      toast.success('Enrollment dropped');
      void refreshAll();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to drop enrollment');
    }
  };

  const summary = empView?.summary || { total: 0, completed: 0, enrolled: 0, failed: 0, tasksPending: 0 };

  return (
    <div className="min-h-screen w-full min-w-0 max-w-full space-y-6 overflow-x-hidden bg-[#f4f7fb] p-4 text-[#102a43] md:p-8">
      {/* ── header banner ── */}
      <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col justify-between gap-5 p-5 sm:flex-row sm:items-center md:p-7">
          <div className="flex items-center gap-3">
            <div>
              <p className="mb-1 flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-emerald-700"><FiBookOpen className="h-4 w-4"/>Learning &amp; development</p>
              <h1 className="text-2xl font-bold tracking-tight text-slate-900 md:text-3xl">Induction &amp; Training</h1>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">Plan learning sessions, assign courses, and follow each new hire’s progress in one place.</p>
            </div>
          </div>
          {!isEmployeeOnly && <div className="flex shrink-0 flex-wrap items-center gap-2"><button onClick={() => void loadCatalog()} disabled={catalogLoading} className="inline-flex min-h-11 items-center gap-2 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"><FiRefreshCw className={`h-4 w-4 ${catalogLoading ? 'animate-spin' : ''}`}/>Refresh</button>{isHr && <button onClick={openScheduleQuick} className="inline-flex min-h-11 items-center gap-2 whitespace-nowrap rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700"><FiCalendar className="h-4 w-4"/>Schedule session</button>}</div>}
        </div>
      </div>

      {/* employee-role notice (their own plan, resolved via /api/employees?own=1) */}
      {isEmployeeOnly && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
          <p className="flex items-center gap-2 text-sm font-medium text-emerald-800">
            <FiUserCheck className="h-4 w-4 flex-shrink-0" /> Showing your own training plan (employee view).
          </p>
          <Link href="/onboarding/my" className="inline-flex h-11 items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline md:h-auto">
            <FiExternalLink className="h-3 w-3" /> Open My Onboarding
          </Link>
        </div>
      )}

      {/* ── management table + upcoming sessions ── */}
      {!isEmployeeOnly && (
        <>
        <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:flex-row lg:items-center">
          <div className="relative min-w-0 flex-1"><FiSearch className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search courses, trainer or location" className="h-11 w-full rounded-xl border border-slate-200 bg-slate-50 pl-10 pr-3 text-sm outline-none focus:border-emerald-400 focus:bg-white" /></div>
          <div className="flex flex-wrap gap-2"><select value={catFilter} onChange={e => setCatFilter(e.target.value)} className="h-11 min-w-40 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700"><option value="all">All categories</option>{allCats.map(c => <option key={c} value={c}>{(CATEGORY_META[c] && CATEGORY_META[c].label) || prettify(c)}</option>)}</select>
          <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className="h-11 min-w-36 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700"><option value="all">All statuses</option><option value="upcoming">Upcoming</option><option value="ongoing">Ongoing</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option></select></div>
          <span className="whitespace-nowrap text-xs font-medium text-slate-500">{filteredCatalog.length} of {catalog.length} courses</span>
          <button type="button" onClick={() => setShowUpcoming(true)} aria-haspopup="dialog" aria-expanded={showUpcoming} className="inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-emerald-200 bg-emerald-50 px-4 text-sm font-semibold text-emerald-800 hover:bg-emerald-100"><FiCalendar className="h-4 w-4"/>Upcoming sessions<span className="rounded-full bg-white/80 px-2 py-0.5 text-xs">{upcoming.length}</span></button>
        </div>
        <div className="min-w-0">
          <div id="training-management" className="min-w-0 scroll-mt-6">
            <Panel
              title="Training catalogue"
              icon={<FiBookOpen className="h-4 w-4" />}
              accent="text-emerald-500"
              action={isHr ? <button onClick={() => openAssign()} disabled={!employeeId} className="inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white disabled:opacity-50"><FiUserPlus className="h-3.5 w-3.5"/>Assign course</button> : null}
            >
              <div className="space-y-3">
                {catalogLoading ? Array.from({ length: 3 }).map((_, i) => <div key={i} className="h-32 animate-pulse rounded-2xl bg-slate-50" />) : filteredCatalog.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 px-5 py-10 text-center"><FiBookOpen className="mx-auto mb-2 h-8 w-8 text-slate-300"/><p className="text-sm font-semibold text-slate-700">No courses found</p><p className="mt-1 text-xs text-slate-500">Adjust your filters to see more of the training catalogue.</p></div>
                ) : filteredCatalog.map(t => {
                  const st = trainStatusChip(t.status); const md = modeChip(t.mode); const MdIcon = md.Icon;
                  return <article key={t.id} className="rounded-2xl border border-slate-200 bg-white p-4 transition hover:border-emerald-200 hover:shadow-sm sm:p-5">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className="rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700">{prettify(t.category)}</span><span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ${st.cls}`}>{st.label}</span></div><h3 className="mt-2 break-words text-base font-bold leading-6 text-slate-900">{t.title}</h3>{t.description && <p className="mt-1 line-clamp-2 text-sm leading-5 text-slate-500">{t.description}</p>}</div><span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-semibold ring-1 ${md.cls}`}>{MdIcon && <MdIcon className="h-3.5 w-3.5"/>}{md.label}</span></div>
                    <div className="mt-4 grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-3 text-xs sm:grid-cols-3"><div><p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Session date</p><p className="mt-1 font-semibold text-slate-700">{fmtDate(t.startDate)}</p></div><div><p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Trainer</p><p className="mt-1 truncate font-semibold text-slate-700">{t.trainer || 'Not assigned'}</p></div><div><p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Enrolled</p><p className="mt-1 font-semibold text-slate-700">{Number(t.assigned || 0)} employees</p></div>{t.location && <div className="col-span-2 sm:col-span-3"><p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Location</p><p className="mt-1 truncate font-semibold text-slate-700">{t.location}</p></div>}</div>
                    {isHr && <div className="mt-3 flex flex-wrap gap-2 border-t border-slate-100 pt-3"><button onClick={() => openAssign(t.id)} disabled={!employeeId} className="inline-flex min-h-10 items-center gap-2 whitespace-nowrap rounded-lg bg-emerald-600 px-3.5 text-xs font-semibold text-white disabled:opacity-50"><FiUserPlus className="h-3.5 w-3.5"/>Assign to employee</button><button onClick={() => openScheduleForTraining(t)} className="inline-flex min-h-10 items-center gap-2 whitespace-nowrap rounded-lg border border-slate-200 px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"><FiCalendar className="h-3.5 w-3.5"/>Edit schedule</button></div>}
                  </article>;
                })}
              </div>
              <div className="hidden">
                <table className="min-w-full divide-y divide-slate-100 text-sm">
                  <thead className="sticky top-0 z-10 bg-slate-50 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-3 py-2.5">ID</th>
                      <th className="px-3 py-2.5">Training Name</th>
                      <th className="px-3 py-2.5">Category</th>
                      <th className="px-3 py-2.5">Trainer</th>
                      <th className="px-3 py-2.5 text-center">Assigned</th>
                      <th className="px-3 py-2.5">Date</th>
                      <th className="px-3 py-2.5">Time</th>
                      <th className="px-3 py-2.5">Mode</th>
                      <th className="px-3 py-2.5">Status</th>
                      <th className="px-3 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {catalogLoading ? (
                      Array.from({ length: 4 }).map((_, i) => (
                        <tr key={`sk-${i}`} className="animate-pulse">
                          <td className="px-3 py-3"><div className="h-3 w-12 rounded bg-slate-100" /></td>
                          <td className="px-3 py-3"><div className="h-3 w-40 rounded bg-slate-100" /></td>
                          <td className="px-3 py-3"><div className="h-3 w-16 rounded bg-slate-100" /></td>
                          <td className="px-3 py-3"><div className="h-3 w-20 rounded bg-slate-100" /></td>
                          <td className="px-3 py-3"><div className="h-3 w-8 rounded bg-slate-100" /></td>
                          <td className="px-3 py-3"><div className="h-3 w-16 rounded bg-slate-100" /></td>
                          <td className="px-3 py-3"><div className="h-3 w-14 rounded bg-slate-100" /></td>
                          <td className="px-3 py-3"><div className="h-3 w-12 rounded bg-slate-100" /></td>
                          <td className="px-3 py-3"><div className="h-3 w-16 rounded bg-slate-100" /></td>
                          <td className="px-3 py-3"><div className="h-3 w-24 rounded bg-slate-100" /></td>
                        </tr>
                      ))
                    ) : filteredCatalog.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="px-4 py-10 text-center">
                          <FiBookOpen className="mx-auto mb-2 h-8 w-8 text-slate-300" />
                          <p className="text-sm font-medium text-slate-600">No trainings match</p>
                          <p className="mt-1 text-xs text-slate-400">
                            {catalog.length === 0 && !isHr
                              ? 'Manager view — the catalog appears once you select a report in the employee panel below.'
                              : 'Adjust the search or filters, or add sessions to the training catalog.'}
                          </p>
                        </td>
                      </tr>
                    ) : filteredCatalog.map(t => {
                      const st = trainStatusChip(t.status);
                      const md = modeChip(t.mode);
                      const MdIcon = md.Icon;
                      return (
                        <tr key={t.id} className="hover:bg-emerald-50/40">
                          <td className="px-3 py-2.5 font-mono text-[11px] text-slate-400">{t.id.slice(0, 8)}</td>
                          <td className="px-3 py-2.5">
                            <div className="font-semibold text-slate-800">{t.title}</div>
                            {t.location && (
                              <div className="mt-0.5 flex items-center gap-1 text-[11px] text-slate-400">
                                <FiMapPin className="h-2.5 w-2.5" /> {t.location}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5">
                            <span className="inline-block rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
                              {prettify(t.category)}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-xs text-slate-600">{t.trainer || '—'}</td>
                          <td className="px-3 py-2.5 text-center text-xs font-semibold text-slate-700">{Number(t.assigned || 0)}</td>
                          <td className="px-3 py-2.5 text-xs text-slate-600">{fmtDate(t.startDate)}</td>
                          <td className="px-3 py-2.5 text-xs text-slate-600">
                            {hasTime(t.startDate) && hasTime(t.endDate)
                              ? `${fmtTime(t.startDate)} – ${fmtTime(t.endDate)}`
                              : fmtDate(t.startDate)}
                          </td>
                          <td className="px-3 py-2.5">
                            <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${md.cls}`}>
                              {MdIcon && <MdIcon className="h-2.5 w-2.5" />} {md.label}
                            </span>
                          </td>
                          <td className="px-3 py-2.5">
                            <span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${st.cls}`}>{st.label}</span>
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="flex flex-wrap items-center justify-end gap-1">
                              <button
                                onClick={() => openAssign(t.id)}
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700"
                              >
                                <FiUserPlus className="h-3 w-3" /> Assign
                              </button>
                              {isHr && (
                                <button
                                  onClick={() => openScheduleForTraining(t)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
                                >
                                  <FiCalendar className="h-3 w-3" /> Schedule
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {isHr && catalogErr && <p className="mt-2 text-xs text-rose-600">{catalogErr}</p>}
            </Panel>
          </div>

        </div>
        </>
      )}

      {showUpcoming && !isEmployeeOnly && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4" role="dialog" aria-modal="true" aria-labelledby="upcoming-sessions-title" onClick={() => setShowUpcoming(false)}>
          <section className="flex max-h-[min(82vh,760px)] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl" onClick={e => e.stopPropagation()}>
            <header className="flex items-start justify-between gap-4 border-b border-slate-100 px-5 py-4 sm:px-6">
              <div><p className="text-xs font-bold uppercase tracking-[0.14em] text-emerald-700">Learning &amp; development</p><h2 id="upcoming-sessions-title" className="mt-1 text-xl font-bold text-slate-900">Upcoming sessions</h2><p className="mt-1 text-sm text-slate-500">{upcoming.length} scheduled training {upcoming.length === 1 ? 'session' : 'sessions'} coming up.</p></div>
              <button type="button" onClick={() => setShowUpcoming(false)} aria-label="Close upcoming sessions" className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-50"><FiX className="h-4 w-4"/></button>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
              {upcoming.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-12 text-center"><FiCalendar className="mx-auto mb-2 h-8 w-8 text-slate-300"/><p className="text-sm font-semibold text-slate-700">No upcoming sessions</p><p className="mt-1 text-sm text-slate-500">Sessions marked Upcoming in the training catalogue will appear here.</p></div>
              ) : (
                <ul className="space-y-3">{upcoming.map(t => { const md = modeChip(t.mode); const MdIcon = md.Icon; return (
                  <li key={t.id} className="rounded-xl border border-slate-200 p-4 transition hover:border-emerald-200 hover:bg-emerald-50/30">
                    <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><h3 className="break-words text-sm font-bold text-slate-900">{t.title}</h3><p className="mt-1 text-xs text-slate-500">{prettify(t.category)}</p></div><span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ${md.cls}`}>{MdIcon && <MdIcon className="h-3.5 w-3.5"/>}{md.label}</span></div>
                    <div className="mt-3 grid gap-2 border-t border-slate-100 pt-3 text-xs text-slate-600 sm:grid-cols-3"><span className="inline-flex min-w-0 items-center gap-2"><FiCalendar className="h-3.5 w-3.5 shrink-0 text-emerald-600"/>{fmtDate(t.startDate)}</span><span className="inline-flex min-w-0 items-center gap-2"><FiMapPin className="h-3.5 w-3.5 shrink-0 text-teal-600"/><span className="truncate">{t.location || 'Location not set'}</span></span><span className="inline-flex min-w-0 items-center gap-2"><FiUserCheck className="h-3.5 w-3.5 shrink-0 text-slate-400"/><span className="truncate">{t.trainer || 'Trainer not assigned'}</span></span></div>
                  </li>
                );})}</ul>
              )}
            </div>
            <footer className="flex justify-end border-t border-slate-100 px-5 py-3 sm:px-6"><button type="button" onClick={() => setShowUpcoming(false)} className="inline-flex min-h-10 items-center justify-center rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white hover:bg-slate-800">Close</button></footer>
          </section>
        </div>
      )}

      {/* ── employee training status ── */}
      <Panel
        title="Employee training status"
        icon={<FiUserCheck className="h-4 w-4" />}
        accent="text-teal-500"
        action={employeeId
          ? <button onClick={() => void loadEmployeeView(employeeId)} className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 hover:underline">
              <FiRefreshCw className={`h-3 w-3 ${empLoading ? 'animate-spin' : ''}`} /> Refresh
            </button>
          : null}
      >
        <div className="mb-4 flex flex-wrap items-center gap-3">
          {!isEmployeeOnly && (
            <EmployeePicker
              value={employeeId}
              onPick={emp => {
                setEmployeeId(emp ? emp.id : '');
                setSelectedEmpName(emp ? emp.name : '');
              }}
            />
          )}
          {isEmployeeOnly && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200">
              <FiUserCheck className="h-3 w-3" /> Your training plan
            </span>
          )}
          {employeeId && !isEmployeeOnly && (
            <Link href={`/onboarding/employees/${employeeId}?tab=training`} className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline">
              <FiExternalLink className="h-3 w-3" /> Profile
            </Link>
          )}
          {!isEmployeeOnly && <button onClick={() => openAssign()} disabled={!employeeId} className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white disabled:opacity-50"><FiPlus className="h-3.5 w-3.5" /> Assign Training</button>}
        </div>

        {!employeeId ? (
          <div className="px-4 py-12 text-center">
            <FiBookOpen className="mx-auto mb-2 h-8 w-8 text-slate-300" />
            <p className="text-sm font-medium text-slate-600">Select an employee</p>
            <p className="mt-1 text-xs text-slate-400">Pick a new hire to review their induction and training status.</p>
          </div>
        ) : !isEmployeeOnly && empView && empView.empId === employeeId ? (
          <div className="space-y-5">
            {empView.enrollments.slice(0, 5).map(enr => { const done = String(enr.status).toLowerCase() === "completed"; const pct = done ? 100 : String(enr.status).toLowerCase() === "in_progress" || String(enr.status).toLowerCase() === "enrolled" ? 50 : 0; return <div key={enr.id}><div className="flex justify-between text-sm"><div><p className="font-semibold text-slate-800">{enr.training?.title || "Training"}</p><p className="mt-1 text-xs text-slate-500">{done ? "Completed" : `${pct}% complete`}</p></div><span className="text-xs font-semibold text-slate-600">{pct}%</span></div><div className="mt-2 h-2 rounded-full bg-slate-200"><div className={`h-2 rounded-full ${done ? "bg-emerald-500" : "bg-amber-500"}`} style={{ width: `${pct}%` }} /></div></div>; })}
          </div>
        ) : empLoading && !empView ? (
          <div className="space-y-3">
            <div className="flex items-center gap-4">
              <div className="h-28 w-28 animate-pulse rounded-full bg-slate-100" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-40 animate-pulse rounded bg-slate-100" />
                <div className="h-4 w-56 animate-pulse rounded bg-slate-100" />
                <div className="h-4 w-32 animate-pulse rounded bg-slate-100" />
              </div>
            </div>
            <div className="h-40 animate-pulse rounded-xl bg-slate-100" />
          </div>
        ) : empView && empView.empId === employeeId ? (
          <>
            {/* donut + summary chips */}
            <div className="mb-4 flex flex-col items-center gap-4 rounded-xl border border-slate-100 bg-slate-50/60 p-4 sm:flex-row">
              <ProgressDonut completed={summary.completed} enrolled={summary.enrolled} failed={summary.failed} pending={summary.tasksPending} />
              <div className="grid flex-1 grid-cols-2 gap-2 sm:grid-cols-5">
                {[
                  { label: 'Assigned', value: summary.total, dot: 'bg-slate-400' },
                  { label: 'Completed', value: summary.completed, dot: 'bg-emerald-500' },
                  { label: 'Enrolled', value: summary.enrolled, dot: 'bg-cyan-500' },
                  { label: 'Failed', value: summary.failed, dot: 'bg-rose-500' },
                  { label: 'Tasks pending', value: summary.tasksPending, dot: 'bg-amber-500' },
                ].map(chip => (
                  <div key={chip.label} className="rounded-lg bg-white px-3 py-2 ring-1 ring-slate-100">
                    <p className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wide text-slate-500">
                      <span className={`h-1.5 w-1.5 rounded-full ${chip.dot}`} /> {chip.label}
                    </p>
                    <p className="mt-0.5 text-lg font-bold text-slate-900">{chip.value}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* enrollments table */}
            <div className="max-h-96 overflow-y-auto rounded-xl border border-slate-100">
              <table className="min-w-full divide-y divide-slate-100 text-sm">
                <thead className="sticky top-0 z-10 bg-slate-50 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-3 py-2.5">Training</th>
                    <th className="px-3 py-2.5">Category</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5">Score</th>
                    <th className="px-3 py-2.5">Completed</th>
                    <th className="px-3 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {empView.enrollments.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center">
                        <FiBookOpen className="mx-auto mb-2 h-8 w-8 text-slate-300" />
                        <p className="text-sm font-medium text-slate-600">No trainings assigned yet — pick from the catalog and assign.</p>
                        {!isEmployeeOnly && (
                          <button
                            onClick={() => openAssign()}
                            className="mt-3 inline-flex h-11 items-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700 md:h-9"
                          >
                            <FiPlus className="h-3.5 w-3.5" /> Assign from catalog
                          </button>
                        )}
                      </td>
                    </tr>
                  ) : empView.enrollments.map(enr => {
                    const chip = enrollChip(enr.status);
                    const md = modeChip(enr.training?.mode);
                    return (
                      <tr key={enr.id} className="hover:bg-emerald-50/40">
                        <td className="px-3 py-2.5">
                          <div className="font-semibold text-slate-800">{enr.training?.title || 'Training'}</div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-slate-400">
                            {enr.training?.trainer && <span>{enr.training.trainer}</span>}
                            {enr.training?.startDate && <span>· {fmtDate(enr.training.startDate)}</span>}
                            {enr.training?.location && (
                              <span className="flex items-center gap-0.5"><FiMapPin className="h-2.5 w-2.5" /> {enr.training.location}</span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          <span className="inline-block rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
                            {prettify(enr.training?.category)}
                          </span>
                        </td>
                        <td className="px-3 py-2.5">
                          <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${chip.cls}`}>
                            {chip.pulse && (
                              <span className="relative flex h-1.5 w-1.5">
                                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-500" />
                              </span>
                            )}
                            {chip.label}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-xs font-semibold text-slate-700">
                          {enr.score !== null && enr.score !== undefined ? `${enr.score}/100` : <span className="text-slate-300">—</span>}
                        </td>
                        <td className="px-3 py-2.5 text-xs text-slate-600">
                          {enr.completedDate ? fmtDate(enr.completedDate) : <span className="text-slate-300">—</span>}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex flex-wrap items-center justify-end gap-1">
                            {String(enr.status).toLowerCase() === 'enrolled' && (
                              <>
                                <button
                                  onClick={() => { setCompleteCtx(enr); setScore(enr.score !== null && enr.score !== undefined ? String(enr.score) : ''); setFeedback(enr.feedback || ''); }}
                                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700"
                                >
                                  <FiCheckCircle className="h-3 w-3" /> Complete
                                </button>
                                {isHr && (
                                  <button
                                    onClick={() => openScheduleForEnrollment(enr)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
                                  >
                                    <FiCalendar className="h-3 w-3" /> Schedule
                                  </button>
                                )}
                                {isHr && (
                                  <button
                                    onClick={() => void dropEnrollment(enr)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1.5 text-[11px] font-semibold text-rose-600 hover:bg-rose-50"
                                  >
                                    <FiX className="h-3 w-3" /> Drop
                                  </button>
                                )}
                              </>
                            )}
                            {String(enr.status).toLowerCase() === 'completed' && (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600">
                                <FiCheckCircle className="h-3 w-3" /> Done{md.label !== '—' ? ` · ${md.label}` : ''}
                              </span>
                            )}
                            {!['enrolled', 'completed'].includes(String(enr.status).toLowerCase()) && (
                              <span className="text-[11px] text-slate-400">—</span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* linked tasks strip */}
            <div className="mt-4 rounded-xl border border-slate-100 bg-white p-3">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Pending training tasks</p>
                <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-700 ring-1 ring-amber-200">{pendingTasks.length}</span>
              </div>
              {pendingTasks.length === 0 ? (
                <p className="text-xs text-slate-400">No pending training tasks — all caught up.</p>
              ) : (
                <div className="flex max-h-40 flex-wrap gap-2 overflow-y-auto">
                  {pendingTasks.map(t => (
                    <span key={t.id} className="inline-flex items-center gap-1.5 rounded-full bg-slate-50 px-2.5 py-1 text-[11px] text-slate-600 ring-1 ring-slate-200">
                      <FiClock className="h-3 w-3 flex-shrink-0 text-amber-500" /> {t.task}
                      <span className="text-slate-400">· due {fmtDate(t.dueDate)}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="px-4 py-10 text-center">
            <FiRefreshCw className={`mx-auto mb-2 h-7 w-7 animate-spin text-slate-300 ${empLoading ? '' : 'hidden'}`} />
            <p className="text-sm text-slate-400">Could not load the training status for this employee.</p>
          </div>
        )}
      </Panel>

      {/* ── assign dialog ── */}
      {assignOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true" onClick={() => { if (!assignBusy) setAssignOpen(false); }}>
          <div className="w-full max-w-md rounded-xl bg-white p-5 shadow-2xl" onClick={e => e.stopPropagation()}>
            <div className="mb-1 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Assign training</h3>
              <button onClick={() => setAssignOpen(false)} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600" aria-label="Close">
                <FiX className="h-4 w-4" />
              </button>
            </div>
            <p className="mb-4 text-xs text-slate-500">
              {selectedEmpName ? `Assigning to ${selectedEmpName}` : `Employee: ${employeeId}`} — creates the enrollment and a linked onboarding task.
            </p>
            <label className="mb-1 block text-xs font-semibold text-slate-600">Training</label>
            <select
              value={assignTrainingId}
              onChange={e => setAssignTrainingId(e.target.value)}
              className="mb-1 h-11 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm focus:border-emerald-400 focus:outline-none"
            >
              <option value="">Select a training…</option>
              {assignOptions.map(t => (
                <option key={t.id} value={t.id}>{t.title} ({prettify(t.category)})</option>
              ))}
            </select>
            <p className="mb-3 text-[11px] text-slate-400">Already-assigned trainings are excluded.</p>
            <label className="mb-1 block text-xs font-semibold text-slate-600">Due date (optional)</label>
            <input
              type="date"
              value={assignDue}
              onChange={e => setAssignDue(e.target.value)}
              className="h-11 w-full rounded-lg border border-slate-200 px-3 text-sm focus:border-emerald-400 focus:outline-none"
            />
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setAssignOpen(false)} className="inline-flex h-11 items-center rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-600 hover:bg-slate-50">
                Cancel
              </button>
              <button
                onClick={() => void saveAssign()}
                disabled={assignBusy || !assignTrainingId}
                className="inline-flex h-11 items-center gap-2 rounded-lg bg-emerald-600 px-5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {assignBusy ? <FiLoader className="h-4 w-4 animate-spin" /> : <FiPlus className="h-4 w-4" />} Assign
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── schedule dialog ── */}
      {sched && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true" onClick={() => { if (!schedBusy) setSched(null); }}>
          <div className="w-full max-w-lg rounded-xl bg-white p-5 shadow-2xl" onClick={e => e.stopPropagation()}>
            <div className="mb-1 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Schedule session</h3>
              <button onClick={() => setSched(null)} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600" aria-label="Close">
                <FiX className="h-4 w-4" />
              </button>
            </div>
            <p className="mb-4 text-xs text-slate-500">Reschedules the underlying training session for the chosen enrollment.</p>

            {sched.enrollmentId ? (
              <div className="mb-4 rounded-lg bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800 ring-1 ring-emerald-200">
                Rescheduling session: {sched.title}
              </div>
            ) : (
              <div className="mb-4 space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">Employee</label>
                  <EmployeePicker
                    value={sched.employeeId || ''}
                    onPick={emp => {
                      const id = emp ? emp.id : '';
                      setSched(s => (s ? { ...s, employeeId: id, enrollmentId: undefined } : s));
                      if (id) void resolveSchedEnrollments(id); else setSchedChoices([]);
                    }}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">Enrollment session</label>
                  {schedChoicesLoading ? (
                    <p className="flex items-center gap-2 text-xs text-slate-400"><FiLoader className="h-3.5 w-3.5 animate-spin" /> Loading enrollments…</p>
                  ) : schedEnrollOptions.length === 0 ? (
                    <p className="text-xs text-slate-400">
                      {sched.trainingId
                        ? `No enrollment for "${sched.title || 'this training'}" yet — assign the training first, then schedule.`
                        : 'No enrollments yet — assign a training first, then schedule its session.'}
                    </p>
                  ) : (
                    <select
                      value={sched.enrollmentId || ''}
                      onChange={e => setSched(s => (s ? { ...s, enrollmentId: e.target.value || undefined } : s))}
                      className="h-11 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm focus:border-emerald-400 focus:outline-none"
                    >
                      <option value="">Select a session…</option>
                      {schedEnrollOptions.map(en => (
                        <option key={en.id} value={en.id}>
                          {en.training?.title || 'Training'} — {fmtDate(en.training?.startDate)}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">Start date *</label>
                <input
                  type="date"
                  value={schedForm.startDate}
                  onChange={e => setSchedForm(f => ({ ...f, startDate: e.target.value }))}
                  className="h-11 w-full rounded-lg border border-slate-200 px-3 text-sm focus:border-emerald-400 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">End date</label>
                <input
                  type="date"
                  value={schedForm.endDate}
                  onChange={e => setSchedForm(f => ({ ...f, endDate: e.target.value }))}
                  className="h-11 w-full rounded-lg border border-slate-200 px-3 text-sm focus:border-emerald-400 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">Mode</label>
                <select
                  value={schedForm.mode}
                  onChange={e => setSchedForm(f => ({ ...f, mode: e.target.value }))}
                  className="h-11 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm focus:border-emerald-400 focus:outline-none"
                >
                  <option value="online">Online</option>
                  <option value="offline">Offline</option>
                  <option value="hybrid">Hybrid</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">Location</label>
                <input
                  value={schedForm.location}
                  onChange={e => setSchedForm(f => ({ ...f, location: e.target.value }))}
                  placeholder="Room / link"
                  className="h-11 w-full rounded-lg border border-slate-200 px-3 text-sm focus:border-emerald-400 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-semibold text-slate-600">Trainer</label>
                <input
                  value={schedForm.trainer}
                  onChange={e => setSchedForm(f => ({ ...f, trainer: e.target.value }))}
                  placeholder="Trainer name"
                  className="h-11 w-full rounded-lg border border-slate-200 px-3 text-sm focus:border-emerald-400 focus:outline-none"
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setSched(null)} className="inline-flex h-11 items-center rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-600 hover:bg-slate-50">
                Cancel
              </button>
              <button
                onClick={() => void saveSchedule()}
                disabled={schedBusy || !sched.enrollmentId}
                className="inline-flex h-11 items-center gap-2 rounded-lg bg-emerald-600 px-5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {schedBusy ? <FiLoader className="h-4 w-4 animate-spin" /> : <FiCalendar className="h-4 w-4" />} Save schedule
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── complete dialog ── */}
      {completeCtx && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true" onClick={() => { if (!completeBusy) setCompleteCtx(null); }}>
          <div className="w-full max-w-md rounded-xl bg-white p-5 shadow-2xl" onClick={e => e.stopPropagation()}>
            <div className="mb-1 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Complete training</h3>
              <button onClick={() => setCompleteCtx(null)} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600" aria-label="Close">
                <FiX className="h-4 w-4" />
              </button>
            </div>
            <p className="mb-4 text-xs text-slate-500">
              Marks <span className="font-semibold text-slate-700">{completeCtx.training?.title || 'this training'}</span> completed for the employee and completes the linked onboarding task.
            </p>
            <label className="mb-1 block text-xs font-semibold text-slate-600">Score (0–100, optional)</label>
            <input
              type="number"
              min={0}
              max={100}
              value={score}
              onChange={e => setScore(e.target.value)}
              placeholder="e.g. 85"
              className="h-11 w-full rounded-lg border border-slate-200 px-3 text-sm focus:border-emerald-400 focus:outline-none"
            />
            <label className="mb-1 mt-3 block text-xs font-semibold text-slate-600">Feedback (optional)</label>
            <textarea
              rows={3}
              value={feedback}
              onChange={e => setFeedback(e.target.value)}
              placeholder="Assessment notes, attendance, remarks…"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-400 focus:outline-none"
            />
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setCompleteCtx(null)} className="inline-flex h-11 items-center rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-600 hover:bg-slate-50">
                Cancel
              </button>
              <button
                onClick={() => void saveComplete()}
                disabled={completeBusy}
                className="inline-flex h-11 items-center gap-2 rounded-lg bg-emerald-600 px-5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {completeBusy ? <FiLoader className="h-4 w-4 animate-spin" /> : <FiCheckCircle className="h-4 w-4" />} Mark completed
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function OnboardingTrainingPage() {
  return (
    <Suspense fallback={
      <div className="flex min-h-[40vh] items-center justify-center gap-2 text-sm text-slate-400">
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-slate-300 border-t-emerald-500" /> Loading training…
      </div>
    }>
      <TrainingInner />
    </Suspense>
  );
}
