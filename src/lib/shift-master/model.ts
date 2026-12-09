/* Shift Master — pure model for screen 1 of the "Shift screen doc" reference.
 *
 * Screen 1 layout: two neumorphic analog clocks ("Current Shift" and
 * "Upcoming Shift" cards with live time) above the "Created Shifts" table
 * (Shift / Type / Timing / Breaks / Status / Actions).
 *
 * The wizard screens 2–5 (Shift Creation: Identity & Scope → Shift Timing and
 * Breaks → Grace, Late and Early rules → Night Shift allowance & OT →
 * Preview and Finish) will extend this module; screen 1 ships the list +
 * clocks. Pure module (relative imports only) so it runs under `node --test`;
 * see ./model.test.ts.
 */

/* ─── table contract (screen 1) ─── */

export const SHIFTS_TABLE_COLUMNS = [
  "Shift", "Type", "Timing", "Breaks", "Status", "Actions",
] as const;

export interface ShiftMasterRecord {
  id: string;
  name: string;
  /** fixed | flexible | night | rotational (engine uses 'fixed' default) */
  shiftType: string;
  /** "HH:MM" 24h */
  startTime: string;
  endTime: string;
  /** break duration as "HH:MM" or minutes string */
  breaks: string;
  status: string;
}

export interface ShiftTableRow {
  id: string;
  shift: string;
  type: string;
  /** "09:00 AM – 06:00 PM" style window for the Timing column */
  timing: string;
  breaks: string;
  status: string;
  hasActions: boolean;
}

/* ─── analog clock hand-angle math (screen 1 neumorphic clocks) ─── */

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

const mins = (hhmm: string): number => {
  const [h, m] = hhmm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};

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
    if (start > nowMin || (!current && start === nowMin)) {
      if (!upcoming || start < mins(upcoming.startTime)) {
        upcoming = s;
        // later today, or tomorrow's first shift when everything already ran
        upcomingStatus = start > nowMin ? "scheduled" : "scheduled";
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

/* ─── table row mapping (screen 1) ─── */

/** "HH:MM" 24h → "09:00 AM" 12h with AM/PM, as the reference table shows. */
export function formatTime12h(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const hour = ((h || 0) % 24) || 12;
  const suffix = hour >= 12 ? "PM" : "AM";
  const hr12 = hour % 12 === 0 ? 12 : hour % 12;
  const mm = String(m ?? 0).padStart(2, "0");
  return `${String(hr12).padStart(2, "0")}:${mm} ${suffix}`;
}

export function shiftTableRows(shifts: ShiftMasterRecord[]): ShiftTableRow[] {
  return shifts.map((s) => ({
    id: s.id,
    shift: s.name,
    type: s.shiftType,
    timing: `${formatTime12h(s.startTime)} – ${formatTime12h(s.endTime)}`,
    breaks: s.breaks,
    status: s.status,
    hasActions: true,
  }));
}
