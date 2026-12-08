/**
 * /api/onboarding/reports — Onboarding analytics (BRD 4.x). HR roles only.
 *
 * GET ?department=&from=&to=&bgv=&status=
 *
 * Returns SQL aggregates only:
 *   summary        — totalOnboarding (employees with any tasks or pbc link),
 *                    inProgress, completed, overdue, completionRate,
 *                    avgDaysToComplete (avg days between task createdAt →
 *                    completedDate for completed tasks, rounded to 1 decimal),
 *                    bgvPending, assetsPending (it_setup), trainingPending,
 *                    policyPending (compliance), financePending (payroll_setup)
 *   byDepartment   — { department, total, completed, overdue } (employees)
 *   byOwnerRole    — { ownerRole, total, completed, overdue } (tasks)
 *   overdueTasks   — top 20 { id, task, employeeName, dueDate, daysOverdue }
 *   joiningTrend   — { month, joined } for the last 6 months (Employee.dateOfJoining)
 *   reconciliation — employeesWithOpenTasks, employeesCompletedNoClosure,
 *                    closureMismatches (closed closure but open tasks remain)
 */
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

export async function OPTIONS() {
  return NextResponse.json({}, { headers: corsHeaders() });
}

const HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin', 'hrhead'];

function isBgvCleared(status: unknown): boolean {
  const s = String(status || '').toLowerCase();
  return s === 'cleared' || s === 'approved' || s === 'passed';
}

export async function GET(request: NextRequest) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token).catch(() => null);
    if (!decoded) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });
    if (!HR_ROLES.includes(String((decoded as any).role || ''))) {
      return NextResponse.json({ error: 'Forbidden — HR/Admin access only' }, { status: 403, headers: corsHeaders() });
    }

    const { searchParams } = new URL(request.url);
    const department = String(searchParams.get('department') || '').trim();
    const from = String(searchParams.get('from') || '').trim();
    const to = String(searchParams.get('to') || '').trim();
    const bgv = String(searchParams.get('bgv') || '').trim();
    const statusFilter = String(searchParams.get('status') || '').trim(); // derived-state filter

    // ── Base employee set with derived state + overdue flag ──
    const wheres: string[] = [`e."status" = 'active'`];
    const params: unknown[] = [];
    if (department) {
      params.push(department, `%${department}%`);
      const idN = params.length - 1;
      const nameN = params.length;
      wheres.push(`(e."departmentId" = $${idN} OR d."name" ILIKE $${nameN})`);
    }
    if (from) {
      const d = new Date(from);
      if (!isNaN(d.getTime())) { params.push(d); wheres.push(`e."dateOfJoining" >= $${params.length}`); }
    }
    if (to) {
      const d = new Date(to);
      if (!isNaN(d.getTime())) { d.setHours(23, 59, 59, 999); params.push(d); wheres.push(`e."dateOfJoining" <= $${params.length}`); }
    }
    if (bgv) {
      if (bgv === 'none') wheres.push(`pbc."id" IS NULL`);
      else { params.push(bgv); wheres.push(`pbc."backgroundCheckStatus" = $${params.length}`); }
    }

    const baseSql = `
      SELECT e."id", e."employeeId", e."firstName", e."lastName", e."email",
             e."onboardingStatus", e."dateOfJoining", d."name" AS "departmentName",
             pbc."id" AS "pbcId", pbc."backgroundCheckStatus" AS "bgvStatus", pbc."joinedFinalizedAt",
             oc."status" AS "closureStatus", oc."progressPercent" AS "closureProgress",
             (SELECT COUNT(*)::int FROM "OnboardingTask" t WHERE t."employeeId" = e."id") AS "tasksTotal",
             (SELECT COUNT(*)::int FROM "OnboardingTask" t WHERE t."employeeId" = e."id" AND t."status" = 'completed') AS "tasksCompleted",
             (SELECT COUNT(*)::int FROM "OnboardingTask" t
                WHERE t."employeeId" = e."id" AND t."dueDate" < NOW()
                  AND t."status" NOT IN ('completed','waived','skipped')) AS "tasksOverdue",
             (SELECT COUNT(*)::int FROM "OnboardingTask" t
                WHERE t."employeeId" = e."id"
                  AND t."status" NOT IN ('completed','waived','skipped')) AS "tasksOpen"
        FROM "Employee" e
        LEFT JOIN "Department" d ON d."id" = e."departmentId"
        LEFT JOIN "PreboardingCandidate" pbc ON pbc."id" = e."preboardingCandidateId"
        LEFT JOIN "OnboardingClosure" oc ON oc."employeeId" = e."id"
       WHERE ${wheres.join(' AND ')}
       LIMIT 1000`;

    const rows = (await db.$queryRawUnsafe(baseSql, ...params).catch(() => [])) as any[];

    // The report population is ONBOARDING employees: anyone with onboarding
    // tasks or a preboarding link (not the whole active workforce).
    const onboardingRows = rows.filter((r) => Number(r.tasksTotal || 0) > 0 || r.pbcId);

    // Derived onboarding state (mirrors the list route):
    //   closure closed → completed; preboarding-linked && joining not
    //   finalized → provisional; else Employee.onboardingStatus.
    const derivedOf = (r: any) => {
      if (String(r.closureStatus || '') === 'closed') return 'completed';
      if (r.pbcId && !r.joinedFinalizedAt) return 'provisional';
      const explicit = String(r.onboardingStatus || '').trim();
      if (explicit && explicit !== 'not_started') return explicit;
      return Number(r.tasksTotal || 0) > 0 ? 'in_progress' : 'not_started';
    };

    const employees = onboardingRows
      .map((r) => ({ ...r, derived: derivedOf(r) }))
      .filter((r) => (statusFilter ? r.derived === statusFilter : true));

    // Provisional = preboarding-linked hire whose joining is not finalized.
    const isProvisional = (r: any) => Boolean(r.pbcId) && !r.joinedFinalizedAt;

    const totalOnboarding = employees.length;
    const completedCount = employees.filter((r) => r.derived === 'completed').length;
    const inProgressCount = employees.filter((r) => r.derived === 'in_progress' || isProvisional(r)).length;
    const overdueEmployees = employees.filter((r) => Number(r.tasksOverdue || 0) > 0);
    const bgvPending = employees.filter((r) => r.bgvStatus && !isBgvCleared(r.bgvStatus)).length;

    // ── Task-level aggregates ──
    const [avgRow, pendingRows, byOwnerRows, overdueTaskRows, trendRows, reconRows] = await Promise.all([
      db.$queryRawUnsafe(
        `SELECT AVG(EXTRACT(EPOCH FROM ("completedDate" - "createdAt")) / 86400.0) AS "avgDays"
           FROM "OnboardingTask" WHERE "status" = 'completed' AND "completedDate" IS NOT NULL AND "createdAt" IS NOT NULL`,
      ).catch(() => []) as Promise<any[]>,
      db.$queryRawUnsafe(
        `SELECT "category", COUNT(*)::int AS cnt FROM "OnboardingTask"
          WHERE "status" NOT IN ('completed','waived','skipped')
            AND "category" IN ('it_setup','training','compliance','payroll_setup')
          GROUP BY "category"`,
      ).catch(() => []) as Promise<any[]>,
      db.$queryRawUnsafe(
        `SELECT COALESCE("ownerRole", 'unassigned') AS "ownerRole",
                COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE "status" = 'completed')::int AS completed,
                COUNT(*) FILTER (WHERE "dueDate" < NOW() AND "status" NOT IN ('completed','waived','skipped'))::int AS overdue
           FROM "OnboardingTask"
          GROUP BY COALESCE("ownerRole", 'unassigned')
          ORDER BY total DESC LIMIT 20`,
      ).catch(() => []) as Promise<any[]>,
      db.$queryRawUnsafe(
        `SELECT t."id", t."task", t."dueDate",
                (e."firstName" || ' ' || e."lastName") AS "employeeName",
                GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (NOW() - t."dueDate")) / 86400.0))::int AS "daysOverdue"
           FROM "OnboardingTask" t
           LEFT JOIN "Employee" e ON e."id" = t."employeeId"
          WHERE t."dueDate" < NOW() AND t."status" NOT IN ('completed','waived','skipped')
          ORDER BY t."dueDate" ASC LIMIT 20`,
      ).catch(() => []) as Promise<any[]>,
      db.$queryRawUnsafe(
        `SELECT TO_CHAR(DATE_TRUNC('month', "dateOfJoining"), 'YYYY-MM') AS "month", COUNT(*)::int AS "joined"
           FROM "Employee"
          WHERE "dateOfJoining" >= DATE_TRUNC('month', NOW()) - INTERVAL '5 months'
            AND "dateOfJoining" IS NOT NULL
          GROUP BY 1 ORDER BY 1`,
      ).catch(() => []) as Promise<any[]>,
      db.$queryRawUnsafe(
        `SELECT
           (SELECT COUNT(DISTINCT "employeeId")::int FROM "OnboardingTask"
             WHERE "status" NOT IN ('completed','waived','skipped')) AS "employeesWithOpenTasks",
           (SELECT COUNT(*)::int FROM "Employee" e
             WHERE e."status" = 'active'
               AND e."onboardingStatus" IN ('in_progress','completed')
               AND (SELECT COUNT(*)::int FROM "OnboardingTask" t
                      WHERE t."employeeId" = e."id"
                        AND t."status" NOT IN ('completed','waived','skipped')) = 0
               AND (SELECT COUNT(*)::int FROM "OnboardingTask" t WHERE t."employeeId" = e."id") > 0
               AND NOT EXISTS (SELECT 1 FROM "OnboardingClosure" oc WHERE oc."employeeId" = e."id" AND oc."status" = 'closed')) AS "employeesCompletedNoClosure",
           (SELECT COUNT(*)::int FROM "OnboardingClosure" oc
             WHERE oc."status" = 'closed'
               AND EXISTS (SELECT 1 FROM "OnboardingTask" t
                            WHERE t."employeeId" = oc."employeeId"
                              AND t."status" NOT IN ('completed','waived','skipped'))) AS "closureMismatches"`,
      ).catch(() => []) as Promise<any[]>,
    ]);

    // ── byDepartment (employee-level) ──
    const deptMap: Record<string, { department: string; total: number; completed: number; overdue: number }> = {};
    for (const r of employees) {
      const dept = String(r.departmentName || 'Unassigned');
      if (!deptMap[dept]) deptMap[dept] = { department: dept, total: 0, completed: 0, overdue: 0 };
      deptMap[dept].total += 1;
      if (r.derived === 'completed') deptMap[dept].completed += 1;
      if (Number(r.tasksOverdue || 0) > 0) deptMap[dept].overdue += 1;
    }

    // ── joiningTrend: fill missing months for a continuous 6-month axis ──
    const trendMap = new Map<string, number>((trendRows as any[]).map((r) => [String(r.month), Number(r.joined || 0)]));
    const joiningTrend: { month: string; joined: number }[] = [];
    const now = new Date();
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      joiningTrend.push({ month: key, joined: trendMap.get(key) || 0 });
    }

    const pendingByCat = new Map((pendingRows as any[]).map((r) => [String(r.category), Number(r.cnt || 0)]));
    const avgDays = avgRow[0]?.avgDays !== null && avgRow[0]?.avgDays !== undefined ? Math.round(Number(avgRow[0].avgDays) * 10) / 10 : null;

    // Reconciliation: open-task employees, done-but-never-closed, closed count.
    const closuresClosed = (await db.$queryRawUnsafe(
      `SELECT COUNT(*)::int AS cnt FROM "OnboardingClosure" WHERE "status" = 'closed'`,
    ).catch(() => [])) as any[];

    return NextResponse.json({
      filters: { department: department || null, from: from || null, to: to || null, bgv: bgv || null, status: statusFilter || null },
      summary: {
        totalOnboarding,
        inProgress: inProgressCount,
        completed: completedCount,
        overdue: overdueEmployees.length,
        completionRate: totalOnboarding ? Math.round((completedCount / totalOnboarding) * 100) : 0,
        // Avg days from task creation to completion across all completed tasks (1 decimal).
        avgDaysToComplete: avgDays,
        bgvPending,
        assetsPending: pendingByCat.get('it_setup') || 0,
        trainingPending: pendingByCat.get('training') || 0,
        policyPending: pendingByCat.get('compliance') || 0,
        financePending: pendingByCat.get('payroll_setup') || 0,
      },
      byDepartment: Object.values(deptMap).sort((a, b) => b.total - a.total),
      byOwnerRole: (byOwnerRows as any[]).map((r) => ({
        ownerRole: r.ownerRole,
        total: Number(r.total || 0),
        completed: Number(r.completed || 0),
        overdue: Number(r.overdue || 0),
      })),
      overdueTasks: (overdueTaskRows as any[]).map((r) => ({
        id: r.id,
        task: r.task,
        employeeName: r.employeeName || 'Unknown',
        dueDate: r.dueDate,
        daysOverdue: Number(r.daysOverdue || 0),
      })),
      joiningTrend,
      reconciliation: {
        employeesWithOpenTasks: Number(reconRows[0]?.employeesWithOpenTasks || 0),
        employeesCompletedNoClosure: Number(reconRows[0]?.employeesCompletedNoClosure || 0),
        closuresClosed: Number(closuresClosed[0]?.cnt || 0),
        closureMismatches: Number(reconRows[0]?.closureMismatches || 0),
      },
    }, { headers: corsHeaders() });
  } catch (error) {
    console.error('[onboarding/reports] GET failed:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}
