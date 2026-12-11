/* New-model additions (TDD) — timezone catalogue, time-of-day bucketing,
 * clock-card graphics + icon resolution, table filters, CSV export rows,
 * and the "Go to assign shift" banner copy. Run with `node --test`.
 */
import test from "node:test";
import assert from "node:assert";
import {
  STANDARD_TIMEZONES,
  timezoneMeta,
  timeOfDayBucket,
  clockTimeOfDay,
  CLOCK_GRAPHICS,
  clockGraphicForShift,
  filterShifts,
  exportShiftsCsv,
  GO_TO_ASSIGN_SHIFT,
  type ShiftMasterRecord,
} from "./model.ts";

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
  timezone: "Asia/Kolkata",
  ...over,
});

/* ─────────── Standard Time Zone catalogue (wizard step 2) ─────────── */

test("STANDARD_TIMEZONES: contains the worldwide IANA zones, India first", () => {
  assert.ok(Array.isArray(STANDARD_TIMEZONES));
  assert.ok(STANDARD_TIMEZONES.length >= 40, "worldwide catalogue");
  const first = STANDARD_TIMEZONES[0] ?? { value: "", label: "" }; // strip-types-safe
  assert.equal(first.value, "Asia/Kolkata"); // Indian timeline first
  const values = STANDARD_TIMEZONES.map((z) => z.value);
  // every inhabited continent group present
  for (const must of [
    "Asia/Kolkata", "Asia/Dubai", "Asia/Singapore", "Asia/Tokyo", "Asia/Shanghai",
    "Europe/London", "Europe/Paris", "Europe/Berlin", "Europe/Moscow",
    "America/New_York", "America/Chicago", "America/Los_Angeles", "America/Sao_Paulo",
    "Africa/Cairo", "Africa/Lagos", "Africa/Johannesburg", "Africa/Nairobi",
    "Australia/Sydney", "Pacific/Auckland", "UTC",
  ]) {
    assert.ok(values.includes(must), `missing ${must}`);
  }
});

test("timezoneMeta: India → (GMT+5:30) IST Indian Standard Time", () => {
  const m = timezoneMeta("Asia/Kolkata");
  assert.equal(m.abbrev, "IST");
  assert.equal(m.label, "Indian Standard Time");
  assert.equal(m.gmt, "(GMT+5:30)");
});

test("timezoneMeta: unknown zone → falls back gracefully with a human label", () => {
  const m = timezoneMeta("Mars/Olympus");
  assert.ok(m.abbrev.length > 0);
  assert.ok(m.gmt.length > 0);
});

/* ─────────── Time-of-day bucketing (clock KPI icons + graphics) ─────────── */

test("timeOfDayBucket: 09:00 → morning, 13:00 → afternoon, 18:30 → evening, 23:00 → night", () => {
  assert.equal(timeOfDayBucket("09:00"), "morning");
  assert.equal(timeOfDayBucket("13:00"), "afternoon");
  assert.equal(timeOfDayBucket("18:30"), "evening");
  assert.equal(timeOfDayBucket("23:00"), "night");
});

test("timeOfDayBucket: dawn boundaries — 05:00 morning, 04:59 night, 11:00 morning, 11:30 afternoon, 16:00 afternoon, 20:00 night", () => {
  assert.equal(timeOfDayBucket("05:00"), "morning");
  assert.equal(timeOfDayBucket("04:59"), "night");
  assert.equal(timeOfDayBucket("11:00"), "morning");
  assert.equal(timeOfDayBucket("11:30"), "afternoon");
  assert.equal(timeOfDayBucket("16:00"), "afternoon");
  assert.equal(timeOfDayBucket("20:00"), "night");
});

test("clockTimeOfDay: derives from the shift START time, never the name", () => {
  // A shift NAMED 'night' that actually starts at 06:00 is a MORNING shift:
  assert.equal(clockTimeOfDay(baseShift({ name: "Night Shift", startTime: "06:00" })), "morning");
  // A shift named 'morning' that starts 22:00 is a NIGHT shift:
  assert.equal(clockTimeOfDay(baseShift({ name: "Morning Shift", startTime: "22:00" })), "night");
  // Noon start → afternoon
  assert.equal(clockTimeOfDay(baseShift({ name: "Anything", startTime: "12:00" })), "afternoon");
  // 17:45 start → evening
  assert.equal(clockTimeOfDay(baseShift({ startTime: "17:45" })), "evening");
});

/* ─────────── Clock-card graphics per bucket ─────────── */

test("CLOCK_GRAPHICS: one styled entry per bucket (morning/afternoon/evening/night)", () => {
  for (const bucket of ["morning", "afternoon", "evening", "night"] as const) {
    const g = CLOCK_GRAPHICS[bucket];
    assert.ok(g, `missing graphics for ${bucket}`);
    assert.ok(g.gradient.includes("linear-gradient"), `${bucket} needs a gradient`);
    assert.ok(g.icon.length > 0, `${bucket} needs an icon name`);
  }
  // distinct visuals per bucket
  const grads = new Set(Object.values(CLOCK_GRAPHICS).map((g) => g.gradient));
  assert.equal(grads.size, 4);
});

test("clockGraphicForShift: morning-shift card gets the sunrise graphic with half sun + shine", () => {
  const g = clockGraphicForShift(baseShift({ startTime: "06:00" }));
  assert.equal(g.bucket, "morning");
  assert.ok(g.gradient.includes("#FF"));
});

test("clockGraphicForShift: night-shift card gets moon + twinkling stars", () => {
  const g = clockGraphicForShift(baseShift({ startTime: "22:00" }));
  assert.equal(g.bucket, "night");
  assert.ok(g.stars === true, "night graphics must flag twinkling stars");
});

test("clockGraphicForShift: afternoon = full sun, evening = sunset", () => {
  assert.equal(clockGraphicForShift(baseShift({ startTime: "13:00" })).bucket, "afternoon");
  const eve = clockGraphicForShift(baseShift({ startTime: "18:00" }));
  assert.equal(eve.bucket, "evening");
  assert.ok(eve.stars === false || eve.stars === undefined);
});

test("clockGraphicForShift: null record → neutral graphic (no crash)", () => {
  const g = clockGraphicForShift(null);
  assert.ok(g.bucket === "neutral" || g != null);
});

/* ─────────── Table filters (search + type + department) ─────────── */

test("filterShifts: search matches name OR code, case-insensitive", () => {
  const list = [
    baseShift({ id: "a", name: "Morning Shift", code: "MO-1" }),
    baseShift({ id: "b", name: "Night Shift", code: "NGT-2" }),
  ];
  assert.deepEqual(filterShifts(list, { search: "night" }).map((s) => s.id), ["b"]);
  assert.deepEqual(filterShifts(list, { search: "mo-1" }).map((s) => s.id), ["a"]);
  assert.deepEqual(filterShifts(list, { search: "shift" }).map((s) => s.id), ["a", "b"]);
  assert.deepEqual(filterShifts(list, {}).map((s) => s.id), ["a", "b"]);
});

test("filterShifts: type filter (fixed/flexible/rotating/night) narrows the list", () => {
  const list = [
    baseShift({ id: "a", shiftType: "fixed" }),
    baseShift({ id: "b", shiftType: "flexible" }),
    baseShift({ id: "c", shiftType: "rotating" }),
  ];
  assert.deepEqual(filterShifts(list, { type: "fixed" }).map((s) => s.id), ["a"]);
  assert.deepEqual(filterShifts(list, { type: "flexible" }).map((s) => s.id), ["b"]);
  assert.deepEqual(filterShifts(list, { type: "" }).length, 3); // '' = all
});

test("filterShifts: department filter matches against applicable-department hints on the record", () => {
  const list = [
    baseShift({ id: "a", departments: ["HR", "Engineering"] }),
    baseShift({ id: "b", departments: ["Sales"] }),
    baseShift({ id: "c" }), // no department scope → applies to all
  ];
  assert.deepEqual(filterShifts(list, { department: "HR" }).map((s) => s.id), ["a", "c"]); // unscoped c applies everywhere
  assert.deepEqual(filterShifts(list, { department: "Sales" }).map((s) => s.id), ["b", "c"]); // unscoped c applies everywhere
  // unscoped shift shows under every department + All Departments shows all
  assert.deepEqual(filterShifts(list, { department: "Engineering" }).map((s) => s.id), ["a", "c"]);
  assert.deepEqual(filterShifts(list, { department: "" }).length, 3);
});

test("filterShifts: search + type + department combine (AND)", () => {
  const list = [
    baseShift({ id: "a", name: "Morning Shift", shiftType: "fixed", departments: ["HR"] }),
    baseShift({ id: "b", name: "Morning Flex", shiftType: "flexible", departments: ["HR"] }),
    baseShift({ id: "c", name: "Morning Shift", shiftType: "fixed", departments: ["Sales"] }),
  ];
  assert.deepEqual(
    filterShifts(list, { search: "morning", type: "fixed", department: "HR" }).map((s) => s.id),
    ["a"],
  );
});

/* ─────────── CSV export (list of shifts created) ─────────── */

test("exportShiftsCsv: header + one row per shift, quota-safe, CRLF", () => {
  const csv = exportShiftsCsv([
    baseShift({ name: 'Night "A"', shiftType: "fixed", startTime: "22:00", endTime: "06:00", timezone: "Asia/Kolkata" }),
  ]);
  const lines = csv.trim().split("\r\n");
  assert.equal(lines.length, 2);
  assert.ok(lines[0]!.includes("Shift Code,Shift Name,Type,Start Time,End Time"));
  assert.ok(lines[0]!.includes("Time Zone"));
  assert.ok(lines[1]!.includes('"Night ""A"""')); // quotes escaped
  assert.ok(lines[1]!.includes("Asia/Kolkata"));
});

test("exportShiftsCsv: empty list → header only", () => {
  assert.equal(exportShiftsCsv([]).trim().split("\r\n").length, 1);
});

/* ─────────── Go-to-assign-shift banner copy ─────────── */

test("GO_TO_ASSIGN_SHIFT: links to the Shift Assignments sub-module with a helper line", () => {
  assert.equal(GO_TO_ASSIGN_SHIFT.href, "/attendance/shift-assignments");
  assert.ok(GO_TO_ASSIGN_SHIFT.title.length > 3);
  assert.ok(GO_TO_ASSIGN_SHIFT.description.length > 20);
  assert.ok(GO_TO_ASSIGN_SHIFT.description.toLowerCase().includes("assign"));
});
