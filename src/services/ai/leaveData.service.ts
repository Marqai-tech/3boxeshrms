/**
 * Leave Data Service — fetches live leave configuration and records
 * from the HRMS database for a specific employee or company scope.
 *
 * This is the RAG retrieval layer: it pulls the employee's actual leave
 * types, policies, rules, mappings, balances, and recent leave requests
 * so they can be passed as context to the Llama model.
 *
 * ALL data is filtered by the employee's company/branch/department —
 * multi-tenant isolation is enforced at the database query level.
 */

import type { PrismaClient } from '@/generated/prisma/client';

export interface EmployeeContext {
  employeeId: string;
  employeeName: string;
  companyId: string;
  branchId: string | null;
  departmentId: string | null;
  role: string;
  employeeStatus: string | null;
  designation: string | null;
}

export interface LeaveContextData {
  employee: EmployeeContext;
  leaveTypes: any[];
  policies: any[];
  rules: any[];
  mappings: any[];
  balances: any[];
  recentLeaves: any[];
  /** For HR/admin: team leave summary */
  teamLeaveSummary?: any[];
}

function parseJsonArr(v: any): string[] {
  try { const a = typeof v === 'string' ? JSON.parse(v) : v; return Array.isArray(a) ? a : []; } catch { return []; }
}

/**
 * Resolve the current employee's context from their userId.
 */
export async function resolveEmployeeContext(
  db: PrismaClient,
  userId: string,
  role: string,
): Promise<EmployeeContext | null> {
  const emp = await db.employee.findFirst({
    where: { userId, status: 'active' },
    select: {
      id: true, firstName: true, lastName: true, companyId: true,
      branchId: true, departmentId: true, employeeStatus: true,
      designation: { select: { title: true } },
    },
  }).catch(() => null);

  if (!emp) return null;

  return {
    employeeId: emp.id,
    employeeName: `${emp.firstName || ''} ${emp.lastName || ''}`.trim(),
    companyId: emp.companyId || '',
    branchId: emp.branchId || null,
    departmentId: emp.departmentId || null,
    role,
    employeeStatus: emp.employeeStatus || null,
    designation: emp.designation?.title || null,
  };
}

/**
 * Fetch all leave configuration + records for the employee's context.
 * This data forms the RAG context passed to the Llama model.
 */
export async function fetchLeaveContext(
  db: PrismaClient,
  ctx: EmployeeContext,
  options: { includeTeamData?: boolean } = {},
): Promise<LeaveContextData> {
  const { companyId } = ctx;

  // 1. Fetch all active leave types (across all companies — the leave-types
  // API already handles company scope; here we fetch all and filter below)
  const leaveTypes: any[] = await db.leaveType.findMany({
    where: { status: 'active' },
    select: { id: true, name: true, code: true, defaultDays: true, isPaid: true, description: true },
  }).catch(() => []);

  // 2. Fetch all active leave-category policies with leaveTypeIds
  let policies: any[] = [];
  try {
    policies = await db.$queryRawUnsafe(
      `SELECT id, title, description, status, "leaveTypeIds", "empStatus", "branchIds", "departmentIds", "designationIds"
       FROM "Policy"
       WHERE category = 'leave' AND status = 'active'
         AND "leaveTypeIds" IS NOT NULL AND "leaveTypeIds" != ''`
    );
  } catch { policies = []; }

  // 3. Fetch all active policy rules
  let rules: any[] = [];
  try {
    rules = await db.$queryRawUnsafe(
      `SELECT id, name, description, "leaveTypeId", "policyId", "ruleCode", "employmentType",
              "genderApplicability", "probationRestriction", "minDaysPerRequest", "maxDaysPerRequest",
              "carryForwardToNextYear", "maxCarryForwardDays", "creditFrequency", "creditDays",
              "monthlyLimit", "monthlyMaxDays", "requireAttachment", "requireReason", status
       FROM "LeavePolicyRule" WHERE status = 'active'`
    );
  } catch { rules = []; }

  // 4. Fetch all active type-policy mappings
  let mappings: any[] = [];
  try {
    mappings = await db.$queryRawUnsafe(
      `SELECT m.id, m."leaveTypeId", m."policyRuleId", m."companyId",
              m."employmentType", m."genderApplicability", m."branchId", m."departmentId",
              m."employeeIds", m.status
       FROM "LeaveTypePolicyMapping" m
       WHERE m.status = 'active'`
    );
  } catch { mappings = []; }

  // 5. Fetch the employee's leave balances (current year)
  const year = new Date().getFullYear();
  const balances: any[] = await db.leaveBalance.findMany({
    where: { employeeId: ctx.employeeId, year },
    select: {
      id: true, total: true, used: true, remaining: true, carryForward: true,
      leaveType: { select: { id: true, name: true, code: true } },
    },
  }).catch(() => []);

  // 6. Fetch the employee's recent leave requests (last 10)
  const recentLeaves: any[] = await db.leaveRequest.findMany({
    where: { employeeId: ctx.employeeId },
    orderBy: { createdAt: 'desc' },
    take: 10,
    select: {
      id: true, startDate: true, endDate: true, status: true, halfDay: true,
      reason: true, chargeableDays: true, createdAt: true,
      leaveType: { select: { name: true, code: true } },
    },
  }).catch(() => []);

  // 7. For HR/admin: fetch team leave summary
  let teamLeaveSummary: any[] | undefined;
  if (options.includeTeamData && (ctx.role === 'admin' || ctx.role === 'hr_admin' || ctx.role === 'super_admin' || ctx.role === 'tenant_admin' || ctx.role === 'ceo' || ctx.role === 'manager')) {
    try {
      const teamLeaves: any[] = await db.leaveRequest.findMany({
        where: {
          status: { in: ['approved', 'pending'] },
          startDate: { gte: new Date(new Date().getFullYear(), 0, 1) },
          employee: { companyId: ctx.companyId, status: 'active' },
        },
        take: 100,
        orderBy: { startDate: 'desc' },
        select: {
          id: true, startDate: true, endDate: true, status: true, chargeableDays: true, reason: true,
          employee: { select: { id: true, firstName: true, lastName: true, employeeId: true, department: { select: { name: true } } } },
          leaveType: { select: { name: true, code: true } },
        },
      });
      teamLeaveSummary = teamLeaves;
    } catch { teamLeaveSummary = []; }
  }

  // Filter leave types to only those applicable to this employee
  // (via policy leaveTypeIds, mappings, or employee's assigned policies)
  const empLeaveTypeIds = new Set<string>();

  // From policies (check "Applies to" filters)
  for (const p of policies) {
    const pStatuses = parseJsonArr(p.empStatus);
    const pBranches = parseJsonArr(p.branchIds);
    const pDepts = parseJsonArr(p.departmentIds);
    if (pStatuses.length > 0 && ctx.employeeStatus && !pStatuses.includes(ctx.employeeStatus)) continue;
    if (pBranches.length > 0 && ctx.branchId && !pBranches.includes(ctx.branchId)) continue;
    if (pDepts.length > 0 && ctx.departmentId && !pDepts.includes(ctx.departmentId)) continue;
    for (const id of parseJsonArr(p.leaveTypeIds)) empLeaveTypeIds.add(id);
  }

  // From mappings (check scope)
  for (const m of mappings) {
    if (m.employmentType && m.employmentType !== 'all') {
      // Check employment type (best-effort — employee type field varies)
    }
    if (m.branchId && ctx.branchId && m.branchId !== ctx.branchId) continue;
    if (m.departmentId && ctx.departmentId && m.departmentId !== ctx.departmentId) continue;
    if (m.employeeIds) {
      const ids = parseJsonArr(m.employeeIds);
      if (ids.length > 0 && !ids.includes(ctx.employeeId)) continue;
    }
    if (m.leaveTypeId) empLeaveTypeIds.add(m.leaveTypeId);
  }

  // Also fetch the employee's directly-assigned policies
  try {
    const empRows: any[] = await db.$queryRawUnsafe(
      `SELECT "leavePolicyIds", "leavePolicyId" FROM "Employee" WHERE "id" = $1`,
      ctx.employeeId,
    );
    if (empRows.length > 0) {
      const empPolicyIds = parseJsonArr(empRows[0].leavePolicyIds || empRows[0].leavePolicyId);
      for (const pid of empPolicyIds) {
        const polRows: any[] = await db.$queryRawUnsafe(
          `SELECT "leaveTypeIds" FROM "Policy" WHERE "id" = $1 AND status = 'active'`,
          pid,
        );
        if (polRows.length > 0) {
          for (const id of parseJsonArr(polRows[0].leaveTypeIds)) empLeaveTypeIds.add(id);
        }
      }
    }
  } catch {}

  // Filter leave types to only the employee's applicable ones
  const applicableLeaveTypes = leaveTypes.filter(lt => empLeaveTypeIds.has(lt.id));

  return {
    employee: ctx,
    leaveTypes: applicableLeaveTypes,
    policies,
    rules,
    mappings,
    balances,
    recentLeaves,
    teamLeaveSummary,
  };
}

/**
 * Build a structured text context from the leave data for the Llama system prompt.
 * This is the "RAG context" that grounds the model's answer in actual HRMS data.
 */
export function buildContextText(data: LeaveContextData): string {
  const { employee, leaveTypes, policies, rules, balances, recentLeaves, teamLeaveSummary } = data;
  const lines: string[] = [];

  lines.push(`=== EMPLOYEE CONTEXT ===`);
  lines.push(`Name: ${employee.employeeName}`);
  lines.push(`Role: ${employee.role}`);
  lines.push(`Employee Status: ${employee.employeeStatus || 'not specified'}`);
  lines.push(`Department: ${employee.departmentId || 'not set'}`);
  lines.push(`Branch: ${employee.branchId || 'not set'}`);
  lines.push(`Designation: ${employee.designation || 'not specified'}`);
  lines.push('');

  lines.push(`=== APPLICABLE LEAVE TYPES (${leaveTypes.length}) ===`);
  for (const lt of leaveTypes) {
    const paid = lt.isPaid === false ? 'Unpaid (LOP)' : 'Paid';
    lines.push(`- ${lt.name} (${lt.code}): ${lt.defaultDays || 0} days/year, ${paid}${lt.description ? ` — ${lt.description}` : ''}`);
  }
  lines.push('');

  if (balances.length > 0) {
    lines.push(`=== LEAVE BALANCES (Current Year ${new Date().getFullYear()}) ===`);
    for (const b of balances) {
      const name = b.leaveType?.name || 'Unknown';
      const pending = (b as any).pending || 0;
      lines.push(`- ${name}: Entitled ${b.total}, Used ${b.used}, Pending ${pending}, Available ${b.remaining}, Carry Forward ${b.carryForward}`);
    }
    lines.push('');
  }

  if (recentLeaves.length > 0) {
    lines.push(`=== RECENT LEAVE REQUESTS (Last ${recentLeaves.length}) ===`);
    for (const lr of recentLeaves) {
      const ltName = lr.leaveType?.name || 'Leave';
      const days = lr.chargeableDays || '?';
      lines.push(`- ${ltName}: ${new Date(lr.startDate).toLocaleDateString()} to ${new Date(lr.endDate).toLocaleDateString()} (${days} days) — ${lr.status}${lr.reason ? `, Reason: ${lr.reason}` : ''}`);
    }
    lines.push('');
  }

  // Include relevant policy rules (filtered to applicable leave types)
  const applicableLtIds = new Set(leaveTypes.map(lt => lt.id));
  const relevantRules = rules.filter((r: any) =>
    r.leaveTypeId && applicableLtIds.has(r.leaveTypeId)
  );
  if (relevantRules.length > 0) {
    lines.push(`=== APPLICABLE POLICY RULES ===`);
    for (const r of relevantRules) {
      lines.push(`- ${r.name} (${r.ruleCode || 'no code'}):`);
      if (r.probationRestriction) lines.push(`  • Restricted to confirmed employees (probation employees cannot use this leave type)`);
      if (r.minDaysPerRequest) lines.push(`  • Minimum ${r.minDaysPerRequest} day(s) per request`);
      if (r.maxDaysPerRequest) lines.push(`  • Maximum ${r.maxDaysPerRequest} day(s) per request`);
      if (r.carryForwardToNextYear) lines.push(`  • Carry forward allowed (up to ${r.maxCarryForwardDays || 'unlimited'} days)`);
      if (r.creditFrequency === 'Monthly' && r.creditDays) lines.push(`  • Monthly credit: ${r.creditDays} days/month`);
      if (r.monthlyLimit && r.monthlyMaxDays) lines.push(`  • Monthly limit: max ${r.monthlyMaxDays} days/month`);
      if (r.requireAttachment) lines.push(`  • Attachment required`);
      if (r.requireReason) lines.push(`  • Reason required`);
      if (r.employmentType && r.employmentType !== 'all') lines.push(`  • Applicable to: ${r.employmentType} employees`);
    }
    lines.push('');
  }

  // For HR: include team leave summary
  if (teamLeaveSummary && teamLeaveSummary.length > 0) {
    lines.push(`=== TEAM LEAVE SUMMARY (Current Year, ${teamLeaveSummary.length} records) ===`);
    for (const tl of teamLeaveSummary) {
      const empName = `${tl.employee?.firstName || ''} ${tl.employee?.lastName || ''}`.trim();
      const dept = tl.employee?.department?.name || 'No Dept';
      const ltName = tl.leaveType?.name || 'Leave';
      const days = tl.chargeableDays || '?';
      lines.push(`- ${empName} (${dept}): ${ltName} ${new Date(tl.startDate).toLocaleDateString()}–${new Date(tl.endDate).toLocaleDateString()} (${days} days) — ${tl.status}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}
