/* Shift Master model tests (TDD).
 * Covers the "Shift screen doc" reference:
 *  - screen 1: KPI cards, 9-column table rows, clock hand math,
 *    current/upcoming resolution (incl. overnight + next-day label)
 *  - screens 2-6: the five-step Shift Creation wizard — per-step
 *    validation, duration calculation, break minutes, default draft.
 */
import test from "node:test";
import assert from "node:assert";
import {
  clockHandAngles,
  resolveCurrentAndUpcomingShift,
  shiftTableRows,
  shiftKpis,
  SHIFTS_TABLE_COLUMNS,
  WIZARD_STEPS,
  createDefaultWizardDraft,
  validateStep1,
  validateStep2,
  validateStep3,
  validateStep4,
  validateAllSteps,
  calculatedShiftDuration,
  shiftWindowMinutes,
  breakMinutes,
  type ShiftMasterRecord,
} from "./model.ts";

/* ─────────── Analog clock hand angles (screen 1 neumorphic clocks) ─────────── */

test("clockHandAngles: 12:00:00 puts hour at 0°, minute at 0°, second at 0°", () => {
  const a = clockHandAngles(12, 0, 0);
  assert.equal(a.hour, 0);
  assert.equal(a.minute, 0);
  assert.equal(a.second, 0);
});

test("clockHandAngles: 3:00:00 → hour 90°, minute 0°, second 0°", () => {
  const a = clockHandAngles(3, 0, 0);
  assert.equal(a.hour, 90);
  assert.equal(a.minute, 0);
  assert.equal(a.second, 0);
});

test("clockHandAngles: 6:30:15 → hour 195°, minute 181.5°, second 90°", () => {
  const a = clockHandAngles(6, 30, 15);
  assert.equal(a.hour, 195); // 6*30 + 30*0.5
  assert.equal(a.minute, 181.5); // 30*6 + 15s * 0.1°/s (continuous)
  assert.equal(a.second, 90); // 15*6
});

test("clockHandAngles: wraps modulo 360", () => {
  const a = clockHandAngles(23, 59, 59);
  assert.ok(a.hour >= 0 && a.hour < 360);
  assert.ok(a.minute < 360);
  assert.ok(a.second < 360);
});

/* ─────────── Current / upcoming shift resolution (screen 1 clock cards) ─────────── */

const baseShift = (over: Partial<ShiftMasterRecord>): ShiftMasterRecord => ({
  id: "s1",
  name: "General Day (Office)",
  code: "SH01",
  shiftType: "fixed",
  startTime: "09:00",
  endTime: "18:00",
  breaks: "01:00",
  location: "All Branches",
  nightAllowance: false,
  status: "active",
  ...over,
});

test("resolveCurrentAndUpcomingShift: 10:00 inside 09:00–18:00 → current", () => {
  const now = new Date("2026-12-09T10:00:00");
  const r = resolveCurrentAndUpcomingShift([baseShift({})], now);
  assert.equal(r.current?.id, "s1");
  assert.equal(r.current?.name, "General Day (Office)");
});

test("resolveCurrentAndUpcomingShift: before window → scheduled (upcoming)", () => {
  const now = new Date("2026-12-09T07:00:00");
  const r = resolveCurrentAndUpcomingShift([baseShift({})], now);
  assert.equal(r.current, null);
  assert.equal(r.upcoming?.id, "s1");
  assert.equal(r.upcomingStatus, "scheduled");
});

test("resolveCurrentAndUpcomingShift: overnight shift 22:00–06:00 covers 23:00", () => {
  const now = new Date("2026-12-09T23:00:00");
  const r = resolveCurrentAndUpcomingShift(
    [baseShift({ startTime: "22:00", endTime: "06:00" })],
    now,
  );
  assert.equal(r.current?.id, "s1");
});

test("resolveCurrentAndUpcomingShift: picks the SOONEST upcoming start after now", () => {
  const now = new Date("2026-12-09T12:00:00");
  const r = resolveCurrentAndUpcomingShift(
    [baseShift({ id: "later", startTime: "20:00", endTime: "23:00" }),
     baseShift({ id: "sooner", startTime: "16:00", endTime: "20:00" })],
    now,
  );
  assert.equal(r.upcoming?.id, "sooner");
});

test("resolveCurrentAndUpcomingShift: after everything ran → next-day label (video shows 'next-day')", () => {
  const now = new Date("2026-12-09T23:30:00");
  const r = resolveCurrentAndUpcomingShift(
    [baseShift({ id: "m", startTime: "09:00", endTime: "18:00" }),
     baseShift({ id: "n", startTime: "10:00", endTime: "19:00" })],
    now,
  );
  assert.equal(r.current, null);
  assert.equal(r.upcoming?.id, "m");
  assert.equal(r.upcomingStatus, "next-day");
});

test("resolveCurrentAndUpcomingShift: null when list empty", () => {
  const r = resolveCurrentAndUpcomingShift([], new Date());
  assert.equal(r.current, null);
  assert.equal(r.upcoming, null);
});

/* ─────────── KPI cards (screen 1: Total 4 / Active 4 / Inactive 0 / Shifts of the Day 2) ─────────── */

test("shiftKpis: totals match the reference (4 total, active split, 2 covering now)", () => {
  const now = new Date("2026-12-09T11:00:00");
  const k = shiftKpis([
    baseShift({ id: "a", startTime: "06:00", endTime: "14:00" }), // covers 11:00
    baseShift({ id: "b", startTime: "14:00", endTime: "22:00" }),
    baseShift({ id: "c", startTime: "09:00", endTime: "18:00" }), // covers 11:00
    baseShift({ id: "d", startTime: "22:00", endTime: "06:00" }),
  ], now);
  assert.deepEqual(k, { total: 4, active: 4, inactive: 0, shiftsOfTheDay: 2 });
});

test("shiftKpis: inactive counted separately", () => {
  const now = new Date("2026-12-09T11:00:00");
  const k = shiftKpis([
    baseShift({ id: "a", startTime: "06:00", endTime: "14:00" }),
    baseShift({ id: "i", status: "inactive", startTime: "09:00", endTime: "18:00" }),
  ], now);
  assert.equal(k.total, 2);
  assert.equal(k.active, 1);
  assert.equal(k.inactive, 1);
  assert.equal(k.shiftsOfTheDay, 1); // inactive does not count as running
});

/* ─────────── Created Shifts table mapping (screen 1 — full 9 columns) ─────────── */

test("SHIFTS_TABLE_COLUMNS mirrors the PDF table header (9 columns)", () => {
  assert.deepEqual(SHIFTS_TABLE_COLUMNS, [
    "Shift Code", "Shift Name", "Type", "Start Time - End Time",
    "Duration", "Location / Branch", "Night Allowance", "Status", "Actions",
  ]);
});

test("shiftTableRows renders the full reference row (SH01 Morning Shift)", () => {
  const rows = shiftTableRows([
    baseShift({
      code: "SH01",
      name: "Morning Shift",
      shiftType: "fixed",
      startTime: "06:00",
      endTime: "14:00",
      location: "All Branches",
      nightAllowance: false,
    }),
  ]);
  const r = rows[0]!;
  assert.equal(r.code, "SH01");
  assert.equal(r.shift, "Morning Shift");
  assert.equal(r.type, "fixed");
  assert.equal(r.timing, "06:00 AM - 02:00 PM");
  assert.equal(r.duration, "8h 00m");
  assert.equal(r.location, "All Branches");
  assert.equal(r.nightAllowance, "NO");
  assert.equal(r.status, "active");
  assert.equal(r.hasActions, true);
});

test("shiftTableRows: evening shift shows YES night allowance + overnight duration", () => {
  const rows = shiftTableRows([
    baseShift({
      code: "SH03", name: "Evening Shift",
      startTime: "18:00", endTime: "02:00",
      nightAllowance: true,
    }),
  ]);
  const r = rows[0]!;
  assert.equal(r.nightAllowance, "YES");
  assert.equal(r.duration, "8h 00m"); // 18:00 → 02:00 = 8h
});

/* ─────────── Wizard (screens 2–6) ─────────── */

test("WIZARD_STEPS lists the five reference steps in order", () => {
  assert.deepEqual(WIZARD_STEPS, [
    "Identity & Scope",
    "Shift Timing and Calculation",
    "Grace, Late and Early Rules",
    "Night Shift Allowances and OT Rules",
    "Preview and Finish",
  ]);
});

test("createDefaultWizardDraft: matches the PDF defaults", () => {
  const d = createDefaultWizardDraft();
  assert.equal(d.shiftType, "General");
  assert.equal(d.companyBranch, "Office — Ahmedabad HO");
  assert.equal(d.status, "active");
  assert.equal(d.startTime, "06:00");
  assert.equal(d.endTime, "14:00");
  assert.deepEqual(d.breaks, [{ name: "Lunch", start: "13:00", end: "13:30", maxMinutes: 30 }]);
  assert.equal(d.minimumDailyHours, "08:00");
  assert.equal(d.gracePeriod, 15);
  assert.equal(d.deductionAction, "Half-day");
  assert.equal(d.earlyLoginAction, "None — count from the start");
  assert.equal(d.earlyLogoutAction, "Half-day");
});

test("validateStep1: missing name/code/type/branch → errors", () => {
  const d = createDefaultWizardDraft();
  d.shiftName = " "; d.shiftCode = ""; d.shiftType = "";
  const v = validateStep1(d);
  assert.equal(v.ok, false);
  assert.equal(v.errors.length, 3);
});

test("validateStep1: complete draft passes", () => {
  const d = createDefaultWizardDraft();
  d.shiftName = "General Day (Office)";
  d.shiftCode = "GEN-D";
  assert.deepEqual(validateStep1(d), { step: 1, ok: true, errors: [] });
});

test("validateStep2: bad times and breaks flagged", () => {
  const d = createDefaultWizardDraft();
  d.startTime = "9am";
  d.endTime = "";
  d.minimumDailyHours = "8h";
  d.breaks = [{ name: "", start: "13:00", end: "13:70", maxMinutes: -5 }];
  const v = validateStep2(d);
  assert.equal(v.ok, false);
  assert.ok(v.errors.some((e) => e.includes("Shift Start Time")));
  assert.ok(v.errors.some((e) => e.includes("End Time")));
  assert.ok(v.errors.some((e) => e.includes("Minimum Daily Hours")));
  assert.ok(v.errors.some((e) => e.includes("Break name")));
  assert.ok(v.errors.some((e) => e.includes("end must be HH:MM")));
  assert.ok(v.errors.some((e) => e.includes("negative")));
});

test("validateStep2: default draft passes", () => {
  assert.equal(validateStep2(createDefaultWizardDraft()).ok, true);
});

test("validateStep3: negative grace/late values rejected", () => {
  const d = createDefaultWizardDraft();
  d.gracePeriod = -1;
  const v = validateStep3(d);
  assert.equal(v.ok, false);
  assert.ok(v.errors.some((e) => e.includes("Grace period")));
});

test("validateStep3: default draft passes", () => {
  assert.equal(validateStep3(createDefaultWizardDraft()).ok, true);
});

test("validateStep4: negative OT thresholds rejected", () => {
  const d = createDefaultWizardDraft();
  d.dailyOtThreshold = -0.5;
  const v = validateStep4(d);
  assert.equal(v.ok, false);
  assert.ok(v.errors.some((e) => e.includes("Daily OT threshold")));
});

test("validateAllSteps: returns 5 entries; complete draft ok, incomplete flags step 1", () => {
  const d = createDefaultWizardDraft();
  d.shiftName = "General Day (Office)";
  d.shiftCode = "GEN-D";
  const v = validateAllSteps(d);
  assert.equal(v.length, 5);
  assert.deepEqual(v.map((x) => x.step), [1, 2, 3, 4, 5]);
  assert.ok(v.every((x) => x.ok));
  const bad = validateAllSteps(createDefaultWizardDraft()); // blank name/code
  assert.equal(bad[0]!.ok, false);
  assert.equal(bad[0]!.errors.length, 2);
});

/* ─────────── Wizard duration math (screen 2: Calculated Shift Duration) ─────────── */

test("calculatedShiftDuration: 06:00–14:00 with 30m Lunch → '7h 30m'", () => {
  const d = createDefaultWizardDraft();
  assert.equal(calculatedShiftDuration(d), "7h 30m");
});

test("calculatedShiftDuration: overnight 22:00–06:00 with 60m break → '7h 00m'", () => {
  const d = createDefaultWizardDraft();
  d.startTime = "22:00"; d.endTime = "06:00"; d.overnight = true;
  d.breaks = [{ name: "Night", start: "01:00", end: "02:00", maxMinutes: 60 }];
  assert.equal(calculatedShiftDuration(d), "7h 00m");
});

test("shiftWindowMinutes: same-time window means 24h", () => {
  const d = createDefaultWizardDraft();
  d.startTime = "09:00"; d.endTime = "09:00";
  assert.equal(shiftWindowMinutes(d), 24 * 60);
});

test("breakMinutes: sums every break's max minutes", () => {
  assert.equal(breakMinutes([
    { name: "Lunch", start: "13:00", end: "13:30", maxMinutes: 30 },
    { name: "Tea", start: "16:00", end: "16:15", maxMinutes: 15 },
  ]), 45);
});
