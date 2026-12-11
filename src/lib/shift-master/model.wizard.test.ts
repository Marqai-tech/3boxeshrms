/* TDD — Shift Creation redesign (screens 1–5 + full-page workflow).

New-model contracts under test (all must FAIL before implementation):
  1. Continent/country standard-time-zone helpers:
     - TIMEZONE_CONTINENTS catalogue (Africa..Australia, India-first zones inside Asia)
     - countriesForContinent(), timezoneOptionsForCountry(), resolveTimezoneFromSelection()
     - continentForTimezone() reverse lookup (edit round-trip)
  2. Policy integration (real AttendancePolicyVersion rows → wizard fields):
     - applyPolicyToTimingFields()   — policy Working Hours & Evaluation → screen 2
     - applyPolicyToGraceFields()    — policy Grace/Late/Early Logs → screen 3
     - applyPolicyToOvertimeFields() — policy Overtime → screen 4
     - policyLabel() for the dropdown ("APR-001 v2 — Night rules")
     - manual mode: no policy selected → draft untouched (all manual values valid)
  3. Edit round-trip: recordFromApi()/draftFromShiftRecord() — a saved shift's
     values load into the same 5-screen wizard; save maps back to API payload.
  4. previewSections() — Preview & Finish reflects ACTUAL draft values.
  5. FIELD_EXPLANATIONS — per-step right-side explanations for the focused field.
  6. tz conversion helpers using Intl (DST-correct, no extra npm package).

Run with: node --test src/lib/shift-master/model.wizard.test.ts
*/
import test from "node:test";
import assert from "node:assert";
import {
  WIZARD_STEPS,
  createDefaultWizardDraft,
  TIMEZONE_CONTINENTS,
  countriesForContinent,
  timezoneOptionsForCountry,
  resolveTimezoneFromSelection,
  continentForTimezone,
  applyPolicyToTimingFields,
  applyPolicyToGraceFields,
  applyPolicyToOvertimeFields,
  policyLabel,
  draftFromShiftRecord,
  shiftRecordFromApi,
  buildShiftApiPayload,
  previewSections,
  FIELD_EXPLANATIONS,
  clockInKpiTimezone,
  minutesBetweenZones,
  validateStep2,
  type ShiftWizardDraft,
} from "./model.ts";

const draft = (over: Partial<ShiftWizardDraft> = {}): ShiftWizardDraft => ({
  ...createDefaultWizardDraft(),
  ...over,
});

/* ─────────── 1. Continent / Country standard time zones ─────────── */

test("TIMEZONE_CONTINENTS: continent catalogue with countries inside", () => {
  assert.ok(Array.isArray(TIMEZONE_CONTINENTS));
  assert.ok(TIMEZONE_CONTINENTS.length >= 6, "six inhabited continents + Oceania");
  const names = TIMEZONE_CONTINENTS.map((c) => c.continent);
  for (const must of ["Asia", "Europe", "Africa", "North America", "South America", "Australia"]) {
    assert.ok(names.includes(must), `missing continent ${must}`);
  }
});

test("countriesForContinent('Asia') includes India first; each country has zones", () => {
  const asia = countriesForContinent("Asia");
  assert.ok(asia.length >= 8, "Asia has many countries");
  assert.equal(asia[0]?.country, "India", "India first");
  const india = asia.find((c) => c.country === "India");
  assert.ok(india);
  assert.ok(india!.zones.length >= 1, "India has at least its standard zone");
  assert.equal(india!.zones[0]?.value, "Asia/Kolkata");
});

test("timezoneOptionsForCountry('India') → Asia/Kolkata; US lists many zones", () => {
  const india = timezoneOptionsForCountry("Asia", "India");
  assert.deepEqual(india.map((z) => z.value), ["Asia/Kolkata", "Asia/Calcutta"]);
  const us = timezoneOptionsForCountry("North America", "United States");
  assert.ok(us.length >= 4, "US has several zones (ET/CT/MT/PT…)");
});

test("resolveTimezoneFromSelection: continent+country+zone → IANA value", () => {
  assert.equal(
    resolveTimezoneFromSelection({ continent: "Asia", country: "India", zone: "Asia/Kolkata" }),
    "Asia/Kolkata",
  );
  assert.equal(
    resolveTimezoneFromSelection({ continent: "Europe", country: "United Kingdom", zone: "Europe/London" }),
    "Europe/London",
  );
  // invalid combination → null (must not guess)
  assert.equal(
    resolveTimezoneFromSelection({ continent: "Asia", country: "France", zone: "Europe/Paris" }),
    null,
  );
});

test("country resets when continent changes: zone options for a country only come from that continent", () => {
  const france = timezoneOptionsForCountry("Europe", "France");
  assert.ok(france.some((z) => z.value === "Europe/Paris"));
  // France zones must all be Europe/*
  assert.ok(france.every((z) => z.value.startsWith("Europe/")));
});

test("continentForTimezone: reverse lookup for edit round-trip", () => {
  const r = continentForTimezone("Asia/Kolkata");
  assert.equal(r?.continent, "Asia");
  assert.equal(r?.country, "India");
  assert.equal(continentForTimezone("Europe/London")?.country, "United Kingdom");
  assert.equal(continentForTimezone("America/New_York")?.continent, "North America");
  assert.equal(continentForTimezone("No/Such"), null);
});

/* ─────────── 2. Attendance policy integration (real rows) ─────────── */

/** A realistic saved AttendancePolicyVersion row as GET /api/attendance-policy-versions returns. */
const policyRow = {
  id: "pv1",
  policyCode: "APR-001",
  version: "v2",
  name: "Plant floor rules",
  status: "active",
  graceLate: {
    gracePeriodMinutes: 7,
    lateMarkWindowMinutes: 20,
    allowedLateCount: 5,
    deductionAction: "Half day",
    halfDayIfLateBeyondMinutes: 25,
    // early section nested inside graceLateJson (how the API stores it)
    early: {
      earlyLoginBufferMinutes: 25,
      earlyLoginAction: "Ignore — count from shift start",
      earlyLogoutBufferMinutes: 35,
      earlyLogoutAction: "LOP fraction",
    },
  },
  workingHours: {
    minFullDayMinutes: 540,
    halfDayMinutes: 240,
    policyBreakMinutes: 45,
    breakType: "Excluded",
    crossMidnightAttribution: "Shift start (business date)",
    singlePunchHandling: "Absent",
  },
  overtime: {
    otBufferMinutes: 30,
    calculationMethod: "Time beyond shift end (+ buffer)",
    appliesTo: "Workers only (staff get comp-off)",
    dailyThresholdMinutes: 420,
    weeklyThresholdMinutes: 2400,
    multiplier: 2,
  },
} as unknown as Record<string, unknown>;

test("policyLabel: 'APR-001 v2 — Plant floor rules'", () => {
  assert.equal(policyLabel(policyRow), "APR-001 v2 — Plant floor rules");
  // unnamed policy still gets a readable label
  assert.equal(policyLabel({ policyCode: "APR-002", version: "v1" }), "APR-002 v1");
});

test("applyPolicyToTimingFields: Working Hours & Evaluation populates screen 2", () => {
  const d = draft();
  const before = d.startTime;
  const out = applyPolicyToTimingFields(d, policyRow);
  // start/end times are NOT overwritten (they are the shift's own) —
  // the policy fills minimum daily hours + break duration + cross-midnight rule
  assert.equal(out.startTime, before, "policy must not overwrite shift start");
  assert.equal(out.minimumDailyHours, "09:00", "540 min → 09:00");
  assert.equal(out.breaks[0]?.maxMinutes, 45, "policyBreakMinutes → default break minutes");
  assert.ok(out.overnight === d.overnight, "cross-midnight attribution maps but toggle stays user-set");
  // mutating safety: returns a NEW draft
  assert.notEqual(out, d);
});

test("applyPolicyToGraceFields: Grace/Late/Early Logs populates screen 3", () => {
  const d = draft();
  const out = applyPolicyToGraceFields(d, policyRow);
  assert.equal(out.gracePeriod, 7);
  assert.equal(out.lateMarkWindow, 20);
  assert.equal(out.allowedLateCount, 5);
  assert.equal(out.halfDayIfLateBeyond, 25);
  assert.equal(out.earlyLoginBuffer, 25);
  assert.equal(out.earlyLogoutBuffer, 35);
  // policy action labels map onto the wizard's action vocab
  assert.ok(typeof out.earlyLogoutAction === "string");
  assert.equal(out.deductionAction, "Half-day", "policy 'Half day' → wizard 'Half-day'");
  assert.notEqual(out, d);
});

test("applyPolicyToOvertimeFields: Overtime section populates screen 4", () => {
  const d = draft();
  const out = applyPolicyToOvertimeFields(d, policyRow);
  assert.equal(out.otBufferAfterShiftEnd, 0.5, "30 min buffer → 0.5 h");
  assert.equal(out.dailyOtThreshold, 7, "420 min → 7 h");
  assert.equal(out.weeklyOtThreshold, 40, "2400 min → 40 h (cap)");
  assert.equal(out.otEnabled, true, "a policy with OT thresholds enables OT");
  assert.notEqual(out, d);
});

test("manual configuration stays valid without any policy (no policy row)", () => {
  const d = draft({ gracePeriod: 12, lateMarkWindow: 9, allowedLateCount: 2 });
  const out = applyPolicyToGraceFields(d, null as unknown as Record<string, unknown>);
  assert.equal(out.gracePeriod, 12, "no policy → manual values untouched");
  assert.equal(out, d, "null policy returns the same draft");
});

test("policy with missing/odd sections still maps safely (edge case)", () => {
  const sparse = { policyCode: "APR-003", version: "v1", name: "sparse", graceLate: { gracePeriodMinutes: 10 } } as unknown as Record<string, unknown>;
  const d = draft();
  const out = applyPolicyToGraceFields(d, sparse);
  assert.equal(out.gracePeriod, 10);
  assert.equal(out.lateMarkWindow, d.lateMarkWindow, "missing key keeps manual value");
});

/* ─────────── 3. Edit round-trip (full-page wizard loads existing shift) ─────────── */

test("shiftRecordFromApi + draftFromShiftRecord round-trip an existing shift into the wizard", () => {
  const apiShift = {
    id: "sh_1",
    name: "C Night (Plant)",
    code: "C-N",
    type: "night",
    startTime: "22:00",
    endTime: "06:00",
    crossMidnight: true,
    timezone: "Asia/Kolkata",
    breakDuration: 45,
    breakIntervals: [{ name: "Lunch", start: "01:00", end: "01:45", maxMinutes: 45 }],
    graceTime: 5,
    lateInGrace: 20,          // saved late-mark window
    earlyInGrace: 25,         // saved early-login buffer
    earlyOutGrace: 30,        // saved early-logout buffer
    nightAllowanceApplicable: true,
    otEnabled: true,
    otBufferAfterShiftEnd: 1,
    otThresholdMinutes: 420,
    otMultiplier: 2,
    status: "active",
    company: { id: "c1", name: "TechCorp Global" },
  } as unknown as Record<string, unknown>;
  const rec = shiftRecordFromApi(apiShift);
  const d = draftFromShiftRecord(rec);
  assert.equal(d.shiftName, "C Night (Plant)");
  assert.equal(d.shiftCode, "C-N");
  assert.equal(d.shiftType, "Night", "type 'night' → wizard Night");
  assert.equal(d.startTime, "22:00");
  assert.equal(d.endTime, "06:00");
  assert.equal(d.overnight, true);
  assert.equal(d.timezone, "Asia/Kolkata");
  assert.equal(d.breaks[0]?.name, "Lunch");
  assert.equal(d.gracePeriod, 5);
  assert.equal(d.lateMarkWindow, 20);
  assert.equal(d.earlyLoginBuffer, 25);
  assert.equal(d.earlyLogoutBuffer, 30);
  assert.equal(d.nightAllowanceApplicable, true);
  assert.equal(d.otEnabled, true);
  assert.equal(d.otBufferAfterShiftEnd, 1);
  assert.equal(d.dailyOtThreshold, 7, "otThresholdMinutes 420 → 7 h");
  assert.equal(d.status, "active");
  // KPI continent/country reverse lookup works off the loaded record
  const cont = continentForTimezone(d.timezone);
  assert.equal(cont?.country, "India");
});

test("draftFromShiftRecord tolerates legacy shifts (missing optional fields)", () => {
  const rec = shiftRecordFromApi({ id: "sh_old", name: "Legacy", startTime: "09:00", endTime: "18:00", status: "active" });
  const d = draftFromShiftRecord(rec);
  assert.equal(d.shiftName, "Legacy");
  assert.equal(d.timezone, "Asia/Kolkata", "default tz applies");
  assert.equal(d.shiftType, "General", "missing type → General");
  assert.ok(Array.isArray(d.breaks));
});

test("buildShiftApiPayload: wizard draft → complete POST/PUT body", () => {
  const d = draft({ shiftName: "G Morning", shiftCode: "G-M", shiftType: "General", startTime: "06:00", endTime: "14:00", timezone: "Asia/Kolkata" });
  const payload = buildShiftApiPayload(d, "company_1");
  assert.equal(payload.name, "G Morning");
  assert.equal(payload.code, "G-M");
  assert.equal(payload.type, "fixed");
  assert.equal(payload.timezone, "Asia/Kolkata");
  assert.equal(payload.companyId, "company_1");
  assert.ok("graceTime" in payload);
  assert.ok("lateMarkWindow" in payload);
  assert.ok("allowedLateCount" in payload);
  assert.ok("halfDayIfLateBeyond" in payload);
  assert.ok("earlyLoginBuffer" in payload);
  assert.ok("earlyLoginAction" in payload);
  assert.ok("earlyLogoutBuffer" in payload);
  assert.ok("earlyLogoutAction" in payload);
  assert.ok("otBufferAfterShiftEnd" in payload);
  assert.ok("dailyOtThreshold" in payload);
  assert.ok("weeklyOtThreshold" in payload);
  assert.ok("overtimeCalculationMethod" in payload);
  assert.ok("otPolicy" in payload);
});

/* ─────────── 4. Preview & Finish reflects ACTUAL draft values ─────────── */

test("previewSections: real values from the draft, never dummy data", () => {
  const d = draft({ shiftName: "X Ray", shiftCode: "XR", gracePeriod: 11, dailyOtThreshold: 3, timezone: "Europe/London" });
  const sections = previewSections(d);
  assert.ok(sections.length >= 5, "at least the five wizard screens represented");
  const flat = JSON.stringify(sections);
  assert.ok(flat.includes("X Ray"), "preview carries the typed name");
  assert.ok(flat.includes("XR"));
  assert.ok(flat.includes("Europe/London"), "preview carries the selected tz");
  assert.ok(flat.includes("11"), "grace period 11 present");
  assert.ok(flat.includes("3"), "daily OT threshold present");
  // no placeholder markers
  assert.ok(!flat.includes("TODO"));
  assert.ok(!flat.includes("undefined"));
  assert.ok(!flat.includes("NaN"));
});

/* ─────────── 5. Right-side field explanations (focus-driven) ─────────── */

test("FIELD_EXPLANATIONS: every step has explanations for its fields", () => {
  for (const step of [1, 2, 3, 4] as const) {
    const exps = FIELD_EXPLANATIONS[step]!;
    assert.ok(exps && Object.keys(exps).length >= 4, `step ${step} has field explanations`);
    for (const key of Object.keys(exps)) {
      const e = exps[key]!;
      assert.ok(e.title.length > 2 && e.body.length > 10, `${step}.${key} has title+body`);
      assert.ok(e.body.length < 160, `${step}.${key} body is short and clear`);
    }
  }
  // spot-check the screen-2 timezone field explanation
  const tzExp = FIELD_EXPLANATIONS[2]!["timezone"]!;
  assert.match(tzExp.body, /time zone/i);
});

/* ─────────── 6. KPI + tz math via Intl (DST-correct, no extra package) ─────────── */

test("clockInKpiTimezone: KPI slot shows the ACTUALLY selected zone", () => {
  const d = draft({ timezone: "America/New_York" });
  assert.equal(clockInKpiTimezone(d).value, "America/New_York");
  assert.match(clockInKpiTimezone(d).label, /New_York|Eastern/i);
  const d2 = draft({ timezone: "Asia/Kolkata" });
  assert.match(clockInKpiTimezone(d2).label, /Kolkata|India/i);
});

test("minutesBetweenZones: offset between zones via Intl, DST-aware", () => {
  // January: New York is UTC-5 (EST), London UTC+0 → NY 5h BEHIND London
  const jan = minutesBetweenZones("America/New_York", "Europe/London", "2026-01-15T12:00:00Z");
  assert.equal(jan, -300, "NY is 5h behind London in January");
  // July: NY on EDT (UTC-4), London on BST (UTC+1) → still 5h apart
  const jul = minutesBetweenZones("America/New_York", "Europe/London", "2026-07-15T12:00:00Z");
  assert.equal(jul, -300, "DST cancels out — still 5h in July");
  // India has no DST — 5.5h ahead of London in winter (GMT+0), 4.5h in summer (BST +1)
  assert.equal(minutesBetweenZones("Asia/Kolkata", "Europe/London", "2026-01-15T12:00:00Z"), 330);
  assert.equal(minutesBetweenZones("Asia/Kolkata", "Europe/London", "2026-07-15T12:00:00Z"), 270);
  assert.equal(minutesBetweenZones("Asia/Kolkata", "Asia/Kolkata", "2026-07-15T12:00:00Z"), 0);
  // DST date-boundary: 2026-03-08 07:00Z, NY has sprung forward (EDT -4) but London (GMT 0) has not
  const boundary = minutesBetweenZones("America/New_York", "Europe/London", "2026-03-08T07:00:00Z");
  assert.equal(boundary, -240, "DST boundary handled — 4h apart on 8 Mar 2026");
});

test("validateStep2: invalid timezone-continent-country combos are caught", () => {
  // a zone that does not exist
  const bad = draft({ timezone: "Mars/Olympus" });
  const v = validateStep2(bad);
  assert.equal(v.ok, false);
  assert.ok(v.errors.some((e) => /time zone/i.test(e)));
});
