// ─────────────────────────────────────────────────────────────────────────────
// Shared types + design constants for the Recruitment / Requisition module.
// Design tokens are mirrored 1:1 from the implemented app: green-600 accent
// (#16a34a family), slate borders, 11px compact type, system font stack.
// Every screen uses these same constants so typography/spacing never drifts.
// ─────────────────────────────────────────────────────────────────────────────

import type { OfferRecord } from "./offers";
import type { OfferTemplate } from "./offer-templates";

export interface ApprovalStep {
  key: string;
  label: string; // shown in the timeline / path pills
  approver: string; // role that acts on this step
}

/** Fixed approval path shown on the form + detail screens: HR → Finance → Job Posting */
export const APPROVAL_CHAIN: ApprovalStep[] = [
  { key: "hr", label: "HR Review", approver: "HR Team" },
  { key: "finance", label: "Finance", approver: "Finance Team" },
];

/** The signed-in demo user; approverRoles decide what lands in "My Approval". */
export const CURRENT_USER = {
  name: "Priya Sharma",
  role: "HR Lead",
  initials: "PS",
  approverRoles: ["HR Team", "Finance Team"],
};

export interface HistoryEntry {
  action: string; // created | submitted | approved | rejected | job_posting_created
  actor: string;
  note?: string;
  at: string; // ISO timestamp
}

export interface InterviewRound {
  name: string;
  type: string; // technical | hr | ai | client
}

export interface RequisitionRecord {
  id: string;
  reqNumber: string;
  title: string;
  department: string;
  company: string;
  positionType: string;
  vacancies: number;
  employmentType: string;
  priority: string;
  budget: string | null;
  grade: string | null;
  location: string | null;
  shiftTimings: string | null;
  skills: string[];
  experience: string | null;
  qualification: string | null;
  closingDate: string | null;
  status: RequisitionStatus;
  currentStep: number;
  rounds: InterviewRound[];
  history: HistoryEntry[];
  createdAt: string;
  updatedAt: string;
}

export type RequisitionStatus = "draft" | "pending" | "approved" | "rejected";

export interface PostingRecord {
  id: string;
  requisitionId: string | null;
  reqNumber: string | null;
  title: string;
  department: string;
  company: string;
  openings: number;
  employmentType: string;
  location: string | null;
  grade: string | null;
  status: "open" | "paused" | "closed";
  createdAt: string;
}

export interface CandidateRecord {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  title: string | null;
  experience: string | null;
  skills: string[];
  source: string;
  status: string; // applied | screening | shortlisted | interview | offered | hired | rejected
  inTalentPool: boolean;
  resumeName: string | null; // file name when the candidate uploaded a resume
  createdAt: string;
}

/** Candidate pipeline statuses — plain words an HR user understands. */
export const CANDIDATE_STATUSES = [
  "applied",
  "screening",
  "shortlisted",
  "interview",
  "offered",
  "hired",
  "rejected",
] as const;
export type CandidateStatus = (typeof CANDIDATE_STATUSES)[number];

/** Pipeline order shown as a stepper on the candidate profile. */
export const PIPELINE_STAGES = ["applied", "screening", "shortlisted", "interview", "offered", "hired"] as const;

/** One-click status buttons: each stage knows the single next action.
 *  The card/profile show one clear button instead of a dropdown. */
export const STAGE_FLOW: Record<CandidateStatus, { next: CandidateStatus | null; action: string }> = {
  applied: { next: "screening", action: "Move to Screening" },
  screening: { next: "shortlisted", action: "Shortlist" },
  shortlisted: { next: "interview", action: "Move to Interview" },
  interview: { next: "offered", action: "Make Offer" },
  offered: { next: "hired", action: "Mark Hired" },
  hired: { next: null, action: "" },
  rejected: { next: null, action: "" },
};

export function candidateStatusLabel(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function candidateStatusBadgeClass(s: string): string {
  switch (s) {
    case "applied":
      return "bg-teal-100 text-teal-700";
    case "screening":
      return "bg-amber-100 text-amber-700";
    case "shortlisted":
      return "bg-violet-100 text-violet-700";
    case "interview":
      return "bg-orange-100 text-orange-700";
    case "offered":
      return "bg-pink-100 text-pink-700";
    case "hired":
      return "bg-green-100 text-green-700";
    case "rejected":
      return "bg-red-100 text-red-700";
    default:
      return "bg-slate-100 text-slate-600";
  }
}

export interface ApplicationRecord {
  id: string;
  candidateId: string;
  postingId: string | null;
  requisitionId: string | null;
  stage: string;
  rating: number | null;
  appliedAt: string;
}

/** Signed-in Candidate Portal account (never exposes passwordHash). */
export interface PortalSession {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  title: string | null;
  emailVerified: boolean;
}

/** Response payload when a verification email is "delivered" (sandbox: code shown in Demo Inbox). */
export interface PortalDeliveryDTO {
  devCode: string;
  expiresAt: string;
  cooldownSec: number;
  reused: boolean;
}

export interface InterviewRecord {
  id: string;
  candidateId: string;
  applicationId: string | null;
  requisitionNumber: string | null;
  roundName: string;
  roundType: string;
  scheduledAt: string;
  mode: string;
  interviewers: string[];
  status: "scheduled" | "completed" | "cancelled";
}

export interface BootstrapData {
  requisitions: RequisitionRecord[];
  postings: PostingRecord[];
  candidates: CandidateRecord[];
  applications: ApplicationRecord[];
  interviews: InterviewRecord[];
  offers: OfferRecord[];
  templates: OfferTemplate[];
}

// ───────────────────────── Company-module option lists ─────────────────────────
// (In the full product these come from Company → Salary Structures / Branches /
//  Shifts; they are seeded here with live TechCorp Global data.)

export const DEPARTMENTS = [
  "Finance — TechCorp Global",
  "HR — TechCorp Global",
  "IT — TechCorp Global",
  "Operations — ManufactPro Industries",
  "IT — HealthFirst Solutions",
];

export const DESIGNATIONS: Record<string, string[]> = {
  "Finance — TechCorp Global": ["Finance Manager", "Payroll Analyst", "Accounts Executive"],
  "HR — TechCorp Global": ["Recruiter", "HR Generalist", "HR Business Partner"],
  "IT — TechCorp Global": ["Data Engineer 2", "Backend Engineer", "QA Engineer"],
  "Operations — ManufactPro Industries": ["Plant Supervisor", "Production Lead"],
  "IT — HealthFirst Solutions": ["Support Engineer", "IT Administrator"],
};

export const GRADES = [
  "Grade A — TechCorp Global",
  "Grade B — TechCorp Global",
  "Grade C — TechCorp Global",
  "Grade B — ManufactPro Industries",
  "Grade C — HealthFirst Solutions",
];

export const LOCATIONS = [
  "Bangalore-Head Office — Bangalore",
  "Hyderabad-Head Office — Hyderabad",
  "Mumbai-Head Office — Mumbai",
  "London Office — London",
];

export const SHIFTS = [
  "Morning Shift · 09:00–18:00",
  "General Shift · 09:30–18:30",
  "Evening Shift · 14:00–23:00",
  "Night Shift · 22:00–06:00",
];

export const ROUND_TYPES = ["technical", "hr", "ai", "client"] as const;
export const PRIORITIES = ["low", "medium", "high", "critical"] as const;
export const POSITION_TYPES = ["new", "replacement"] as const;
export const EMPLOYMENT_TYPES = ["full-time", "part-time", "contract", "internship"] as const;

// ───────────────────────────── Badge / status helpers ─────────────────────────────
// Compact pill badges used identically on every screen (10px bold, rounded-md).

export function statusLabel(r: { status: string; currentStep: number }): string {
  if (r.status === "pending") {
    return r.currentStep === 0 ? "Pending Approval" : `In ${APPROVAL_CHAIN[r.currentStep]?.label ?? "Review"} Review`;
  }
  if (r.status === "approved") return "Approved";
  if (r.status === "rejected") return "Rejected";
  return "Draft";
}

export function statusBadgeClass(status: string): string {
  switch (status) {
    case "approved":
      return "bg-green-100 text-green-700";
    case "pending":
      return "bg-amber-100 text-amber-700";
    case "rejected":
      return "bg-red-100 text-red-700";
    default:
      return "bg-slate-100 text-slate-600";
  }
}

export function priorityBadgeClass(priority: string): string {
  switch (priority) {
    case "critical":
    case "high":
      return "bg-red-100 text-red-700";
    case "medium":
      return "bg-amber-100 text-amber-700";
    default:
      return "bg-green-100 text-green-700";
  }
}

export function stageBadgeClass(stage: string): string {
  switch (stage) {
    case "offer":
      return "bg-violet-100 text-violet-700";
    case "hired":
      return "bg-green-100 text-green-700";
    case "interview":
      return "bg-amber-100 text-amber-700";
    case "screening":
      return "bg-teal-100 text-teal-700";
    case "shortlisted":
      return "bg-violet-100 text-violet-700";
    case "rejected":
      return "bg-red-100 text-red-700";
    default:
      return "bg-slate-100 text-slate-600";
  }
}

export function roundTypeBadgeClass(type: string): string {
  switch (type) {
    case "technical":
      return "bg-teal-100 text-teal-700";
    case "hr":
      return "bg-green-100 text-green-700";
    case "ai":
      return "bg-violet-100 text-violet-700";
    case "client":
      return "bg-orange-100 text-orange-700";
    default:
      return "bg-slate-100 text-slate-600";
  }
}

export function isMyApprovalStep(r: { status: string; currentStep: number }): boolean {
  if (r.status !== "pending") return false;
  const step = APPROVAL_CHAIN[r.currentStep];
  if (!step) return false;
  return CURRENT_USER.approverRoles.includes(step.approver);
}

/** "Nov 26, 2026, 10:14 am" — compact, matches the Employee module date style. */
export function fmtDateTime(iso: string | Date | null | undefined): string {
  if (!iso) return "—";
  const d = typeof iso === "string" ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}

/** "Dec 31, 2026" */
export function fmtDate(iso: string | Date | null | undefined): string {
  if (!iso) return "—";
  const d = typeof iso === "string" ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}
