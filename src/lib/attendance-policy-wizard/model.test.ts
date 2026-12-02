/* TDD — tests for the Attendance Policy Rules wizard field model.
 * Written FIRST (red), implementation in ./model.ts (green).
 * Run: node --test src/lib/attendance-policy-wizard/model.test.ts
 * The model is pure logic: no React, no fetch, no DB. */
import test from "node:test";
import assert from "node:assert/strict";
import {
  WIZARD_STEPS,
  createDefaultPolicyDraft,
  OPTION_SETS,
  validateStep,
  validateAll,
  minutesToHoursDisplay,
  hoursInputToMinutes,
  patternToOffDays,
  nextVersion,
  nextPolicyCode,
  buildSavePayload,
  summarizeForReview,
} from "./model.ts";

/* ─── step inventory: the 8-step wizard from the uploaded screens ─── */
test("wizard has the 8 steps in the documented order", () => {
  assert.equal(WIZARD_STEPS.length, 8);
  assert.deepEqual(
    WIZARD_STEPS.map((s) => s.key),
    [
      "policy-info",
      "applicability",
      "grace-late",
      "working-hours",
      "overtime",
      "weekend",
      "auto-present",
      "review",
    ]
  );
  assert.equal(WIZARD_STEPS[0].title, "Policy Information");
  assert.equal(WIZARD_STEPS[2].title, "Grace and Late Approval");
  assert.equal(WIZARD_STEPS[4].title, "Overtime");
  assert.equal(WIZARD_STEPS[6].title, "Auto-Present");
  assert.equal(WIZARD_STEPS[7].title, "Review & configure");
});

/* ─── defaults: every value must match the uploaded screen values exactly ─── */
test("defaults match the uploaded screen values (step 1-3)", () => {
  const d = createDefaultPolicyDraft();
  assert.equal(d.version, "v1");
  assert.equal(d.policyStatus, "Active");
  assert.equal(d.versionStatus, "Active");
  assert.equal(d.effectiveTo, ""); // open-ended

  assert.equal(d.graceLate.gracePeriodMinutes, 5);
  assert.equal(d.graceLate.lateMarkWindowMinutes, 15);
  assert.equal(d.graceLate.allowedLateCount, 4);
  assert.equal(d.graceLate.deductionAction, "Half day");
  assert.equal(d.graceLate.halfDayIfLateBeyondMinutes, 21);
  assert.equal(d.graceLate.specialApprovalOutcome, "Cover all late marks as full day");
  assert.equal(d.graceLate.notifyEmployee, "Yes — in-app + email");
  assert.equal(d.graceLate.convertAllOnBreach, true);
  assert.equal(d.graceLate.exemptTourOd, true);
});

test("defaults match the uploaded screen values (step 4-5)", () => {
  const d = createDefaultPolicyDraft();
  assert.equal(d.workingHours.timeUnit, "minutes");
  assert.equal(d.workingHours.minFullDayMinutes, 480);
  assert.equal(d.workingHours.halfDayMinutes, 240);
  assert.equal(d.workingHours.policyBreakMinutes, 30);
  assert.equal(d.workingHours.breakType, "Unpaid");
  assert.equal(d.workingHours.lopWeightHalfDay, 0.5);
  assert.equal(d.workingHours.earlyCheckoutAction, "Half day");
  assert.equal(d.workingHours.singlePunchHandling, "Absent");
  assert.equal(d.workingHours.crossMidnightAttribution, "Shift start (business date)");
  assert.equal(d.workingHours.insertBreakWithoutPunch, true);
  assert.equal(d.workingHours.bothPunchesRequired, true);

  assert.equal(d.overtime.otBufferMinutes, 60);
  assert.equal(d.overtime.calculationMethod, "Time beyond shift end (+ buffer)");
  assert.equal(d.overtime.appliesTo, "Workers only (staff get comp-off)");
  assert.equal(d.overtime.dailyThresholdMinutes, 480);
  assert.equal(d.overtime.weeklyThresholdMinutes, 2880);
  assert.equal(d.overtime.multiplier, 2);
  assert.equal(d.overtime.preApprovalRequired, "Yes — OT request before working");
  assert.equal(d.overtime.compOffExpiry, "Same calendar year (no carry forward)");
  assert.equal(d.overtime.compOffConversion, "Convert OT to comp-off (staff)");
  assert.equal(d.overtime.secondMealMinutes, 23);
  assert.equal(d.overtime.secondMealDeduction, true);
  assert.equal(d.overtime.ignorePreShiftWork, true);
});

test("defaults match the uploaded screen values (step 6-7)", () => {
  const d = createDefaultPolicyDraft();
  assert.equal(d.weekend.weeklyOffPattern, "Saturday – Sunday off");
  assert.equal(d.weekend.weekStartsOn, "Monday");
  assert.equal(d.weekend.worksOnWeekOffAction, "Convert to comp-off");
  assert.equal(d.weekend.weekOffOtMultiplier, 2);
  assert.equal(d.weekend.minMinutesForWeekOffWork, 240);
  assert.equal(d.weekend.compOffCreditFullDay, 1);
  assert.equal(d.weekend.compOffValidity, "Same calendar year (no carry forward)");
  assert.equal(d.weekend.weekOffWorkApproval, "Manager approval before work");
  assert.equal(d.weekend.countTowardWeeklyOt, true);
  assert.equal(d.weekend.showExtraPresentInMuster, true);
  assert.equal(d.weekend.holidayOnWeekOffClaim, false);

  assert.equal(d.autoPresent.minutesCreditedPerDay, 480);
  assert.equal(d.autoPresent.backfillWindowDays, 30);
  assert.equal(d.autoPresent.generationTime, "23:30");
  assert.equal(d.autoPresent.lateMarks, "Exempt from late marks");
  assert.equal(d.autoPresent.overtime, "No overtime");
  assert.equal(d.autoPresent.onLeaveTour, "Leave entry wins over auto-present");
  assert.equal(d.autoPresent.regularisationWindowDays, "7");
  assert.equal(d.autoPresent.notify, "Yes — monthly summary + exceptions");
  assert.equal(d.autoPresent.autoMarkAbsentOnJobFail, true);
  assert.equal(d.autoPresent.skipHolidaysWeekOffs, true);
});

test("default draft: only the required identity fields are missing; all default values are in range", () => {
  const d = createDefaultPolicyDraft();
  const r = validateAll(d);
  assert.deepEqual(
    Object.keys(r.errors).sort(),
    ["applicability.companyId", "policy-info.effectiveFrom", "policy-info.name"]
  );
  d.name = "P";
  d.effectiveFrom = "2026-12-01";
  d.scope.companyId = "cmp_1";
  assert.equal(validateAll(d).ok, true, JSON.stringify(validateAll(d).errors));
});

/* ─── option sets ─── */
test("option sets contain every documented option", () => {
  assert.ok(OPTION_SETS.deductionAction.includes("LOP fraction"));
  assert.ok(OPTION_SETS.deductionAction.includes("No deduction"));
  assert.ok(OPTION_SETS.versionStatus.includes("Scheduled (future change)"));
  assert.ok(OPTION_SETS.singlePunchHandling.includes("Raise exception for regularisation"));
  assert.ok(OPTION_SETS.crossMidnightAttribution.includes("Shift end (next date)"));
  assert.ok(OPTION_SETS.breakType.includes("Paid"));
  assert.ok(OPTION_SETS.weeklyOffPattern.includes("Sunday only"));
  assert.ok(OPTION_SETS.weekStartsOn.includes("Sunday"));
  assert.ok(OPTION_SETS.gradeCategory.includes("Worker"));
  assert.ok(OPTION_SETS.gradeCategory.includes("Staff"));
  assert.ok(OPTION_SETS.gradeCategory.includes("Management"));
  assert.ok(OPTION_SETS.employmentType.includes("All types"));
  assert.ok(OPTION_SETS.notifyEmployee.includes("Yes — in-app only"));
});

/* ─── validation: step 1 ─── */
test("policy-info validation: name and effectiveFrom required, date order", () => {
  const d = createDefaultPolicyDraft();
  d.name = "";
  d.effectiveFrom = "";
  let r = validateStep("policy-info", d);
  assert.equal(r.ok, false);
  assert.ok(r.errors.name);
  assert.ok(r.errors.effectiveFrom);

  d.name = "Atul Auto – Late Coming & OT Policy";
  d.effectiveFrom = "2026-12-01";
  d.effectiveTo = "2026-11-30"; // before start
  r = validateStep("policy-info", d);
  assert.equal(r.ok, false);
  assert.ok(r.errors.effectiveTo);

  d.effectiveTo = ""; // open-ended is allowed
  r = validateStep("policy-info", d);
  assert.equal(r.ok, true);

  d.effectiveFrom = "not-a-date";
  r = validateStep("policy-info", d);
  assert.equal(r.ok, false);
  assert.ok(r.errors.effectiveFrom);
});

/* ─── validation: step 2 ─── */
test("applicability validation: company required", () => {
  const d = createDefaultPolicyDraft();
  d.scope.companyId = "";
  const r = validateStep("applicability", d);
  assert.equal(r.ok, false);
  assert.ok(r.errors.companyId);
  d.scope.companyId = "cmp_1";
  assert.equal(validateStep("applicability", d).ok, true);
});

/* ─── validation: step 3 — worked example from the screen ─── */
test("grace-late validation: ranges and the 09:21 rule", () => {
  const d = createDefaultPolicyDraft();
  // worked example: grace 5 + window 15 → half-day must be strictly beyond 20
  assert.equal(validateStep("grace-late", d).ok, true);

  d.graceLate.halfDayIfLateBeyondMinutes = 20; // equal to grace+window → not beyond
  let r = validateStep("grace-late", d);
  assert.equal(r.ok, false);
  assert.ok(r.errors.halfDayIfLateBeyondMinutes);

  d.graceLate.gracePeriodMinutes = -1;
  r = validateStep("grace-late", d);
  assert.equal(r.ok, false);
  assert.ok(r.errors.gracePeriodMinutes);

  d.graceLate.lateMarkWindowMinutes = 0;
  r = validateStep("grace-late", d);
  assert.ok(r.errors.lateMarkWindowMinutes);

  d.graceLate.allowedLateCount = 32; // more than days in a month
  r = validateStep("grace-late", d);
  assert.ok(r.errors.allowedLateCount);
});

/* ─── validation: step 4 ─── */
test("working-hours validation: half-day must be below full-day", () => {
  const d = createDefaultPolicyDraft();
  d.workingHours.halfDayMinutes = 480; // equal → invalid
  let r = validateStep("working-hours", d);
  assert.equal(r.ok, false);
  assert.ok(r.errors.halfDayMinutes);

  d.workingHours.halfDayMinutes = 240;
  d.workingHours.lopWeightHalfDay = 1.5; // > 1 day
  r = validateStep("working-hours", d);
  assert.ok(r.errors.lopWeightHalfDay);

  d.workingHours.lopWeightHalfDay = 0.5;
  d.workingHours.minFullDayMinutes = 1500; // > 24 h
  r = validateStep("working-hours", d);
  assert.ok(r.errors.minFullDayMinutes);
});

/* ─── validation: step 5 — the "daily → weekly is rejected" badge ─── */
test("overtime validation: daily threshold must not exceed weekly", () => {
  const d = createDefaultPolicyDraft();
  d.overtime.dailyThresholdMinutes = 3000; // > 2880
  let r = validateStep("overtime", d);
  assert.equal(r.ok, false);
  assert.ok(r.errors.dailyThresholdMinutes);
  assert.ok(String(r.errors.dailyThresholdMinutes).includes("weekly"));

  d.overtime.dailyThresholdMinutes = 480;
  d.overtime.multiplier = 5; // beyond 0.5-4
  r = validateStep("overtime", d);
  assert.ok(r.errors.multiplier);

  d.overtime.multiplier = 2;
  d.overtime.otBufferMinutes = -5;
  r = validateStep("overtime", d);
  assert.ok(r.errors.otBufferMinutes);
});

/* ─── validation: step 7 ─── */
test("auto-present validation: time format and ranges", () => {
  const d = createDefaultPolicyDraft();
  d.autoPresent.generationTime = "25:99";
  let r = validateStep("auto-present", d);
  assert.equal(r.ok, false);
  assert.ok(r.errors.generationTime);

  d.autoPresent.generationTime = "23:30";
  d.autoPresent.backfillWindowDays = 400; // > 1 year
  r = validateStep("auto-present", d);
  assert.ok(r.errors.backfillWindowDays);
});

test("unknown step key validates as ok (defensive)", () => {
  const d = createDefaultPolicyDraft();
  const r = validateStep("nope", d);
  assert.equal(r.ok, true);
});

/* ─── unit conversion for the Hours/Minutes segmented controls ─── */
test("minutes <-> hours conversion used by the segmented toggles", () => {
  assert.equal(minutesToHoursDisplay(480), "8");
  assert.equal(minutesToHoursDisplay(240), "4");
  assert.equal(minutesToHoursDisplay(90), "1.5");
  assert.equal(minutesToHoursDisplay(45), "0.75");
  assert.equal(hoursInputToMinutes("8"), 480);
  assert.equal(hoursInputToMinutes("4.5"), 270);
  assert.equal(hoursInputToMinutes("1.25"), 75);
  assert.equal(hoursInputToMinutes("bad"), null); // invalid input rejected
  assert.equal(hoursInputToMinutes("-2"), null);
});

/* ─── week-off pattern → day chips ─── */
test("weekly off pattern drives the day chip map", () => {
  assert.deepEqual(patternToOffDays("Saturday – Sunday off"), ["Saturday", "Sunday"]);
  assert.deepEqual(patternToOffDays("Sunday only"), ["Sunday"]);
  assert.deepEqual(patternToOffDays("Saturday only"), ["Saturday"]);
  assert.deepEqual(patternToOffDays("All days working"), []);
});

/* ─── immutable versioning: every save creates the next version ─── */
test("nextVersion bumps the numeric suffix", () => {
  assert.equal(nextVersion(null), "v1");
  assert.equal(nextVersion(""), "v1");
  assert.equal(nextVersion("v1"), "v2");
  assert.equal(nextVersion("v9"), "v10");
  assert.equal(nextVersion("v12"), "v13");
});

test("nextPolicyCode auto-assigns the next free APR code", () => {
  assert.equal(nextPolicyCode([]), "APR-001");
  assert.equal(nextPolicyCode(["APR-001"]), "APR-002");
  assert.equal(nextPolicyCode(["APR-001", "APR-009"]), "APR-010");
  assert.equal(nextPolicyCode(["OTHER-1", ""]), "APR-001");
});

/* ─── save payload: blank scope values normalise to null ─── */
test("buildSavePayload normalises empty scope to null and keeps field values", () => {
  const d = createDefaultPolicyDraft();
  d.name = "Atul Auto – Late Coming & OT Policy";
  d.effectiveFrom = "2026-12-01";
  d.scope.companyId = "cmp_1";
  const p = buildSavePayload(d);
  assert.equal(p.name, "Atul Auto – Late Coming & OT Policy");
  assert.equal(p.scope.companyId, "cmp_1");
  assert.equal(p.scope.locationId, null);
  assert.equal(p.scope.departmentId, null);
  assert.equal(p.scope.shiftId, null);
  assert.equal(p.scope.employeeExceptionId, null);
  assert.equal(p.effectiveFrom, "2026-12-01");
  assert.equal(p.effectiveTo, null); // open-ended → null
  assert.equal(p.graceLate.gracePeriodMinutes, 5);
  assert.equal(p.weekend.weeklyOffPattern, "Saturday – Sunday off");
  assert.equal(p.autoPresent.generationTime, "23:30");
  // document metadata passes through
  d.document = { name: "Atul_LateComing_OT_Policy_V2.1.docx", size: 86016 };
  const p2 = buildSavePayload(d);
  assert.equal(p2.documentName, "Atul_LateComing_OT_Policy_V2.1.docx");
  assert.equal(p2.documentSize, 86016);
});

/* ─── review summary ─── */
test("summarizeForReview covers all 7 configuration steps", () => {
  const d = createDefaultPolicyDraft();
  d.name = "P";
  d.effectiveFrom = "2026-12-01";
  d.scope.companyId = "cmp_1";
  const rows = summarizeForReview(d);
  assert.equal(rows.length, 7);
  assert.equal(rows[0].title, "Policy Information");
  assert.ok(rows[2].fields.some((f) => f.label.includes("Grace period")));
  assert.ok(rows[4].fields.some((f) => f.label.includes("Daily OT threshold")));
  assert.ok(rows[6].fields.some((f) => f.label.includes("Minutes credited per day")));
  // every field has a non-empty string value
  for (const s of rows) for (const f of s.fields) assert.ok(String(f.value).length > 0, f.label);
});
