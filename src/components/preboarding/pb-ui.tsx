'use client';

/**
 * Shared UI kit for the simplified Preboarding module.
 *
 * Design language (per HR's approved reference):
 *   • Font: Inter (the app's global font — no override).
 *   • Page title 28px bold · card headings 17px semibold · body 14px ·
 *     micro-labels 11px uppercase semibold · pills 11px.
 *   • Neutral light-gray page, white cards with slate-200 borders,
 *     12px radius, hairline shadows.
 *   • Indigo accent (approved theme) for primary actions & active states.
 *
 * One visual language across all 7 tabs: a 4-step tracker
 * (Send Invitation → Review Documents → Initiate BGV → Create Employee),
 * consistent status pills, and a clean page shell.
 */
import Link from 'next/link';
import { FiMail, FiFileText, FiShield, FiUserPlus, FiCheck, FiRefreshCw, FiSearch } from 'react-icons/fi';
import type { ReactNode, ComponentType } from 'react';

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

// ─────────────────────────────────────────────────────────────
// Status pills — 11px semibold, tinted background + dark text
// ─────────────────────────────────────────────────────────────

const PILL_STYLES: Record<string, string> = {
  // invitation
  sent: 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-100',
  'not_sent': 'bg-amber-50 text-amber-700 ring-1 ring-amber-100',
  // documents
  approved: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-100',
  in_review: 'bg-violet-50 text-violet-700 ring-1 ring-violet-100',
  rejected: 'bg-rose-50 text-rose-700 ring-1 ring-rose-100',
  resubmission: 'bg-orange-50 text-orange-700 ring-1 ring-orange-100',
  awaiting_upload: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200',
  none: 'bg-slate-100 text-slate-500 ring-1 ring-slate-200',
  // bgv
  bgv_passed: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-100',
  bgv_failed: 'bg-rose-50 text-rose-700 ring-1 ring-rose-100',
  bgv_in_process: 'bg-sky-50 text-sky-700 ring-1 ring-sky-100',
  bgv_not_initiated: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200',
  // employee / access
  hired: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-100',
  full_access: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-100',
  not_full_access: 'bg-amber-50 text-amber-700 ring-1 ring-amber-100',
  not_created: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200',
  // pipeline steps
  to_invite: 'bg-amber-50 text-amber-700 ring-1 ring-amber-100',
  awaiting_candidate: 'bg-sky-50 text-sky-700 ring-1 ring-sky-100',
  pending_review: 'bg-violet-50 text-violet-700 ring-1 ring-violet-100',
  bgv_to_initiate: 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-100',
  employee_to_create: 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-100',
  cancelled: 'bg-slate-100 text-slate-500 ring-1 ring-slate-200',
  did_not_join: 'bg-rose-50 text-rose-600 ring-1 ring-rose-100',
};

export function Pill({ tone, children }: { tone: keyof typeof PILL_STYLES | string; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-semibold ${PILL_STYLES[tone] || PILL_STYLES.none}`}>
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

// ─────────────────────────────────────────────────────────────
// Primitives — buttons, chips, cards, avatar, inputs
// ─────────────────────────────────────────────────────────────

type BtnVariant = 'primary' | 'secondary' | 'success' | 'danger' | 'danger-solid' | 'ghost';
const BTN_VARIANTS: Record<BtnVariant, string> = {
  primary: 'bg-indigo-600 text-white hover:bg-indigo-700 shadow-sm shadow-indigo-600/20',
  secondary: 'bg-white text-slate-700 border border-slate-200 hover:border-indigo-300 hover:text-indigo-700',
  success: 'bg-emerald-600 text-white hover:bg-emerald-700 shadow-sm shadow-emerald-600/20',
  danger: 'bg-white text-rose-600 border border-rose-200 hover:bg-rose-50',
  'danger-solid': 'bg-rose-600 text-white hover:bg-rose-700 shadow-sm shadow-rose-600/20',
  ghost: 'text-slate-500 hover:bg-slate-100 hover:text-slate-700',
};

/** Module button — 8px radius, 13px semibold (per reference). */
export function Btn({ variant = 'primary', size = 'md', children, onClick, disabled, type = 'button', title, className = '' }: {
  variant?: BtnVariant; size?: 'sm' | 'md'; children: ReactNode; onClick?: () => void;
  disabled?: boolean; type?: 'button' | 'submit'; title?: string; className?: string;
}) {
  const sizes = size === 'sm' ? 'px-2.5 py-1.5 text-xs gap-1' : 'px-3.5 py-2 text-[13px] gap-1.5';
  return (
    <button type={type} onClick={onClick} disabled={disabled} title={title}
      className={`inline-flex items-center justify-center rounded-lg font-semibold transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/30 disabled:cursor-not-allowed disabled:opacity-55 ${sizes} ${BTN_VARIANTS[variant]} ${className}`}>
      {children}
    </button>
  );
}

/** Filter chip with count — active = indigo filled (approved pattern). */
export function Chip({ active, onClick, children, count }: { active: boolean; onClick: () => void; children: ReactNode; count?: number }) {
  return (
    <button type="button" onClick={onClick}
      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-all
        ${active ? 'bg-indigo-600 text-white shadow-sm shadow-indigo-600/25' : 'border border-slate-200 bg-white text-slate-600 hover:border-indigo-300 hover:text-indigo-700'}`}>
      {children}
      {typeof count === 'number' && (
        <span className={`rounded-full px-1.5 text-[10px] font-bold ${active ? 'bg-white/25 text-white' : 'bg-slate-100 text-slate-500'}`}>{count}</span>
      )}
    </button>
  );
}

/** White content card — 12px radius, hairline border + shadow (per reference). */
export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-xl border border-slate-200 bg-white shadow-[0_1px_2px_rgba(16,24,40,0.05)] ${className}`}>
      {children}
    </div>
  );
}

/** Card header — 17px semibold heading + muted subtitle + right slot. */
export function CardHead({ title, sub, right }: { title: string; sub?: string; right?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-5 py-4">
      <div className="min-w-0">
        <h3 className="text-[17px] font-semibold tracking-tight text-slate-900">{title}</h3>
        {sub && <p className="mt-0.5 text-xs text-slate-500">{sub}</p>}
      </div>
      {right && <div className="ml-auto">{right}</div>}
    </div>
  );
}

export function Avatar({ name }: { name: string }) {
  const initials = String(name || '?').trim().split(/\s+/).slice(0, 2).map(p => p[0]?.toUpperCase() || '').join('');
  return (
    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-indigo-50 text-[11px] font-bold text-indigo-700 ring-1 ring-indigo-100">
      {initials || '?'}
    </div>
  );
}

/** Search input — 14px, slate border, indigo focus (per reference search bar). */
export function SearchBox({ value, onChange, placeholder, className = '' }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string }) {
  return (
    <div className={`relative ${className}`}>
      <FiSearch className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
      <input value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder || 'Search…'}
        className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-700 placeholder:text-slate-400 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/15" />
    </div>
  );
}

/** KPI stat card — 11px uppercase label, 26px value, tinted icon chip (per reference). */
export function KpiCard({ label, value, sub, icon: Icon, tone, onClick }: {
  label: string; value: ReactNode; sub?: string; icon: ComponentType<{ className?: string }>;
  tone: string; onClick?: () => void;
}) {
  return (
    <button type="button" onClick={onClick}
      className={`rounded-xl border border-slate-200 bg-white p-4 text-left shadow-[0_1px_2px_rgba(16,24,40,0.05)] transition-all ${onClick ? 'hover:-translate-y-0.5 hover:shadow-md' : 'cursor-default'}`}>
      <div className="flex items-start justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</span>
        <span className={`flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-lg ${tone}`}>
          <Icon className="h-4 w-4" />
        </span>
      </div>
      <div className="mt-2 text-[26px] font-bold leading-none tracking-tight text-slate-900">{value}</div>
      {sub && <div className="mt-1.5 text-xs text-slate-500">{sub}</div>}
    </button>
  );
}

/** Horizontal funnel bar row (dashboard pipeline). */
export function FunnelBar({ label, count, total, href, color }: { label: string; count: number; total: number; href: string; color: string }) {
  const pct = total > 0 ? Math.max((count / total) * 100, count > 0 ? 8 : 2) : 2;
  return (
    <Link href={href} className="group flex items-center gap-3" title={`${label}: ${count}`}>
      <span className="w-32 shrink-0 text-right text-xs font-medium text-slate-500 group-hover:text-slate-800">{label}</span>
      <div className="h-7 flex-1 overflow-hidden rounded-lg bg-slate-100">
        <div className={`flex h-full items-center justify-end rounded-lg px-2.5 transition-all duration-500 ${color}`} style={{ width: `${pct}%` }}>
          <span className="text-[11px] font-bold text-white">{count}</span>
        </div>
      </div>
    </Link>
  );
}

/** Empty state block — colorful 3D illustration + message (per HR's request). */
export function EmptyState({ icon: Icon, title, text, image = '/preboarding/empty.png' }: { icon?: ComponentType<{ className?: string }>; title: string; text?: string; image?: string | null }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2.5 px-6 py-10 text-center">
      {image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={image} alt="" draggable={false} className="h-28 w-28 select-none object-contain" />
      ) : Icon ? (
        <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-50 text-indigo-500">
          <Icon className="h-5 w-5" />
        </span>
      ) : null}
      <div className="text-sm font-semibold text-slate-700">{title}</div>
      {text && <p className="max-w-xs text-xs leading-relaxed text-slate-400">{text}</p>}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// Shell + step tracker
// ─────────────────────────────────────────────────────────────

/** The 4-step tracker — current step filled indigo, completed steps checked. */
export function StepTracker({ current, done = [] }: { current?: string; done?: string[] }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {PB_STEPS.map((s, i) => {
        const isDone = done.includes(s.key) || (done.length === 0 && PB_STEPS.findIndex(x => x.key === current) > i);
        const isCurrent = current === s.key;
        return (
          <Link
            key={s.key}
            href={s.href}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-all
              ${isCurrent ? 'bg-indigo-600 text-white shadow-sm shadow-indigo-600/25'
                : isDone ? 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
                  : 'border border-slate-200 bg-white text-slate-500 hover:border-indigo-300 hover:text-indigo-700'}`}
          >
            {isDone && !isCurrent ? <FiCheck className="h-3.5 w-3.5" /> : <s.icon className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline"><span className="opacity-60">Step {i + 1} ·</span> {s.label}</span>
            <span className="sm:hidden">{i + 1}</span>
          </Link>
        );
      })}
    </div>
  );
}

/** Page shell — reference header: 28px title, 14px subtitle, step tracker,
 *  plus a colorful 3D process illustration on the right (per HR's request). */
export function PbShell({
  title, subtitle, current, done = [], onRefresh, refreshing = false, actions, image,
}: {
  title: string;
  subtitle: string;
  current?: string;
  done?: string[];
  onRefresh?: () => void;
  refreshing?: boolean;
  actions?: React.ReactNode;
  image?: string;
}) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[28px] font-bold leading-tight tracking-tight text-slate-900">{title}</h1>
          <p className="mt-1 text-sm text-slate-500">{subtitle}</p>
        </div>
        <div className="flex items-center gap-3">
          {image && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={image} alt="" draggable={false} className="hidden h-24 w-24 shrink-0 select-none object-contain md:block" />
          )}
          <div className="flex items-center gap-2 pt-1.5">
            {actions}
            {onRefresh && (
              <button
                onClick={onRefresh}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 transition hover:border-indigo-300 hover:text-indigo-700"
              >
                <FiRefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} /> Refresh
              </button>
            )}
          </div>
        </div>
      </div>
      <StepTracker current={current} done={done} />
    </div>
  );
}

// Shared table helpers — 11px uppercase headers, 14px body (per reference)
export function PbTable({ children, minWidth }: { children: ReactNode; minWidth?: number }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-sm" style={minWidth ? { minWidth } : undefined}>
        {children}
      </table>
    </div>
  );
}

export function PbTh({ children, right }: { children?: ReactNode; right?: boolean }) {
  return (
    <th className={`whitespace-nowrap border-b border-slate-100 bg-slate-50/70 px-4 py-3 text-[11px] font-semibold uppercase tracking-wide text-slate-400 ${right ? 'text-right' : ''}`}>
      {children}
    </th>
  );
}

export function PbTd({ children, right }: { children?: ReactNode; right?: boolean }) {
  return (
    <td className={`border-b border-slate-50 px-4 py-3 text-sm text-slate-600 ${right ? 'text-right' : ''}`}>
      {children}
    </td>
  );
}
