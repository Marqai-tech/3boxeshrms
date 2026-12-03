/* Attendance Policy Rules → employee resolution.
 *
 * The tenant admin configures policies in the 8-step wizard
 * (/attendance/policy-rules). Every save creates an immutable
 * AttendancePolicyVersion row whose scopeJson records who the policy applies
 * to (Branch/Location, Employment type, Department, Grade, Shift, Employee
 * exception — every dimension offers an "All …" wildcard).
 *
 * This lib maps those configured rules onto each employee DYNAMICALLY:
 *  - scopeMatchesEmployee(): does a version's scope cover this employee?
 *    "All …" selections cover everyone; specific values must match; the
 *    employee exception is an employee-level override ("An employee-level
 *    policy overrides every other scope" — wizard step 2).
 *  - isEffectiveOn(): the version's effective window covers the date.
 *  - resolveAttendancePolicyVersions(): most-specific-scope-wins ranking
 *    (exception > priority > specificity > newest effectiveFrom).
 *  - resolveAttendanceRulesForEmployee(): thin DB wrapper used by the
 *    employee-policies API and the punch engine — a manual admin override on
 *    Employee.attendancePolicyId wins over scope resolution, a stale manual
 *    id falls back to the scope.
 *
 * Pure module (relative imports only) so it runs under `node --test`;
 * see ./attendance-policy-resolution.test.ts.
 */
import { WEEK_DAYS, createDefaultPolicyDraft, isScopeWildcard } from "./attendance-policy-wizard/model.ts";

/* ─── employee context for scope matching ─── */

export interface EmployeeScopeContext {
  id: string;
  branchId: string | null;
  departmentId: string | null;
  employeeType: string | null; // Employee.employeeType: full_time | part_time | …
  isManagement: boolean;
  shiftId: string | null; // resolved shift (roster assignment), null = no shift
  companyId: string | null; // the employee's company (company-group member)
}

/* wizard labels ("Full-time") → Employee.employeeType values ("full_time") */
export function normalizeEmploymentType(v: unknown): string {
  if (v === null || v === undefined) return "";
  return String(v)
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

/* ─── scope matching ─── */

export function scopeMatchesEmployee(scope: Record<string, unknown>, emp: EmployeeScopeContext): boolean {
  // 1. employee exception — an employee-level policy overrides every other scope
  const exception = scope?.employeeExceptionId;
  if (exception !== null && exception !== undefined && !isScopeWildcard(exception)) {
    if (String(exception) === emp.id) return true;
  }

  // 2. Company — a scope that names a company only covers that company's
  //    employees; the wildcard (null / legacy empty) covers the whole group
  //    (the caller passes the employee's company-group rows only).
  if (!isScopeWildcard(scope?.companyId)) {
    if (String(scope.companyId) !== (emp.companyId ?? "")) return false;
  }

  // 3. Branch/Location
  if (!isScopeWildcard(scope?.locationId)) {
    if (String(scope.locationId) !== (emp.branchId ?? "")) return false;
  }

  // 4. Department
  if (!isScopeWildcard(scope?.departmentId)) {
    if (String(scope.departmentId) !== (emp.departmentId ?? "")) return false;
  }

  // 5. Employment type (label vs employeeType spelling)
  if (!isScopeWildcard(scope?.employmentType)) {
    if (normalizeEmploymentType(scope.employmentType) !== normalizeEmploymentType(emp.employeeType)) return false;
  }

  // 6. Grade — the wizard offers Worker/Staff/Management; the Employee model
  //    carries the management flag, so Management ↔ isManagement and
  //    Worker/Staff ↔ non-management.
  if (!isScopeWildcard(scope?.gradeCategory)) {
    const wantsManagement = String(scope.gradeCategory).trim().toLowerCase() === "management";
    if (wantsManagement !== !!emp.isManagement) return false;
  }

  // 7. Shift — an employee with no shift assignment only matches the wildcard
  if (!isScopeWildcard(scope?.shiftId)) {
    if (!emp.shiftId) return false;
    if (String(scope.shiftId) !== emp.shiftId) return false;
  }

  return true;
}

/* ─── effective window ─── */

const dayOf = (v: Date | string | null | undefined): string | null => {
  if (v === null || v === undefined) return null;
  const s = v instanceof Date ? v.toISOString() : String(v);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
};

export function isEffectiveOn(
  win: { effectiveFrom: Date | string | null; effectiveTo: Date | string | null },
  asOf: Date | string,
): boolean {
  const day = dayOf(asOf) ?? "";
  const from = dayOf(win.effectiveFrom);
  const to = dayOf(win.effectiveTo);
  if (from && day < from) return false; // future-starting (Scheduled)
  if (to && day > to) return false; // expired
  return true; // null from = immediately effective, null to = open-ended
}

/* ─── row shape + parsing ─── */

export interface AttendancePolicyVersionRow {
  id: string;
  companyId: string;
  policyCode: string;
  version: string;
  name: string;
  policyStatus: string;
  versionStatus: string;
  effectiveFrom: Date | string | null;
  effectiveTo: Date | string | null;
  scopeJson: string;
  graceLateJson: string;
  workingHoursJson: string;
  overtimeJson: string;
  weekendJson: string;
  autoPresentJson: string;
  priority: number;
  status: string;
  createdAt: Date | string;
}

export type ParsedAttendancePolicy = ReturnType<typeof parsePolicyVersionRow>;

function safeJson(src: string): Record<string, unknown> {
  try {
    const v = JSON.parse(src);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const merge = (target: Record<string, unknown>, src: unknown) => {
  if (src && typeof src === "object") Object.assign(target, src);
};

/** Parse one AttendancePolicyVersion DB row into typed rules, merging every
 * JSON section over the wizard defaults (missing keys fall back, junk JSON is
 * tolerated). The early section is stored INSIDE graceLateJson — lifted out. */
export function parsePolicyVersionRow(row: AttendancePolicyVersionRow) {
  const d = createDefaultPolicyDraft();
  const scope = safeJson(row.scopeJson ?? "{}");
  merge(d.graceLate as unknown as Record<string, unknown>, safeJson(row.graceLateJson ?? "{}"));
  const glRecord = d.graceLate as unknown as Record<string, unknown>;
  if (glRecord.early && typeof glRecord.early === "object") {
    Object.assign(d.early, glRecord.early as Record<string, unknown>);
  }
  delete glRecord.early;
  merge(d.workingHours as unknown as Record<string, unknown>, safeJson(row.workingHoursJson ?? "{}"));
  merge(d.overtime as unknown as Record<string, unknown>, safeJson(row.overtimeJson ?? "{}"));
  merge(d.autoPresent as unknown as Record<string, unknown>, safeJson(row.autoPresentJson ?? "{}"));
  const weekend = safeJson(row.weekendJson ?? "{}");
  merge(d.weekend as unknown as Record<string, unknown>, weekend);
  if (Array.isArray(weekend.offDays)) {
    d.weekend.offDays = (weekend.offDays as unknown[]).map(String).filter((day) =>
      (WEEK_DAYS as readonly string[]).includes(day),
    );
  }
  return {
    id: row.id,
    companyId: row.companyId,
    policyCode: row.policyCode,
    version: row.version,
    name: row.name,
    policyStatus: row.policyStatus,
    versionStatus: row.versionStatus,
    effectiveFrom: dayOf(row.effectiveFrom),
    effectiveTo: dayOf(row.effectiveTo),
    priority: typeof row.priority === "number" ? row.priority : 0,
    scope,
    graceLate: d.graceLate,
    early: d.early,
    workingHours: d.workingHours,
    overtime: d.overtime,
    weekend: d.weekend,
    autoPresent: d.autoPresent,
  };
}

/* ─── resolution + most-specific-scope-wins ranking ─── */

export interface AttendancePolicyAssignment {
  policy: ParsedAttendancePolicy;
  phase: "effective" | "scheduled";
  source: "scope" | "exception" | "manual";
}

function isExceptionMatch(scope: Record<string, unknown>, emp: EmployeeScopeContext): boolean {
  const e = scope?.employeeExceptionId;
  return e !== null && e !== undefined && !isScopeWildcard(e) && String(e) === emp.id;
}

/** Number of non-wildcard scope dimensions (specificity). */
function specificityOf(scope: Record<string, unknown>): number {
  let n = 0;
  for (const k of ["locationId", "departmentId", "employmentType", "gradeCategory", "shiftId"] as const) {
    if (!isScopeWildcard(scope?.[k])) n += 1;
  }
  return n;
}

function rankKey(row: AttendancePolicyVersionRow, scope: Record<string, unknown>, emp: EmployeeScopeContext): number[] {
  const created = row.createdAt instanceof Date ? row.createdAt.getTime() : Date.parse(String(row.createdAt)) || 0;
  const from = dayOf(row.effectiveFrom);
  return [
    isExceptionMatch(scope, emp) ? 1 : 0, // employee-level override beats everything
    typeof row.priority === "number" ? row.priority : 0,
    specificityOf(scope),
    from ? Date.parse(from + "T00:00:00Z") : 0, // newest effectiveFrom wins
    emp.companyId && row.companyId === emp.companyId ? 1 : 0, // own company beats sibling companies of the group
    created,
  ];
}

export function resolveAttendancePolicyVersions(
  rows: AttendancePolicyVersionRow[],
  emp: EmployeeScopeContext,
  asOf: Date | string,
  opts: { includeScheduled?: boolean } = {},
): AttendancePolicyAssignment | null {
  const day = dayOf(asOf) ?? "";
  const candidates: Array<{ row: AttendancePolicyVersionRow; scope: Record<string, unknown>; key: number[] }> = [];
  for (const row of rows) {
    if ((row.status ?? "active") !== "active") continue;
    if ((row.policyStatus ?? "Active") !== "Active") continue;
    const scope = safeJson(row.scopeJson ?? "{}");
    if (!scopeMatchesEmployee(scope, emp)) continue;
    candidates.push({ row, scope, key: rankKey(row, scope, emp) });
  }

  const better = (a: number[], b: number[]): boolean => {
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return a[i] > b[i];
    }
    return false;
  };
  candidates.sort((x, y) => (better(y.key, x.key) ? 1 : better(x.key, y.key) ? -1 : 0));

  // 1. best currently-effective version
  for (const c of candidates) {
    if (isEffectiveOn({ effectiveFrom: c.row.effectiveFrom, effectiveTo: c.row.effectiveTo }, day)) {
      return {
        policy: parsePolicyVersionRow(c.row),
        phase: "effective",
        source: isExceptionMatch(c.scope, emp) ? "exception" : "scope",
      };
    }
  }
  // 2. none effective yet — newest scheduled version when the caller asked
  if (opts.includeScheduled && candidates.length) {
    const c = candidates[0];
    return {
      policy: parsePolicyVersionRow(c.row),
      phase: "scheduled",
      source: isExceptionMatch(c.scope, emp) ? "exception" : "scope",
    };
  }
  return null;
}

/* ─── DB wrapper (used by API routes + the punch engine) ─── */

/**
 * The set of company ids that belong to the employee's company group (the
 * tenant's companies). The wizard saves an AttendancePolicyVersion under the
 * acting admin's company context, while the tenant's employees can belong to
 * ANY company of the group — so employee resolution must see the whole
 * group's rows, not just the employee's own company. Falls back to the
 * employee's own company when the group cannot be resolved (legacy dbs
 * without the company model, or a dangling company id).
 */
async function loadCompanyGroupIds(db: unknown, companyId: string): Promise<Set<string>> {
  const fallback = new Set([companyId]);
  try {
    const client = db as {
      company?: { findUnique: (a: unknown) => Promise<{ companyGroup?: { companies?: Array<{ id: string }> } } | null> };
    };
    if (typeof client.company?.findUnique !== "function") return fallback;
    const row = await client.company.findUnique({
      where: { id: companyId },
      select: { companyGroup: { select: { companies: { select: { id: true } } } } },
    });
    const ids = row?.companyGroup?.companies?.map((c) => String(c.id)) ?? [];
    return ids.length ? new Set([companyId, ...ids]) : fallback;
  } catch {
    return fallback;
  }
}

export interface AttendanceRulesResolution {
  resolved: { policy: ParsedAttendancePolicy; phase: "effective" | "scheduled" } | null;
  source: "scope" | "exception" | "manual" | null;
  options: Array<{ policy: ParsedAttendancePolicy; matched: boolean }>;
}

/**
 * Resolve the attendance policy rules that apply to ONE employee right now.
 * `shiftId` is the employee's resolved shift for today (roster assignment,
 * see loadEmployeeShiftWindows) — pass null when the employee has no shift.
 * A manual admin override (Employee.attendancePolicyId pointing at a wizard
 * version) wins over scope resolution; a stale manual id falls back to the
 * scope. Scheduled (future effectiveFrom) versions are returned with
 * phase 'scheduled' so the employee screen can show "from <date>".
 */
export async function resolveAttendanceRulesForEmployee(
  db: unknown,
  employeeId: string,
  opts: { asOf?: Date | string; shiftId?: string | null; includeScheduled?: boolean } = {},
): Promise<AttendanceRulesResolution | null> {
  const client = db as {
    employee: { findUnique: (a: unknown) => Promise<Record<string, unknown> | null> };
    attendancePolicyVersion: { findMany: (a: unknown) => Promise<AttendancePolicyVersionRow[]> };
  };
  const employee = await client.employee.findUnique({
    where: { id: employeeId },
    select: {
      id: true, branchId: true, departmentId: true, employeeType: true,
      isManagement: true, companyId: true, attendancePolicyId: true,
    },
  });
  if (!employee) return null;

  const rows = await client.attendancePolicyVersion.findMany({
    where: { status: "active" },
    orderBy: { createdAt: "desc" },
  });
  if (!rows || !rows.length) {
    return { resolved: null, source: null, options: [] };
  }

  const companyId = employee.companyId ? String(employee.companyId) : null;
  // company-group scoping: the tenant admin's wizard rows are saved under the
  // acting admin's company, while employees can belong to any company of the
  // group — keep the rows of every company in the employee's group (mirrors
  // the leave module's tenant-wide policy options). Rows from other tenants
  // stay invisible.
  const groupIds = companyId ? await loadCompanyGroupIds(db, companyId) : null;
  const companyRows = companyId && groupIds
    ? rows.filter((r) => !r.companyId || groupIds.has(String(r.companyId)))
    : rows;

  const emp: EmployeeScopeContext = {
    id: String(employee.id),
    branchId: employee.branchId ? String(employee.branchId) : null,
    departmentId: employee.departmentId ? String(employee.departmentId) : null,
    employeeType: employee.employeeType ? String(employee.employeeType) : null,
    isManagement: employee.isManagement === true,
    shiftId: opts.shiftId ?? null,
    companyId,
  };

  const asOf = opts.asOf ?? new Date();
  const scopeMatchedIds = new Set<string>();
  for (const row of companyRows) {
    if (scopeMatchesEmployee(safeJson(row.scopeJson ?? "{}"), emp)) scopeMatchedIds.add(row.id);
  }

  const options = companyRows.map((row) => ({
    policy: parsePolicyVersionRow(row),
    matched: scopeMatchedIds.has(row.id),
  }));

  // manual admin override: the stored id must reference one of this company's
  // active wizard versions; stale/legacy ids (old generic Policy documents)
  // are ignored so the scope resolution takes over.
  const manualId = employee.attendancePolicyId ? String(employee.attendancePolicyId) : null;
  const manualRow = manualId ? companyRows.find((r) => r.id === manualId) : undefined;
  if (manualRow) {
    return {
      resolved: { policy: parsePolicyVersionRow(manualRow), phase: "effective" },
      source: "manual",
      options,
    };
  }

  const scoped = resolveAttendancePolicyVersions(companyRows, emp, asOf, {
    includeScheduled: opts.includeScheduled ?? true,
  });
  return {
    resolved: scoped ? { policy: scoped.policy, phase: scoped.phase } : null,
    source: scoped ? scoped.source : null,
    options,
  };
}
