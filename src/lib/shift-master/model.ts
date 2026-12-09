/* Shift Master — pure model for the "Shift screen doc" reference.
 *
 * Screen 1: KPI cards (Total/Active/Inactive/Shifts of the Day), two
 * neumorphic analog clocks (Current Shift / Upcoming Shift, date under
 * each), "Created Shifts" table with the full 9 columns:
 *   SHIFT CODE | SHIFT NAME | TYPE | START TIME - END TIME | DURATION |
 *   LOCATION / BRANCH | NIGHT ALLOWANCE | STATUS | ACTIONS
 * with an "All Branches" filter, a search, and "+ Add Shift" opening the
 * creation wizard.
 *
 * Screens 2–6: the five-step Shift Creation wizard —
 *   1. Identity & Scope
 *   2. Shift Timing & Calculation
 *   3. Grace, Late and Early Rules
 *   4. Night Shift Allowances and OT Rules
 *   5. Preview and Finish
 *
 * Pure module (relative imports only) so it runs under `node --test`;
 * see ./model.test.ts.
 */

/* ─── table contract (screen 1 — full column set from the PDF) ─── */

export const SHIFTS_TABLE_COLUMNS = [
  "Shift Code", "Shift Name", "Type", "Start Time - End Time",
  "Duration", "Location / Branch", "Night Allowance", "Status", "Actions",
] as const;

export interface ShiftMasterRecord {
  id: string;
  name: string;
  /** short code e.g. SH01 (screen 1 SHIFT CODE column) */
  code: string;
  /** fixed | flexible | night | rotational (engine uses 'fixed' default) */
  shiftType: string;
  /** "HH:MM" 24h */
  startTime: string;
  endTime: string;
  /** break duration as "HH:MM" or minutes string */
  breaks: string;
  /** branch scope label, e.g. "All Branches" */
  location: string;
  /** whether the night allowance applies (YES/NO chip in table) */
  nightAllowance: boolean;
  status: string;
}

export interface ShiftTableRow {
  id: string;
  code: string;
  shift: string;
  type: string;
  /** "06:00 AM - 02:00 PM" style window (START TIME - END TIME col) */
  timing: string;
  /** "8h 00m" duration label */
  duration: string;
  location: string;
  nightAllowance: "YES" | "NO";
  status: string;
  hasActions: boolean;
}

/* ─── wizard contract (screens 2–6) ─── */

export const WIZARD_STEPS = [
  "Identity & Scope",
  "Shift Timing and Calculation",
  "Grace, Late and Early Rules",
  "Night Shift Allowances and OT Rules",
  "Preview and Finish",
] as const;

export type WizardStep = 1 | 2 | 3 | 4 | 5;

export interface WizardBreak {
  name: string;
  /** break start "HH:MM" */
  start: string;
  /** break end "HH:MM" */
  end: string;
  /** maximum allowed minutes */
  maxMinutes: number;
}

export interface ShiftWizardDraft {
  /* step 1 — Identity & Scope */
  shiftName: string;
  shiftCode: string;
  /** General | Night | Flexible | Rotational */
  shiftType: string;
  /** "Office — Ahmedabad HO" style scope label */
  companyBranch: string;
  status: "active" | "inactive";
  /* step 2 — Shift Timing & Calculation */
  startTime: string;
  endTime: string;
  /** Overnight / Cross-Midnight toggle */
  overnight: boolean;
  breaks: WizardBreak[];
  /** Minimum Daily Hours (HH:mm) */
  minimumDailyHours: string;
  /* step 3 — Grace, Late and Early Rules */
  gracePeriod: number;           // minutes
  lateMarkWindow: number;        // minutes after start
  allowedLateCount: number;
  deductionAction: string;       // e.g. 'Half-day'
  halfDayIfLateBeyond: number;    // minutes
  earlyLoginBuffer: number;      // minutes
  earlyLoginAction: string;      // e.g. 'None — count from the start'
  earlyLogoutBuffer: number;     // minutes
  earlyLogoutAction: string;     // e.g. 'Half-day'
  /* step 4 — Night Shift Allowances and OT Rules */
  nightAllowanceApplicable: boolean;
  otEnabled: boolean;
  /** OT buffer after shift end, hours */
  otBufferAfterShiftEnd: number;
  /** per-day | weekly OT policy switch */
  otPolicy: string;
  overtimeCalculationMethod: string;
  /** threshold hours per day */
  dailyOtThreshold: number;
  /** threshold hours per week */
  weeklyOtThreshold: number;
}

export function createDefaultWizardDraft(): ShiftWizardDraft {
  return {
    shiftName: "",
    shiftCode: "",
    shiftType: "General",
    companyBranch: "Office — Ahmedabad HO",
    status: "active",
    startTime: "06:00",
    endTime: "14:00",
    overnight: false,
    breaks: [{ name: "Lunch", start: "13:00", end: "13:30", maxMinutes: 30 }],
    minimumDailyHours: "08:00",
    gracePeriod: 15,
    lateMarkWindow: 15,
    allowedLateCount: 3,
    deductionAction: "Half-day",
    halfDayIfLateBeyond: 30,
    earlyLoginBuffer: 15,
    earlyLoginAction: "None — count from the start",
    earlyLogoutBuffer: 15,
    earlyLogoutAction: "Half-day",
    nightAllowanceApplicable: false,
    otEnabled: false,
    otBufferAfterShiftEnd: 0,
    otPolicy: "Select a Policy from Policy rules",
    overtimeCalculationMethod: "Standard",
    dailyOtThreshold: 2,
    weeklyOtThreshold: 40,
  };
}

/* ─── wizard validation (per-step, for the Preview & Finish screen) ─── */

export interface StepValidation {
  step: WizardStep;
  ok: boolean;
  errors: string[];
}

const hhmm = /^([01]?\d|2[0-3]):([0-5]\d)$/;

export function validateStep1(d: ShiftWizardDraft, strict = true): StepValidation {
  const errors: string[] = [];
  if (!d.shiftName.trim()) errors.push("Shift Name is required");
  if (!d.shiftCode.trim()) errors.push("Shift Code is required");
  if (!d.shiftType.trim()) errors.push("Shift Type is required");
  if (!d.companyBranch.trim()) errors.push("Company / Branch / Plant / Location is required");
  // Non-strict (initial paint of the wizard) tolerates untouched fields that
  // the PDF shows blank on entry; Next/Finish runs strict.
  if (!strict) {
    return { step: 1, ok: true, errors };
  }
  return { step: 1, ok: errors.length === 0, errors };
}

export function validateStep2(d: ShiftWizardDraft): StepValidation {
  const errors: string[] = [];
  if (!hhmm.test(d.startTime)) errors.push("Shift Start Time must be HH:MM");
  if (!hhmm.test(d.endTime)) errors.push("End Time must be HH:MM");
  if (!hhmm.test(d.minimumDailyHours)) errors.push("Minimum Daily Hours must be HH:MM");
  for (const b of d.breaks) {
    if (!b.name.trim()) errors.push("Break name is required");
    if (!hhmm.test(b.start)) errors.push(`Break ${b.name || "(unnamed)"} start must be HH:MM`);
    if (!hhmm.test(b.end)) errors.push(`Break ${b.name || "(unnamed)"} end must be HH:MM`);
    if (b.maxMinutes < 0) errors.push(`Break ${b.name} max minutes cannot be negative`);
  }
  return { step: 2, ok: errors.length === 0, errors };
}

export function validateStep3(d: ShiftWizardDraft): StepValidation {
  const errors: string[] = [];
  for (const [field, label] of [
    [d.gracePeriod, "Grace period"],
    [d.lateMarkWindow, "Late mark window after start"],
    [d.allowedLateCount, "Allowed late count"],
    [d.halfDayIfLateBeyond, "Half-day if late beyond"],
    [d.earlyLoginBuffer, "Early login buffer"],
    [d.earlyLogoutBuffer, "Early logout buffer"],
  ] as const) {
    if (!Number.isFinite(field) || field < 0) errors.push(`${label} must be a non-negative number`);
  }
  return { step: 3, ok: errors.length === 0, errors };
}

export function validateStep4(d: ShiftWizardDraft): StepValidation {
  const errors: string[] = [];
  if (!Number.isFinite(d.dailyOtThreshold) || d.dailyOtThreshold < 0)
    errors.push("Daily OT threshold (hours) must be non-negative");
  if (!Number.isFinite(d.weeklyOtThreshold) || d.weeklyOtThreshold < 0)
    errors.push("Weekly OT threshold (hours) must be non-negative");
  if (!Number.isFinite(d.otBufferAfterShiftEnd) || d.otBufferAfterShiftEnd < 0)
    errors.push("OT buffer after shift end (hours) must be non-negative");
  return { step: 4, ok: errors.length === 0, errors };
}

export function validateAllSteps(d: ShiftWizardDraft): StepValidation[] {
  return [
    validateStep1(d),
    validateStep2(d),
    validateStep3(d),
    validateStep4(d),
    { step: 5, ok: true, errors: [] }, // Preview step validates 1–4
  ];
}

/* ─── wizard calculations (screen 2: Calculated Shift Duration) ─── */

const mins = (hhmm: string): number => {
  const [h, m] = hhmm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};

export function breakMinutes(breaks: WizardBreak[]): number {
  return breaks.reduce((sum, b) => sum + b.maxMinutes, 0);
}

/** Total shift duration "8h 00m" minus breaks, accounting for overnight. */
export function calculatedShiftDuration(d: ShiftWizardDraft): string {
  let diff = mins(d.endTime) - mins(d.startTime);
  if (diff <= 0 || d.overnight) diff += 24 * 60;
  const net = Math.max(0, diff - breakMinutes(d.breaks));
  return `${Math.floor(net / 60)}h ${String(net % 60).padStart(2, "0")}m`;
}

/** The raw window length in minutes (no break deduction). */
export function shiftWindowMinutes(d: ShiftWizardDraft): number {
  let diff = mins(d.endTime) - mins(d.startTime);
  if (diff <= 0 || d.overnight) diff += 24 * 60;
  return diff;
}

/* ─── clock hand-angle math (screen 1 neumorphic clocks) ─── */

export interface ClockHandAngles {
  /** degrees clockwise from 12 o'clock */
  hour: number;
  minute: number;
  second: number;
}

/** Convert a time-of-day into hand angles. Pure + total so tests pin it. */
export function clockHandAngles(h: number, m: number, s: number): ClockHandAngles {
  const wrap = (deg: number): number => ((deg % 360) + 360) % 360;
  return {
    hour: wrap((h % 12) * 30 + m * 0.5),
    minute: wrap(m * 6 + s / 10),
    second: wrap(s * 6),
  };
}

/* ─── current / upcoming shift resolution (clock cards) ─── */

export interface ShiftResolution {
  current: ShiftMasterRecord | null;
  upcoming: ShiftMasterRecord | null;
  /** label for the upcoming card: 'scheduled' | 'next-day' | null */
  upcomingStatus: string | null;
}

const minutesOfDay = (d: Date): number => d.getHours() * 60 + d.getMinutes();

/** true when `now` falls inside [start, end), handling cross-midnight windows. */
function windowCovers(startMin: number, endMin: number, nowMin: number): boolean {
  if (startMin === endMin) return true; // 24h shift
  if (startMin < endMin) return nowMin >= startMin && nowMin < endMin;
  // overnight: [start, 24h) or [0, end)
  return nowMin >= startMin || nowMin < endMin;
}

/**
 * Resolve which shift is CURRENT (its window contains now) and which is
 * UPCOMING (the soonest start after now; a cross-midnight current shift does
 * not double as upcoming). Picks the earliest-starting current shift when
 * several overlap, mirroring how the attendance engine picks a shift.
 */
export function resolveCurrentAndUpcomingShift(
  shifts: ShiftMasterRecord[],
  now: Date = new Date(),
): ShiftResolution {
  const active = shifts.filter((s) => s.status === "active");
  const nowMin = minutesOfDay(now);

  let current: ShiftMasterRecord | null = null;
  for (const s of active) {
    if (windowCovers(mins(s.startTime), mins(s.endTime), nowMin)) {
      if (!current || mins(s.startTime) < mins(current.startTime)) current = s;
    }
  }

  let upcoming: ShiftMasterRecord | null = null;
  let upcomingStatus: string | null = null;
  for (const s of active) {
    if (current && s.id === current.id) continue;
    const start = mins(s.startTime);
    if (start > nowMin) {
      if (!upcoming || start < mins(upcoming.startTime)) {
        upcoming = s;
        upcomingStatus = "scheduled";
      }
    }
  }
  // nothing later today → tomorrow's earliest starter
  if (!upcoming && active.length) {
    let earliest: ShiftMasterRecord | null = null;
    for (const s of active) {
      if (current && s.id === current.id) continue;
      if (!earliest || mins(s.startTime) < mins(earliest.startTime)) earliest = s;
    }
    if (earliest) { upcoming = earliest; upcomingStatus = "next-day"; }
  }
  return { current, upcoming, upcomingStatus };
}

/* ─── KPI cards (screen 1: Total / Active / Inactive / Shifts of the Day) ─── */

export interface ShiftKpis {
  total: number;
  active: number;
  inactive: number;
  shiftsOfTheDay: number;
}

export function shiftKpis(shifts: ShiftMasterRecord[], now: Date = new Date()): ShiftKpis {
  const total = shifts.length;
  const active = shifts.filter((s) => s.status === "active").length;
  const nowMin = minutesOfDay(now);
  // "Shifts of the Day" = ACTIVE shifts whose window covers right now.
  const shiftsOfTheDay = shifts.filter((s) =>
    s.status === "active" &&
    windowCovers(mins(s.startTime), mins(s.endTime), nowMin),
  ).length;
  return { total, active, inactive: total - active, shiftsOfTheDay };
}

/* ─── table row mapping (screen 1) ─── */

/** "HH:MM" 24h → "09:00 AM" 12h with AM/PM, as the reference table shows. */
export function formatTime12h(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const hour = h || 0;
  const suffix = hour >= 12 ? "PM" : "AM";
  const hr12 = hour % 12 === 0 ? 12 : hour % 12;
  const mm = String(m ?? 0).padStart(2, "0");
  return `${String(hr12).padStart(2, "0")}:${mm} ${suffix}`;
}

export function shiftTableRows(shifts: ShiftMasterRecord[]): ShiftTableRow[] {
  return shifts.map((s) => {
    let window = mins(s.endTime) - mins(s.startTime);
    if (window <= 0) window += 24 * 60;
    return {
      id: s.id,
      code: s.code,
      shift: s.name,
      type: s.shiftType,
      timing: `${formatTime12h(s.startTime)} - ${formatTime12h(s.endTime)}`,
      duration: `${Math.floor(window / 60)}h ${String(window % 60).padStart(2, "0")}m`,
      location: s.location,
      nightAllowance: s.nightAllowance ? "YES" : "NO",
      status: s.status,
      hasActions: true,
    };
  });
}
