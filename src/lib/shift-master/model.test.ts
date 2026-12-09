/* Shift Master model tests (TDD — written FIRST, expect fail until model exists).
 * Covers screen 1 of the "Shift screen doc" reference:
 *  - the two analog clocks' hand-angle math (pure fn, time → deg)
 *  - "current shift / upcoming shift" resolution from a shift list
 *  - Created Shifts table row mapping (shift/type/timing/breaks/status/actions)
 */
import test from "node:test";
import assert from "node:assert";
import {
  clockHandAngles,
  resolveCurrentAndUpcomingShift,
  shiftTableRows,
  SHIFTS_TABLE_COLUMNS,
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
  shiftType: "fixed",
  startTime: "09:00",
  endTime: "18:00",
  breaks: "01:00",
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

test("resolveCurrentAndUpcomingShift: null when list empty", () => {
  const r = resolveCurrentAndUpcomingShift([], new Date());
  assert.equal(r.current, null);
  assert.equal(r.upcoming, null);
});

/* ─────────── Created Shifts table mapping (screen 1) ─────────── */

test("SHIFTS_TABLE_COLUMNS mirrors the screen-1 table header", () => {
  assert.deepEqual(SHIFTS_TABLE_COLUMNS, [
    "Shift", "Type", "Timing", "Breaks", "Status", "Actions",
  ]);
});

test("shiftTableRows renders a full row incl. timing window and status badge", () => {
  const rows = shiftTableRows([
    baseShift({ id: "x9", name: "General Day (Office)", status: "active" }),
  ]);
  assert.equal(rows.length, 1);
  const r = rows[0]!;
  assert.equal(r.shift, "General Day (Office)");
  assert.equal(r.type, "fixed");
  assert.equal(r.timing, "09:00 AM – 06:00 PM");
  assert.equal(r.breaks, "01:00");
  assert.equal(r.status, "active");
  assert.equal(r.hasActions, true);
});

test("shiftTableRows: overnight shift timing keeps the raw window", () => {
  const rows = shiftTableRows([
    baseShift({ startTime: "22:00", endTime: "06:00" }),
  ]);
  assert.equal(rows[0]!.timing, "10:00 PM – 06:00 AM");
});
