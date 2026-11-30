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

// ───────────────────────────── mock seed ─────────────────────────────

export const MOCK_TEMPLATES: OfferTemplate[] = [
  {
    id: "TPL-001",
    name: "Analyst — Standard Offer",
    position: "Payroll Analyst",
    department: DEFAULT_DEPARTMENT,
    fixed: "8.2",
    variable: "1.3",
    benefits: DEFAULT_BENEFITS,
    validDays: 14,
    location: DEFAULT_LOCATION,
    clauses: "Standard probation of 6 months. Relocation support available on request.",
    usageCount: 2,
    updatedAt: new Date(Date.now() - 4 * 86400000).toISOString(),
  },
  {
    id: "TPL-002",
    name: "Senior Accountant — Standard",
    position: "Senior Accountant",
    department: DEFAULT_DEPARTMENT,
    fixed: "10.5",
    variable: "1.5",
    benefits: DEFAULT_BENEFITS + " · Annual fitness allowance",
    validDays: 14,
    location: DEFAULT_LOCATION,
    clauses: "Standard probation of 6 months. Certification bonus paid on completion.",
    usageCount: 1,
    updatedAt: new Date(Date.now() - 9 * 86400000).toISOString(),
  },
  {
    id: "TPL-003",
    name: "HR Roles — Standard",
    position: "HR Generalist",
    department: "HR — TechCorp Global",
    fixed: "6.3",
    variable: "0.7",
    benefits: DEFAULT_BENEFITS,
    validDays: 14,
    location: DEFAULT_LOCATION,
    clauses: "Standard probation of 6 months. Referral bonus confirmed before send.",
    usageCount: 1,
    updatedAt: new Date(Date.now() - 15 * 86400000).toISOString(),
  },
  {
    id: "TPL-004",
    name: "Support Engineer — Rotational",
    position: "Support Engineer",
    department: "IT — HealthFirst Solutions",
    fixed: "5.2",
    variable: "0",
    benefits: "Health insurance · Night-shift allowance · Cab facility",
    validDays: 21,
    location: "HealthFirst Hub — Bangalore",
    clauses: "Rotational shifts (5 days). Night-shift allowance credited monthly.",
    usageCount: 0,
    updatedAt: new Date(Date.now() - 21 * 86400000).toISOString(),
  },
];
