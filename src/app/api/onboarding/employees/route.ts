/**
 * /api/onboarding/employees — Onboarding workforce list (BRD 4.x).
 *
 * GET — HR roles see all onboarding employees; `manager` role sees only their
 * direct reports (Employee.reportingManagerId = caller's Employee.id).
 *
 * Query params:
 *   search     — matches name / email / employee code (ILIKE)
 *   status     — derived onboarding state filter (completed|provisional|in_progress|not_started)
 *   bgv        — PreboardingCandidate.backgroundCheckStatus filter (e.g. pending|cleared)
 *   department — Employee.departmentId filter
 *
 * Each row carries derived onboardingStatus, bgv accessTier, task aggregates,
 * closure status, buddy/manager names. LIMIT 300. Counts are returned for the
 * dashboard header (total / inProgress / pending / overdue / completed / bgvPending).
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

/** BGV statuses that count as passed (mirror of src/lib/bgv-access.ts). */
function isBgvCleared(status: unknown): boolean {
  const s = String(status || '').toLowerCase();
  return s === 'cleared' || s === 'approved' || s === 'passed';
}

/**
 * Access tier (server-side mirror of the BGV access logic):
 *   no preboarding link                    → null
 *   pbc.joinedFinalizedAt                  → 'full_employee'
 *   BGV cleared, joining not finalized     → 'pending_joining_gate'
 *   linked + BGV not cleared               → 'onboarding_only'
 */
function accessTier(row: any): 'full_employee' | 'pending_joining_gate' | 'onboarding_only' | null {
  if (!row.pbcId) return null;
  if (row.joinedFinalizedAt) return 'full_employee';
  if (isBgvCleared(row.bgvStatus)) return 'pending_joining_gate';
  return 'onboarding_only';
}

/**
 * Derived onboarding state (BRD §8.2 statuses):
 *   closure closed                              → 'completed'
 *   closure review_requested                    → 'review_requested'
 *   explicit on_hold / cancelled                → stored value
 *   preboarding-linked && joining not finalized → 'provisional'
 *   explicit in_progress etc                    → its value
 *   tasks exist, none completed, none started   → 'initiated'
 *   all open tasks owned by one role            → 'awaiting_<role>'
 *   otherwise                                   → 'in_progress' / 'not_started'
 */
function derivedStatus(row: any): string {
  if (String(row.closureStatus || '') === 'closed') return 'completed';
  if (String(row.closureStatus || '') === 'review_requested') return 'review_requested';
  const explicitRaw = String(row.onboardingStatus || '').trim();
  if (explicitRaw === 'on_hold' || explicitRaw === 'cancelled') return explicitRaw;
  if (row.pbcEmployeeId && !row.joinedFinalizedAt) return 'provisional';
  const explicit = explicitRaw;
  const total = Number(row.tasksTotal || 0);
  const completed = Number(row.tasksCompleted || 0);
  const open = Number(row.tasksOpen || 0);
  const started = Number(row.tasksStarted || 0);
  if (explicit && explicit !== 'not_started') return explicit;
  if (total === 0) return 'not_started';
  if (open === 0) return 'in_progress';
  if (completed === 0 && started === 0) return 'initiated';
  // Awaiting derivation — every open task owned by the same role.
  const awaiting: Array<[string, number]> = [
    ['it', Number(row.openIt || 0)],
    ['finance', Number(row.openFinance || 0)],
    ['manager', Number(row.openManager || 0)],
    ['employee', Number(row.openEmployee || 0)],
    ['hr', Number(row.openHr || 0)],
  ];
  for (const [roleName, cnt] of awaiting) {
    if (cnt > 0 && cnt === open) return `awaiting_${roleName}`;
  }
  return 'in_progress';
}

export async function GET(request: NextRequest) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token).catch(() => null);
    if (!decoded) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });

    const role = String((decoded as any).role || '');
    const isHr = HR_ROLES.includes(role);
    const isManager = role === 'manager';
    if (!isHr && !isManager) {
      return NextResponse.json({ error: 'Forbidden — HR/Admin/Manager access only' }, { status: 403, headers: corsHeaders() });
    }

    const { searchParams } = new URL(request.url);
    const search = String(searchParams.get('search') || '').trim();
    const statusFilter = String(searchParams.get('status') || '').trim();
    const bgvFilter = String(searchParams.get('bgv') || '').trim();
    const department = String(searchParams.get('department') || '').trim();
    // Limit (max 300 — matches the SQL cap; prevents oversized payloads).
    const limitRaw = parseInt(searchParams.get('limit') || '300', 10);
    const limit = Math.min(300, Math.max(1, Number.isFinite(limitRaw) ? limitRaw : 300));

    // Manager scoping: only direct reports.
    let managerEmployeeId: string | null = null;
    if (!isHr) {
      const meRows = (await db.$queryRawUnsafe(
        `SELECT "id" FROM "Employee" WHERE "userId" = $1 LIMIT 1`,
        (decoded as any).userId,
      ).catch(() => [])) as any[];
      if (!meRows.length) {
        return NextResponse.json({ employees: [], counts: { total: 0, inProgress: 0, pending: 0, overdue: 0, completed: 0, bgvPending: 0 } }, { headers: corsHeaders() });
      }
      managerEmployeeId = String(meRows[0].id);
    }

    // Composable WHERE fragments. NOTE: Employee has NO tenantId column —
    // tenant isolation is provided by getDb() routing to the tenant database
    // (shared-DB mode is filtered by the caller scope below).
    // Placeholder bookkeeping: $1 = managerEmployeeId (null when unrestricted),
    // then search / bgv / department parameters appended in order.
    const wheres: string[] = [];
    const params: unknown[] = [];
    if (managerEmployeeId) {
      params.push(managerEmployeeId);
      wheres.push(`e."reportingManagerId" = $${params.length}`);
    }
    if (search) {
      params.push(`%${search}%`);
      const n = params.length;
      wheres.push(`(e."firstName" ILIKE $${n} OR e."lastName" ILIKE $${n} OR e."email" ILIKE $${n} OR e."employeeId" ILIKE $${n} OR (e."firstName" || ' ' || e."lastName") ILIKE $${n})`);
    }
    if (bgvFilter) {
      params.push(bgvFilter);
      wheres.push(`pbc."backgroundCheckStatus" = $${params.length}`);
    }
    if (department) {
      params.push(department, `%${department}%`);
      const idN = params.length - 1;
      const nameN = params.length;
      wheres.push(`(e."departmentId" = $${idN} OR d."name" ILIKE $${nameN})`);
    }

    const sql = `
      SELECT e."id", e."employeeId", e."firstName", e."lastName", e."email", e."personalEmail",
             e."phone", e."dateOfJoining", e."employeeStatus", e."employeeType", e."workMode",
             e."status" AS "employmentStatus", e."departmentId", e."designationId",
             e."preboardingCandidateId", e."buddyEmployeeId", e."reportingManagerId",
             e."onboardingStatus",
             d."name"  AS "departmentName",
             dg."title" AS "designationTitle",
             pbc."id" AS "pbcId", pbc."employeeId" AS "pbcEmployeeId",
             pbc."backgroundCheckStatus" AS "bgvStatus",
             pbc."onboardingStatus" AS "pbcOnboardingStatus",
             pbc."joinedFinalizedAt", pbc."candidateName", pbc."candidateEmail",
             oc."status" AS "closureStatus", oc."progressPercent" AS "closureProgress",
             (SELECT COUNT(*)::int FROM "OnboardingTask" t
                WHERE t."employeeId" = e."id") AS "tasksTotal",
             (SELECT COUNT(*)::int FROM "OnboardingTask" t
                WHERE t."employeeId" = e."id" AND t."status" = 'completed') AS "tasksCompleted",
             (SELECT COUNT(*)::int FROM "OnboardingTask" t
                WHERE t."employeeId" = e."id" AND t."dueDate" < NOW()
                  AND t."status" NOT IN ('completed','waived','skipped')) AS "tasksOverdue",
             (SELECT COUNT(*)::int FROM "OnboardingTask" t
                WHERE t."employeeId" = e."id"
                  AND t."status" NOT IN ('completed','waived','skipped')) AS "tasksOpen",
             (SELECT COUNT(*)::int FROM "OnboardingTask" t
                WHERE t."employeeId" = e."id" AND t."status" NOT IN ('pending','completed','waived','skipped')) AS "tasksStarted",
             (SELECT COUNT(*)::int FROM "OnboardingTask" t
                WHERE t."employeeId" = e."id" AND t."ownerRole" = 'it' AND t."category" = 'it_setup'
                  AND t."status" NOT IN ('completed','waived','skipped')) AS "openIt",
             (SELECT COUNT(*)::int FROM "OnboardingTask" t
                WHERE t."employeeId" = e."id" AND (t."ownerRole" = 'finance' OR t."category" = 'payroll_setup')
                  AND t."status" NOT IN ('completed','waived','skipped')) AS "openFinance",
             (SELECT COUNT(*)::int FROM "OnboardingTask" t
                WHERE t."employeeId" = e."id" AND t."ownerRole" = 'manager'
                  AND t."status" NOT IN ('completed','waived','skipped')) AS "openManager",
             (SELECT COUNT(*)::int FROM "OnboardingTask" t
                WHERE t."employeeId" = e."id" AND t."ownerRole" = 'employee'
                  AND t."status" NOT IN ('completed','waived','skipped')) AS "openEmployee",
             (SELECT COUNT(*)::int FROM "OnboardingTask" t
                WHERE t."employeeId" = e."id" AND (t."ownerRole" = 'hr' OR (t."ownerRole" IS NULL AND t."category" = 'hr_docs'))
                  AND t."status" NOT IN ('completed','waived','skipped')) AS "openHr",
             (SELECT tt."name" FROM "OnboardingTask" t2
                LEFT JOIN "OnboardingTaskTemplate" tt ON tt."id" = t2."templateId"
                WHERE t2."employeeId" = e."id" AND t2."templateId" IS NOT NULL
                ORDER BY t2."createdAt" DESC LIMIT 1) AS "templateVersion",
             (SELECT (b."firstName" || ' ' || b."lastName") FROM "Employee" b
                WHERE b."id" = e."buddyEmployeeId") AS "buddyName",
             (SELECT (m."firstName" || ' ' || m."lastName") FROM "Employee" m
                WHERE m."id" = e."reportingManagerId") AS "managerName"
      FROM "Employee" e
      LEFT JOIN "Department" d  ON d."id" = e."departmentId"
      LEFT JOIN "Designation" dg ON dg."id" = e."designationId"
      LEFT JOIN "PreboardingCandidate" pbc ON pbc."id" = e."preboardingCandidateId"
      LEFT JOIN "OnboardingClosure" oc ON oc."employeeId" = e."id"
      WHERE ${wheres.length ? wheres.join(' AND ') : 'TRUE'}
      ORDER BY e."createdAt" DESC
      LIMIT ${limit}`;

    const rows = (await db.$queryRawUnsafe(sql, ...params).catch(() => [])) as any[];

    // Derive per-row fields, then apply the derived-status filter (JS-side
    // because the status is computed, not stored).
    const employees = rows
      .map((r) => {
        const derived = derivedStatus(r);
        return {
          id: String(r.id),
          employeeId: String(r.employeeId || ''),
          name: [r.firstName, r.lastName].filter(Boolean).join(' ').trim(),
          email: r.email || null,
          personalEmail: r.personalEmail || null,
          phone: r.phone || null,
          department: r.departmentName || null,
          departmentId: r.departmentId || null,
          designation: r.designationTitle || null,
          designationId: r.designationId || null,
          dateOfJoining: r.dateOfJoining || null,
          employeeStatus: r.employeeStatus || null,
          employeeType: r.employeeType || null,
          workMode: r.workMode || null,
          employmentStatus: r.employmentStatus || null,
          onboardingStatus: derived,
          bgvStatus: r.bgvStatus ? String(r.bgvStatus) : null,
          accessTier: accessTier(r),
          preboardingCandidateId: r.preboardingCandidateId || null,
          candidateName: r.candidateName || null,
          tasksTotal: Number(r.tasksTotal || 0),
          tasksCompleted: Number(r.tasksCompleted || 0),
          tasksOverdue: Number(r.tasksOverdue || 0),
          tasksPending: Number(r.tasksOpen || 0),
          targetCompletionDate: r.dateOfJoining
            ? new Date(new Date(r.dateOfJoining).getTime() + 14 * 86400000).toISOString()
            : null,
          closureStatus: r.closureStatus ? String(r.closureStatus) : null,
          closureProgress: r.closureProgress === null || r.closureProgress === undefined ? null : Number(r.closureProgress),
          templateVersion: r.templateVersion || null,
          buddy: r.buddyName || null,
          manager: r.managerName || null,
        };
      })
      .filter((e) => (statusFilter ? e.onboardingStatus === statusFilter : true));

    // Header counts (computed on the filtered set BEFORE the status filter so
    // the dashboard tiles stay stable while drilling into one state).
    const base = rows.map((r) => ({ ...r, derived: derivedStatus(r) }));
    const counts = {
      total: base.length,
      inProgress: base.filter((r) => r.derived === 'in_progress' || r.derived === 'provisional' || String(r.derived).startsWith('awaiting_')).length,
      pending: base.filter((r) => r.derived === 'not_started' || r.derived === 'initiated').length,
      overdue: base.filter((r) => Number(r.tasksOverdue || 0) > 0).length,
      completed: base.filter((r) => r.derived === 'completed').length,
      bgvPending: base.filter((r) => r.bgvStatus && !isBgvCleared(r.bgvStatus)).length,
    };

    // `rows` is the spec-shaped list; `employees` is kept as a richer alias.
    return NextResponse.json({ rows: employees, employees, counts }, { headers: corsHeaders() });
  } catch (error) {
    console.error('[onboarding/employees] GET failed:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}
