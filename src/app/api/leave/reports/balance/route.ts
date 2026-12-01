/**
 * GET /api/leave/reports/balance
 *
 * Returns employee-wise leave balance data computed from:
 *   1. LeaveTypePolicyMapping → which leave types + rules apply to employees
 *   2. Policy.leaveTypeIds → leave types declared on leave-category Policy docs
 *   3. Employee.leavePolicyId / leavePolicyIds → directly-assigned policies
 *   4. LeaveType → defaultDays for each leave type
 *   5. LeaveRequest (approved + pending) → days taken / pending per employee per leave type
 *
 * Computed: remaining = entitled - taken(approved) - pending
 *
 * BUG FIX (2026-12-01): previously this route ONLY checked LeaveTypePolicyMapping
 * and direct LeavePolicyRule rows. When leave types were assigned via a Policy
 * (the Leave Setup → Policy form) and mapped to the employee via
 * Employee.leavePolicyId, the report showed nothing (all zeros) — and the
 * frontend's hardcoded CL/SL/EL/LOP columns made it worse by showing an EL
 * column even when EL was never created. Now the API resolves leave types
 * from all three sources (matching /api/leave-types and /api/leave/balance),
 * and returns `pending` days alongside `taken` so the report can show the
 * full picture.
 *
 * Query params: companyId, departmentId, branchId, employeeId, year
 */
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { resolveCompanyScope } from '@/lib/companyScope';

function cors() {
  return { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization' };
}
export async function OPTIONS() { return NextResponse.json({}, { headers: cors() }); }

function safeJsonArray(v: any): string[] {
  try { const a = typeof v === 'string' ? JSON.parse(v) : v; return Array.isArray(a) ? a : []; } catch { return []; }
}

export async function GET(req: NextRequest) {
  const db: any = await getDb(req);
  try {
    const scope = await resolveCompanyScope(req);
    if (!scope) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: cors() });

    const url = new URL(req.url);
    const departmentId = url.searchParams.get('departmentId');
    const branchId = url.searchParams.get('branchId');
    const employeeId = url.searchParams.get('employeeId');
    const year = parseInt(url.searchParams.get('year') || String(new Date().getFullYear()));
    const effectiveCompanyId = scope.companyId || scope.ownCompanyId;

    // 1. Fetch all active employees (with dept, branch, designation, leavePolicyIds)
    const empWhere: Record<string, unknown> = { status: { in: ['active', 'on_leave'] } };
    if (effectiveCompanyId) empWhere.companyId = effectiveCompanyId;
    if (departmentId) empWhere.departmentId = departmentId;
    if (branchId) empWhere.branchId = branchId;
    if (employeeId) empWhere.id = employeeId;

    const employees = await db.employee.findMany({
      where: empWhere,
      select: {
        id: true, employeeId: true, firstName: true, lastName: true,
        department: { select: { id: true, name: true } },
        branch: { select: { id: true, name: true } },
        designation: { select: { id: true, title: true } },
        gender: true, employeeType: true, employeeStatus: true,
      },
    }).catch(() => []);

    // Fetch leavePolicyIds via raw SQL (runtime column, not in Prisma schema)
    let empPolicyMap: Record<string, string[]> = {};
    try {
      if (employees.length > 0) {
        const empIds = employees.map((e: any) => e.id);
        const placeholders = empIds.map((_: any, i: number) => `$${i + 1}`).join(',');
        const empRows: any[] = await db.$queryRawUnsafe(
          `SELECT id, "leavePolicyIds", "leavePolicyId" FROM "Employee" WHERE id IN (${placeholders})`,
          ...empIds
        );
        for (const r of empRows) {
          const ids = safeJsonArray(r.leavePolicyIds || r.leavePolicyId);
          if (ids.length > 0) empPolicyMap[r.id] = ids;
        }
      }
    } catch { /* column may not exist — non-fatal */ }

    // 2. Fetch all active leave types (don't filter by companyId here — the
    // leave type may have been created under a different company than the
    // employee due to company-switcher state, same as the leave-types API)
    const leaveTypes = await db.leaveType.findMany({
      where: { status: 'active' },
      select: { id: true, name: true, code: true, defaultDays: true, isPaid: true },
    }).catch(() => []);

    // 3. Fetch all active mappings (for scope-based resolution)
    let mappings: any[] = [];
    try {
      mappings = await db.$queryRawUnsafe(
        `SELECT m.*, r.name as "ruleName", r."leaveTypeId" as "ruleLeaveTypeId"
         FROM "LeaveTypePolicyMapping" m
         LEFT JOIN "LeavePolicyRule" r ON r.id = m."policyRuleId"
         WHERE m.status = 'active'`
      );
    } catch { mappings = []; }

    // 4. Fetch all active rules (for direct leaveTypeId resolution)
    let rules: any[] = [];
    try {
      rules = await db.$queryRawUnsafe(
        `SELECT id, name, "leaveTypeId", "policyId", gender, "employmentType"
         FROM "LeavePolicyRule" WHERE status = 'active'`
      );
    } catch { rules = []; }

    // 5. Fetch all active leave-category Policies with leaveTypeIds
    // (Source 2: company-wide policy documents)
    let policies: any[] = [];
    try {
      policies = await db.$queryRawUnsafe(
        `SELECT id, title, status, "leaveTypeIds", "empStatus", "branchIds", "departmentIds", "designationIds"
         FROM "Policy"
         WHERE category = 'leave' AND status = 'active'
           AND "leaveTypeIds" IS NOT NULL AND "leaveTypeIds" != ''`
      );
    } catch { policies = []; }

    // 6. Fetch approved + pending leave requests for the year (per employee per leave type)
    const yearStart = new Date(year, 0, 1);
    const yearEnd = new Date(year, 11, 31, 23, 59, 59);
    const leaveRequests = await db.leaveRequest.findMany({
      where: {
        status: { in: ['approved', 'pending'] },
        startDate: { gte: yearStart },
        endDate: { lte: yearEnd },
        ...(employeeId ? { employeeId } : {}),
      },
      select: {
        id: true, employeeId: true, leaveTypeId: true,
        startDate: true, endDate: true, halfDay: true, status: true, chargeableDays: true,
      },
    }).catch(() => []);

    // 7. Compute taken (approved) + pending per employee per leave type
    const takenMap = new Map<string, number>();  // key: empId|leaveTypeId → approved days
    const pendingMap = new Map<string, number>(); // key: empId|leaveTypeId → pending days
    for (const lr of leaveRequests) {
      let days = lr.chargeableDays;
      if (days == null || isNaN(Number(days))) {
        days = lr.halfDay ? 0.5 : Math.ceil((new Date(lr.endDate).getTime() - new Date(lr.startDate).getTime()) / 86400000) + 1;
      }
      const d = Number(days) || 0;
      const key = `${lr.employeeId}|${lr.leaveTypeId}`;
      if (lr.status === 'approved') {
        takenMap.set(key, (takenMap.get(key) || 0) + d);
      } else if (lr.status === 'pending') {
        pendingMap.set(key, (pendingMap.get(key) || 0) + d);
      }
    }

    // 8. Build the report rows — resolve each employee's leave types from all 3 sources
    const reportRows: any[] = [];
    for (const emp of employees) {
      const empName = `${emp.firstName || ''} ${emp.lastName || ''}`.trim();
      const empLeaveTypes = new Map<string, { entitled: number; ruleName: string }>();

      // ── Source 1: LeaveTypePolicyMapping (scope-based) ──
      const empMappings = mappings.filter((m: any) => {
        if (m.employmentType && m.employmentType !== 'all') {
          const empType = (emp.employeeType || '').toLowerCase().replace('_', '-');
          const mType = m.employmentType.toLowerCase().replace('_', '-');
          if (mType !== empType) return false;
        }
        if (m.genderApplicability && m.genderApplicability !== 'all' && m.genderApplicability !== 'both') {
          const empGender = (emp.gender || '').toLowerCase();
          if (empGender !== m.genderApplicability.toLowerCase()) return false;
        }
        if (m.branchId && m.branchId !== emp.branch?.id) return false;
        if (m.departmentId && m.departmentId !== emp.department?.id) return false;
        return true;
      });
      for (const m of empMappings) {
        const ltId = m.leaveTypeId;
        const lt = leaveTypes.find((t: any) => t.id === ltId);
        const entitled = Number(lt?.defaultDays || 0);
        const ruleName = m.ruleName || '—';
        if (!empLeaveTypes.has(ltId) || empLeaveTypes.get(ltId)!.entitled < entitled) {
          empLeaveTypes.set(ltId, { entitled, ruleName });
        }
      }

      // ── Source 1b: Direct LeavePolicyRule rows (leaveTypeId set on the rule) ──
      for (const r of rules) {
        const ltId = r.leaveTypeId;
        if (ltId && !empLeaveTypes.has(ltId)) {
          let matches = true;
          if (r.gender && r.gender !== 'both' && r.gender !== 'all') {
            if ((emp.gender || '').toLowerCase() !== r.gender.toLowerCase()) matches = false;
          }
          if (matches) {
            const lt = leaveTypes.find((t: any) => t.id === ltId);
            empLeaveTypes.set(ltId, { entitled: Number(lt?.defaultDays || 0), ruleName: r.name });
          }
        }
      }

      // ── Source 2: Company-wide Policy documents (Policy.leaveTypeIds) ──
      // Any active leave-category Policy whose "Applies to" filters match the
      // employee contributes its leaveTypeIds.
      for (const p of policies) {
        const pStatuses = safeJsonArray(p.empStatus);
        const pBranches = safeJsonArray(p.branchIds);
        const pDepts = safeJsonArray(p.departmentIds);
        if (pStatuses.length > 0 && emp.employeeStatus && !pStatuses.includes(emp.employeeStatus)) continue;
        if (pBranches.length > 0 && emp.branch?.id && !pBranches.includes(emp.branch.id)) continue;
        if (pDepts.length > 0 && emp.department?.id && !pDepts.includes(emp.department.id)) continue;
        for (const ltId of safeJsonArray(p.leaveTypeIds)) {
          if (!empLeaveTypes.has(ltId)) {
            const lt = leaveTypes.find((t: any) => t.id === ltId);
            empLeaveTypes.set(ltId, { entitled: Number(lt?.defaultDays || 0), ruleName: p.title || 'Policy' });
          }
        }
      }

      // ── Source 3: Employee's directly-assigned policies (Employee.leavePolicyId) ──
      const empPolIds = empPolicyMap[emp.id] || [];
      for (const pid of empPolIds) {
        try {
          const polRows: any[] = await db.$queryRawUnsafe(
            `SELECT id, title, status, "leaveTypeIds" FROM "Policy" WHERE "id" = $1`,
            pid
          );
          if (polRows.length > 0 && polRows[0].status === 'active') {
            for (const ltId of safeJsonArray(polRows[0].leaveTypeIds)) {
              if (!empLeaveTypes.has(ltId)) {
                const lt = leaveTypes.find((t: any) => t.id === ltId);
                empLeaveTypes.set(ltId, { entitled: Number(lt?.defaultDays || 0), ruleName: polRows[0].title || 'Assigned Policy' });
              }
            }
          }
        } catch {}
      }

      // Build rows for each leave type
      for (const [ltId, info] of empLeaveTypes) {
        const lt = leaveTypes.find((t: any) => t.id === ltId);
        const taken = takenMap.get(`${emp.id}|${ltId}`) || 0;
        const pending = pendingMap.get(`${emp.id}|${ltId}`) || 0;
        const remaining = Math.max(0, info.entitled - taken - pending);
        const isPaid = lt?.isPaid !== false;
        const excess = (isPaid && info.entitled > 0) ? Math.max(0, taken - info.entitled) : 0;
        reportRows.push({
          employeeId: emp.id,
          empId: emp.employeeId,
          employeeName: empName,
          department: emp.department?.name || '—',
          departmentId: emp.department?.id || null,
          branch: emp.branch?.name || '—',
          branchId: emp.branch?.id || null,
          designation: emp.designation?.title || '—',
          leaveTypeId: ltId,
          leaveTypeName: lt?.name || 'Unknown',
          leaveTypeCode: lt?.code || '?',
          isPaid,
          ruleApplied: info.ruleName,
          entitled: info.entitled,
          taken,
          pending,
          remaining,
          excess,
          lopApplicable: excess, // for paid types, excess days = LOP days
          year,
        });
      }

      // If no leave types resolved at all, still show the employee with a "no data" row
      if (empLeaveTypes.size === 0) {
        reportRows.push({
          employeeId: emp.id,
          empId: emp.employeeId,
          employeeName: empName,
          department: emp.department?.name || '—',
          departmentId: emp.department?.id || null,
          branch: emp.branch?.name || '—',
          branchId: emp.branch?.id || null,
          designation: emp.designation?.title || '—',
          leaveTypeId: null,
          leaveTypeName: '—',
          leaveTypeCode: '—',
          isPaid: true,
          ruleApplied: '—',
          entitled: 0, taken: 0, pending: 0, remaining: 0, excess: 0, lopApplicable: 0,
          year,
        });
      }
    }

    // Summary KPIs (dynamic — no hardcoded leave type names)
    const totalEntitled = reportRows.reduce((s, r) => s + r.entitled, 0);
    const totalTaken = reportRows.reduce((s, r) => s + r.taken, 0);
    const totalPending = reportRows.reduce((s, r) => s + r.pending, 0);
    const totalRemaining = reportRows.reduce((s, r) => s + r.remaining, 0);
    const totalExcess = reportRows.reduce((s, r) => s + (r.excess || 0), 0);
    const negativeBalance = reportRows.filter(r => r.remaining < 0).length;
    const zeroBalanceCount = reportRows.filter(r => r.entitled > 0 && r.remaining === 0).length;
    const leaveTypeCount = new Set(reportRows.map(r => r.leaveTypeId).filter(Boolean)).size;

    // Collect the distinct leave types for the frontend to build columns dynamically
    const distinctLeaveTypes = leaveTypes.filter((lt: any) =>
      reportRows.some(r => r.leaveTypeId === lt.id)
    ).map((lt: any) => ({ id: lt.id, name: lt.name, code: lt.code, isPaid: lt.isPaid }));

    return NextResponse.json({
      rows: reportRows,
      leaveTypes: distinctLeaveTypes,
      summary: {
        totalEmployees: employees.length,
        totalEntitled,
        totalTaken,
        totalPending,
        totalRemaining,
        totalExcess,
        negativeBalance,
        zeroBalanceCount,
        leaveTypeCount,
      },
    }, { headers: cors() });
  } catch (error: any) {
    console.error('Leave balance report error:', error);
    return NextResponse.json({ rows: [], leaveTypes: [], summary: {}, error: error?.message }, { status: 500, headers: cors() });
  }
}
