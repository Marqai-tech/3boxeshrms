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
  // Standard Time Zone must be a real IANA zone offered by the catalogue
  // (or the default) — invalid continent/country combos resolve to null
  // before reaching here, so an unknown string means a bad selection.
  const tz = d.timezone || DEFAULT_SHIFT_TIMEZONE;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
  } catch {
    errors.push("Standard Time Zone must be a valid IANA time zone");
  }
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

/* ════════════════════════════════════════════════════════════════════════
 * Shift Creation redesign — continent/country standard time zones,
 * attendance-policy → wizard-field mapping, edit round-trip, preview
 * sections, right-side field explanations, Clock-In-TZ KPI and Intl-based
 * zone math. See ./model.wizard.test.ts.
 * ════════════════════════════════════════════════════════════════════════ */

/* ─── Continent / country standard time zones (wizard step 2) ─── */

export interface TimezoneCountry {
  /** country display name, e.g. "India" */
  country: string;
  /** zones offered for that country */
  zones: TimezoneOption[];
}

export interface TimezoneContinent {
  /** continent display name, e.g. "Asia" */
  continent: string;
  countries: TimezoneCountry[];
}

const zone = (value: string, label: string): TimezoneOption => ({ value, label });

/**
 * Standard Time Zones organised continent-wise, then country-wise (from the
 * user's list). India is the first country under Asia (default selection).
 * Zone values are the same IANA names used by STANDARD_TIMEZONES, so
 * timezoneMeta() keeps working for any selected zone.
 */
export const TIMEZONE_CONTINENTS: TimezoneContinent[] = [
  {
    continent: "Asia",
    countries: [
      {
        country: "India",
        zones: [
          zone("Asia/Kolkata", "(GMT+5:30) IST — Indian Standard Time"),
          zone("Asia/Calcutta", "(GMT+5:30) IST — Indian Standard Time (legacy)"),
        ],
      },
      { country: "Pakistan", zones: [zone("Asia/Karachi", "(GMT+5:00) PKT — Pakistan Standard Time")] },
      { country: "Nepal", zones: [zone("Asia/Kathmandu", "(GMT+5:45) NPT — Nepal Standard Time")] },
      { country: "Bangladesh", zones: [zone("Asia/Dhaka", "(GMT+6:00) BST — Bangladesh Standard Time")] },
      { country: "Sri Lanka", zones: [zone("Asia/Colombo", "(GMT+5:30) +0530 — Sri Lanka Standard Time")] },
      { country: "United Arab Emirates", zones: [zone("Asia/Dubai", "(GMT+4:00) GST — Gulf Standard Time")] },
      { country: "Saudi Arabia", zones: [zone("Asia/Riyadh", "(GMT+3:00) AST — Arabia Standard Time")] },
      { country: "Iran", zones: [zone("Asia/Tehran", "(GMT+3:30) IRST — Iran Standard Time")] },
      { country: "Afghanistan", zones: [zone("Asia/Kabul", "(GMT+4:30) AFST — Afghanistan Standard Time")] },
      { country: "Uzbekistan", zones: [zone("Asia/Tashkent", "(GMT+5:00) UZT — Uzbekistan Standard Time")] },
      { country: "Kazakhstan", zones: [zone("Asia/Almaty", "(GMT+6:00) ALMT — Kazakhstan Standard Time")] },
      { country: "Thailand", zones: [zone("Asia/Bangkok", "(GMT+7:00) ICT — Indochina Time")] },
      { country: "Indonesia", zones: [
        zone("Asia/Jakarta", "(GMT+7:00) WIB — Western Indonesia Time"),
        zone("Asia/Makassar", "(GMT+8:00) WITA — Central Indonesia Time"),
        zone("Asia/Jayapura", "(GMT+9:00) WIT — Eastern Indonesia Time"),
      ] },
      { country: "Singapore", zones: [zone("Asia/Singapore", "(GMT+8:00) SGT — Singapore Standard Time")] },
      { country: "Malaysia", zones: [zone("Asia/Kuala_Lumpur", "(GMT+8:00) MYT — Malaysia Standard Time")] },
      { country: "Hong Kong", zones: [zone("Asia/Hong_Kong", "(GMT+8:00) HKT — Hong Kong Time")] },
      { country: "China", zones: [
        zone("Asia/Shanghai", "(GMT+8:00) CST — China Standard Time"),
        zone("Asia/Urumqi", "(GMT+6:00) +06 — Xinjiang Time"),
      ] },
      { country: "Taiwan", zones: [zone("Asia/Taipei", "(GMT+8:00) CST — Taipei Standard Time")] },
      { country: "Philippines", zones: [zone("Asia/Manila", "(GMT+8:00) PHT — Philippine Standard Time")] },
      { country: "Japan", zones: [zone("Asia/Tokyo", "(GMT+9:00) JST — Japan Standard Time")] },
      { country: "South Korea", zones: [zone("Asia/Seoul", "(GMT+9:00) KST — Korea Standard Time")] },
      { country: "Vietnam", zones: [zone("Asia/Ho_Chi_Minh", "(GMT+7:00) ICT — Vietnam Time")] },
      { country: "Myanmar", zones: [zone("Asia/Yangon", "(GMT+6:30) MMT — Myanmar Time")] },
      { country: "Qatar", zones: [zone("Asia/Qatar", "(GMT+3:00) AST — Arabia Standard Time")] },
      { country: "Oman", zones: [zone("Asia/Muscat", "(GMT+4:00) GST — Gulf Standard Time")] },
      { country: "Kuwait", zones: [zone("Asia/Kuwait", "(GMT+3:00) AST — Arabia Standard Time")] },
      { country: "Israel", zones: [zone("Asia/Jerusalem", "(GMT+2:00) IST — Israel Standard Time")] },
      { country: "Turkey", zones: [zone("Europe/Istanbul", "(GMT+3:00) TRT — Turkey Time")] },
    ],
  },
  {
    continent: "Europe",
    countries: [
      { country: "United Kingdom", zones: [zone("Europe/London", "(GMT+0:00) GMT — Greenwich Mean Time (UK)")] },
      { country: "Ireland", zones: [zone("Europe/Dublin", "(GMT+0:00) IST — Ireland Standard Time")] },
      { country: "Portugal", zones: [zone("Europe/Lisbon", "(GMT+0:00) WET — Western European Time")] },
      { country: "France", zones: [zone("Europe/Paris", "(GMT+1:00) CET — Central European Time (France)")] },
      { country: "Germany", zones: [zone("Europe/Berlin", "(GMT+1:00) CET — Central European Time (Germany)")] },
      { country: "Spain", zones: [zone("Europe/Madrid", "(GMT+1:00) CET — Central European Time (Spain)")] },
      { country: "Italy", zones: [zone("Europe/Rome", "(GMT+1:00) CET — Central European Time (Italy)")] },
      { country: "Netherlands", zones: [zone("Europe/Amsterdam", "(GMT+1:00) CET — Central European Time (NL)")] },
      { country: "Belgium", zones: [zone("Europe/Brussels", "(GMT+1:00) CET — Central European Time (Belgium)")] },
      { country: "Switzerland", zones: [zone("Europe/Zurich", "(GMT+1:00) CET — Central European Time (Swiss)")] },
      { country: "Austria", zones: [zone("Europe/Vienna", "(GMT+1:00) CET — Central European Time (Austria)")] },
      { country: "Czech Republic", zones: [zone("Europe/Prague", "(GMT+1:00) CET — Central European Time (Czech)")] },
      { country: "Poland", zones: [zone("Europe/Warsaw", "(GMT+1:00) CET — Central European Time (Poland)")] },
      { country: "Sweden", zones: [zone("Europe/Stockholm", "(GMT+1:00) CET — Central European Time (Sweden)")] },
      { country: "Norway", zones: [zone("Europe/Oslo", "(GMT+1:00) CET — Central European Time (Norway)")] },
      { country: "Denmark", zones: [zone("Europe/Copenhagen", "(GMT+1:00) CET — Central European Time (Denmark)")] },
      { country: "Finland", zones: [zone("Europe/Helsinki", "(GMT+2:00) EET — Eastern European Time (Finland)")] },
      { country: "Greece", zones: [zone("Europe/Athens", "(GMT+2:00) EET — Eastern European Time (Greece)")] },
      { country: "Romania", zones: [zone("Europe/Bucharest", "(GMT+2:00) EET — Eastern European Time (Romania)")] },
      { country: "Ukraine", zones: [zone("Europe/Kyiv", "(GMT+2:00) EET — Eastern European Time (Ukraine)")] },
      { country: "Russia", zones: [
        zone("Europe/Moscow", "(GMT+3:00) MSK — Moscow Standard Time"),
        zone("Europe/Samara", "(GMT+4:00) +04 — Samara Time"),
        zone("Asia/Yekaterinburg", "(GMT+5:00) YEKT — Yekaterinburg Time"),
      ] },
      { country: "Iceland", zones: [zone("Atlantic/Reykjavik", "(GMT+0:00) GMT — Iceland Time")] },
    ],
  },
  {
    continent: "Africa",
    countries: [
      { country: "Egypt", zones: [zone("Africa/Cairo", "(GMT+2:00) EET — Egypt Standard Time")] },
      { country: "Nigeria", zones: [zone("Africa/Lagos", "(GMT+1:00) WAT — West Africa Time")] },
      { country: "South Africa", zones: [zone("Africa/Johannesburg", "(GMT+2:00) SAST — South Africa Standard Time")] },
      { country: "Kenya", zones: [zone("Africa/Nairobi", "(GMT+3:00) EAT — East Africa Time")] },
      { country: "Morocco", zones: [zone("Africa/Casablanca", "(GMT+1:00) +01 — Morocco Standard Time")] },
      { country: "Ethiopia", zones: [zone("Africa/Addis_Ababa", "(GMT+3:00) EAT — East Africa Time")] },
      { country: "Ghana", zones: [zone("Africa/Accra", "(GMT+0:00) GMT — Ghana Mean Time")] },
      { country: "Tanzania", zones: [zone("Africa/Dar_es_Salaam", "(GMT+3:00) EAT — East Africa Time")] },
      { country: "Uganda", zones: [zone("Africa/Kampala", "(GMT+3:00) EAT — East Africa Time")] },
      { country: "Zimbabwe", zones: [zone("Africa/Harare", "(GMT+2:00) CAT — Central Africa Time")] },
    ],
  },
  {
    continent: "North America",
    countries: [
      { country: "United States", zones: [
        zone("America/New_York", "(GMT-5:00) EST — Eastern Time (US)"),
        zone("America/Chicago", "(GMT-6:00) CST — Central Time (US)"),
        zone("America/Denver", "(GMT-7:00) MST — Mountain Time (US)"),
        zone("America/Phoenix", "(GMT-7:00) MST — Mountain Time (Arizona)"),
        zone("America/Los_Angeles", "(GMT-8:00) PST — Pacific Time (US)"),
        zone("America/Anchorage", "(GMT-9:00) AKST — Alaska Time"),
        zone("Pacific/Honolulu", "(GMT-10:00) HST — Hawaii Standard Time"),
      ] },
      { country: "Canada", zones: [
        zone("America/Toronto", "(GMT-5:00) EST — Eastern Time (Canada)"),
        zone("America/Vancouver", "(GMT-8:00) PST — Pacific Time (Canada)"),
        zone("America/Edmonton", "(GMT-7:00) MST — Mountain Time (Canada)"),
        zone("America/Halifax", "(GMT-4:00) AST — Atlantic Time (Canada)"),
      ] },
      { country: "Mexico", zones: [
        zone("America/Mexico_City", "(GMT-6:00) CST — Mexico Time"),
        zone("America/Tijuana", "(GMT-8:00) PST — Pacific Time (Mexico)"),
      ] },
      { country: "Costa Rica", zones: [zone("America/Costa_Rica", "(GMT-6:00) CST — Costa Rica Time")] },
      { country: "Jamaica", zones: [zone("America/Jamaica", "(GMT-5:00) EST — Jamaica Time")] },
      { country: "Panama", zones: [zone("America/Panama", "(GMT-5:00) EST — Panama Time")] },
      { country: "Guatemala", zones: [zone("America/Guatemala", "(GMT-6:00) CST — Guatemala Time")] },
    ],
  },
  {
    continent: "South America",
    countries: [
      { country: "Brazil", zones: [
        zone("America/Sao_Paulo", "(GMT-3:00) BRT — Brasília Time"),
        zone("America/Manaus", "(GMT-4:00) AMT — Amazon Time"),
        zone("America/Noronha", "(GMT-2:00) FNT — Fernando de Noronha Time"),
      ] },
      { country: "Argentina", zones: [zone("America/Argentina/Buenos_Aires", "(GMT-3:00) ART — Argentina Time")] },
      { country: "Chile", zones: [zone("America/Santiago", "(GMT-4:00) CLT — Chile Standard Time")] },
      { country: "Colombia", zones: [zone("America/Bogota", "(GMT-5:00) COT — Colombia Time")] },
      { country: "Peru", zones: [zone("America/Lima", "(GMT-5:00) PET — Peru Time")] },
      { country: "Bolivia", zones: [zone("America/La_Paz", "(GMT-4:00) BOT — Bolivia Time")] },
      { country: "Ecuador", zones: [zone("America/Guayaquil", "(GMT-5:00) ECT — Ecuador Time")] },
      { country: "Uruguay", zones: [zone("America/Montevideo", "(GMT-3:00) UYT — Uruguay Time")] },
      { country: "Paraguay", zones: [zone("America/Asuncion", "(GMT-4:00) PYT — Paraguay Time")] },
      { country: "Venezuela", zones: [zone("America/Caracas", "(GMT-4:00) VET — Venezuela Time")] },
    ],
  },
  {
    continent: "Australia",
    countries: [
      { country: "Australia", zones: [
        zone("Australia/Perth", "(GMT+8:00) AWST — Australian Western Time"),
        zone("Australia/Adelaide", "(GMT+9:30) ACST — Australian Central Time"),
        zone("Australia/Sydney", "(GMT+10:00) AEST — Australian Eastern Time"),
        zone("Australia/Brisbane", "(GMT+10:00) AEST — Australian Eastern Time (QLD)"),
        zone("Australia/Darwin", "(GMT+9:30) ACST — Australian Central Time (NT)"),
        zone("Australia/Hobart", "(GMT+10:00) AEST — Australian Eastern Time (TAS)"),
      ] },
      { country: "New Zealand", zones: [zone("Pacific/Auckland", "(GMT+12:00) NZST — New Zealand Standard Time")] },
      { country: "Fiji", zones: [zone("Pacific/Fiji", "(GMT+12:00) FJT — Fiji Time")] },
      { country: "Papua New Guinea", zones: [zone("Pacific/Port_Moresby", "(GMT+10:00) PGT — Papua New Guinea Time")] },
    ],
  },
];

/** Every zone value offered anywhere in the continent catalogue. */
const CATALOGUE_ZONE_VALUES = new Set<string>(
  TIMEZONE_CONTINENTS.flatMap((c) => c.countries.flatMap((cty) => cty.zones.map((z) => z.value))),
);

/** Countries of one continent (dependency-aware dropdown population). */
export function countriesForContinent(continent: string): TimezoneCountry[] {
  return TIMEZONE_CONTINENTS.find((c) => c.continent === continent)?.countries ?? [];
}

/** Zone options for one country of one continent (dependent dropdown #2). */
export function timezoneOptionsForCountry(continent: string, country: string): TimezoneOption[] {
  return countriesForContinent(continent).find((c) => c.country === country)?.zones ?? [];
}

/** The three-level selection state driving the wizard step-2 selects. */
export interface TimezoneSelection {
  continent: string;
  country: string;
  zone: string;
}

/**
 * Validate a continent+country+zone combination and return the IANA zone
 * value. Invalid combinations (zone not offered in that country/continent)
 * return null — the caller keeps the previous valid selection.
 */
export function resolveTimezoneFromSelection(sel: TimezoneSelection): string | null {
  const zones = timezoneOptionsForCountry(sel.continent, sel.country);
  const hit = zones.find((z) => z.value === sel.zone);
  return hit ? hit.value : null;
}

/** Reverse lookup: which continent/country offers this zone? (edit round-trip) */
export function continentForTimezone(
  zoneValue: string,
): { continent: string; country: string } | null {
  for (const c of TIMEZONE_CONTINENTS) {
    for (const cty of c.countries) {
      if (cty.zones.some((z) => z.value === zoneValue)) {
        return { continent: c.continent, country: cty.country };
      }
    }
  }
  return null;
}

/* ─── Attendance-policy → wizard-field mapping (screens 2, 3, 4) ─── */

/** Dropdown label for a saved AttendancePolicyVersion row. */
export function policyLabel(row: Record<string, unknown>): string {
  const code = String(row.policyCode ?? "");
  const ver = String(row.version ?? "v1");
  const name = String(row.name ?? "");
  return name ? `${code} ${ver} — ${name}` : `${code} ${ver}`;
}

const num = (v: unknown, fallback: number): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};
const minutesToHours = (m: unknown, fallback: number): number => {
  const n = num(m, NaN);
  return Number.isFinite(n) ? Math.round((n / 60) * 10) / 10 : fallback;
};
const minutesToHHMM = (m: unknown, fallback: string): string => {
  const n = num(m, NaN);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(Math.round(n % 60)).padStart(2, "0")}`;
};

/** Map a policy earlyLogin/earlyLogout action label onto the wizard vocab. */
const mapEarlyAction = (policyAction: string | undefined, wizardChoices: readonly string[], fallback: string): string => {
  if (!policyAction) return fallback;
  const normalized = policyAction.toLowerCase();
  const direct = wizardChoices.find((c) => c.toLowerCase() === normalized);
  if (direct) return direct;
  if (normalized.includes("ignore") || normalized.includes("count from shift start")) {
    return wizardChoices.find((c) => c.toLowerCase().includes("count from the start")) || fallback;
  }
  if (normalized.includes("half")) return wizardChoices.find((c) => c.toLowerCase().includes("half-day")) || fallback;
  if (normalized.includes("lop") || normalized.includes("deduction")) {
    return wizardChoices.find((c) => c.toLowerCase().includes("half-day")) || fallback;
  }
  if (normalized.includes("block")) return wizardChoices.find((c) => c.toLowerCase().includes("block")) || fallback;
  if (normalized.includes("exception") || normalized.includes("regularis")) {
    return wizardChoices.find((c) => c.toLowerCase().includes("count from actual")) || fallback;
  }
  return fallback;
};

/** Policy deduction action → wizard dropdown choice. */
const mapDeductionAction = (a: string | undefined, fallback: string): string => {
  if (!a) return fallback;
  const n = a.toLowerCase();
  if (n.includes("half")) return "Half-day";
  if (n.includes("lop")) return "Half-day";
  if (n.includes("full")) return "Full-day";
  if (n.includes("no")) return "None";
  return fallback;
};

/**
 * Screen 2 — apply a policy's "Working Hours & Evaluation" section to the
 * timing fields. Start/end times and the shift's own timezone are NEVER
 * overwritten (the policy fills duration/break/cross-midnight semantics).
 */
export function applyPolicyToTimingFields(
  d: ShiftWizardDraft,
  row: Record<string, unknown>,
): ShiftWizardDraft {
  if (!row) return d;
  const w = (row.workingHours ?? {}) as Record<string, unknown>;
  const out: ShiftWizardDraft = { ...d };
  const minFull = num(w.minFullDayMinutes, 0);
  if (minFull > 0) out.minimumDailyHours = minutesToHHMM(minFull, d.minimumDailyHours);
  const policyBreak = num(w.policyBreakMinutes, 0);
  if (policyBreak > 0 && out.breaks.length > 0) {
    out.breaks = out.breaks.map((b, i) =>
      i === 0 ? { ...b, maxMinutes: Math.round(policyBreak) } : b,
    );
  }
  if (w.crossMidnightAttribution === "Shift end (next date)") out.overnight = true;
  return out;
}

/**
 * Screen 3 — apply the policy's "Grace, Late and Early Logs" section
 * (the early sub-section is stored inside graceLateJson on saved rows).
 */
export function applyPolicyToGraceFields(
  d: ShiftWizardDraft,
  row: Record<string, unknown>,
): ShiftWizardDraft {
  if (!row) return d;
  const g = (row.graceLate ?? {}) as Record<string, unknown>;
  const early = (g.early ?? {}) as Record<string, unknown>;
  const out: ShiftWizardDraft = { ...d };
  out.gracePeriod = num(g.gracePeriodMinutes, d.gracePeriod);
  out.lateMarkWindow = num(g.lateMarkWindowMinutes, d.lateMarkWindow);
  out.allowedLateCount = num(g.allowedLateCount, d.allowedLateCount);
  out.halfDayIfLateBeyond = num(g.halfDayIfLateBeyondMinutes, d.halfDayIfLateBeyond);
  out.deductionAction = mapDeductionAction(String(g.deductionAction ?? ""), d.deductionAction);
  out.earlyLoginBuffer = num(early.earlyLoginBufferMinutes, d.earlyLoginBuffer);
  out.earlyLoginAction = mapEarlyAction(
    String(early.earlyLoginAction ?? ""),
    ["None — count from the start", "Count from actual login", "Block before buffer"],
    d.earlyLoginAction,
  );
  out.earlyLogoutBuffer = num(early.earlyLogoutBufferMinutes, d.earlyLogoutBuffer);
  out.earlyLogoutAction = mapDeductionAction(String(early.earlyLogoutAction ?? ""), d.earlyLogoutAction);
  return out;
}

/**
 * Screen 4 — apply the policy's "Overtime" section. A policy carrying OT
 * thresholds enables OT for the shift; buffer/thresholds convert
 * minutes → hours.
 */
export function applyPolicyToOvertimeFields(
  d: ShiftWizardDraft,
  row: Record<string, unknown>,
): ShiftWizardDraft {
  if (!row) return d;
  const o = (row.overtime ?? {}) as Record<string, unknown>;
  const out: ShiftWizardDraft = { ...d };
  out.otBufferAfterShiftEnd = minutesToHours(o.otBufferMinutes, d.otBufferAfterShiftEnd);
  out.dailyOtThreshold = minutesToHours(o.dailyThresholdMinutes, d.dailyOtThreshold);
  // weekly threshold: policy stores weekly minutes; wizard caps at 168 h
  const weekly = minutesToHours(o.weeklyThresholdMinutes, d.weeklyOtThreshold);
  out.weeklyOtThreshold = Math.min(weekly, 168);
  out.otEnabled = true;
  const method = String(o.calculationMethod ?? "");
  if (method.includes("full-day")) out.overtimeCalculationMethod = "Fixed hours per week";
  else if (method.includes("roster") || method.includes("punch-out")) out.overtimeCalculationMethod = "Dynamic roster based";
  else if (method) out.overtimeCalculationMethod = "Standard";
  const name = row.name ? policyLabel(row) : "";
  if (name) out.otPolicy = name;
  return out;
}

/* ─── Edit round-trip: saved shift record → wizard draft ─── */

/** Normalise one API shift row into the read-model record the page uses. */
export function shiftRecordFromApi(row: Record<string, unknown>): ShiftMasterRecord {
  const type = String(row.type ?? "fixed");
  const shiftType =
    type === "night" ? "Night" : type === "flexible" ? "Flexible" : type === "rotating" ? "Rotational" : "General";
  const otThresholdMinutes = num(row.otThresholdMinutes, 480);
  const rec: ShiftMasterRecord & { [k: string]: unknown } = {
    id: String(row.id ?? ""),
    name: String(row.name ?? ""),
    code: String(row.code ?? ""),
    shiftType,
    startTime: String(row.startTime ?? "09:00"),
    endTime: String(row.endTime ?? "18:00"),
    breaks: String(row.breakDuration ?? "60"),
    location: "All Branches",
    nightAllowance: row.nightAllowanceApplicable === true,
    status: String(row.status ?? "active"),
    timezone: String(row.timezone ?? DEFAULT_SHIFT_TIMEZONE),
    /* raw columns carried through for draftFromShiftRecord: */
    crossMidnight: row.crossMidnight === true,
    breakIntervals: row.breakIntervals ?? null,
    graceTime: num(row.graceTime, 15),
    lateInGrace: num(row.lateInGrace, 15),
    earlyInGrace: num(row.earlyInGrace, 15),
    earlyOutGrace: num(row.earlyOutGrace, 15),
    lateMarkWindow: num(row.lateMarkWindow, num(row.lateInGrace, 15)),
    allowedLateCount: num(row.allowedLateCount, 3),
    halfDayIfLateBeyond: num(row.halfDayIfLateBeyond, 30),
    earlyLoginBuffer: num(row.earlyInGrace, 15),
    earlyLogoutBuffer: num(row.earlyOutGrace, 15),
    nightAllowanceApplicable: row.nightAllowanceApplicable === true,
    otEnabled: row.otEnabled === true,
    otBufferAfterShiftEnd: num(row.otBufferAfterShiftEnd, 0),
    dailyOtThreshold: Math.round(otThresholdMinutes / 60) || 8,
    weeklyOtThreshold: num(row.weeklyOtThreshold, 40),
    otPolicy: typeof row.otPolicy === "string" ? row.otPolicy : "",
    overtimeCalculationMethod:
      typeof row.overtimeCalculationMethod === "string" ? row.overtimeCalculationMethod : "Standard",
    deductionAction: typeof row.deductionAction === "string" ? row.deductionAction : "Half-day",
    earlyLoginAction: typeof row.earlyLoginAction === "string" ? row.earlyLoginAction : "None — count from the start",
    earlyLogoutAction: typeof row.earlyLogoutAction === "string" ? row.earlyLogoutAction : "Half-day",
    minimumDailyHours: typeof row.minimumDailyHours === "string" ? row.minimumDailyHours : "08:00",
    companyBranch: typeof row.companyBranch === "string" ? row.companyBranch : "Office — Ahmedabad HO",
    companyId: String(row.companyId ?? ""),
  };
  return rec;
}

/** Load a saved shift's values into a wizard draft (the full-page edit flow). */
export function draftFromShiftRecord(rec: ShiftMasterRecord): ShiftWizardDraft {
  const raw = rec as ShiftMasterRecord & { [k: string]: unknown };
  const breaks = Array.isArray(raw.breakIntervals)
    ? (raw.breakIntervals as Array<Record<string, unknown>>).map((b) => ({
        name: String(b.name ?? "Break"),
        start: String(b.start ?? "00:00"),
        end: String(b.end ?? "00:00"),
        maxMinutes: num(b.maxMinutes, 30),
      }))
    : [];
  const d = createDefaultWizardDraft();
  const otPolicyRaw = String(raw.otPolicy ?? "");
  return {
    ...d,
    shiftName: rec.name,
    shiftCode: rec.code,
    shiftType: rec.shiftType === "Night" ? "Night" : rec.shiftType === "Flexible" ? "Flexible" : rec.shiftType === "Rotational" ? "Rotational" : "General",
    companyBranch: typeof raw.companyBranch === "string" ? raw.companyBranch : d.companyBranch,
    status: rec.status === "inactive" ? "inactive" : "active",
    startTime: rec.startTime,
    endTime: rec.endTime,
    overnight: raw.crossMidnight === true,
    timezone: rec.timezone || DEFAULT_SHIFT_TIMEZONE,
    breaks: breaks.length ? breaks : d.breaks,
    minimumDailyHours: typeof raw.minimumDailyHours === "string" ? (raw.minimumDailyHours as string) : d.minimumDailyHours,
    gracePeriod: num(raw.graceTime, d.gracePeriod),
    lateMarkWindow: num(raw.lateMarkWindow, num(raw.lateInGrace, d.lateMarkWindow)),
    allowedLateCount: num(raw.allowedLateCount, d.allowedLateCount),
    deductionAction: typeof raw.deductionAction === "string" ? (raw.deductionAction as string) : d.deductionAction,
    halfDayIfLateBeyond: num(raw.halfDayIfLateBeyond, d.halfDayIfLateBeyond),
    earlyLoginBuffer: num(raw.earlyLoginBuffer, num(raw.earlyInGrace, d.earlyLoginBuffer)),
    earlyLoginAction: typeof raw.earlyLoginAction === "string" ? (raw.earlyLoginAction as string) : d.earlyLoginAction,
    earlyLogoutBuffer: num(raw.earlyLogoutBuffer, num(raw.earlyOutGrace, d.earlyLogoutBuffer)),
    earlyLogoutAction: typeof raw.earlyLogoutAction === "string" ? (raw.earlyLogoutAction as string) : d.earlyLogoutAction,
    nightAllowanceApplicable: rec.nightAllowance,
    otEnabled: raw.otEnabled === true,
    otBufferAfterShiftEnd: num(raw.otBufferAfterShiftEnd, d.otBufferAfterShiftEnd),
    otPolicy: otPolicyRaw || d.otPolicy,
    overtimeCalculationMethod:
      typeof raw.overtimeCalculationMethod === "string" ? (raw.overtimeCalculationMethod as string) : d.overtimeCalculationMethod,
    dailyOtThreshold: num(raw.dailyOtThreshold, d.dailyOtThreshold),
    weeklyOtThreshold: num(raw.weeklyOtThreshold, d.weeklyOtThreshold),
  };
}

/** Wizard draft → the full POST/PUT body (every wizard field persisted). */
export function buildShiftApiPayload(
  d: ShiftWizardDraft,
  companyId: string,
  id?: string,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    name: d.shiftName,
    code: d.shiftCode,
    type: d.shiftType === "Night" ? "night" : d.shiftType === "Flexible" ? "flexible" : d.shiftType === "Rotational" ? "rotating" : "fixed",
    startTime: d.startTime,
    endTime: d.endTime,
    crossMidnight: d.overnight || shiftWindowMinutes(d) > 24 * 60,
    timezone: d.timezone || DEFAULT_SHIFT_TIMEZONE,
    breakDuration: breakMinutes(d.breaks),
    breakIntervals: d.breaks,
    minimumDailyHours: d.minimumDailyHours,
    graceTime: d.gracePeriod,
    lateMarkWindow: d.lateMarkWindow,
    allowedLateCount: d.allowedLateCount,
    deductionAction: d.deductionAction,
    halfDayIfLateBeyond: d.halfDayIfLateBeyond,
    earlyLoginBuffer: d.earlyLoginBuffer,
    earlyLoginAction: d.earlyLoginAction,
    earlyLogoutBuffer: d.earlyLogoutBuffer,
    earlyLogoutAction: d.earlyLogoutAction,
    nightAllowanceApplicable: d.nightAllowanceApplicable,
    otEnabled: d.otEnabled,
    otBufferAfterShiftEnd: d.otBufferAfterShiftEnd,
    otPolicy: d.otPolicy,
    overtimeCalculationMethod: d.overtimeCalculationMethod,
    dailyOtThreshold: d.dailyOtThreshold,
    weeklyOtThreshold: d.weeklyOtThreshold,
    status: d.status,
    companyId,
  };
  if (id) payload.id = id;
  return payload;
}

/* ─── Preview & Finish — structured sections of the ACTUAL draft ─── */

export interface PreviewRow {
  label: string;
  value: string;
}
export interface PreviewSection {
  title: string;
  rows: PreviewRow[];
}

/** Preview rows for screen 5 — always the live draft values, never dummy data. */
export function previewSections(d: ShiftWizardDraft): PreviewSection[] {
  const tz = timezoneMeta(d.timezone);
  const yesNo = (b: boolean): string => (b ? "Yes" : "No");
  return [
    {
      title: "Identity & Scope",
      rows: [
        { label: "Shift Name", value: d.shiftName || "—" },
        { label: "Shift Code", value: d.shiftCode || "—" },
        { label: "Shift Type", value: d.shiftType },
        { label: "Company / Branch / Plant / Location", value: d.companyBranch },
        { label: "Status", value: d.status },
      ],
    },
    {
      title: "Shift Timing & Calculation",
      rows: [
        { label: "Shift Start Time", value: formatTime12h(d.startTime) },
        { label: "End Time", value: formatTime12h(d.endTime) },
        { label: "Standard Time Zone", value: `${tz.gmt} ${tz.abbrev} — ${d.timezone}` },
        { label: "Overnight / Cross-Midnight", value: yesNo(d.overnight) },
        {
          label: "Breaks",
          value:
            `${d.breaks.map((b) => `${b.name} ${b.start}-${b.end} (${b.maxMinutes}m)`).join(", ") || "—"} · total ${breakMinutes(d.breaks)}m`,
        },
        { label: "Minimum Daily Hours", value: d.minimumDailyHours },
        { label: "Calculated Shift Duration", value: calculatedShiftDuration(d) },
      ],
    },
    {
      title: "Grace, Late and Early Rules",
      rows: [
        { label: "Grace period", value: `${d.gracePeriod} min` },
        { label: "Late mark window after start", value: `${d.lateMarkWindow} min` },
        { label: "Allowed late count", value: String(d.allowedLateCount) },
        { label: "Deduction action on violation", value: d.deductionAction },
        { label: "Half-day if late beyond", value: `${d.halfDayIfLateBeyond} min` },
        { label: "Early login buffer / action", value: `${d.earlyLoginBuffer} min · ${d.earlyLoginAction}` },
        { label: "Early logout buffer / action", value: `${d.earlyLogoutBuffer} min · ${d.earlyLogoutAction}` },
      ],
    },
    {
      title: "Night Shift Allowances and OT Rules",
      rows: [
        { label: "Night Allowance Applicable", value: yesNo(d.nightAllowanceApplicable) },
        { label: "OT Enabled", value: yesNo(d.otEnabled) },
        { label: "OT Policy", value: d.otPolicy || "Manual configuration" },
        { label: "OT buffer after shift end", value: `${d.otBufferAfterShiftEnd} h` },
        { label: "Overtime calculation method", value: d.overtimeCalculationMethod },
        { label: "Daily OT threshold", value: `${d.dailyOtThreshold} h` },
        { label: "Weekly OT threshold", value: `${d.weeklyOtThreshold} h` },
      ],
    },
    {
      title: "Review Summary",
      rows: [
        { label: "Shift window", value: `${formatTime12h(d.startTime)} → ${formatTime12h(d.endTime)} (${calculatedShiftDuration(d)})` },
        { label: "Time zone of the shift", value: `${timezoneMeta(d.timezone).gmt} ${timezoneMeta(d.timezone).abbrev}` },
        { label: "Configuration mode", value: d.otPolicy && d.otPolicy !== "Select a Policy from Policy rules" ? "Policy rules + manual overrides" : "Fully manual" },
        { label: "Steps completed", value: "Identity · Timing · Grace & late · Night & OT" },
      ],
    },
  ];
}

/* ─── Right-side field explanations (focus-driven, screens 1–4) ─── */

export interface FieldExplanation {
  title: string;
  body: string;
}

/**
 * Per-step explanations for the field the user is interacting with. The
 * right-side card shows the entry for the last focused/clicked field and
 * falls back to the step's default explanation.
 */
export const FIELD_EXPLANATIONS: Record<number, Record<string, FieldExplanation>> = {
  1: {
    shiftName: {
      title: "Shift Name",
      body: "The display name employees see on rosters and duty charts, e.g. 'General Day (Office)'. Keep it descriptive — codes go in the next field.",
    },
    shiftCode: {
      title: "Shift Code",
      body: "A short unique code (letters/numbers) used in exports, muster rolls and machine imports, e.g. GEN-D or NGT-A.",
    },
    shiftType: {
      title: "Shift Type",
      body: "General runs on fixed timings; Night crosses midnight; Flexible allows varied punch times; Rotational cycles across weeks.",
    },
    companyBranch: {
      title: "Company / Branch / Plant / Location",
      body: "Where this shift applies. Assignments can still narrow it to departments or employees later.",
    },
    status: {
      title: "Status",
      body: "Active shifts can be assigned to employees immediately. Inactive shifts stay saved for future use but are hidden from new assignments.",
    },
  },
  2: {
    startTime: {
      title: "Shift Start Time",
      body: "The scheduled clock-in time in the shift's Standard Time Zone. The day's attendance and late marks are counted from here.",
    },
    endTime: {
      title: "End Time",
      body: "The scheduled clock-out time. If it falls before the start time the shift automatically crosses midnight.",
    },
    timezoneContinent: {
      title: "Standard Time Zone — Continental",
      body: "Pick the continent of the work location first; the country list then shows only the countries on that continent.",
    },
    timezoneCountry: {
      title: "Standard Time Zone — Country",
      body: "Pick the country to list its standard zones (e.g. India → IST). This is the zone all shift times are set in.",
    },
    timezone: {
      title: "Standard Time Zone",
      body: "The final zone for this shift. It drives the Clock In Time Zone KPI and converts times correctly across daylight-saving changes.",
    },
    overnight: {
      title: "Overnight / Cross-Midnight",
      body: "Turn this on when the shift passes 12:00 AM so attendance is attributed to the correct business date.",
    },
    breaks: {
      title: "Shift Breaks",
      body: "Paid/unpaid breaks inside the shift window. Their total is subtracted from the worked-hours calculation.",
    },
    minimumDailyHours: {
      title: "Minimum Daily Hours",
      body: "The hours an employee must work for a full day. Anything below counts as a half day or absence per the policy.",
    },
  },
  3: {
    gracePeriod: {
      title: "Grace period (minutes)",
      body: "Late punches within this window after the start time are still marked on-time — the cushion before late marks begin.",
    },
    lateMarkWindow: {
      title: "Late mark window",
      body: "How late (in minutes) a punch can be before it counts as a late mark against the employee's monthly allowance.",
    },
    allowedLateCount: {
      title: "Allowed late count",
      body: "Late marks permitted per month before the deduction action triggers on the next late arrival.",
    },
    deductionAction: {
      title: "Deduction action on violation",
      body: "What happens when the allowed late count is exceeded: convert to half-day, full-day or take no action.",
    },
    halfDayIfLateBeyond: {
      title: "Half-day if late beyond",
      body: "Arriving later than this many minutes makes the day a half day automatically, regardless of the late count.",
    },
    earlyLoginBuffer: {
      title: "Early login buffer",
      body: "Minutes before the start time a punch is still considered normal — earlier punches are treated as early logins.",
    },
    earlyLogoutBuffer: {
      title: "Early logout buffer",
      body: "Minutes before the end time an early exit is tolerated — leaving earlier triggers the early-logout action.",
    },
    earlyLoginAction: {
      title: "Early login action",
      body: "How an early clock-in is counted: from the shift start, from the actual login, or blocked until the buffer opens.",
    },
    earlyLogoutAction: {
      title: "Early logout action",
      body: "The penalty for an early exit beyond the buffer: half-day, full-day or none.",
    },
  },
  4: {
    nightAllowanceApplicable: {
      title: "Night Allowance Applicable",
      body: "Marks this shift as a night-shift allowance shift — eligible employees get the night allowance per payroll rules.",
    },
    otEnabled: {
      title: "OT Enabled",
      body: "Turns overtime calculation on for this shift. When off, extra hours are not counted as OT at all.",
    },
    otPolicy: {
      title: "Select a Policy from Policy rules",
      body: "Optionally pull the overtime rules from an attendance policy — its buffer, thresholds and method fill this screen. Manual edits stay possible afterwards.",
    },
    otBufferAfterShiftEnd: {
      title: "OT buffer after shift end",
      body: "Hours worked after the shift end that are NOT yet overtime — OT starts only beyond this buffer.",
    },
    overtimeCalculationMethod: {
      title: "Overtime calculation method",
      body: "How OT hours are derived: standard beyond-end, fixed weekly hours, or dynamic based on the roster.",
    },
    dailyOtThreshold: {
      title: "Daily OT threshold (hours)",
      body: "Hours in a day after which extra time becomes overtime.",
    },
    weeklyOtThreshold: {
      title: "Weekly OT threshold (hours)",
      body: "Hours in a week after which extra time becomes overtime — caps the weekly total at 168 h.",
    },
  },
};

/* ─── Clock In Time Zone KPI + Intl-based zone math ─── */

/**
 * The Clock-In-Time-Zone KPI slot always shows the zone the user selected
 * in step 2 — resolved through the continent catalogue so the label is
 * human-readable. Falls back to the default zone.
 */
export function clockInKpiTimezone(d: { timezone: string }): TimezoneOption {
  const value = d.timezone || DEFAULT_SHIFT_TIMEZONE;
  for (const c of TIMEZONE_CONTINENTS) {
    for (const cty of c.countries) {
      const hit = cty.zones.find((z) => z.value === value);
      if (hit) return hit;
    }
  }
  const meta = timezoneMeta(value);
  return { value, label: `${meta.gmt} ${meta.abbrev} — ${meta.label}` };
}

/** Zone offset in minutes at a given instant, via Intl (DST-correct). */
export function zoneOffsetMinutes(zone: string, instant: string): number {
  const date = new Date(instant);
  if (Number.isNaN(date.getTime())) return 0;
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts = dtf.formatToParts(date);
  const get = (t: string): number => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const asUTC = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second"));
  return Math.round((asUTC - date.getTime()) / 60000);
}

/** Offset difference between two zones at an instant (DST-aware), minutes. */
export function minutesBetweenZones(a: string, b: string, instant: string): number {
  return zoneOffsetMinutes(a, instant) - zoneOffsetMinutes(b, instant);
}
