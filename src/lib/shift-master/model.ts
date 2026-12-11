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
  /** IANA Standard Time Zone chosen in wizard step 2 (default Asia/Kolkata) */
  timezone?: string;
  /** departments this shift is scoped to (empty/undefined = all departments) */
  departments?: string[];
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
  /** IANA Standard Time Zone of the shift (catalogue below; India first) */
  timezone: string;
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
    timezone: DEFAULT_SHIFT_TIMEZONE,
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

/* ─── Standard Time Zones (wizard step 2 + clock KPI timezone label) ─── */

export interface TimezoneOption {
  /** IANA zone name, e.g. "Asia/Kolkata" */
  value: string;
  /** human label with GMT offset + abbreviation, e.g. "(GMT+5:30) IST — India" */
  label: string;
}

/** Worldwide IANA Standard Time Zone catalogue (India first, then east→west). */
export const STANDARD_TIMEZONES: TimezoneOption[] = [
  { value: "Asia/Kolkata", label: "(GMT+5:30) IST — Indian Standard Time" },
  { value: "Asia/Karachi", label: "(GMT+5:00) PKT — Pakistan Standard Time" },
  { value: "Asia/Kathmandu", label: "(GMT+5:45) NPT — Nepal Standard Time" },
  { value: "Asia/Dhaka", label: "(GMT+6:00) BST — Bangladesh Standard Time" },
  { value: "Asia/Colombo", label: "(GMT+5:30) +0530 — Sri Lanka Standard Time" },
  { value: "Asia/Dubai", label: "(GMT+4:00) GST — Gulf Standard Time" },
  { value: "Asia/Riyadh", label: "(GMT+3:00) AST — Arabia Standard Time" },
  { value: "Asia/Tehran", label: "(GMT+3:30) IRST — Iran Standard Time" },
  { value: "Asia/Kabul", label: "(GMT+4:30) AFST — Afghanistan Standard Time" },
  { value: "Asia/Tashkent", label: "(GMT+5:00) UZT — Uzbekistan Standard Time" },
  { value: "Asia/Almaty", label: "(GMT+6:00) ALMT — Kazakhstan Standard Time" },
  { value: "Asia/Bangkok", label: "(GMT+7:00) ICT — Indochina Time" },
  { value: "Asia/Jakarta", label: "(GMT+7:00) WIB — Western Indonesia Time" },
  { value: "Asia/Singapore", label: "(GMT+8:00) SGT — Singapore Standard Time" },
  { value: "Asia/Kuala_Lumpur", label: "(GMT+8:00) MYT — Malaysia Standard Time" },
  { value: "Asia/Hong_Kong", label: "(GMT+8:00) HKT — Hong Kong Standard Time" },
  { value: "Asia/Shanghai", label: "(GMT+8:00) CST — China Standard Time" },
  { value: "Asia/Taipei", label: "(GMT+8:00) CST — Taipei Standard Time" },
  { value: "Asia/Manila", label: "(GMT+8:00) PHT — Philippine Standard Time" },
  { value: "Asia/Tokyo", label: "(GMT+9:00) JST — Japan Standard Time" },
  { value: "Asia/Seoul", label: "(GMT+9:00) KST — Korea Standard Time" },
  { value: "Australia/Perth", label: "(GMT+8:00) AWST — Australian Western Time" },
  { value: "Australia/Sydney", label: "(GMT+10:00) AEST — Australian Eastern Time" },
  { value: "Pacific/Auckland", label: "(GMT+12:00) NZST — New Zealand Standard Time" },
  { value: "Pacific/Fiji", label: "(GMT+12:00) FJT — Fiji Standard Time" },
  { value: "Europe/London", label: "(GMT+0:00) GMT — Greenwich Mean Time (UK)" },
  { value: "Europe/Dublin", label: "(GMT+0:00) IST — Ireland Standard Time" },
  { value: "Europe/Lisbon", label: "(GMT+0:00) WET — Western European Time" },
  { value: "Europe/Paris", label: "(GMT+1:00) CET — Central European Time (France)" },
  { value: "Europe/Berlin", label: "(GMT+1:00) CET — Central European Time (Germany)" },
  { value: "Europe/Madrid", label: "(GMT+1:00) CET — Central European Time (Spain)" },
  { value: "Europe/Rome", label: "(GMT+1:00) CET — Central European Time (Italy)" },
  { value: "Europe/Amsterdam", label: "(GMT+1:00) CET — Central European Time (NL)" },
  { value: "Europe/Brussels", label: "(GMT+1:00) CET — Central European Time (Belgium)" },
  { value: "Europe/Zurich", label: "(GMT+1:00) CET — Central European Time (Swiss)" },
  { value: "Europe/Vienna", label: "(GMT+1:00) CET — Central European Time (Austria)" },
  { value: "Europe/Prague", label: "(GMT+1:00) CET — Central European Time (Czech)" },
  { value: "Europe/Warsaw", label: "(GMT+1:00) CET — Central European Time (Poland)" },
  { value: "Europe/Stockholm", label: "(GMT+1:00) CET — Central European Time (Sweden)" },
  { value: "Europe/Oslo", label: "(GMT+1:00) CET — Central European Time (Norway)" },
  { value: "Europe/Copenhagen", label: "(GMT+1:00) CET — Central European Time (Denmark)" },
  { value: "Europe/Helsinki", label: "(GMT+2:00) EET — Eastern European Time (Finland)" },
  { value: "Europe/Athens", label: "(GMT+2:00) EET — Eastern European Time (Greece)" },
  { value: "Europe/Bucharest", label: "(GMT+2:00) EET — Eastern European Time (Romania)" },
  { value: "Europe/Kyiv", label: "(GMT+2:00) EET — Eastern European Time (Ukraine)" },
  { value: "Europe/Istanbul", label: "(GMT+3:00) TRT — Turkey Time" },
  { value: "Europe/Moscow", label: "(GMT+3:00) MSK — Moscow Standard Time" },
  { value: "Africa/Cairo", label: "(GMT+2:00) EET — Egypt Standard Time" },
  { value: "Africa/Lagos", label: "(GMT+1:00) WAT — West Africa Time" },
  { value: "Africa/Johannesburg", label: "(GMT+2:00) SAST — South Africa Standard Time" },
  { value: "Africa/Nairobi", label: "(GMT+3:00) EAT — East Africa Time" },
  { value: "Africa/Casablanca", label: "(GMT+1:00) +01 — Morocco Standard Time" },
  { value: "Atlantic/Reykjavik", label: "(GMT+0:00) GMT — Iceland Time" },
  { value: "America/Sao_Paulo", label: "(GMT-3:00) BRT — Brasília Time (Brazil)" },
  { value: "America/Argentina/Buenos_Aires", label: "(GMT-3:00) ART — Argentina Time" },
  { value: "America/Bogota", label: "(GMT-5:00) COT — Colombia Time" },
  { value: "America/Lima", label: "(GMT-5:00) PET — Peru Time" },
  { value: "America/Santiago", label: "(GMT-4:00) CLT — Chile Standard Time" },
  { value: "America/Mexico_City", label: "(GMT-6:00) CST — Mexico Time" },
  { value: "America/New_York", label: "(GMT-5:00) EST — Eastern Time (US/Canada)" },
  { value: "America/Toronto", label: "(GMT-5:00) EST — Eastern Time (Canada)" },
  { value: "America/Chicago", label: "(GMT-6:00) CST — Central Time (US/Canada)" },
  { value: "America/Denver", label: "(GMT-7:00) MST — Mountain Time (US/Canada)" },
  { value: "America/Phoenix", label: "(GMT-7:00) MST — Mountain Time (Arizona)" },
  { value: "America/Los_Angeles", label: "(GMT-8:00) PST — Pacific Time (US/Canada)" },
  { value: "America/Vancouver", label: "(GMT-8:00) PST — Pacific Time (Canada)" },
  { value: "America/Anchorage", label: "(GMT-9:00) AKST — Alaska Time" },
  { value: "Pacific/Honolulu", label: "(GMT-10:00) HST — Hawaii Standard Time" },
  { value: "UTC", label: "(GMT+0:00) UTC — Coordinated Universal Time" },
];

/** Human meta for an IANA zone: GMT offset, abbreviation, long label. */
export function timezoneMeta(zone: string | undefined | null): {
  gmt: string;
  abbrev: string;
  label: string;
} {
  const hit = STANDARD_TIMEZONES.find((z) => z.value === zone);
  if (hit) {
    // "(GMT+5:30) IST — Indian Standard Time" → parts
    const gmt = hit.label.slice(0, hit.label.indexOf(")") + 1); // "(GMT+5:30)"
    const rest = hit.label.slice(hit.label.indexOf(")") + 1).trim();
    const abbrev = rest.split(" ")[0] || "—"; // "IST"
    const longLabel = rest.slice(rest.indexOf("—") + 1).trim();
    return { gmt, abbrev, label: longLabel || hit.label };
  }
  // Unknown zone: derive a readable label from the zone name itself
  const pretty = (zone || "UTC").split("/").pop()?.replace(/_/g, " ") || "UTC";
  return { gmt: "—", abbrev: pretty.toUpperCase().slice(0, 5), label: pretty };
}

/** Default zone when a shift has none stored (backwards compatibility). */
export const DEFAULT_SHIFT_TIMEZONE = "Asia/Kolkata";

/* ─── Time-of-day buckets (clock KPI icon + graphic selection) ─── */

export type TimeOfDayBucket = "morning" | "afternoon" | "evening" | "night";

/**
 * Bucket a "HH:MM" clock time into morning/afternoon/evening/night by the
 * actual wall-clock time (NOT the shift name):
 *   morning   05:00–11:29   (half sun rising)
 *   afternoon 11:30–16:59   (full sun)
 *   evening   17:00–19:59   (sunset)
 *   night     20:00–04:59   (moon + stars)
 */
export function timeOfDayBucket(hhmm: string): TimeOfDayBucket {
  const m = mins(hhmm || "00:00");
  if (m >= 5 * 60 && m < 11 * 60 + 30) return "morning";   // 05:00 – 11:29
  if (m >= 11 * 60 + 30 && m < 17 * 60) return "afternoon"; // 11:30 – 16:59
  if (m >= 17 * 60 && m < 20 * 60) return "evening";        // 17:00 – 19:59
  return "night";                                             // 20:00 – 04:59
}

/** The clock-card time-of-day for a shift — derived from its START time only. */
export function clockTimeOfDay(s: ShiftMasterRecord): TimeOfDayBucket {
  return timeOfDayBucket(s.startTime);
}

/* ─── Clock-card color graphics per bucket ─── */

export interface ClockGraphicSpec {
  bucket: TimeOfDayBucket | "neutral";
  /** card background gradient (CSS) */
  gradient: string;
  /** lucide icon name rendered beside the shift name */
  icon: string;
  /** accent text color on the gradient card */
  accent: string;
  /** night cards twinkle with stars */
  stars?: boolean;
}

/** Visual system for the two clock KPI cards, one per time-of-day bucket. */
export const CLOCK_GRAPHICS: Record<TimeOfDayBucket, ClockGraphicSpec> = {
  morning: {
    bucket: "morning",
    // half sun peaking with a warm shine ramping into the day
    gradient: "linear-gradient(135deg, #FFF7E0 0%, #FFE7A8 45%, #FFD98F 100%)",
    icon: "Sunrise",
    accent: "#B45309",
    stars: false,
  },
  afternoon: {
    bucket: "afternoon",
    // full high-noon sun, bright sky
    gradient: "linear-gradient(135deg, #E8F4FF 0%, #BBE3FF 45%, #8EC9FF 100%)",
    icon: "Sun",
    accent: "#0369A1",
    stars: false,
  },
  evening: {
    bucket: "evening",
    // sunset sinking behind the horizon, amber→dusk
    gradient: "linear-gradient(135deg, #FFF1E0 0%, #FFC98F 40%, #E8927C 80%, #7C5299 100%)",
    icon: "Sunset",
    accent: "#9A3412",
    stars: false,
  },
  night: {
    bucket: "night",
    // moonlit indigo sky with twinkling stars
    gradient: "linear-gradient(135deg, #1E2A52 0%, #27346B 55%, #3D4E8F 100%)",
    icon: "MoonStar",
    accent: "#C7D2FE",
    stars: true,
  },
};

/** Neutral card for "no shift running" states. */
export const CLOCK_GRAPHIC_NEUTRAL: ClockGraphicSpec = {
  bucket: "neutral",
  gradient: "linear-gradient(135deg, #F8FAFC 0%, #EEF2F7 100%)",
  icon: "Clock",
  accent: "#64748B",
  stars: false,
};

/** Resolve the clock-card graphic for a shift (or the neutral one when null). */
export function clockGraphicForShift(s: ShiftMasterRecord | null): ClockGraphicSpec {
  if (!s) return CLOCK_GRAPHIC_NEUTRAL;
  return CLOCK_GRAPHICS[clockTimeOfDay(s)];
}

/* ─── Table filters (search + type + department) ─── */

export interface ShiftFilterState {
  search?: string;
  type?: string;
  department?: string;
}

/** Filter the created-shifts list by search (name/code), type and department. */
export function filterShifts(shifts: ShiftMasterRecord[], f: ShiftFilterState): ShiftMasterRecord[] {
  const q = (f.search || "").trim().toLowerCase();
  const type = (f.type || "").trim();
  const dept = (f.department || "").trim();
  return shifts.filter((s) => {
    if (q && !s.name.toLowerCase().includes(q) && !s.code.toLowerCase().includes(q)) return false;
    if (type && s.shiftType !== type) return false;
    if (dept) {
      const scope = s.departments || [];
      // unscoped shifts (no departments) apply to every department
      if (scope.length > 0 && !scope.includes(dept)) return false;
    }
    return true;
  });
}

/* ─── CSV export / import contract (the Created Shifts list) ─── */

const csvEscape = (v: string): string => {
  const s = String(v ?? "");
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Export the list of created shifts as CSV (header row + one row per shift). */
export function exportShiftsCsv(shifts: ShiftMasterRecord[]): string {
  const header = "Shift Code,Shift Name,Type,Start Time,End Time,Break,Location / Branch,Night Allowance,Status,Time Zone";
  const lines = [header];
  for (const s of shifts) {
    lines.push([
      csvEscape(s.code),
      csvEscape(s.name),
      csvEscape(s.shiftType),
      csvEscape(s.startTime),
      csvEscape(s.endTime),
      csvEscape(s.breaks),
      csvEscape(s.location),
      csvEscape(s.nightAllowance ? "YES" : "NO"),
      csvEscape(s.status),
      csvEscape(s.timezone || DEFAULT_SHIFT_TIMEZONE),
    ].join(","));
  }
  return lines.join("\r\n") + "\r\n";
}

/** Parse an import CSV back into partial shift records (round-trip contract). */
export function parseShiftsCsv(csv: string): Partial<ShiftMasterRecord>[] {
  const rows = csv.trim().split(/\r?\n/);
  if (rows.length < 2) return [];
  const out: Partial<ShiftMasterRecord>[] = [];
  for (const line of rows.slice(1)) {
    const cells = line.split(",");
    if (cells.length < 5) continue;
    out.push({
      code: cells[0]?.trim() || "",
      name: cells[1]?.trim() || "",
      shiftType: cells[2]?.trim() || "fixed",
      startTime: cells[3]?.trim() || "09:00",
      endTime: cells[4]?.trim() || "18:00",
    });
  }
  return out;
}

/* ─── "Go to assign shift" section (below the Created Shifts table) ─── */

export const GO_TO_ASSIGN_SHIFT = {
  href: "/attendance/shift-assignments",
  title: "Go to Assign Shift",
  description:
    "This section redirects you to the Shift Assignment sub-module, where you can assign these created shifts to employees, departments, branches and rotations.",
} as const;
