'use client';

/**
 * Shared UI kit for the simplified Preboarding module.
 *
 * One visual language across all 7 tabs (INDIGO theme — per HR's request):
 * a 4-step tracker (Send Invitation → Review Documents → Initiate BGV →
 * Create Employee), consistent status pills, and a page shell.
 */
import Link from 'next/link';
import { FiMail, FiFileText, FiShield, FiUserPlus, FiCheck, FiRefreshCw } from 'react-icons/fi';

export const PB_STEPS = [
  { key: 'invitation', label: 'Send Invitation', icon: FiMail, href: '/preboarding/invitation' },
  { key: 'documents', label: 'Review Documents', icon: FiFileText, href: '/preboarding/documents' },
  { key: 'bgv', label: 'Initiate BGV', icon: FiShield, href: '/preboarding/bgv' },
  { key: 'employee', label: 'Create Employee', icon: FiUserPlus, href: '/preboarding/employee' },
];

export type PbRow = {
  key: string;
  source: 'preboarding' | 'offer';
  id: string;
  preboardingId: string | null;
  offerId: string | null;
  candidateName: string;
  candidateEmail: string;
  candidatePhone?: string | null;
  jobTitle: string | null;
  department: string | null;
  departmentId: string | null;
  suggestedDepartmentId: string | null;
  designation: string | null;
  reportingManager: string | null;
  company: string | null;
  branch: string | null;
  joiningDate: string | null;
  offerDate: string | null;
  respondedAt: string | null;
  ctc: number | null;
  currency: string | null;
  employmentType: string | null;
  workLocation: string | null;
  invitationSent: boolean;
  invitedAt: string | null;
  docsTotal: number;
  docsUploaded: number;
  docsApproved: number;
  docsSubmitted: number;
  docsRejected: number;
  docsResubmission: number;
  docOverall: 'none' | 'awaiting_upload' | 'in_review' | 'rejected' | 'resubmission' | 'approved';
  profileSubmitted: boolean;
  portalSubmittedAt: string | null;
  correctionNote: string | null;
  bgvStatus: string | null;
  bgvLabel: string;
  bgvCaseNumber: string | null;
  bgvVendorName: string | null;
  bgvInitiatedAt: string | null;
  bgvUpdatedAt: string | null;
  bgvChecksTotal: number | null;
  bgvChecksDone: number | null;
  bgvInitiated: boolean;
  bgvPassed: boolean;
  bgvFailed: boolean;
  employeeId: string | null;
  employeeCode: string | null;
  loginEmail: string | null;
  hired: boolean;
  hiredAt: string | null;
  fullAccess: boolean | null;
  accessLabel: 'Full Access' | 'Not Full Access' | null;
  stage: string;
  stageLabel: string;
  cancelled: boolean;
  didNotJoin: boolean;
  joiningConfirmed: boolean;
  createdAt: string | null;
};

export type UnifiedResponse = {
  rows: PbRow[];
  counts: Record<string, number>;
  needsAction: Array<{ id: string; preboardingId: string | null; candidateName: string; candidateEmail: string; tab: string; action: string; detail: string }>;
  meta: {
    departments: Array<{ id: string; name: string }>;
    vendors: Array<{ id: string; name: string }>;
    documentChecklist: Array<{ label: string; requirement: string }>;
    bgvTiming: 'parallel' | 'strict';
    joiningDateRequired: boolean;
    ctcRequired: boolean;
    fullAccessRequiresBgv: boolean;
    standardChecks: Array<{ type: string; label: string }>;
  };
  total: number;
};

export function getAuthHeaders(): HeadersInit {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

export function fmtDate(v: string | null | undefined, withTime = false): string {
  if (!v) return '—';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
    + (withTime ? ', ' + d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '');
}

/** Current pipeline step key of a row (mirrors the API stepOf). */
export function stepOfRow(r: PbRow): 'to_invite' | 'awaiting_candidate' | 'pending_review' | 'bgv_to_initiate' | 'employee_to_create' | 'hired' | 'cancelled' | 'did_not_join' {
  if (r.cancelled) return 'cancelled';
  if (r.didNotJoin) return 'did_not_join';
  if (r.hired) return 'hired';
  if (r.source === 'offer') return r.invitationSent ? 'awaiting_candidate' : 'to_invite';
  if (!(r.docsTotal > 0 && r.docsApproved === r.docsTotal)) {
    if (!r.profileSubmitted && r.docsUploaded === 0) return 'awaiting_candidate';
    return 'pending_review';
  }
  if (r.bgvPassed || r.bgvInitiated) return 'employee_to_create';
  return 'bgv_to_initiate';
}

const PILL_STYLES: Record<string, string> = {
  // invitation
  sent: 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200',
  'not_sent': 'bg-amber-50 text-amber-700 ring-1 ring-amber-200',
  // documents
  approved: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200',
  in_review: 'bg-violet-50 text-violet-700 ring-1 ring-violet-200',
  rejected: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200',
  resubmission: 'bg-orange-50 text-orange-700 ring-1 ring-orange-200',
  awaiting_upload: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200',
  none: 'bg-slate-100 text-slate-500 ring-1 ring-slate-200',
  // bgv
  bgv_passed: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200',
  bgv_failed: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200',
  bgv_in_process: 'bg-blue-50 text-blue-700 ring-1 ring-blue-200',
  bgv_not_initiated: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200',
  // employee / access
  hired: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200',
  full_access: 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200',
  not_full_access: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200',
  not_created: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200',
  // pipeline steps
  to_invite: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200',
  awaiting_candidate: 'bg-blue-50 text-blue-700 ring-1 ring-blue-200',
  pending_review: 'bg-violet-50 text-violet-700 ring-1 ring-violet-200',
  bgv_to_initiate: 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200',
  employee_to_create: 'bg-teal-50 text-teal-700 ring-1 ring-teal-200',
  cancelled: 'bg-slate-100 text-slate-500 ring-1 ring-slate-200',
  did_not_join: 'bg-rose-50 text-rose-600 ring-1 ring-rose-200',
};

export function Pill({ tone, children }: { tone: keyof typeof PILL_STYLES | string; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${PILL_STYLES[tone] || PILL_STYLES.none}`}>
      {children}
    </span>
  );
}

export function DocOverallPill({ r }: { r: PbRow }) {
  const map: Record<string, [string, string]> = {
    approved: ['approved', 'All Approved'],
    in_review: ['in_review', 'In Review'],
    rejected: ['rejected', 'Rejected'],
    resubmission: ['resubmission', 'Re-upload Requested'],
    awaiting_upload: ['awaiting_upload', 'Awaiting Upload'],
    none: ['none', 'No Documents'],
  };
  const [tone, label] = map[r.docOverall] || ['none', '—'];
  return <Pill tone={tone}>{label}</Pill>;
}

export function BgvPill({ r }: { r: PbRow }) {
  if (r.bgvPassed) return <Pill tone="bgv_passed">BGV Passed</Pill>;
  if (r.bgvFailed) return <Pill tone="bgv_failed">BGV Failed</Pill>;
  if (r.bgvInitiated) return <Pill tone="bgv_in_process">BGV In Process</Pill>;
  return <Pill tone="bgv_not_initiated">BGV Not Initiated</Pill>;
}

export function AccessPill({ r }: { r: PbRow }) {
  if (!r.hired) return <Pill tone="not_created">Not Created</Pill>;
  return r.fullAccess
    ? <Pill tone="full_access">Full Access</Pill>
    : <Pill tone="not_full_access">Not Full Access</Pill>;
}

export function StepPill({ r }: { r: PbRow }) {
  const s = stepOfRow(r);
  const map: Record<string, [string, string]> = {
    to_invite: ['to_invite', 'To Invite'],
    awaiting_candidate: ['awaiting_candidate', 'Awaiting Candidate'],
    pending_review: ['pending_review', 'Pending Review'],
    bgv_to_initiate: ['bgv_to_initiate', 'BGV To Initiate'],
    employee_to_create: ['employee_to_create', 'Employee To Create'],
    hired: ['hired', 'Hired'],
    cancelled: ['cancelled', 'Cancelled'],
    did_not_join: ['did_not_join', 'Did Not Join'],
  };
  const [tone, label] = map[s] || ['none', s];
  return <Pill tone={tone}>{label}</Pill>;
}

/** The 4-step tracker — current step highlighted in indigo. */
export function StepTracker({ current, done = [] }: { current?: string; done?: string[] }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {PB_STEPS.map((s, i) => {
        const isDone = done.includes(s.key) || (done.length === 0 && PB_STEPS.findIndex(x => x.key === current) > i);
        const isCurrent = current === s.key;
        return (
          <Link
            key={s.key}
            href={s.href}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition
              ${isCurrent ? 'bg-indigo-600 text-white shadow-sm'
                : isDone ? 'bg-indigo-100 text-indigo-700 hover:bg-indigo-200'
                  : 'bg-white text-slate-500 ring-1 ring-slate-200 hover:bg-slate-50'}`}
          >
            {isDone && !isCurrent ? <FiCheck className="w-3 h-3" /> : <s.icon className="w-3 h-3" />}
            <span className="hidden sm:inline">Step {i + 1} · </span>{s.label}
          </Link>
        );
      })}
    </div>
  );
}

/** Page shell: indigo header + step tracker + optional refresh. */
export function PbShell({
  title, subtitle, current, done = [], onRefresh, refreshing = false, actions,
}: {
  title: string;
  subtitle: string;
  current?: string;
  done?: string[];
  onRefresh?: () => void;
  refreshing?: boolean;
  actions?: React.ReactNode;
}) {
  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-gradient-to-r from-indigo-600 via-indigo-600 to-indigo-500 px-5 py-4 text-white shadow">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold tracking-tight">{title}</h1>
            <p className="mt-0.5 text-sm text-indigo-100">{subtitle}</p>
          </div>
          <div className="flex items-center gap-2">
            {actions}
            {onRefresh && (
              <button
                onClick={onRefresh}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-3 py-2 text-xs font-semibold text-white hover:bg-white/25"
              >
                <FiRefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} /> Refresh
              </button>
            )}
          </div>
        </div>
      </div>
      <StepTracker current={current} done={done} />
    </div>
  );
}

export function Avatar({ name }: { name: string }) {
  const initials = String(name || '?').trim().split(/\s+/).slice(0, 2).map(p => p[0]?.toUpperCase() || '').join('');
  return (
    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-700">
      {initials || '?'}
    </div>
  );
}
