/**
 * /api/onboarding/asset-allocations — Asset & IT Allocation wiring (BRD §8.6A).
 *
 * GET   ?employeeId= → employee's AssetAssignments (with asset), available
 *                      assets for allocation, and it_setup tasks.
 *       (no employeeId, HR) → all active assignments + stats.
 * POST  { employeeId, assetId, condition?, accessories?, expectedReturn?, notes? }
 *                      → allocate asset: AssetAssignment created, Asset marked
 *                        assigned, linked it_setup task progressed. HR/IT only.
 * PATCH { assignmentId, action: 'acknowledge' | 'return', notes? }
 *                      → acknowledge (employee own / HR) or return (HR/IT).
 */
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';
import { ensureOnboardingSchema } from '@/lib/onboarding-schema-guard';
import { createNotification } from '@/lib/notifications';

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

export async function OPTIONS() {
  return NextResponse.json({}, { headers: corsHeaders() });
}

const HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin', 'hrhead'];
const canAllocate = (role: string) => HR_ROLES.includes(role) || role === 'it_admin';

export async function GET(request: NextRequest) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token).catch(() => null);
    if (!decoded) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });

    await ensureOnboardingSchema(db);
    const role = String((decoded as any).role || '');
    const { searchParams } = new URL(request.url);
    const employeeId = searchParams.get('employeeId');

    if (employeeId) {
      // Scope: HR/IT all, manager own reports, employee self.
      if (!canAllocate(role) && role !== 'manager') {
        const own = await db.employee.findFirst({ where: { userId: (decoded as any).userId }, select: { id: true } });
        if (!own || own.id !== employeeId) return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers: corsHeaders() });
      }
      const [assignments, available, tasks] = await Promise.all([
        db.assetAssignment.findMany({
          where: { employeeId },
          include: { asset: true },
          orderBy: { assignedDate: 'desc' },
        }),
        db.asset.findMany({ where: { status: 'available' }, orderBy: { name: 'asc' }, take: 100 }),
        db.onboardingTask.findMany({
          where: { employeeId, category: 'it_setup' },
          orderBy: { dueDate: 'asc' },
        }),
      ]);
      const summary = {
        allocated: assignments.filter((a: any) => a.status === 'assigned').length,
        acknowledged: assignments.filter((a: any) => a.status === 'assigned' && a.acknowledgedAt).length,
        returned: assignments.filter((a: any) => a.status === 'returned').length,
        tasksOpen: tasks.filter((t: any) => !['completed', 'waived', 'skipped'].includes(String(t.status))).length,
      };
      return NextResponse.json({ assignments, availableAssets: available, tasks, summary }, { headers: corsHeaders() });
    }

    // HR/IT overview — all assignments with employee names + asset inventory stats.
    if (!canAllocate(role)) {
      return NextResponse.json({ error: 'Forbidden — HR/Admin/IT access only' }, { status: 403, headers: corsHeaders() });
    }
    const rows = (await db.$queryRawUnsafe(
      `SELECT aa."id", aa."assignedDate", aa."expectedReturn", aa."condition", aa."accessories",
              aa."issuedByName", aa."acknowledgedAt", aa."acknowledgedByName", aa."status", aa."notes",
              a."name" AS "assetName", a."assetTag", a."category" AS "assetCategory", a."brand", a."model", a."serialNumber",
              e."id" AS "employeeId", e."firstName", e."lastName", e."employeeId" AS "employeeCode"
         FROM "AssetAssignment" aa
         LEFT JOIN "Asset" a ON a."id" = aa."assetId"
         LEFT JOIN "Employee" e ON e."id" = aa."employeeId"
        WHERE aa."status" = 'assigned'
        ORDER BY aa."assignedDate" DESC LIMIT 200`,
    ).catch(() => [])) as any[];
    const stats = (await db.$queryRawUnsafe(
      `SELECT
         (SELECT COUNT(*)::int FROM "AssetAssignment" WHERE "status" = 'assigned') AS "allocated",
         (SELECT COUNT(*)::int FROM "AssetAssignment" WHERE "status" = 'assigned' AND "acknowledgedAt" IS NOT NULL) AS "acknowledged",
         (SELECT COUNT(*)::int FROM "Asset" WHERE "status" = 'available') AS "available",
         (SELECT COUNT(*)::int FROM "OnboardingTask" WHERE "category" = 'it_setup' AND "status" NOT IN ('completed','waived','skipped')) AS "pendingSetup"`,
    ).catch(() => [])) as any[];
    return NextResponse.json({
      assignments: (rows as any[]).map((r) => ({ ...r, id: String(r.id), employeeId: r.employeeId ? String(r.employeeId) : null, employeeName: [r.firstName, r.lastName].filter(Boolean).join(' ').trim() })),
      stats: stats[0] ? {
        allocated: Number(stats[0].allocated || 0),
        acknowledged: Number(stats[0].acknowledged || 0),
        available: Number(stats[0].available || 0),
        pendingSetup: Number(stats[0].pendingSetup || 0),
      } : { allocated: 0, acknowledged: 0, available: 0, pendingSetup: 0 },
    }, { headers: corsHeaders() });
  } catch (error) {
    console.error('[onboarding/asset-allocations] GET failed:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}

export async function POST(request: NextRequest) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });
    if (!canAllocate(String((decoded as any).role || ''))) {
      return NextResponse.json({ error: 'Only HR/Admin/IT roles can allocate assets' }, { status: 403, headers: corsHeaders() });
    }

    await ensureOnboardingSchema(db);
    const body = await request.json();
    const { employeeId, assetId, condition, accessories, expectedReturn, notes } = body;
    if (!employeeId || !assetId) {
      return NextResponse.json({ error: 'employeeId and assetId are required' }, { status: 400, headers: corsHeaders() });
    }

    const asset = await db.asset.findUnique({ where: { id: String(assetId) } });
    if (!asset) return NextResponse.json({ error: 'Asset not found' }, { status: 404, headers: corsHeaders() });
    if (asset.status === 'assigned') {
      return NextResponse.json({ error: 'Asset is already assigned to another employee' }, { status: 409, headers: corsHeaders() });
    }

    const emp = await db.employee.findUnique({
      where: { id: String(employeeId) },
      select: { id: true, firstName: true, lastName: true, userId: true },
    });
    if (!emp) return NextResponse.json({ error: 'Employee not found' }, { status: 404, headers: corsHeaders() });

    const issuedByName = String((decoded as any).name || 'IT Admin');
    const assignment = await db.assetAssignment.create({
      data: {
        assetId: String(assetId),
        employeeId: String(employeeId),
        condition: condition || 'good',
        accessories: accessories || null,
        expectedReturn: expectedReturn ? new Date(expectedReturn) : null,
        issuedByName,
        notes: notes || null,
        status: 'assigned',
      },
      include: { asset: true },
    });

    // Mark asset assigned.
    await db.asset.update({ where: { id: String(assetId) }, data: { status: 'assigned' } });

    // Progress the linked it_setup allocation task (find by keyword).
    const allocTask = await db.onboardingTask.findFirst({
      where: {
        employeeId: String(employeeId),
        category: 'it_setup',
        task: { contains: 'laptop' },
        status: { notIn: ['completed', 'waived', 'skipped'] },
      },
      select: { id: true },
    });
    if (allocTask) {
      await db.onboardingTask.update({
        where: { id: allocTask.id },
        data: {
          status: 'in_progress',
          evidenceNote: `${asset.name} (${asset.assetTag}) issued${accessories ? ` with accessories: ${accessories}` : ''} by ${issuedByName}. Awaiting employee acknowledgement.`,
        },
      });
    }

    // Notify employee to acknowledge receipt.
    if (emp.userId) {
      await createNotification({
        tenantId: (decoded as any).tenantId || 'default-tenant',
        userId: emp.userId,
        title: 'Asset issued to you',
        message: `${asset.name} (${asset.assetTag}) has been issued to you. Please acknowledge receipt.`,
        type: 'info',
        category: 'workflow',
        link: '/onboarding/my',
      }).catch(() => null);
    }

    await db.auditLog.create({
      data: {
        userId: (decoded as any).userId,
        action: 'ALLOCATE_ONBOARDING_ASSET',
        module: 'onboarding',
        details: `Asset ${asset.assetTag} (${asset.name}) allocated`,
      },
    }).catch(() => null);

    return NextResponse.json({ ok: true, assignment }, { status: 201, headers: corsHeaders() });
  } catch (error) {
    console.error('[onboarding/asset-allocations] POST failed:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}

export async function PATCH(request: NextRequest) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });

    await ensureOnboardingSchema(db);
    const body = await request.json();
    const { assignmentId, action } = body;
    if (!assignmentId || !action) {
      return NextResponse.json({ error: 'assignmentId and action are required' }, { status: 400, headers: corsHeaders() });
    }

    const assignment = await db.assetAssignment.findUnique({
      where: { id: String(assignmentId) },
      include: { asset: true, employee: { select: { id: true, firstName: true, lastName: true, userId: true } } },
    });
    if (!assignment) return NextResponse.json({ error: 'Assignment not found' }, { status: 404, headers: corsHeaders() });

    const role = String((decoded as any).role || '');
    const isHr = HR_ROLES.includes(role);

    if (action === 'acknowledge') {
      // Employee acknowledges own asset; HR/IT may record on behalf.
      if (!isHr && role !== 'it_admin') {
        const own = await db.employee.findFirst({ where: { userId: (decoded as any).userId }, select: { id: true } });
        if (!own || own.id !== assignment.employeeId) {
          return NextResponse.json({ error: 'Forbidden — only the receiving employee can acknowledge' }, { status: 403, headers: corsHeaders() });
        }
      }
      const ackName = String((decoded as any).name || [assignment.employee.firstName, assignment.employee.lastName].filter(Boolean).join(' '));
      const updated = await db.assetAssignment.update({
        where: { id: String(assignmentId) },
        data: { acknowledgedAt: new Date(), acknowledgedByName: ackName },
        include: { asset: true },
      });

      // Complete the asset-acknowledge it_setup task if present.
      const ackTask = await db.onboardingTask.findFirst({
        where: {
          employeeId: assignment.employeeId,
          category: 'it_setup',
          task: { contains: 'cknowledge' },
          status: { notIn: ['completed', 'waived', 'skipped'] },
        },
        select: { id: true },
      });
      if (ackTask) {
        await db.onboardingTask.update({
          where: { id: ackTask.id },
          data: {
            status: 'completed',
            completedDate: new Date(),
            evidenceNote: `Asset receipt acknowledged (${assignment.asset?.assetTag || 'asset'}) by ${ackName}`,
          },
        });
      }

      // Notify HR fan-out.
      try {
        const hrUsers = await db.user.findMany({ where: { role: { in: HR_ROLES } }, select: { id: true } });
        for (const u of hrUsers as any[]) {
          await createNotification({
            tenantId: (decoded as any).tenantId || 'default-tenant',
            userId: u.id,
            title: 'Asset acknowledged',
            message: `${ackName} acknowledged receipt of ${assignment.asset?.name || 'asset'}.`,
            type: 'success',
            category: 'workflow',
            link: '/onboarding/assets',
          }).catch(() => null);
        }
      } catch { /* non-fatal */ }

      return NextResponse.json({ ok: true, assignment: updated }, { headers: corsHeaders() });
    }

    if (action === 'return') {
      if (!isHr && role !== 'it_admin') {
        return NextResponse.json({ error: 'Only HR/Admin/IT can record asset returns' }, { status: 403, headers: corsHeaders() });
      }
      const updated = await db.assetAssignment.update({
        where: { id: String(assignmentId) },
        data: { status: 'returned', returnDate: new Date() },
        include: { asset: true },
      });
      await db.asset.update({ where: { id: assignment.assetId }, data: { status: 'available' } });
      return NextResponse.json({ ok: true, assignment: updated }, { headers: corsHeaders() });
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400, headers: corsHeaders() });
  } catch (error) {
    console.error('[onboarding/asset-allocations] PATCH failed:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}
