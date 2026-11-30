// ─────────────────────────────────────────────────────────────────────────────
// Offer Management — MOCK data module (no DB, fully client-side).
//
// Six simple statuses, ONE clear next action per status, a fixed 4-step
// lifecycle (Draft → Approval → Sent → Response) so the whole module reads at
// a glance. All rows/screens share the same compact design tokens as the rest
// of the HRMS.
// ─────────────────────────────────────────────────────────────────────────────

export type OfferStatus = "draft" | "in_approval" | "sent" | "accepted" | "declined" | "expired";

export const OFFER_STATUSES: OfferStatus[] = ["draft", "in_approval", "sent", "accepted", "declined", "expired"];

export interface OfferHistoryEntry {
  action: string;
  actor: string;
  at: string; // ISO
  note?: string;
}

export interface OfferRecord {
  id: string;
  candidate: string;
  email: string;
  position: string;
  department: string;
  salary: string; // display figure, e.g. "₹9.5 LPA"
  fixed: string; // "₹8.2 LPA"
  variable: string; // "₹1.3 LPA"
  benefits: string;
  joiningDate: string; // ISO
  expiryDate: string; // ISO
  location: string;
  reqNumber: string;
  status: OfferStatus;
  notes: string;
  history: OfferHistoryEntry[];
  updatedAt: string; // ISO
}

export function offerStatusLabel(s: OfferStatus): string {
  switch (s) {
    case "in_approval":
      return "In Approval";
    default:
      return s.charAt(0).toUpperCase() + s.slice(1);
  }
}

export function offerStatusBadgeClass(s: OfferStatus): string {
  switch (s) {
    case "draft":
      return "bg-slate-100 text-slate-600";
    case "in_approval":
      return "bg-amber-100 text-amber-700";
    case "sent":
      return "bg-teal-100 text-teal-700";
    case "accepted":
      return "bg-green-100 text-green-700";
    case "declined":
      return "bg-red-100 text-red-700";
    case "expired":
      return "bg-orange-100 text-orange-700";
  }
}

/** The single next action each status supports — one primary button, no guessing. */
export function offerNextAction(s: OfferStatus): { label: string; action: OfferAction; helper: string } | null {
  switch (s) {
    case "draft":
      return {
        label: "Send for approval",
        action: "send_approval",
        helper: "Routes the offer to HR Team, then Finance Team for sign-off.",
      };
    case "in_approval":
      return {
        label: "Approve & send to candidate",
        action: "approve_send",
        helper: "Approving instantly marks sign-off complete and emails the offer to the candidate.",
      };
    case "sent":
      return {
        label: "Mark accepted",
        action: "accept",
        helper: "Simulate the candidate's response — accepted or declined.",
      };
    case "expired":
      return {
        label: "Resend offer",
        action: "resend",
        helper: "Extends the expiry by 14 days and re-sends the same terms.",
      };
    default:
      return null; // accepted / declined are final
  }
}

export type OfferAction =
  | "send_approval"
  | "approve_send"
  | "reject"
  | "accept"
  | "decline"
  | "reopen"
  | "resend";

export function offerActionLabel(a: OfferAction): string {
  switch (a) {
    case "send_approval":
      return "Sent for approval";
    case "approve_send":
      return "Offer sent to candidate";
    case "reject":
      return "Offer rejected";
    case "accept":
      return "Offer accepted";
    case "decline":
      return "Offer declined";
    case "reopen":
      return "Reopened as draft";
    case "resend":
      return "Offer re-sent";
  }
}

/** Status → 4-stage stepper states (Draft → Approval → Sent → Response). */
export function offerStepper(s: OfferStatus): { label: string; state: "done" | "current" | "todo" }[] {
  const stages = ["Draft", "Approval", "Sent", "Response"];
  const isFinal = s === "accepted" || s === "declined" || s === "expired";
  const idx = s === "draft" ? 0 : s === "in_approval" ? 1 : s === "sent" ? 2 : 3;
  return stages.map((label, i) => ({
    label,
    state: i < idx || (i === idx && isFinal) ? ("done" as const) : i === idx ? ("current" as const) : ("todo" as const),
  }));
}

// ───────────────────────────── mock seed ─────────────────────────────

function plusDays(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString();
}

function daysAgo(days: number, hour = 10): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  d.setHours(hour, 30, 0, 0);
  return d.toISOString();
}

let mockId = 0;
function base(o: Partial<OfferRecord> & Pick<OfferRecord, "candidate" | "email" | "position" | "department" | "salary" | "fixed" | "variable" | "status">): OfferRecord {
  mockId += 1;
  return {
    id: `OFF-2026-${String(mockId).padStart(3, "0")}`,
    benefits: "Health insurance · 18 paid leaves",
    joiningDate: plusDays(30),
    expiryDate: plusDays(14),
    location: "Bangalore-Head Office — Bangalore",
    reqNumber: "REQ-2026-0113",
    notes: "",
    history: [],
    updatedAt: daysAgo(1),
    ...o,
  } as OfferRecord;
}

export const MOCK_OFFERS: OfferRecord[] = [
  base({
    candidate: "Diya Kapoor",
    email: "diya.kapoor@example.com",
    position: "Payroll Analyst",
    department: "Finance — TechCorp Global",
    salary: "₹9.5 LPA",
    fixed: "₹8.2 LPA",
    variable: "₹1.3 LPA",
    status: "sent",
    joiningDate: plusDays(30),
    expiryDate: plusDays(9),
    notes: "Discussed relocation support on the final call.",
    history: [
      { action: "Offer created", actor: "Priya Sharma (HR Lead)", at: daysAgo(4) },
      { action: "Sent for approval", actor: "Priya Sharma (HR Lead)", at: daysAgo(3) },
      { action: "Offer sent to candidate", actor: "Finance Team (approved)", at: daysAgo(2) },
    ],
    updatedAt: daysAgo(2),
  }),
  base({
    candidate: "Aarav Mehta",
    email: "aarav.mehta@example.com",
    position: "Senior Accountant",
    department: "Finance — TechCorp Global",
    salary: "₹12 LPA",
    fixed: "₹10.5 LPA",
    variable: "₹1.5 LPA",
    status: "accepted",
    joiningDate: plusDays(21),
    expiryDate: plusDays(4),
    notes: "Accepted on the first call — fast turnaround.",
    history: [
      { action: "Offer created", actor: "Priya Sharma (HR Lead)", at: daysAgo(8) },
      { action: "Sent for approval", actor: "Priya Sharma (HR Lead)", at: daysAgo(7) },
      { action: "Offer sent to candidate", actor: "Finance Team (approved)", at: daysAgo(6) },
      { action: "Offer accepted", actor: "Aarav Mehta", at: daysAgo(3) },
    ],
    updatedAt: daysAgo(3),
  }),
  base({
    candidate: "Rohan Iyer",
    email: "rohan.iyer@example.com",
    position: "Financial Analyst",
    department: "Finance — TechCorp Global",
    salary: "₹8 LPA",
    fixed: "₹7 LPA",
    variable: "₹1 LPA",
    status: "in_approval",
    notes: "Waiting on Finance sign-off for the Q1 band.",
    history: [
      { action: "Offer created", actor: "Priya Sharma (HR Lead)", at: daysAgo(1) },
      { action: "Sent for approval", actor: "Priya Sharma (HR Lead)", at: daysAgo(1, 15) },
    ],
    updatedAt: daysAgo(1, 15),
  }),
  base({
    candidate: "Sneha Reddy",
    email: "sneha.reddy@example.com",
    position: "Recruiter",
    department: "HR — TechCorp Global",
    salary: "₹6.5 LPA",
    fixed: "₹6 LPA",
    variable: "₹0.5 LPA",
    status: "draft",
    notes: "Draft — confirm the referral bonus before sending.",
    history: [{ action: "Offer created", actor: "Priya Sharma (HR Lead)", at: daysAgo(0, 9) }],
    updatedAt: daysAgo(0, 9),
  }),
  base({
    candidate: "Karthik Rao",
    email: "karthik.rao@example.com",
    position: "Support Engineer",
    department: "IT — HealthFirst Solutions",
    salary: "₹5.2 LPA",
    fixed: "₹5.2 LPA",
    variable: "₹0 LPA",
    status: "declined",
    joiningDate: plusDays(45),
    notes: "Accepted a competing offer with night-shift allowance.",
    history: [
      { action: "Offer created", actor: "Priya Sharma (HR Lead)", at: daysAgo(12) },
      { action: "Offer sent to candidate", actor: "Finance Team (approved)", at: daysAgo(10) },
      { action: "Offer declined", actor: "Karthik Rao", at: daysAgo(6) },
    ],
    updatedAt: daysAgo(6),
  }),
  base({
    candidate: "Meera Nair",
    email: "meera.nair@example.com",
    position: "HR Generalist",
    department: "HR — TechCorp Global",
    salary: "₹7 LPA",
    fixed: "₹6.3 LPA",
    variable: "₹0.7 LPA",
    status: "expired",
    expiryDate: plusDays(-5),
    notes: "No response before the expiry date.",
    history: [
      { action: "Offer created", actor: "Priya Sharma (HR Lead)", at: daysAgo(30) },
      { action: "Offer sent to candidate", actor: "Finance Team (approved)", at: daysAgo(26) },
      { action: "Offer expired", actor: "System", at: plusDays(-5) },
    ],
    updatedAt: plusDays(-5),
  }),
];
