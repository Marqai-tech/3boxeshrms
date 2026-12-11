import { NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';
import { createNotification } from '@/lib/notifications';
import { loadEmployeeSetting } from '@/lib/employee-config';

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

export async function OPTIONS() {
  return NextResponse.json({}, { headers: corsHeaders() });
}

/**
 * GET /api/employees/resignation
 *
 * Returns resignation request records. Stored in the `Resignation` table
 * (auto-created via inline schema-sync on first call).
 *
 * Query params:
 *   ?employeeId=<id>
 *   ?status=<status>
 *   ?page=<n>
 *   ?limit=<n>
 */
export async function GET(request: Request) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid token' }, { status: 401, headers: corsHeaders() });

    const { searchParams } = new URL(request.url);
    const page = parseInt(searchParams.get('page') || '1');
    const limit = parseInt(searchParams.get('limit') || '20');
    const employeeId = searchParams.get('employeeId');
    const status = searchParams.get('status');

    // ─── Inline schema-sync for Resignation table ───
    try {
      const syncStatements = [
        `CREATE TABLE IF NOT EXISTS "Resignation" ("id" TEXT NOT NULL, "employeeId" TEXT NOT NULL, "employeeName" TEXT, "employeeCode" TEXT, "department" TEXT, "designation" TEXT, "resignationDate" TIMESTAMP(3), "lastWorkingDate" TIMESTAMP(3), "reasonCategory" TEXT, "detailedReason" TEXT, "noticePeriodDays" INTEGER, "isNoticePeriodWaived" BOOLEAN NOT NULL DEFAULT false, "waiverReason" TEXT, "handoverPlan" TEXT, "pendingTasks" TEXT, "status" TEXT NOT NULL DEFAULT 'pending', "submittedById" TEXT, "approvedById" TEXT, "approvedAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT NOW(), "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT NOW(), CONSTRAINT "Resignation_pkey" PRIMARY KEY ("id"))`,
        `ALTER TABLE "Resignation" ADD COLUMN IF NOT EXISTS "rejectionReason" TEXT`,
        `ALTER TABLE "Resignation" ADD COLUMN IF NOT EXISTS "decisionDate" TIMESTAMP(3)`,
        `ALTER TABLE "Resignation" ADD COLUMN IF NOT EXISTS "approvalHistory" JSONB`,
        `ALTER TABLE "Resignation" ADD COLUMN IF NOT EXISTS "notificationHistory" JSONB`,
        `ALTER TABLE "Resignation" ADD COLUMN IF NOT EXISTS "surveyAnswers" JSONB`,
        `ALTER TABLE "Resignation" ADD COLUMN IF NOT EXISTS "personalEmail" TEXT`,
        `ALTER TABLE "Resignation" ADD COLUMN IF NOT EXISTS "personalPhone" TEXT`,
        `ALTER TABLE "Resignation" ADD COLUMN IF NOT EXISTS "attachmentName" TEXT`,
        `CREATE INDEX IF NOT EXISTS "Resignation_employeeId_idx" ON "Resignation"("employeeId")`,
        `CREATE INDEX IF NOT EXISTS "Resignation_status_idx" ON "Resignation"("status")`,
      ];
      for (const sql of syncStatements) {
        try { await db.$executeRawUnsafe(sql); } catch { /* already exists */ }
      }
    } catch { /* non-fatal */ }

    const conditions: string[] = [];
    const params: unknown[] = [];
    if (employeeId) {
      params.push(employeeId);
      conditions.push(`r."employeeId" = $${params.length}`);
    }
    if (status) {
      params.push(status);
      conditions.push(`r."status" = $${params.length}`);
    }
    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    let total = 0;
    try {
      const countRows = await db.$queryRawUnsafe(
        `SELECT COUNT(*)::int AS count FROM "Resignation" r ${whereClause}`,
        ...params,
      ) as any[];
      total = countRows?.[0]?.count || 0;
    } catch (err) {
      console.error('[Resignation GET] count failed:', err);
    }

    let rows: any[] = [];
    try {
      const offset = (page - 1) * limit;
      const queryParams = [...params, limit, offset];
      rows = await db.$queryRawUnsafe(
        `SELECT r.*,
           e."firstName" AS "empFirstName",
           e."lastName"  AS "empLastName",
           e."employeeId" AS "empCode",
           d."name" AS "deptName",
           des."title" AS "desgTitle"
         FROM "Resignation" r
         LEFT JOIN "Employee" e ON e."id" = r."employeeId"
         LEFT JOIN "Department" d ON d."id" = e."departmentId"
         LEFT JOIN "Designation" des ON des."id" = e."designationId"
         ${whereClause}
         ORDER BY r."createdAt" DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        ...queryParams,
      ) as any[];
    } catch (err) {
      console.error('[Resignation GET] query failed:', err);
      return NextResponse.json({
        resignations: [],
        pagination: { page, limit, total: 0, totalPages: 0 },
      }, { headers: corsHeaders() });
    }

    const resignations = rows.map((r: any) => ({
      id: r.id,
      employeeId: r.employeeId,
      employeeName: r.employeeName || `${r.empFirstName || ''} ${r.empLastName || ''}`.trim() || 'Unknown',
      employeeCode: r.employeeCode || r.empCode || '—',
      department: r.department || r.deptName || '—',
      designation: r.designation || r.desgTitle || '—',
      resignationDate: r.resignationDate,
      lastWorkingDate: r.lastWorkingDate,
      reasonCategory: r.reasonCategory || '',
      detailedReason: r.detailedReason || '',
      noticePeriodDays: r.noticePeriodDays || 0,
      isNoticePeriodWaived: r.isNoticePeriodWaived || false,
      waiverReason: r.waiverReason || '',
      handoverPlan: r.handoverPlan || '',
      pendingTasks: r.pendingTasks || '',
      status: r.status,
      rejectionReason: r.rejectionReason || null,
      decisionDate: r.decisionDate || null,
      surveyAnswers: (() => { try { return r.surveyAnswers ? JSON.parse(r.surveyAnswers) : null; } catch { return null; } })(),
      personalEmail: r.personalEmail || null,
      personalPhone: r.personalPhone || null,
      attachmentName: r.attachmentName || null,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    }));

    return NextResponse.json(
      { resignations, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } },
      { headers: corsHeaders() }
    );
  } catch (error) {
    console.error('Get resignations error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500, headers: corsHeaders() }
    );
  }
}

/**
 * POST /api/employees/resignation
 *
 * Creates a resignation request. Status starts as 'pending'.
 * On submission:
 *   1. Insert row into Resignation table
 *   2. Send notification to HR/Admin + Reporting Manager
 *   3. Notify the employee (if submitted by HR on behalf of employee)
 *   4. Create audit log
 *
 * The employee's status is NOT changed to 'resigned' until the request
 * is approved by HR/Admin. When approved, the [id]/route.ts handler
 * will update Employee.status = 'resigned'.
 */
export async function POST(request: Request) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid token' }, { status: 401, headers: corsHeaders() });

    const body = await request.json();
    const lifecycle = await loadEmployeeSetting(db as Record<string, any>, request, 'employee_resignation_config', {
      enabled: true, defaultNoticePeriodDays: 60, approvalRoles: ['tenant_admin', 'ceo', 'admin'], notifyReportingManager: true,
    });
    if (!lifecycle.enabled) return NextResponse.json({ error: 'Resignation requests are disabled in Employee Settings' }, { status: 409, headers: corsHeaders() });
    let {
      employeeId,
      employeeName,
      employeeCode,
      department,
      designation,
      resignationDate,
      lastWorkingDate,
      reasonCategory,
      detailedReason,
      noticePeriodDays,
      isNoticePeriodWaived,
      waiverReason,
      handoverPlan,
      pendingTasks,
    } = body;

    // If employeeId is missing, try to look it up from the JWT userId
    if (!employeeId) {
      try {
        const empRows = await db.$queryRawUnsafe(
          `SELECT id FROM "Employee" WHERE "userId" = $1 LIMIT 1`,
          decoded.userId,
        ) as any[];
        if (empRows?.[0]?.id) {
          employeeId = empRows[0].id;
        }
      } catch {
        // ignore lookup errors
      }
    }

    if (!employeeId) {
      return NextResponse.json(
        { error: 'Employee ID is required. Please ensure your user account is linked to an employee record.' },
        { status: 400, headers: corsHeaders() }
      );
    }

    // ─── Task 65: Server-side Last Working Date validation ───
    // Last Working Date must NOT be earlier than Resignation Date
    if (lastWorkingDate && resignationDate) {
      const lwd = new Date(lastWorkingDate);
      const rd = new Date(resignationDate);
      if (lwd < rd) {
        return NextResponse.json(
          { error: `Last Working Date (${lastWorkingDate}) cannot be earlier than the Resignation Date (${resignationDate}).` },
          { status: 400, headers: corsHeaders() }
        );
      }
    }

    // ─── Task 65: Sanitize free-text fields to prevent script injection ───
    const { sanitizeMultiLineText } = await import('@/lib/sanitize');
    const cleanDetailedReason = sanitizeMultiLineText(detailedReason, 5000);
    const cleanWaiverReason = sanitizeMultiLineText(waiverReason, 2000);
    const cleanHandoverPlan = sanitizeMultiLineText(handoverPlan, 5000);
    const cleanPendingTasks = sanitizeMultiLineText(pendingTasks, 5000);

    // ─── Inline schema-sync for Resignation table ───
    try {
      const syncStatements = [
        `CREATE TABLE IF NOT EXISTS "Resignation" ("id" TEXT NOT NULL, "employeeId" TEXT NOT NULL, "employeeName" TEXT, "employeeCode" TEXT, "department" TEXT, "designation" TEXT, "resignationDate" TIMESTAMP(3), "lastWorkingDate" TIMESTAMP(3), "reasonCategory" TEXT, "detailedReason" TEXT, "noticePeriodDays" INTEGER, "isNoticePeriodWaived" BOOLEAN NOT NULL DEFAULT false, "waiverReason" TEXT, "handoverPlan" TEXT, "pendingTasks" TEXT, "status" TEXT NOT NULL DEFAULT 'pending', "submittedById" TEXT, "approvedById" TEXT, "approvedAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT NOW(), "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT NOW(), CONSTRAINT "Resignation_pkey" PRIMARY KEY ("id"))`,
        `CREATE INDEX IF NOT EXISTS "Resignation_employeeId_idx" ON "Resignation"("employeeId")`,
        `CREATE INDEX IF NOT EXISTS "Resignation_status_idx" ON "Resignation"("status")`,
      ];
      for (const sql of syncStatements) {
        try { await db.$executeRawUnsafe(sql); } catch { /* already exists */ }
      }
    } catch { /* non-fatal */ }

    const resignationId = `res-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const submittedById = decoded.userId as string;

    // Insert the resignation record
    const activeRows = await db.$queryRawUnsafe(
      `SELECT "id" FROM "Resignation" WHERE "employeeId"=$1 AND "status" IN ('pending','pending_approval','notice_period') LIMIT 1`, employeeId,
    ) as any[];
    if (activeRows?.length) return NextResponse.json({ error: 'An active resignation request already exists for this employee.' }, { status: 409, headers: corsHeaders() });

    try {
      await db.$executeRawUnsafe(
        `INSERT INTO "Resignation"
           ("id", "employeeId", "employeeName", "employeeCode", "department", "designation",
            "resignationDate", "lastWorkingDate", "reasonCategory", "detailedReason",
            "noticePeriodDays", "isNoticePeriodWaived", "waiverReason",
            "handoverPlan", "pendingTasks", "status", "submittedById", "createdAt", "updatedAt",
            "surveyAnswers", "personalEmail", "personalPhone", "attachmentName")
         VALUES
           ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, 'pending', $16, NOW(), NOW(), $17::jsonb, $18, $19, $20)`,
        resignationId,
        employeeId,
        employeeName || null,
        employeeCode || null,
        department || null,
        designation || null,
        resignationDate ? new Date(resignationDate) : null,
        lastWorkingDate ? new Date(lastWorkingDate) : null,
        reasonCategory || null,
        cleanDetailedReason || null,
        Number(noticePeriodDays) || lifecycle.defaultNoticePeriodDays,
        Boolean(isNoticePeriodWaived),
        cleanWaiverReason || null,
        cleanHandoverPlan || null,
        cleanPendingTasks || null,
        submittedById,
        body.surveyAnswers ? JSON.stringify(body.surveyAnswers) : null,
        body.personalEmail || null,
        body.personalPhone || null,
        body.attachmentName || null,
      );
    } catch (insertErr) {
      console.error('[Resignation POST] insert failed:', insertErr);
      return NextResponse.json(
        { error: 'Failed to create resignation record', details: String(insertErr) },
        { status: 500, headers: corsHeaders() }
      );
    }

    // Send notifications to HR/Admin users + Reporting Manager + Employee
    try {
      const tenantId = (decoded as any).tenantId;
      if (tenantId) {
        // 1. Notify HR/Admin users
        const adminUsers = await db.user.findMany({
          where: {
            tenantId,
            role: { in: lifecycle.approvalRoles },
            status: 'active',
          },
          select: { id: true },
        }).catch(() => []);

        const empName = employeeName || 'an employee';
        for (const admin of adminUsers) {
          await createNotification({
            tenantId,
            userId: admin.id,
            title: 'New Resignation Request Submitted',
            message: `A resignation request has been submitted by ${empName}. Last working date: ${lastWorkingDate || 'TBD'}. Please review and process.`,
            type: 'warning',
            category: 'employee_lifecycle',
            link: '/employees/resignation',
          }).catch(() => {});
        }

        // 2. Notify the employee's reporting manager (if linked)
        if (lifecycle.notifyReportingManager) try {
          const mgrRows = await db.$queryRawUnsafe(
            `SELECT e."reportingManagerId", u."id" AS "managerUserId"
             FROM "Employee" e
             LEFT JOIN "User" u ON u."id" = e."reportingManagerId"
             WHERE e."id" = $1 AND e."reportingManagerId" IS NOT NULL
             LIMIT 1`,
            employeeId,
          ) as any[];
          if (mgrRows?.[0]?.managerUserId) {
            await createNotification({
              tenantId,
              userId: mgrRows[0].managerUserId,
              title: 'Resignation Submitted by Direct Report',
              message: `${empName} has submitted a resignation request. Please review and provide feedback to HR.`,
              type: 'warning',
              category: 'employee_lifecycle',
              link: '/employees/resignation',
            }).catch(() => {});
          }
        } catch { /* non-critical */ }
      }

      // ─── Notification Center (Task 36): multi-channel resignation alerts ───
      try {
        const { dispatchNotification, resolveRoleRecipients } = await import('@/lib/notification-center');
        const recipients: Array<{ userId: string }> = [];
        try {
          const mgrRows2 = await db.$queryRawUnsafe(
            `SELECT u."id" AS "managerUserId" FROM "Employee" e LEFT JOIN "User" u ON u."id" = e."reportingManagerId" WHERE e."id" = $1 AND e."reportingManagerId" IS NOT NULL LIMIT 1`,
            employeeId,
          ) as any[];
          if (mgrRows2?.[0]?.managerUserId) recipients.push({ userId: mgrRows2[0].managerUserId });
        } catch { /* best-effort */ }
        const hrIds = await resolveRoleRecipients(db, ['hr_admin', 'admin', 'company_hr_admin', 'tenant_admin', 'ceo'], 10);
        for (const id of hrIds) if (!recipients.some((r) => r.userId === id)) recipients.push({ userId: id });
        if (recipients.length) {
          await dispatchNotification({
            tenantId,
            module: 'exit',
            eventKey: 'exit.resignation.submitted',
            recipients,
            vars: {
              Employee_Name: empName,
              Resignation_Date: new Date().toLocaleDateString('en-IN'),
              Proposed_LWD: lastWorkingDate ? new Date(lastWorkingDate).toLocaleDateString('en-IN') : 'TBD',
              Reason: reasonCategory || '—',
            },
            entity: { type: 'resignation', id: employeeId, link: '/employees/resignation' },
            origin: request.headers.get('origin') || undefined,
          });
        }
      } catch { /* non-critical */ }
    } catch (e) {
      console.error('[Resignation POST] notification failed:', e);
    }

    // Audit log
    try {
      await db.auditLog.create({
        data: {
          userId: submittedById,
          action: 'CREATE_RESIGNATION_REQUEST',
          module: 'employees',
          details: `Created resignation request for employee ${employeeName || employeeId}. Last working date: ${lastWorkingDate || 'TBD'}`,
        },
      });
    } catch { /* non-critical */ }

    // BUG_086 FIX: Send confirmation notification to the employee who submitted
    // the resignation, so they know the request was received and is pending.
    try {
      if (tenantId && submittedById) {
        await createNotification({
          tenantId,
          userId: submittedById,
          title: 'Resignation Request Submitted',
          message: `Your resignation request has been submitted successfully. Status: Pending. Last working date: ${lastWorkingDate || 'TBD'}. HR/Admin and your reporting manager have been notified. You will receive an update when a decision is made.`,
          type: 'info',
          category: 'employee_lifecycle',
          link: '/employees/resignation',
        }).catch(() => {});
      }
    } catch { /* non-critical */ }

    return NextResponse.json(
      {
        success: true,
        message: 'Resignation submitted successfully. HR/Admin and your reporting manager have been notified.',
        resignation: {
          id: resignationId,
          employeeId,
          employeeName: employeeName || '',
          employeeCode: employeeCode || '',
          resignationDate,
          lastWorkingDate,
          reasonCategory,
          detailedReason,
          status: 'pending',
          createdAt: new Date().toISOString(),
        },
      },
      { status: 201, headers: corsHeaders() }
    );
  } catch (error) {
    console.error('Create resignation error:', error);
    return NextResponse.json(
      { error: 'Internal server error', details: error instanceof Error ? error.message : 'Unknown' },
      { status: 500, headers: corsHeaders() }
    );
  }
}
