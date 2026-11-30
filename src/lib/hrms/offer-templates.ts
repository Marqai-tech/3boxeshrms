// ─────────────────────────────────────────────────────────────────────────────
// Offer Templates — MOCK data module (no DB, fully client-side).
//
// A template is a reusable starting point for offers: salary band, benefits,
// validity window and standard clauses. "Use in offer" prefills the New Offer
// form so HR never retypes the same numbers.
// ─────────────────────────────────────────────────────────────────────────────

export interface OfferTemplate {
  id: string;
  name: string; // "Analyst — Standard Offer"
  position: string; // default role
  department: string;
  fixed: string; // "8.2" — LPA number as text (form friendly)
  variable: string; // "1.3"
  benefits: string;
  validDays: number; // offer validity window
  location: string;
  clauses: string; // standard terms carried into the offer notes
  usageCount: number; // offers created from this template
  updatedAt: string; // ISO
}

/** "9.5" style formatter — ₹9.5 LPA (trims trailing .0). */
export function lpa(n: number): string {
  return `₹${n.toFixed(1).replace(/\.0$/, "")} LPA`;
}

/** Total CTC (fixed + variable) for a template. */
export function templateTotalLpa(t: { fixed: string; variable: string }): string {
  const f = parseFloat(String(t.fixed).replace(/[^\d.]/g, "")) || 0;
  const v = parseFloat(String(t.variable).replace(/[^\d.]/g, "")) || 0;
  return lpa(f + v);
}

export const DEFAULT_BENEFITS = "Health insurance · 18 paid leaves";
export const DEFAULT_LOCATION = "Bangalore-Head Office — Bangalore";
export const DEFAULT_DEPARTMENT = "Finance — TechCorp Global";

/** Payload sent from the New Template form → POST /api/offer-templates (server builds the record). */
export interface NewTemplateInput {
  name: string;
  position: string;
  department: string;
  fixed: string; // "8.2"
  variable: string; // "1.3" (may be empty)
  benefits: string;
  validDays: string; // "14"
  location: string;
  clauses: string;
}
