/* TDD — tests for the Attendance Policy Rules → employee resolution.
 * The wizard saves AttendancePolicyVersion rows whose scopeJson describes who
 * the policy applies to. This lib maps a tenant admin's configured policy to
 * each employee dynamically: scope matching (wildcard "All …" options),
 * effective-window filtering and most-specific-wins ranking, plus a manual
 * admin override on Employee.attendancePolicyId.
 * Run: node --test src/lib/attendance-policy-resolution.test.ts
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  SCOPE_ALL,
  createDefaultPolicyDraft,
} from "./attendance-policy-wizard/model.ts";
import {
  normalizeEmploymentType,
  scopeMatchesEmployee,
  isEffectiveOn,
  resolveAttendancePolicyVersions,
  parsePolicyVersionRow,
  resolveAttendanceRulesForEmployee,
  type EmployeeScopeContext,
  type AttendancePolicyVersionRow,
} from "./attendance-policy-resolution.ts";

const EMP = (over: Partial<EmployeeScopeContext> = {}): EmployeeScopeContext => ({
  id: "emp_1",
  branchId: "br_A",
  departmentId: "dep_HR",
  employeeType: "full_time",
  isManagement: false,
  shiftId: "sh_Gen",
  companyId: "c_1",
  ...over,
});

const SCOPE = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  locationId: SCOPE_ALL,
  employmentType: "All types",
  departmentId: SCOPE_ALL,
  gradeCategory: "All grades",
  shiftId: SCOPE_ALL,
  employeeExceptionId: null,
  ...over,
});

const ROW = (over: Partial<AttendancePolicyVersionRow> = {}): AttendancePolicyVersionRow => ({
  id: "v_1",
  companyId: "c_1",
  policyCode: "APR-001",
  version: "v1",
  name: "Policy Name",
  policyStatus: "Active",
  versionStatus: "Active",
  effectiveFrom: "2026-12-01",
  effectiveTo: null,
  scopeJson: JSON.stringify(SCOPE()),
  graceLateJson: JSON.stringify({ ...createDefaultPolicyDraft().graceLate, early: createDefaultPolicyDraft().early }),
  workingHoursJson: "{}",
  overtimeJson: "{}",
  weekendJson: "{}",
  autoPresentJson: "{}",
  priority: 0,
  status: "active",
  createdAt: "2026-12-01T10:00:00.000Z",
  ...over,
});

/* ─── employment type normalisation ─── */
test("normalizeEmploymentType maps wizard labels onto Employee.employeeType values", () => {
  assert.equal(normalizeEmploymentType("Full-time"), "full_time");
  assert.equal(normalizeEmploymentType("full-time"), "full_time");
  assert.equal(normalizeEmploymentType("Part Time"), "part_time");
  assert.equal(normalizeEmploymentType("full_time"), "full_time");
  assert.equal(normalizeEmploymentType("Contract"), "contract");
  assert.equal(normalizeEmploymentType(null), "");
  assert.equal(normalizeEmploymentType(undefined), "");
});

/* ─── scope matching ─── */
test("an all-wildcard scope matches every employee", () => {
  assert.ok(scopeMatchesEmployee(SCOPE(), EMP()));
  assert.ok(scopeMatchesEmployee(SCOPE(), EMP({ branchId: null, departmentId: "dep_X", employeeType: "consultant", isManagement: true, shiftId: null })));
});

test("legacy empty/null scope values behave as wildcards", () => {
  assert.ok(scopeMatchesEmployee(
    { locationId: "", employmentType: null, departmentId: "", gradeCategory: "", shiftId: null, employeeExceptionId: "" },
    EMP(),
  ));
});

test("branch/department/shift specific values must match the employee", () => {
  assert.ok(!scopeMatchesEmployee(SCOPE({ locationId: "br_B" }), EMP()));
  assert.ok(scopeMatchesEmployee(SCOPE({ locationId: "br_A" }), EMP()));
  assert.ok(!scopeMatchesEmployee(SCOPE({ departmentId: "dep_IT" }), EMP()));
  assert.ok(scopeMatchesEmployee(SCOPE({ departmentId: "dep_HR" }), EMP()));
  assert.ok(!scopeMatchesEmployee(SCOPE({ shiftId: "sh_Night" }), EMP()));
  assert.ok(scopeMatchesEmployee(SCOPE({ shiftId: "sh_Gen" }), EMP()));
  // an employee with no shift assignment only matches the All shifts wildcard
  assert.ok(!scopeMatchesEmployee(SCOPE({ shiftId: "sh_Gen" }), EMP({ shiftId: null })));
  assert.ok(scopeMatchesEmployee(SCOPE(), EMP({ shiftId: null })));
});

test("employment type matches case/separator-insensitively", () => {
  assert.ok(scopeMatchesEmployee(SCOPE({ employmentType: "Full-time" }), EMP({ employeeType: "full_time" })));
  assert.ok(!scopeMatchesEmployee(SCOPE({ employmentType: "Part-time" }), EMP({ employeeType: "full_time" })));
});

test("grade maps onto the management flag (Management vs Worker/Staff)", () => {
  assert.ok(scopeMatchesEmployee(SCOPE({ gradeCategory: "Management" }), EMP({ isManagement: true })));
  assert.ok(!scopeMatchesEmployee(SCOPE({ gradeCategory: "Management" }), EMP({ isManagement: false })));
  assert.ok(scopeMatchesEmployee(SCOPE({ gradeCategory: "Worker" }), EMP({ isManagement: false })));
  assert.ok(!scopeMatchesEmployee(SCOPE({ gradeCategory: "Staff" }), EMP({ isManagement: true })));
});

test("the employee exception overrides every other scope for that employee only", () => {
  // scope does not match emp_1 (wrong branch) but emp_1 is the exception → applies
  assert.ok(scopeMatchesEmployee(SCOPE({ locationId: "br_B", employeeExceptionId: "emp_1" }), EMP()));
  // a different exception employee does NOT pull emp_1 in
  assert.ok(!scopeMatchesEmployee(SCOPE({ locationId: "br_B", employeeExceptionId: "emp_9" }), EMP()));
});

/* ─── effective window ─── */
test("effective window: past start applies, future start does not, past end expires", () => {
  assert.ok(isEffectiveOn({ effectiveFrom: "2026-12-01", effectiveTo: null }, "2026-12-03"));
  assert.ok(!isEffectiveOn({ effectiveFrom: "2026-12-04", effectiveTo: null }, "2026-12-03"));
  assert.ok(isEffectiveOn({ effectiveFrom: null, effectiveTo: null }, "2026-12-03"), "null from = immediately effective");
  assert.ok(!isEffectiveOn({ effectiveFrom: "2026-11-01", effectiveTo: "2026-11-30" }, "2026-12-03"));
  assert.ok(isEffectiveOn({ effectiveFrom: "2026-12-01", effectiveTo: "2026-12-31" }, "2026-12-03"));
});

/* ─── resolution + ranking ─── */
test("resolve: only active rows with a matching scope are returned", () => {
  const rows = [
    ROW({ id: "a" }),
    ROW({ id: "inactive", status: "inactive" }),
    ROW({ id: "policyInactive", policyStatus: "Inactive" }),
    ROW({ id: "wrongBranch", scopeJson: JSON.stringify(SCOPE({ locationId: "br_B" })) }),
  ];
  const r = resolveAttendancePolicyVersions(rows, EMP(), "2026-12-03");
  assert.equal(r?.policy.id, "a");
});

test("resolve: higher priority wins at equal specificity", () => {
  const rows = [ROW({ id: "low", priority: 0 }), ROW({ id: "high", priority: 5 })];
  assert.equal(resolveAttendancePolicyVersions(rows, EMP(), "2026-12-03")?.policy.id, "high");
});

test("resolve: a more specific scope beats a wider one regardless of list order", () => {
  const rows = [
    ROW({ id: "wide", scopeJson: JSON.stringify(SCOPE()) }),
    ROW({ id: "specific", scopeJson: JSON.stringify(SCOPE({ locationId: "br_A", departmentId: "dep_HR" })) }),
  ];
  assert.equal(resolveAttendancePolicyVersions(rows, EMP(), "2026-12-03")?.policy.id, "specific");
});

test("resolve: the employee exception beats every other matching policy", () => {
  const rows = [
    ROW({ id: "wide", priority: 9 }),
    ROW({ id: "exception", priority: 0, scopeJson: JSON.stringify(SCOPE({ employeeExceptionId: "emp_1", shiftId: "sh_Night" })) }),
  ];
  const r = resolveAttendancePolicyVersions(rows, EMP(), "2026-12-03");
  assert.equal(r?.policy.id, "exception");
  assert.equal(r?.source, "exception");
});

test("resolve: newest effectiveFrom wins among equally specific policies", () => {
  const rows = [
    ROW({ id: "older", effectiveFrom: "2026-11-01", createdAt: "2026-11-01T00:00:00Z" }),
    ROW({ id: "newer", effectiveFrom: "2026-12-01", createdAt: "2026-12-01T00:00:00Z" }),
  ];
  assert.equal(resolveAttendancePolicyVersions(rows, EMP(), "2026-12-03")?.policy.id, "newer");
});

test("resolve: nothing effective yet → scheduled match when requested, null otherwise", () => {
  const rows = [ROW({ effectiveFrom: "2026-12-04" })];
  assert.equal(resolveAttendancePolicyVersions(rows, EMP(), "2026-12-03"), null);
  const r = resolveAttendancePolicyVersions(rows, EMP(), "2026-12-03", { includeScheduled: true });
  assert.equal(r?.policy.id, "v_1");
  assert.equal(r?.phase, "scheduled");
});

/* ─── row parsing ─── */
test("parsePolicyVersionRow: JSON sections merge over wizard defaults; early is lifted", () => {
  const row = ROW({
    graceLateJson: JSON.stringify({ gracePeriodMinutes: 17, early: { earlyLoginBufferMinutes: 45 } }),
    workingHoursJson: JSON.stringify({ minFullDayMinutes: 300 }),
    weekendJson: JSON.stringify({ offDays: ["Friday", "Saturday"] }),
  });
  const p = parsePolicyVersionRow(row);
  assert.equal(p.graceLate.gracePeriodMinutes, 17, "stored value wins");
  assert.equal(p.graceLate.allowedLateCount, 4, "default survives");
  assert.equal(p.early.earlyLoginBufferMinutes, 45, "early lifted out of graceLateJson");
  assert.equal("early" in (p.graceLate as unknown as Record<string, unknown>), false, "nested copy removed");
  assert.equal(p.workingHours.minFullDayMinutes, 300);
  assert.deepEqual(p.weekend.offDays, ["Friday", "Saturday"]);
});

test("parsePolicyVersionRow: junk JSON tolerated with defaults", () => {
  const p = parsePolicyVersionRow(ROW({ graceLateJson: "{oops", weekendJson: "not json" }));
  assert.equal(p.graceLate.gracePeriodMinutes, 5);
  assert.deepEqual(p.weekend.offDays, ["Saturday", "Sunday"]);
});

/* ─── DB wrapper (stub db, no alias imports needed) ─── */
test("resolveAttendanceRulesForEmployee: scope resolution with the employee's shift", async () => {
  const db = {
    employee: {
      findUnique: async () => ({
        id: "emp_1", branchId: "br_A", departmentId: "dep_HR", employeeType: "full_time",
        isManagement: false, companyId: "c_1", attendancePolicyId: null,
      }),
    },
    attendancePolicyVersion: {
      findMany: async () => [ROW()],
    },
  };
  const r = await resolveAttendanceRulesForEmployee(db as never, "emp_1", { asOf: "2026-12-03", shiftId: "sh_Gen" });
  assert.equal(r?.resolved?.policy.id, "v_1");
  assert.equal(r?.source, "scope");
  assert.ok(r?.options?.length === 1, "matched options include the version");
});

test("resolveAttendanceRulesForEmployee: a manual admin override wins over scope resolution", async () => {
  const db = {
    employee: {
      findUnique: async () => ({
        id: "emp_1", branchId: "br_B", departmentId: "dep_HR", employeeType: "full_time",
        isManagement: false, companyId: "c_1", attendancePolicyId: "v_manual",
      }),
    },
    attendancePolicyVersion: {
      findMany: async () => [
        ROW({ id: "v_manual", scopeJson: JSON.stringify(SCOPE({ locationId: "br_B" })) }),
        ROW({ id: "v_scope" }),
      ],
    },
  };
  const r = await resolveAttendanceRulesForEmployee(db as never, "emp_1", { asOf: "2026-12-03" });
  assert.equal(r?.resolved?.policy.id, "v_manual");
  assert.equal(r?.source, "manual");
});

test("resolveAttendanceRulesForEmployee: stale manual id (deleted version) falls back to scope", async () => {
  const db = {
    employee: {
      findUnique: async () => ({
        id: "emp_1", branchId: "br_A", departmentId: "dep_HR", employeeType: "full_time",
        isManagement: false, companyId: "c_1", attendancePolicyId: "v_gone",
      }),
    },
    attendancePolicyVersion: {
      findMany: async () => [ROW({ id: "v_scope" })],
    },
  };
  const r = await resolveAttendanceRulesForEmployee(db as never, "emp_1", { asOf: "2026-12-03" });
  assert.equal(r?.resolved?.policy.id, "v_scope");
  assert.equal(r?.source, "scope");
});

test("resolveAttendanceRulesForEmployee: no employee or no versions → null", async () => {
  const emptyDb = {
    employee: { findUnique: async () => null },
    attendancePolicyVersion: { findMany: async () => [] },
  };
  assert.equal(await resolveAttendanceRulesForEmployee(emptyDb as never, "x", { asOf: "2026-12-03" }), null);
});

/* ─── company-group scoping — the tenant admin's wizard policies must reflect
 * to employees of EVERY company in the tenant's group, not only the company
 * the row was saved under (the wizard saves under the acting admin's company
 * context, while employees can belong to any company of the tenant) ─── */

const EMP_ROW = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: "emp_1", branchId: "br_A", departmentId: "dep_HR", employeeType: "full_time",
  isManagement: false, companyId: "c_1", attendancePolicyId: null,
  ...over,
});

const GROUP_DB = (
  emp: Record<string, unknown>,
  rows: AttendancePolicyVersionRow[],
  groupCompanies: string[] | null,
): Record<string, unknown> => {
  const db: Record<string, unknown> = {
    employee: { findUnique: async () => emp },
    attendancePolicyVersion: { findMany: async () => rows },
  };
  if (groupCompanies) {
    db.company = {
      findUnique: async () => ({
        companyGroup: { companies: groupCompanies.map((id) => ({ id })) },
      }),
    };
  }
  return db;
};

test("company group: a policy saved under a sibling company reflects for the employee", async () => {
  const db = GROUP_DB(
    EMP_ROW(),
    [ROW({ id: "v_sib", companyId: "c_2" })],
    ["c_1", "c_2"],
  );
  const r = await resolveAttendanceRulesForEmployee(db as never, "emp_1", { asOf: "2026-12-03", shiftId: "sh_Gen" });
  assert.ok(
    r?.options?.some((o) => o.policy.id === "v_sib" && o.matched),
    "the sibling-company policy is listed as a matching option",
  );
  assert.equal(r?.resolved?.policy.id, "v_sib");
  assert.equal(r?.source, "scope");
});

test("company group: rows from companies outside the employee's group are never visible", async () => {
  const db = GROUP_DB(
    EMP_ROW(),
    [ROW({ id: "v_own", companyId: "c_1" }), ROW({ id: "v_foreign", companyId: "c_foreign" })],
    ["c_1", "c_2"],
  );
  const r = await resolveAttendanceRulesForEmployee(db as never, "emp_1", { asOf: "2026-12-03" });
  assert.ok(!r?.options?.some((o) => o.policy.id === "v_foreign"), "foreign-tenant row is filtered out");
  assert.ok(r?.options?.some((o) => o.policy.id === "v_own"), "own-company row stays");
});

test("company group: a manual override may point at a sibling-company version", async () => {
  const db = GROUP_DB(
    EMP_ROW({ attendancePolicyId: "v_sib" }),
    // scope deliberately does NOT match the employee (wrong branch) so only
    // the manual path can resolve this row
    [ROW({ id: "v_sib", companyId: "c_2", scopeJson: JSON.stringify(SCOPE({ locationId: "br_Z" })) })],
    ["c_1", "c_2"],
  );
  const r = await resolveAttendanceRulesForEmployee(db as never, "emp_1", { asOf: "2026-12-03" });
  assert.equal(r?.resolved?.policy.id, "v_sib");
  assert.equal(r?.source, "manual");
});

test("company group: the employee's own company beats a sibling company at equal rank", async () => {
  const db = GROUP_DB(
    EMP_ROW(),
    [
      // everything equal (priority, specificity, effectiveFrom) — the sibling
      // row is NEWER, so without a company preference it would win
      ROW({ id: "v_own", companyId: "c_1", createdAt: "2026-12-01T00:00:00Z" }),
      ROW({ id: "v_sib", companyId: "c_2", createdAt: "2026-12-05T00:00:00Z" }),
    ],
    ["c_1", "c_2"],
  );
  const r = await resolveAttendanceRulesForEmployee(db as never, "emp_1", { asOf: "2026-12-03", shiftId: "sh_Gen" });
  assert.equal(r?.resolved?.policy.id, "v_own");
});

test("company group: without a company lookup the resolver falls back to own-company rows", async () => {
  const db = GROUP_DB(
    EMP_ROW(),
    [ROW({ id: "v_own", companyId: "c_1" }), ROW({ id: "v_sib", companyId: "c_2" })],
    null, // legacy db without the company model
  );
  const r = await resolveAttendanceRulesForEmployee(db as never, "emp_1", { asOf: "2026-12-03" });
  assert.ok(r?.options?.every((o) => o.policy.id === "v_own"), "only the own-company row is offered");
});

test("scope.companyId narrows a policy to that company's employees only", () => {
  assert.ok(scopeMatchesEmployee(SCOPE({ companyId: "c_1" }), EMP({ companyId: "c_1" })));
  assert.ok(!scopeMatchesEmployee(SCOPE({ companyId: "c_2" }), EMP({ companyId: "c_1" })));
  assert.ok(scopeMatchesEmployee(SCOPE(), EMP({ companyId: "c_2" })), "wildcard company matches any company");
  assert.ok(scopeMatchesEmployee(SCOPE({ companyId: "" }), EMP({ companyId: "c_1" })), "legacy empty company behaves as wildcard");
});
