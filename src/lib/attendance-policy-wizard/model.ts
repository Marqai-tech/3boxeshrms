/* Attendance Policy Rules wizard — pure field model (no React / no fetch / no DB).
 * Field labels, defaults, option sets and validation rules are cloned from the
 * uploaded screen specification (attedence policy rules.docx, screens 2-8).
 * TDD: see ./model.test.ts — every default and rule below is asserted there.
 *
 * Design facts encoded here:
 *  - 8-step wizard: Policy Information, Policy Applicability, Grace and Late
 *    Approval, Working hours and Evaluation, Overtime, Weekend rules,
 *    Auto-Present, Review & configure.
 *  - Every save creates a new immutable version (version bump, nothing overwritten).
 *  - Scope: most-specific scope wins; empty scope value = "all".
 *  - Time fields are stored in MINUTES; the Hours/Minutes segmented controls are
 *    display units only (see minutesToHoursDisplay / hoursInputToMinutes).
 */

export type TimeUnit = "minutes" | "hours";

export interface PolicyDocumentMeta {
  name: string;
  size: number;
}

export interface PolicyDraft {
  /* step 1 — Policy Information */
  policyCode: string;
  version: string;
  name: string;
  policyStatus: string; // OPTION_SETS.policyStatus
  effectiveFrom: string; // YYYY-MM-DD, required
  effectiveTo: string; // YYYY-MM-DD, '' = open-ended
  versionStatus: string; // OPTION_SETS.versionStatus
  description: string;
  document: PolicyDocumentMeta | null;

  /* step 2 — Policy Applicability (empty string = all / none) */
  scope: {
    companyId: string;
    locationId: string;
    employmentType: string;
    departmentId: string;
    gradeCategory: string;
    shiftId: string;
    employeeExceptionId: string;
  };

  /* step 3 — Grace and Late Approval */
  graceLate: {
    gracePeriodMinutes: number;
    lateMarkWindowMinutes: number;
    allowedLateCount: number;
    deductionAction: string;
    halfDayIfLateBeyondMinutes: number;
    specialApprovalOutcome: string;
    notifyEmployee: string;
    convertAllOnBreach: boolean;
    exemptTourOd: boolean;
  };

  /* step 4 — Working hours and Evaluation */
  workingHours: {
    timeUnit: TimeUnit;
    minFullDayMinutes: number;
    halfDayMinutes: number;
    policyBreakMinutes: number;
    breakType: string;
    lopWeightHalfDay: number;
    earlyCheckoutAction: string;
    singlePunchHandling: string;
    crossMidnightAttribution: string;
    insertBreakWithoutPunch: boolean;
    bothPunchesRequired: boolean;
  };

  /* step 5 — Overtime */
  overtime: {
    timeUnit: TimeUnit;
    otBufferMinutes: number;
    calculationMethod: string;
    appliesTo: string;
    dailyThresholdMinutes: number;
    weeklyThresholdMinutes: number;
    multiplier: number;
    preApprovalRequired: string;
    compOffExpiry: string;
    compOffConversion: string;
    secondMealMinutes: number;
    secondMealDeduction: boolean;
    ignorePreShiftWork: boolean;
  };

  /* step 6 — Weekend Rules */
  weekend: {
    weeklyOffPattern: string;
    weekStartsOn: string;
    worksOnWeekOffAction: string;
    weekOffOtMultiplier: number;
    minMinutesForWeekOffWork: number;
    compOffCreditFullDay: number;
    compOffValidity: string;
    weekOffWorkApproval: string;
    countTowardWeeklyOt: boolean;
    showExtraPresentInMuster: boolean;
    holidayOnWeekOffClaim: boolean;
  };

  /* step 7 — Auto-Present */
  autoPresent: {
    minutesCreditedPerDay: number;
    backfillWindowDays: number;
    generationTime: string; // HH:MM
    lateMarks: string;
    overtime: string;
    onLeaveTour: string;
    regularisationWindowDays: string;
    notify: string;
    autoMarkAbsentOnJobFail: boolean;
    skipHolidaysWeekOffs: boolean;
  };
}

export interface WizardStep {
  key: string;
  title: string;
}

export const WIZARD_STEPS: WizardStep[] = [
  { key: "policy-info", title: "Policy Information" },
  { key: "applicability", title: "Policy applicability" },
  { key: "grace-late", title: "Grace and Late Approval" },
  { key: "working-hours", title: "Working hours and Evaluation" },
  { key: "overtime", title: "Overtime" },
  { key: "weekend", title: "Weekend rules" },
  { key: "auto-present", title: "Auto-Present" },
  { key: "review", title: "Review & configure" },
];

export const OPTION_SETS = {
  policyStatus: ["Active", "Inactive"],
  versionStatus: ["Active", "Scheduled (future change)"],
  employmentType: ["All types", "Full-time", "Part-time", "Contract", "Internship", "Consultant"],
  gradeCategory: ["All grades", "Worker", "Staff", "Management"],
  deductionAction: ["Half day", "LOP fraction", "No deduction"],
  specialApprovalOutcome: ["Cover all late marks as full day", "Leave as late marks"],
  notifyEmployee: ["Yes — in-app + email", "Yes — in-app only", "No"],
  breakType: ["Unpaid", "Paid"],
  earlyCheckoutAction: ["Half day", "No deduction"],
  singlePunchHandling: ["Absent", "Raise exception for regularisation"],
  crossMidnightAttribution: ["Shift start (business date)", "Shift end (next date)"],
  otCalculationMethod: [
    "Time beyond shift end (+ buffer)",
    "Time beyond full-day minutes",
    "Actual punch-out time minus shift end",
  ],
  otAppliesTo: ["Workers only (staff get comp-off)", "All employees"],
  preApprovalRequired: ["Yes — OT request before working", "No — approval after working"],
  compOffExpiry: ["Same calendar year (no carry forward)", "90 days", "180 days", "Carry forward to next year"],
  compOffConversion: ["Convert OT to comp-off (staff)", "Pay all OT", "Split by grade"],
  lateMarksAutoPresent: ["Exempt from late marks", "Count late marks"],
  overtimeAutoPresent: ["No overtime", "Count overtime"],
  onLeaveTour: ["Leave entry wins over auto-present", "Auto-present wins"],
  regularisationWindowDays: ["3", "5", "7", "10", "15"],
  notifyAutoPresent: ["Yes — monthly summary + exceptions", "Yes — every entry", "No"],
  weeklyOffPattern: ["Saturday – Sunday off", "Sunday only", "Saturday only", "All days working"],
  weekStartsOn: ["Monday", "Sunday", "Saturday"],
  worksOnWeekOffAction: ["Convert to comp-off", "Pay as overtime", "Extra pay day", "Comp-off + overtime"],
  compOffValidity: ["Same calendar year (no carry forward)", "90 days", "180 days"],
  weekOffWorkApproval: ["Manager approval before work", "No approval needed", "Auto-approve"],
} as const;

export function createDefaultPolicyDraft(): PolicyDraft {
  return {
    policyCode: "",
    version: "v1",
    name: "",
    policyStatus: "Active",
    effectiveFrom: "",
    effectiveTo: "",
    versionStatus: "Active",
    description: "",
    document: null,

    scope: {
      companyId: "",
      locationId: "",
      employmentType: "",
      departmentId: "",
      gradeCategory: "",
      shiftId: "",
      employeeExceptionId: "",
    },

    graceLate: {
      gracePeriodMinutes: 5,
      lateMarkWindowMinutes: 15,
      allowedLateCount: 4,
      deductionAction: "Half day",
      halfDayIfLateBeyondMinutes: 21,
      specialApprovalOutcome: "Cover all late marks as full day",
      notifyEmployee: "Yes — in-app + email",
      convertAllOnBreach: true,
      exemptTourOd: true,
    },

    workingHours: {
      timeUnit: "minutes",
      minFullDayMinutes: 480,
      halfDayMinutes: 240,
      policyBreakMinutes: 30,
      breakType: "Unpaid",
      lopWeightHalfDay: 0.5,
      earlyCheckoutAction: "Half day",
      singlePunchHandling: "Absent",
      crossMidnightAttribution: "Shift start (business date)",
      insertBreakWithoutPunch: true,
      bothPunchesRequired: true,
    },

    overtime: {
      timeUnit: "minutes",
      otBufferMinutes: 60,
      calculationMethod: "Time beyond shift end (+ buffer)",
      appliesTo: "Workers only (staff get comp-off)",
      dailyThresholdMinutes: 480,
      weeklyThresholdMinutes: 2880,
      multiplier: 2,
      preApprovalRequired: "Yes — OT request before working",
      compOffExpiry: "Same calendar year (no carry forward)",
      compOffConversion: "Convert OT to comp-off (staff)",
      secondMealMinutes: 23,
      secondMealDeduction: true,
      ignorePreShiftWork: true,
    },

    weekend: {
      weeklyOffPattern: "Saturday – Sunday off",
      weekStartsOn: "Monday",
      worksOnWeekOffAction: "Convert to comp-off",
      weekOffOtMultiplier: 2,
      minMinutesForWeekOffWork: 240,
      compOffCreditFullDay: 1,
      compOffValidity: "Same calendar year (no carry forward)",
      weekOffWorkApproval: "Manager approval before work",
      countTowardWeeklyOt: true,
      showExtraPresentInMuster: true,
      holidayOnWeekOffClaim: false,
    },

    autoPresent: {
      minutesCreditedPerDay: 480,
      backfillWindowDays: 30,
      generationTime: "23:30",
      lateMarks: "Exempt from late marks",
      overtime: "No overtime",
      onLeaveTour: "Leave entry wins over auto-present",
      regularisationWindowDays: "7",
      notify: "Yes — monthly summary + exceptions",
      autoMarkAbsentOnJobFail: true,
      skipHolidaysWeekOffs: true,
    },
  };
}

/* ─── validation ─── */

export interface StepValidation {
  ok: boolean;
  errors: Record<string, string>;
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidDate(s: string): boolean {
  if (!DATE_RE.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function intFail(v: unknown): boolean {
  return typeof v !== "number" || !Number.isFinite(v);
}

export function validateStep(stepKey: string, d: PolicyDraft): StepValidation {
  const errors: Record<string, string> = {};
  const fail = (k: string, msg: string) => { errors[k] = msg; };

  if (stepKey === "policy-info") {
    if (!d.name.trim()) fail("name", "Policy name is required");
    if (!d.effectiveFrom) fail("effectiveFrom", "Effective from is required");
    else if (!isValidDate(d.effectiveFrom)) fail("effectiveFrom", "Enter a valid date");
    if (d.effectiveTo) {
      if (!isValidDate(d.effectiveTo)) fail("effectiveTo", "Enter a valid date");
      else if (d.effectiveFrom && isValidDate(d.effectiveFrom) && d.effectiveTo < d.effectiveFrom) {
        fail("effectiveTo", "Effective to must be on or after effective from");
      }
    }
  }

  if (stepKey === "applicability") {
    if (!d.scope.companyId.trim()) fail("companyId", "Organisation / company is required");
  }

  if (stepKey === "grace-late") {
    const g = d.graceLate;
    if (intFail(g.gracePeriodMinutes) || g.gracePeriodMinutes < 0 || g.gracePeriodMinutes > 120) {
      fail("gracePeriodMinutes", "Grace period must be between 0 and 120 minutes");
    }
    if (intFail(g.lateMarkWindowMinutes) || g.lateMarkWindowMinutes < 1 || g.lateMarkWindowMinutes > 240) {
      fail("lateMarkWindowMinutes", "Late mark window must be between 1 and 240 minutes");
    }
    if (intFail(g.allowedLateCount) || g.allowedLateCount < 0 || g.allowedLateCount > 31) {
      fail("allowedLateCount", "Allowed late count must be between 0 and 31");
    }
    if (
      intFail(g.halfDayIfLateBeyondMinutes) ||
      g.halfDayIfLateBeyondMinutes <= g.gracePeriodMinutes + g.lateMarkWindowMinutes
    ) {
      fail(
        "halfDayIfLateBeyondMinutes",
        "Half-day threshold must be beyond grace + late mark window (e.g. 5 + 15 → 21)"
      );
    }
  }

  if (stepKey === "working-hours") {
    const w = d.workingHours;
    if (intFail(w.minFullDayMinutes) || w.minFullDayMinutes < 1 || w.minFullDayMinutes > 1440) {
      fail("minFullDayMinutes", "Minimum full-day must be between 1 and 1440 minutes");
    }
    if (intFail(w.halfDayMinutes) || w.halfDayMinutes < 1 || w.halfDayMinutes >= w.minFullDayMinutes) {
      fail("halfDayMinutes", "Half-day threshold must be below the full-day minimum");
    }
    if (intFail(w.policyBreakMinutes) || w.policyBreakMinutes < 0 || w.policyBreakMinutes > 240) {
      fail("policyBreakMinutes", "Policy break must be between 0 and 240 minutes");
    }
    if (intFail(w.lopWeightHalfDay) || w.lopWeightHalfDay <= 0 || w.lopWeightHalfDay > 1) {
      fail("lopWeightHalfDay", "LOP weight for half day must be between 0 and 1");
    }
  }

  if (stepKey === "overtime") {
    const o = d.overtime;
    if (intFail(o.otBufferMinutes) || o.otBufferMinutes < 0 || o.otBufferMinutes > 240) {
      fail("otBufferMinutes", "OT buffer must be between 0 and 240 minutes");
    }
    const dailyInRange = !intFail(o.dailyThresholdMinutes) && o.dailyThresholdMinutes >= 1 && o.dailyThresholdMinutes <= 1440;
    const weeklyInRange = !intFail(o.weeklyThresholdMinutes) && o.weeklyThresholdMinutes >= 1 && o.weeklyThresholdMinutes <= 10080;
    // cross-field rule (the "daily → weekly is rejected" badge) takes precedence
    if (
      !intFail(o.dailyThresholdMinutes) && !intFail(o.weeklyThresholdMinutes) &&
      o.dailyThresholdMinutes > o.weeklyThresholdMinutes
    ) {
      fail("dailyThresholdMinutes", "Daily OT threshold cannot exceed the weekly OT threshold (daily → weekly is rejected)");
    } else if (!dailyInRange) {
      fail("dailyThresholdMinutes", "Daily OT threshold must be between 1 and 1440 minutes");
    }
    if (!weeklyInRange) {
      fail("weeklyThresholdMinutes", "Weekly OT threshold must be between 1 and 10080 minutes");
    }
    if (intFail(o.multiplier) || o.multiplier < 0.5 || o.multiplier > 4) {
      fail("multiplier", "Overtime multiplier must be between 0.5 and 4");
    }
    if (intFail(o.secondMealMinutes) || o.secondMealMinutes < 0 || o.secondMealMinutes > 120) {
      fail("secondMealMinutes", "Second-meal deduction must be between 0 and 120 minutes");
    }
  }

  if (stepKey === "weekend") {
    const w = d.weekend;
    if (intFail(w.weekOffOtMultiplier) || w.weekOffOtMultiplier < 0.5 || w.weekOffOtMultiplier > 4) {
      fail("weekOffOtMultiplier", "Week-off OT multiplier must be between 0.5 and 4");
    }
    if (intFail(w.minMinutesForWeekOffWork) || w.minMinutesForWeekOffWork < 1 || w.minMinutesForWeekOffWork > 1440) {
      fail("minMinutesForWeekOffWork", "Minimum minutes must be between 1 and 1440");
    }
    if (intFail(w.compOffCreditFullDay) || w.compOffCreditFullDay < 0.5 || w.compOffCreditFullDay > 2) {
      fail("compOffCreditFullDay", "Comp-off credit must be between 0.5 and 2");
    }
  }

  if (stepKey === "auto-present") {
    const a = d.autoPresent;
    if (intFail(a.minutesCreditedPerDay) || a.minutesCreditedPerDay < 1 || a.minutesCreditedPerDay > 1440) {
      fail("minutesCreditedPerDay", "Minutes credited per day must be between 1 and 1440");
    }
    if (intFail(a.backfillWindowDays) || a.backfillWindowDays < 0 || a.backfillWindowDays > 365) {
      fail("backfillWindowDays", "Back-fill window must be between 0 and 365 days");
    }
    if (!TIME_RE.test(a.generationTime)) fail("generationTime", "Generation time must be HH:MM");
  }

  return { ok: Object.keys(errors).length === 0, errors };
}

export function validateAll(d: PolicyDraft): { ok: boolean; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  for (const s of WIZARD_STEPS) {
    if (s.key === "review") continue;
    const r = validateStep(s.key, d);
    for (const [k, v] of Object.entries(r.errors)) errors[`${s.key}.${k}`] = v;
  }
  return { ok: Object.keys(errors).length === 0, errors };
}

/* ─── Hours/Minutes segmented control helpers ─── */

export function minutesToHoursDisplay(minutes: number): string {
  if (!Number.isFinite(minutes)) return "";
  const h = minutes / 60;
  // trim to at most 2 decimals without trailing zeros: 8, 1.5, 0.75
  return String(Math.round(h * 100) / 100);
}

export function hoursInputToMinutes(input: string): number | null {
  const s = String(input ?? "").trim();
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const h = Number(s);
  if (h <= 0 || h > 24) return null;
  return Math.round(h * 60);
}

/* ─── Weekend pattern → day chip map ─── */

export function patternToOffDays(pattern: string): string[] {
  switch (pattern) {
    case "Saturday – Sunday off": return ["Saturday", "Sunday"];
    case "Sunday only": return ["Sunday"];
    case "Saturday only": return ["Saturday"];
    case "All days working": return [];
    default: return [];
  }
}

/* ─── immutable versioning ─── */

export function nextVersion(latestVersion: string | null | undefined): string {
  if (!latestVersion) return "v1";
  const m = /^v(\d+)$/.exec(String(latestVersion).trim());
  if (!m) return "v1";
  return "v" + (Number(m[1]) + 1);
}

/* Auto-assigned policy code: APR-001, APR-002, ... (next free number) */
export function nextPolicyCode(existingCodes: string[]): string {
  let max = 0;
  for (const c of existingCodes || []) {
    const m = /^APR-(\d+)$/i.exec(String(c ?? "").trim());
    if (m) max = Math.max(max, Number(m[1]));
  }
  return "APR-" + String(max + 1).padStart(3, "0");
}

/* ─── save payload (POST /api/attendance-policy-versions) ─── */

export interface PolicySavePayload {
  companyId: string;
  policyCode: string;
  version: string;
  name: string;
  policyStatus: string;
  versionStatus: string;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  description: string;
  documentName: string | null;
  documentSize: number | null;
  scope: Record<string, string | null>;
  graceLate: PolicyDraft["graceLate"];
  workingHours: PolicyDraft["workingHours"];
  overtime: PolicyDraft["overtime"];
  weekend: PolicyDraft["weekend"];
  autoPresent: PolicyDraft["autoPresent"];
}

const NULL_IF_EMPTY = (v: string): string | null => (v && v.trim() ? v : null);

export function buildSavePayload(d: PolicyDraft): PolicySavePayload {
  return {
    companyId: d.scope.companyId,
    policyCode: d.policyCode,
    version: d.version,
    name: d.name,
    policyStatus: d.policyStatus,
    versionStatus: d.versionStatus,
    effectiveFrom: NULL_IF_EMPTY(d.effectiveFrom),
    effectiveTo: NULL_IF_EMPTY(d.effectiveTo),
    description: d.description,
    documentName: d.document ? d.document.name : null,
    documentSize: d.document ? d.document.size : null,
    scope: {
      companyId: NULL_IF_EMPTY(d.scope.companyId),
      locationId: NULL_IF_EMPTY(d.scope.locationId),
      employmentType: NULL_IF_EMPTY(d.scope.employmentType) === "All types" ? null : NULL_IF_EMPTY(d.scope.employmentType),
      departmentId: NULL_IF_EMPTY(d.scope.departmentId),
      gradeCategory: NULL_IF_EMPTY(d.scope.gradeCategory) === "All grades" ? null : NULL_IF_EMPTY(d.scope.gradeCategory),
      shiftId: NULL_IF_EMPTY(d.scope.shiftId),
      employeeExceptionId: NULL_IF_EMPTY(d.scope.employeeExceptionId),
    },
    graceLate: { ...d.graceLate },
    workingHours: { ...d.workingHours },
    overtime: { ...d.overtime },
    weekend: { ...d.weekend },
    autoPresent: { ...d.autoPresent },
  };
}

/* ─── review summary (step 8) ─── */

export interface ReviewRow { label: string; value: string }
export interface ReviewSection { title: string; fields: ReviewRow[] }

const onOff = (b: boolean): string => (b ? "On" : "Off");

export function summarizeForReview(d: PolicyDraft): ReviewSection[] {
  const scopeAll = (v: string, allLabel: string): string => (v && v.trim() ? v : allLabel);
  return [
    {
      title: "Policy Information",
      fields: [
        { label: "Policy code", value: d.policyCode || "Auto" },
        { label: "Version", value: d.version },
        { label: "Policy name", value: d.name || "—" },
        { label: "Policy status", value: d.policyStatus },
        { label: "Effective from", value: d.effectiveFrom || "—" },
        { label: "Effective to", value: d.effectiveTo || "Open-ended" },
        { label: "Status", value: d.versionStatus },
        { label: "Description", value: d.description.trim() ? d.description.trim() : "—" },
        { label: "Policy document", value: d.document ? `${d.document.name} · ${d.document.size} bytes` : "Not attached" },
      ],
    },
    {
      title: "Policy applicability",
      fields: [
        { label: "Organisation / company", value: scopeAll(d.scope.companyId, "—") },
        { label: "Location / plant", value: scopeAll(d.scope.locationId, "All locations") },
        { label: "Employment type", value: scopeAll(d.scope.employmentType, "All types") },
        { label: "Department", value: scopeAll(d.scope.departmentId, "All departments") },
        { label: "Grade / category", value: scopeAll(d.scope.gradeCategory, "All grades") },
        { label: "Shift", value: scopeAll(d.scope.shiftId, "All shifts") },
        { label: "Employee exception", value: scopeAll(d.scope.employeeExceptionId, "None — apply to the scope above") },
      ],
    },
    {
      title: "Grace and Late Approval",
      fields: [
        { label: "Grace period (minutes)", value: String(d.graceLate.gracePeriodMinutes) },
        { label: "Late mark window (minutes after start)", value: String(d.graceLate.lateMarkWindowMinutes) },
        { label: "Allowed late count", value: String(d.graceLate.allowedLateCount) },
        { label: "Deduction action on violation", value: d.graceLate.deductionAction },
        { label: "Half-day if late beyond (minutes)", value: String(d.graceLate.halfDayIfLateBeyondMinutes) },
        { label: "Special approval outcome", value: d.graceLate.specialApprovalOutcome },
        { label: "Notify employee with affected dates", value: d.graceLate.notifyEmployee },
        { label: "Convert all late marks in the window on breach", value: onOff(d.graceLate.convertAllOnBreach) },
        { label: "Exempt Tour / OD entries from late marks", value: onOff(d.graceLate.exemptTourOd) },
      ],
    },
    {
      title: "Working hours and Evaluation",
      fields: [
        { label: "Minimum full-day (minutes)", value: String(d.workingHours.minFullDayMinutes) },
        { label: "Half-day threshold (minutes)", value: String(d.workingHours.halfDayMinutes) },
        { label: "Policy break (minutes)", value: String(d.workingHours.policyBreakMinutes) },
        { label: "Break type", value: d.workingHours.breakType },
        { label: "LOP weight for half day", value: String(d.workingHours.lopWeightHalfDay) },
        { label: "Early checkout before policy out time", value: d.workingHours.earlyCheckoutAction },
        { label: "Single punch handling", value: d.workingHours.singlePunchHandling },
        { label: "Cross-midnight attribution", value: d.workingHours.crossMidnightAttribution },
        { label: "Insert policy break when no break punch exists", value: onOff(d.workingHours.insertBreakWithoutPunch) },
        { label: "Both punches required for the attendance mark", value: onOff(d.workingHours.bothPunchesRequired) },
      ],
    },
    {
      title: "Overtime",
      fields: [
        { label: "OT buffer after shift end (minutes)", value: String(d.overtime.otBufferMinutes) },
        { label: "Overtime calculation method", value: d.overtime.calculationMethod },
        { label: "OT applies to", value: d.overtime.appliesTo },
        { label: "Daily OT threshold (minutes)", value: String(d.overtime.dailyThresholdMinutes) },
        { label: "Weekly OT threshold (minutes)", value: String(d.overtime.weeklyThresholdMinutes) },
        { label: "Overtime multiplier", value: String(d.overtime.multiplier) },
        { label: "Pre-approval required", value: d.overtime.preApprovalRequired },
        { label: "Comp-off expiry", value: d.overtime.compOffExpiry },
        { label: "Comp-off conversion", value: d.overtime.compOffConversion },
        { label: "Second-meal deduction (minutes)", value: String(d.overtime.secondMealMinutes) },
        { label: "Apply second-meal deduction when OT exceeds 4 hours", value: onOff(d.overtime.secondMealDeduction) },
        { label: "Ignore pre-shift work for overtime", value: onOff(d.overtime.ignorePreShiftWork) },
      ],
    },
    {
      title: "Weekend rules",
      fields: [
        { label: "Weekly off pattern", value: d.weekend.weeklyOffPattern },
        { label: "Week starts on", value: d.weekend.weekStartsOn },
        { label: "If an employee works on a week-off", value: d.weekend.worksOnWeekOffAction },
        { label: "Week-off OT multiplier", value: String(d.weekend.weekOffOtMultiplier) },
        { label: "Minimum minutes to count week-off work", value: String(d.weekend.minMinutesForWeekOffWork) },
        { label: "Comp-off credit for full week-off day", value: String(d.weekend.compOffCreditFullDay) },
        { label: "Comp-off validity", value: d.weekend.compOffValidity },
        { label: "Week-off work approval", value: d.weekend.weekOffWorkApproval },
        { label: "Count week-off work towards weekly overtime", value: onOff(d.weekend.countTowardWeeklyOt) },
        { label: "Show week-off work as an extra present day in muster", value: onOff(d.weekend.showExtraPresentInMuster) },
        { label: "Treat a national holiday falling on a week-off as a working day claim", value: onOff(d.weekend.holidayOnWeekOffClaim) },
      ],
    },
    {
      title: "Auto-Present",
      fields: [
        { label: "Minutes credited per day", value: String(d.autoPresent.minutesCreditedPerDay) },
        { label: "Back-fill window (days)", value: String(d.autoPresent.backfillWindowDays) },
        { label: "Generation time", value: d.autoPresent.generationTime },
        { label: "Late marks for auto-present days", value: d.autoPresent.lateMarks },
        { label: "Overtime for auto-present days", value: d.autoPresent.overtime },
        { label: "On approved leave / tour", value: d.autoPresent.onLeaveTour },
        { label: "Regularisation window (days)", value: d.autoPresent.regularisationWindowDays },
        { label: "Notify employee & reporting manager", value: d.autoPresent.notify },
        { label: "Auto-mark absent when the job fails to run", value: onOff(d.autoPresent.autoMarkAbsentOnJobFail) },
        { label: "Skip declared holidays and week-offs", value: onOff(d.autoPresent.skipHolidaysWeekOffs) },
      ],
    },
  ];
}

/* ─── load: map a saved version row back into an editable draft ─── */

export function draftFromSaved(row: Record<string, unknown>): PolicyDraft {
  const d = createDefaultPolicyDraft();
  const str = (v: unknown): string => (v === null || v === undefined ? "" : String(v));
  d.policyCode = str(row.policyCode);
  d.version = str(row.version) || "v1";
  d.name = str(row.name);
  d.policyStatus = str(row.policyStatus) || "Active";
  d.versionStatus = str(row.versionStatus) || "Active";
  d.effectiveFrom = str(row.effectiveFrom).slice(0, 10);
  d.effectiveTo = str(row.effectiveTo).slice(0, 10);
  d.description = str(row.description);
  d.document = row.documentName ? { name: str(row.documentName), size: Number(row.documentSize) || 0 } : null;

  const scope = (row.scope ?? {}) as Record<string, unknown>;
  d.scope.companyId = str(scope.companyId);
  d.scope.locationId = str(scope.locationId);
  d.scope.employmentType = str(scope.employmentType);
  d.scope.departmentId = str(scope.departmentId);
  d.scope.gradeCategory = str(scope.gradeCategory);
  d.scope.shiftId = str(scope.shiftId);
  d.scope.employeeExceptionId = str(scope.employeeExceptionId);

  const merge = (target: Record<string, unknown>, src: unknown) => {
    if (src && typeof src === "object") Object.assign(target, src);
  };
  merge(d.graceLate as unknown as Record<string, unknown>, row.graceLate);
  merge(d.workingHours as unknown as Record<string, unknown>, row.workingHours);
  merge(d.overtime as unknown as Record<string, unknown>, row.overtime);
  merge(d.weekend as unknown as Record<string, unknown>, row.weekend);
  merge(d.autoPresent as unknown as Record<string, unknown>, row.autoPresent);
  return d;
}
