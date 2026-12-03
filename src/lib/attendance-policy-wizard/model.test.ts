/* TDD — tests for the Attendance Policy Rules wizard field model.
 * WRITTEN FIRST (red), implementation in ./model.ts (green).
 * Run: node --test src/lib/attendance-policy-wizard/model.test.ts
 *
 * Revision 2 (user change list 1-8):
 *  1. Policy Information: "Status" (versionStatus) field REMOVED; policy
 *     document upload MANDATORY.
 *  2. Applicability: "Organisation / company" field REMOVED (companyId no
 *     longer user-facing); Branch/Location + Department + Grade get per-field
 *     required-toggles (on = mandatory + applied, off = disabled); Employment
 *     type + Shift mandatory.
 *  3. Grace/Late renamed "Grace, Late and Early Logs"; Work Timing unit added;
 *     new "Early login and out" section.
 *  4. Working Hours: break renamed "Lunch Break(Minutes)" with
 *     Included/Excluded radio; early-checkout field REMOVED.
 *  5. Overtime: second-meal deduction REMOVED; comp-off conversion loses
 *     "Split by grade", gains "Discuss with Management".
 *  6. Weekend: free day-selection for weekly offs (rotational) + week start.
 *  7. Auto-Present: unchanged (model level).
 *  8. Review summary reflects all of the above.
 * Plus: the menu lands on a LIST screen (policy table with view/edit/delete).
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  WIZARD_STEPS,
  WEEK_DAYS,
  createDefaultPolicyDraft,
  OPTION_SETS,
  validateStep,
  validateAll,
  minutesToHoursDisplay,
  hoursInputToMinutes,
  nextVersion,
  nextPolicyCode,
  buildSavePayload,
  summarizeForReview,
  draftFromSaved,
  SCOPE_ALL,
  isScopeWildcard,
} from "./model.ts";

/* ─── step inventory: the 8-step wizard ─── */
test("wizard has the 8 steps; step 3 is renamed 'Grace, Late and Early Logs'", () => {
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
  assert.equal(WIZARD_STEPS[2].title, "Grace, Late and Early Logs"); // change 3
  assert.equal(WIZARD_STEPS[4].title, "Overtime");
  assert.equal(WIZARD_STEPS[6].title, "Auto-Present");
  assert.equal(WIZARD_STEPS[7].title, "Review & configure");
});

test("WEEK_DAYS exports all 7 day names in Monday-first order", () => {
  assert.deepEqual(WEEK_DAYS, [
    "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday",
  ]);
});

/* ─── change 1: Policy Information ─── */
test("step 1 defaults: no versionStatus field; document starts unattached", () => {
  const d = createDefaultPolicyDraft();
  assert.equal("versionStatus" in d, false, "versionStatus removed from draft");
  assert.equal(d.version, "v1");
  assert.equal(d.policyStatus, "Active");
  assert.equal(d.effectiveTo, "");
  assert.equal(d.document, null);
});

test("step 1 validation: policy document is mandatory (change 1)", () => {
  const d = createDefaultPolicyDraft();
  d.name = "Late Coming & OT Policy";
  d.effectiveFrom = "2026-12-01";
  let r = validateStep("policy-info", d);
  assert.equal(r.ok, false);
  assert.ok(r.errors.document, "document error expected");

  d.document = { name: "Atul_LateComing_OT_Policy_V2.1.docx", size: 86016 };
  r = validateStep("policy-info", d);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
});

test("step 1 validation: name/effectiveFrom required, date order enforced", () => {
  const d = createDefaultPolicyDraft();
  d.document = { name: "policy.pdf", size: 1024 };
  d.name = "";
  d.effectiveFrom = "";
  let r = validateStep("policy-info", d);
  assert.ok(r.errors.name);
  assert.ok(r.errors.effectiveFrom);

  d.name = "P";
  d.effectiveFrom = "2026-12-01";
  d.effectiveTo = "2026-11-30";
  r = validateStep("policy-info", d);
  assert.ok(r.errors.effectiveTo);

  d.effectiveTo = "";
  d.effectiveFrom = "not-a-date";
  r = validateStep("policy-info", d);
  assert.ok(r.errors.effectiveFrom);
});

/* ─── change 2: Policy applicability ─── */
test("step 2 defaults: wildcard selections start valid (All-option fix)", () => {
  const d = createDefaultPolicyDraft();
  assert.equal(d.scope.branchRequired, false);
  assert.equal(d.scope.departmentRequired, false);
  assert.equal(d.scope.gradeRequired, false);
  // The "All …" first options are genuine selections, not empty placeholders:
  // the draft starts with them selected so validation sees a real value.
  assert.equal(d.scope.employmentType, "All types");
  assert.equal(d.scope.shiftId, SCOPE_ALL);
  assert.equal(d.scope.locationId, SCOPE_ALL);
  assert.equal(d.scope.departmentId, SCOPE_ALL);
  assert.equal(d.scope.gradeCategory, "All grades");
});

test("step 2 defaults validate OK — selecting an All option satisfies the mandatory fields", () => {
  const d = createDefaultPolicyDraft();
  const r = validateStep("applicability", d);
  assert.equal(r.ok, true, "wildcard selections are valid selections (All-option fix)");
});

test("step 2 validation: employment type and shift are still mandatory when cleared", () => {
  const d = createDefaultPolicyDraft();
  d.scope.employmentType = "";
  d.scope.shiftId = "";
  const r = validateStep("applicability", d);
  assert.equal(r.ok, false);
  assert.ok(r.errors.employmentType, "employmentType required");
  assert.ok(r.errors.shiftId, "shiftId required");

  d.scope.employmentType = "Full-time";
  d.scope.shiftId = "shift_1";
  assert.equal(validateStep("applicability", d).ok, true);
});

test("step 2 validation: companyId is NOT required anymore (change 2)", () => {
  const d = createDefaultPolicyDraft();
  d.scope.employmentType = "All types";
  d.scope.shiftId = SCOPE_ALL;
  const r = validateStep("applicability", d);
  assert.equal(r.ok, true);
  assert.ok(!r.errors.companyId, "companyId must not be validated");
});

test("step 2 validation: toggle ON + the All option selected is a valid mandatory value (All-option fix)", () => {
  const d = createDefaultPolicyDraft();
  // every wildcard dimension passes validation while its toggle is ON
  d.scope.branchRequired = true;
  d.scope.departmentRequired = true;
  d.scope.gradeRequired = true;
  assert.equal(validateStep("applicability", d).ok, true, "All selected = mandatory satisfied");

  // but a genuinely cleared field still fails
  d.scope.locationId = "";
  let r = validateStep("applicability", d);
  assert.ok(r.errors.locationId, "branch required when toggle on");

  d.scope.locationId = "br_1";
  r = validateStep("applicability", d);
  assert.equal(r.ok, true);
});

test("step 2 validation: toggle OFF leaves the field optional even when empty", () => {
  const d = createDefaultPolicyDraft();
  d.scope.employmentType = "All types";
  d.scope.shiftId = SCOPE_ALL;
  d.scope.locationId = "";
  d.scope.departmentId = "";
  d.scope.gradeCategory = "";
  const r = validateStep("applicability", d);
  assert.equal(r.ok, true);
});

/* ─── All-option wildcards (scope sentinel) ─── */
test("isScopeWildcard recognises every 'All …' spelling incl. the sentinel", () => {
  assert.ok(isScopeWildcard(SCOPE_ALL));
  assert.ok(isScopeWildcard(""));
  assert.ok(isScopeWildcard(null));
  assert.ok(isScopeWildcard(undefined));
  assert.ok(isScopeWildcard("All types"));
  assert.ok(isScopeWildcard("all grades"));
  assert.ok(isScopeWildcard("ALL BRANCHES"));
  assert.ok(isScopeWildcard("All locations"));
  assert.ok(isScopeWildcard("All departments"));
  assert.ok(isScopeWildcard("All shifts"));
  assert.ok(!isScopeWildcard("Worker"));
  assert.ok(!isScopeWildcard("Full-time"));
  assert.ok(!isScopeWildcard("br_1"));
  assert.ok(!isScopeWildcard("shift_1"));
});

test("buildSavePayload stores the All sentinel (never null) for wildcard scope dims", () => {
  const d = createDefaultPolicyDraft();
  d.name = "P";
  d.effectiveFrom = "2026-12-01";
  const p = buildSavePayload(d);
  assert.equal(p.scope.shiftId, SCOPE_ALL);
  assert.equal(p.scope.locationId, SCOPE_ALL);
  assert.equal(p.scope.departmentId, SCOPE_ALL);
  assert.equal(p.scope.employmentType, "All types");
  assert.equal(p.scope.gradeCategory, "All grades");
});

test("review summary renders wildcard selections with their All labels", () => {
  const d = createDefaultPolicyDraft();
  const sec = summarizeForReview(d).find((s) => s.title === "Policy applicability");
  assert.ok(sec);
  const row = (l: string) => sec!.fields.find((f) => f.label === l)!.value;
  assert.equal(row("Branch/Location"), "All branches");
  assert.equal(row("Employment type"), "All types");
  assert.equal(row("Department"), "All departments");
  assert.equal(row("Grade"), "All grades");
  assert.equal(row("Shift"), "All shifts");
  // a specific branch with the toggle ON keeps the applied-suffix
  d.scope.branchRequired = true;
  d.scope.locationId = "Hyderabad Branch";
  const sec2 = summarizeForReview(d).find((s) => s.title === "Policy applicability")!;
  assert.equal(
    sec2.fields.find((f) => f.label === "Branch/Location")!.value,
    "Hyderabad Branch (applied in rule validation)",
  );
});

test("draftFromSaved normalises legacy empty scope values to the All selections", () => {
  const d = draftFromSaved({
    policyCode: "APR-001",
    version: "v1",
    name: "P",
    scope: {
      locationId: null,
      employmentType: "",
      departmentId: null,
      gradeCategory: "",
      shiftId: null,
      employeeExceptionId: null,
    },
  });
  assert.equal(d.scope.locationId, SCOPE_ALL);
  assert.equal(d.scope.employmentType, "All types");
  assert.equal(d.scope.departmentId, SCOPE_ALL);
  assert.equal(d.scope.gradeCategory, "All grades");
  assert.equal(d.scope.shiftId, SCOPE_ALL);
  // the employee exception 'None' option is NOT an All option — it stays empty
  assert.equal(d.scope.employeeExceptionId, "");
  // and specific saved ids round-trip untouched
  const d2 = draftFromSaved({
    policyCode: "APR-002",
    version: "v2",
    name: "Q",
    scope: { locationId: "br_9", employmentType: "Full-time", shiftId: "sh_2", employeeExceptionId: "emp_5" },
  });
  assert.equal(d2.scope.locationId, "br_9");
  assert.equal(d2.scope.employmentType, "Full-time");
  assert.equal(d2.scope.shiftId, "sh_2");
  assert.equal(d2.scope.employeeExceptionId, "emp_5");
});

/* ─── change 3: Grace, Late and Early Logs ─── */
test("step 3 defaults: Work Timing unit + early login/out section", () => {
  const d = createDefaultPolicyDraft();
  assert.equal(d.graceLate.timeUnit, "minutes");
  assert.equal(d.graceLate.gracePeriodMinutes, 5);
  assert.equal(d.graceLate.lateMarkWindowMinutes, 15);
  assert.equal(d.graceLate.allowedLateCount, 4);
  assert.equal(d.graceLate.deductionAction, "Half day");
  assert.equal(d.graceLate.halfDayIfLateBeyondMinutes, 21);
  assert.equal(d.graceLate.specialApprovalOutcome, "Cover all late marks as full day");
  assert.equal(d.graceLate.notifyEmployee, "Yes — in-app + email");
  assert.equal(d.graceLate.convertAllOnBreach, true);
  assert.equal(d.graceLate.exemptTourOd, true);

  assert.equal(d.early.earlyLoginBufferMinutes, 30);
  assert.equal(d.early.earlyLoginAction, "Ignore — count from shift start");
  assert.equal(d.early.earlyLogoutBufferMinutes, 30);
  assert.equal(d.early.earlyLogoutAction, "Half day");
  assert.equal(d.early.ignoreEarlyPunchForOt, true);
});

test("step 3 validation: grace ranges and the 09:21 rule (unchanged)", () => {
  const d = createDefaultPolicyDraft();
  assert.equal(validateStep("grace-late", d).ok, true);

  d.graceLate.halfDayIfLateBeyondMinutes = 20;
  assert.ok(validateStep("grace-late", d).errors.halfDayIfLateBeyondMinutes);
  d.graceLate.halfDayIfLateBeyondMinutes = 21;

  d.graceLate.gracePeriodMinutes = -1;
  assert.ok(validateStep("grace-late", d).errors.gracePeriodMinutes);
  d.graceLate.gracePeriodMinutes = 5;

  d.graceLate.lateMarkWindowMinutes = 0;
  assert.ok(validateStep("grace-late", d).errors.lateMarkWindowMinutes);
});

test("step 3 validation: early login/out buffers must be 0-240 minutes (change 3)", () => {
  const d = createDefaultPolicyDraft();
  d.early.earlyLoginBufferMinutes = -5;
  assert.ok(validateStep("grace-late", d).errors.earlyLoginBufferMinutes);
  d.early.earlyLoginBufferMinutes = 300;
  assert.ok(validateStep("grace-late", d).errors.earlyLoginBufferMinutes);
  d.early.earlyLoginBufferMinutes = 30;

  d.early.earlyLogoutBufferMinutes = 300;
  assert.ok(validateStep("grace-late", d).errors.earlyLogoutBufferMinutes);
  d.early.earlyLogoutBufferMinutes = 30;
  assert.equal(validateStep("grace-late", d).ok, true);
});

/* ─── change 4: Working Hours & Evaluation ─── */
test("step 4 defaults: lunch break field with Included/Excluded; no early-checkout field", () => {
  const d = createDefaultPolicyDraft();
  assert.equal(d.workingHours.policyBreakMinutes, 30);
  assert.equal(d.workingHours.breakType, "Excluded");
  assert.equal("earlyCheckoutAction" in d.workingHours, false, "early checkout field removed");
  assert.equal(d.workingHours.minFullDayMinutes, 480);
  assert.equal(d.workingHours.halfDayMinutes, 240);
  assert.equal(d.workingHours.lopWeightHalfDay, 0.5);
  assert.equal(d.workingHours.singlePunchHandling, "Absent");
  assert.equal(d.workingHours.crossMidnightAttribution, "Shift start (business date)");
  assert.equal(d.workingHours.insertBreakWithoutPunch, true);
  assert.equal(d.workingHours.bothPunchesRequired, true);
});

test("step 4 validation: break type must be Included or Excluded", () => {
  const d = createDefaultPolicyDraft();
  (d.workingHours as unknown as { breakType: string }).breakType = "Unpaid";
  assert.ok(validateStep("working-hours", d).errors.breakType);
  d.workingHours.breakType = "Included";
  assert.equal(validateStep("working-hours", d).ok, true);
});

test("step 4 validation: half-day below full-day; LOP weight 0-1", () => {
  const d = createDefaultPolicyDraft();
  d.workingHours.halfDayMinutes = 480;
  assert.ok(validateStep("working-hours", d).errors.halfDayMinutes);
  d.workingHours.halfDayMinutes = 240;
  d.workingHours.lopWeightHalfDay = 1.5;
  assert.ok(validateStep("working-hours", d).errors.lopWeightHalfDay);
});

/* ─── change 5: Overtime ─── */
test("step 5 defaults: no second-meal fields; comp-off conversion option set changed", () => {
  const d = createDefaultPolicyDraft();
  assert.equal("secondMealMinutes" in d.overtime, false, "second-meal minutes removed");
  assert.equal("secondMealDeduction" in d.overtime, false, "second-meal toggle removed");
  assert.equal(d.overtime.otBufferMinutes, 60);
  assert.equal(d.overtime.calculationMethod, "Time beyond shift end (+ buffer)");
  assert.equal(d.overtime.appliesTo, "Workers only (staff get comp-off)");
  assert.equal(d.overtime.dailyThresholdMinutes, 480);
  assert.equal(d.overtime.weeklyThresholdMinutes, 2880);
  assert.equal(d.overtime.multiplier, 2);
  assert.equal(d.overtime.preApprovalRequired, "Yes — OT request before working");
  assert.equal(d.overtime.compOffExpiry, "Same calendar year (no carry forward)");
  assert.equal(d.overtime.compOffConversion, "Convert OT to comp-off (staff)");
  assert.equal(d.overtime.ignorePreShiftWork, true);
});

test("comp-off conversion options: 'Split by grade' out, 'Discuss with Management' in (change 5)", () => {
  assert.ok(!(OPTION_SETS as Record<string, readonly string[]>).compOffConversion.includes("Split by grade"));
  assert.ok(OPTION_SETS.compOffConversion.includes("Discuss with Management"));
  assert.ok(OPTION_SETS.compOffConversion.includes("Convert OT to comp-off (staff)"));
  assert.ok(OPTION_SETS.compOffConversion.includes("Pay all OT"));
});

test("versionStatus option set removed with the field (change 1)", () => {
  assert.equal("versionStatus" in OPTION_SETS, false);
});

test("step 5 validation: daily→weekly rejected; multiplier range", () => {
  const d = createDefaultPolicyDraft();
  d.overtime.dailyThresholdMinutes = 3000;
  let r = validateStep("overtime", d);
  assert.ok(r.errors.dailyThresholdMinutes);
  assert.ok(String(r.errors.dailyThresholdMinutes).includes("weekly"));

  d.overtime.dailyThresholdMinutes = 480;
  d.overtime.multiplier = 5;
  r = validateStep("overtime", d);
  assert.ok(r.errors.multiplier);
});

/* ─── change 6: Weekend rules ─── */
test("step 6 defaults: offDays is a free day-selection array; no fixed pattern field", () => {
  const d = createDefaultPolicyDraft();
  assert.deepEqual(d.weekend.offDays, ["Saturday", "Sunday"]);
  assert.equal("weeklyOffPattern" in d.weekend, false, "fixed pattern field removed");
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
});

test("week starts on: every day of the week is selectable (change 6)", () => {
  for (const day of WEEK_DAYS) {
    assert.ok(OPTION_SETS.weekStartsOn.includes(day), `${day} must be selectable`);
  }
});

test("step 6 validation: offDays entries must be real day names; empty (all working) allowed", () => {
  const d = createDefaultPolicyDraft();
  d.weekend.offDays = ["Funday"];
  assert.ok(validateStep("weekend", d).errors.offDays);

  d.weekend.offDays = []; // all days working — valid rotational choice
  assert.equal(validateStep("weekend", d).ok, true);

  d.weekend.offDays = ["Wednesday", "Saturday"]; // rotational mid-week off
  assert.equal(validateStep("weekend", d).ok, true);
});

test("step 6 validation: weekStartsOn must be a real day", () => {
  const d = createDefaultPolicyDraft();
  (d.weekend as unknown as { weekStartsOn: string }).weekStartsOn = "Someday";
  assert.ok(validateStep("weekend", d).errors.weekStartsOn);
});

/* ─── change 7: Auto-Present (unchanged model) ─── */
test("step 7 defaults and validation unchanged", () => {
  const d = createDefaultPolicyDraft();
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

  d.autoPresent.generationTime = "25:99";
  assert.ok(validateStep("auto-present", d).errors.generationTime);
  d.autoPresent.generationTime = "23:30";
  d.autoPresent.backfillWindowDays = 400;
  assert.ok(validateStep("auto-present", d).errors.backfillWindowDays);
});

/* ─── whole-draft validation drives the glowing Next button ─── */
test("default draft fails validation on exactly the new mandatory fields", () => {
  const d = createDefaultPolicyDraft();
  const r = validateAll(d);
  assert.deepEqual(
    Object.keys(r.errors).sort(),
    [
      "policy-info.document",
      "policy-info.effectiveFrom",
      "policy-info.name",
    ]
  );

  d.name = "Late Coming & OT Policy";
  d.effectiveFrom = "2026-12-01";
  d.document = { name: "policy.pdf", size: 2048 };
  d.scope.employmentType = "All types";
  d.scope.shiftId = "shift_1";
  assert.equal(validateAll(d).ok, true, JSON.stringify(validateAll(d).errors));
});

test("whole-draft: cleared All selections still block the wizard (All fix)", () => {
  const d = createDefaultPolicyDraft();
  d.name = "P";
  d.effectiveFrom = "2026-12-01";
  d.document = { name: "policy.pdf", size: 2048 };
  d.scope.employmentType = "";
  d.scope.shiftId = "";
  const r = validateAll(d);
  assert.ok(r.errors["applicability.employmentType"]);
  assert.ok(r.errors["applicability.shiftId"]);
});

test("unknown step key validates as ok (defensive)", () => {
  const r = validateStep("nope", createDefaultPolicyDraft());
  assert.equal(r.ok, true);
});

/* ─── unit conversion (unchanged) ─── */
test("minutes <-> hours conversion used by the segmented toggles", () => {
  assert.equal(minutesToHoursDisplay(480), "8");
  assert.equal(minutesToHoursDisplay(90), "1.5");
  assert.equal(hoursInputToMinutes("8"), 480);
  assert.equal(hoursInputToMinutes("4.5"), 270);
  assert.equal(hoursInputToMinutes("bad"), null);
});

/* ─── immutable versioning (unchanged) ─── */
test("nextVersion bumps the numeric suffix", () => {
  assert.equal(nextVersion(null), "v1");
  assert.equal(nextVersion("v1"), "v2");
  assert.equal(nextVersion("v9"), "v10");
});

test("nextPolicyCode auto-assigns the next free APR code", () => {
  assert.equal(nextPolicyCode([]), "APR-001");
  assert.equal(nextPolicyCode(["APR-001", "APR-009"]), "APR-010");
});

/* ─── save payload ─── */
test("buildSavePayload: early section serialises separately; scope carries required-toggles", () => {
  const d = createDefaultPolicyDraft();
  d.name = "P";
  d.effectiveFrom = "2026-12-01";
  d.document = { name: "policy.pdf", size: 2048 };
  d.scope.employmentType = "Full-time";
  d.scope.shiftId = "s1";
  d.scope.locationId = "br_1";
  d.scope.branchRequired = true;
  d.scope.departmentRequired = true;

  const p = buildSavePayload(d);
  assert.deepEqual(p.early, d.early);
  assert.ok(!("early" in p.graceLate), "early lives at payload top level");
  assert.equal((p.scope as Record<string, unknown>).branchRequired, true);
  assert.equal((p.scope as Record<string, unknown>).departmentRequired, true);
  assert.equal((p.scope as Record<string, unknown>).gradeRequired, false);
  assert.equal(p.effectiveTo, null);
  assert.equal(p.documentName, "policy.pdf");
  assert.equal(p.documentSize, 2048);
  assert.deepEqual(p.weekend.offDays, ["Saturday", "Sunday"]);
  assert.equal("versionStatus" in p, false);
});

/* ─── change 8: review summary reflects every change ─── */
test("summarizeForReview: titles, removed fields, renamed labels, new sections", () => {
  const d = createDefaultPolicyDraft();
  d.name = "P";
  d.effectiveFrom = "2026-12-01";
  d.document = { name: "policy.pdf", size: 2048 };
  d.scope.employmentType = "Full-time";
  d.scope.shiftId = "s1";

  const sections = summarizeForReview(d);
  assert.equal(sections.length, 7);

  const s1 = sections[0];
  assert.equal(s1.title, "Policy Information");
  assert.ok(!s1.fields.some((f) => f.label === "Status"), "no Status row (change 1)");
  assert.ok(s1.fields.some((f) => f.label === "Policy document" && f.value.includes("policy.pdf")));

  const s2 = sections[1];
  assert.ok(!s2.fields.some((f) => f.label === "Organisation / company"), "no company row (change 2)");
  assert.ok(s2.fields.some((f) => f.label === "Branch/Location"), "renamed label (change 2)");
  assert.ok(s2.fields.some((f) => f.label === "Grade"), "renamed label (change 2)");
  assert.ok(s2.fields.some((f) => f.label === "Employment type" && f.value === "Full-time"));
  assert.ok(s2.fields.some((f) => f.label === "Shift" && f.value === "s1"));

  const s3 = sections[2];
  assert.equal(s3.title, "Grace, Late and Early Logs"); // change 3
  assert.ok(s3.fields.some((f) => f.label.includes("Early login buffer")));
  assert.ok(s3.fields.some((f) => f.label.includes("Early logout action")));

  const s4 = sections[3];
  assert.ok(s4.fields.some((f) => f.label.includes("Lunch break")), "renamed label (change 4)");
  assert.ok(!s4.fields.some((f) => f.label.includes("Early checkout")), "removed row (change 4)");

  const s5 = sections[4];
  assert.ok(!s5.fields.some((f) => f.label.includes("Second-meal")), "removed rows (change 5)");
  assert.ok(s5.fields.some((f) => f.label === "Comp-off conversion"));

  const s6 = sections[5];
  assert.ok(s6.fields.some((f) => f.label === "Weekly off days"), "free selection row (change 6)");
  assert.ok(s6.fields.some((f) => f.label === "Week starts on"));

  for (const s of sections) for (const f of s.fields) assert.ok(String(f.value).length > 0, f.label);
});

/* ─── load: saved rows map back into the new draft shape ─── */
test("draftFromSaved: new-format row round-trips", () => {
  const saved = {
    policyCode: "APR-001",
    version: "v2",
    name: "Late Coming & OT Policy",
    policyStatus: "Active",
    effectiveFrom: "2026-12-01",
    effectiveTo: null,
    description: "desc",
    documentName: "policy.pdf",
    documentSize: 2048,
    scope: { employmentType: "Full-time", shiftId: "s1", branchRequired: true, locationId: "br_1" },
    graceLate: { gracePeriodMinutes: 7, timeUnit: "hours" },
    early: { earlyLoginBufferMinutes: 45, earlyLogoutAction: "No deduction" },
    workingHours: { breakType: "Included", policyBreakMinutes: 45 },
    overtime: { multiplier: 1.5, compOffConversion: "Discuss with Management" },
    weekend: { offDays: ["Monday", "Thursday"], weekStartsOn: "Sunday" },
    autoPresent: { generationTime: "22:00" },
  };
  const d = draftFromSaved(saved);
  assert.equal(d.policyCode, "APR-001");
  assert.equal(d.document?.name, "policy.pdf");
  assert.equal(d.scope.branchRequired, true);
  assert.equal(d.scope.employmentType, "Full-time");
  assert.equal(d.graceLate.gracePeriodMinutes, 7);
  assert.equal(d.graceLate.timeUnit, "hours");
  assert.equal(d.early.earlyLoginBufferMinutes, 45);
  assert.equal(d.early.earlyLogoutAction, "No deduction");
  assert.equal(d.workingHours.breakType, "Included");
  assert.equal(d.overtime.compOffConversion, "Discuss with Management");
  assert.deepEqual(d.weekend.offDays, ["Monday", "Thursday"]);
  assert.equal(d.weekend.weekStartsOn, "Sunday");
  assert.equal(d.autoPresent.generationTime, "22:00");
});

test("draftFromSaved: GET-row shape (early nested inside graceLate) is lifted out", () => {
  const getRow = {
    policyCode: "APR-002",
    version: "v1",
    name: "Nested",
    policyStatus: "Active",
    effectiveFrom: "2026-12-01",
    effectiveTo: null,
    description: "",
    documentName: "p.pdf",
    documentSize: 10,
    scope: { employmentType: "Contract", shiftId: "s2" },
    /* API stores early inside graceLateJson — no top-level early key */
    graceLate: { gracePeriodMinutes: 10, early: { earlyLoginBufferMinutes: 60 } },
    workingHours: {},
    overtime: {},
    weekend: { offDays: ["Friday"] },
    autoPresent: {},
  };
  const d = draftFromSaved(getRow);
  assert.equal(d.graceLate.gracePeriodMinutes, 10);
  assert.equal("early" in (d.graceLate as unknown as Record<string, unknown>), false, "nested early lifted out");
  assert.equal(d.early.earlyLoginBufferMinutes, 60);
  assert.equal(d.early.earlyLogoutBufferMinutes, 30, "rest stays default");
});

test("draftFromSaved: legacy row (v1 format) maps gracefully", () => {
  const legacy = {
    policyCode: "APR-001",
    version: "v1",
    name: "Old policy",
    policyStatus: "Active",
    versionStatus: "Active",
    effectiveFrom: "2026-11-01",
    effectiveTo: null,
    description: "",
    documentName: null,
    documentSize: null,
    scope: { companyId: "c1" },
    graceLate: { gracePeriodMinutes: 5 }, // no timeUnit, no early
    workingHours: { breakType: "Unpaid" }, // legacy value
    overtime: { secondMealMinutes: 23 },   // legacy key ignored
    weekend: { weeklyOffPattern: "Sunday only" }, // legacy pattern
    autoPresent: {},
  };
  const d = draftFromSaved(legacy);
  assert.equal(d.graceLate.timeUnit, "minutes");
  assert.equal(d.early.earlyLoginBufferMinutes, 30, "early falls back to defaults");
  assert.equal(d.workingHours.breakType, "Excluded", "legacy Unpaid → Excluded");
  assert.equal("secondMealMinutes" in d.overtime, false, "legacy key dropped");
  assert.deepEqual(d.weekend.offDays, ["Sunday"], "legacy pattern derived to offDays");
  // legacy row is missing the new mandatory fields → validation flags them
  const r = validateAll(d);
  assert.ok(r.errors["policy-info.document"]);
  // legacy empty scope normalises to the All selections (All-option fix),
  // so applicability no longer blocks editing a legacy row
  assert.equal(d.scope.employmentType, "All types");
  assert.equal(d.scope.shiftId, SCOPE_ALL);
  assert.ok(!r.errors["applicability.employmentType"]);
  assert.ok(!r.errors["applicability.shiftId"]);
});
