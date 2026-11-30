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
  templateId?: string | null; // template the offer was created from
  updatedAt: string; // ISO
}

/** Payload sent from the New Offer form → POST /api/offers (server builds the record). */
export interface NewOfferInput {
  candidate: string;
  email: string;
  position: string;
  department: string;
  fixed: string; // "8.2"
  variable: string; // "1.3" (may be empty)
  benefits: string;
  joining: string; // "YYYY-MM-DD"
  expiry: string; // "YYYY-MM-DD"
  location: string;
  notes: string;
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
// (Seed data now lives in src/lib/hrms/server.ts — offers are DB-backed.)
