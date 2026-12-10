/**
 * /api/onboarding/trainings — Induction & Training wiring (BRD §8.7).
 *
 * GET    ?employeeId=       → catalog (all basic trainings) + that employee's
 *                             enrollments + linked training tasks.
 *        (no employeeId)    → catalog + per-training enrollment counts (HR).
 * POST   { employeeId, trainingId }  → ASSIGN training to employee:
 *                             TrainingEnrollment (enrolled) + OnboardingTask
 *                             (category=training, trainingModule=title).
 * PATCH  { enrollmentId, action, ... }
 *          action=complete  { score?, feedback? } → enrollment completed +
 *                             linked onboarding task completed. Allowed for
 *                             HR OR the owning employee (self-service).
 *          action=schedule  { trainingId, startDate, endDate?, mode?, location?, trainer? }
 *                             → schedule/reschedule the session (HR only).
 */
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';
import { ensureOnboardingSchema } from '@/lib/onboarding-schema-guard';
import { ensureBasicTrainings } from '@/lib/onboarding-basic-trainings';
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

export async function GET(request: NextRequest) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token).catch(() => null);
    if (!decoded) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });

    await ensureOnboardingSchema(db);
    await ensureBasicTrainings(db, (decoded as any).tenantId);

    const { searchParams } = new URL(request.url);
    const employeeId = searchParams.get('employeeId');

    const catalog = await db.training.findMany({ orderBy: [{ category: 'asc' }, { startDate: 'asc' }] });

    if (employeeId) {
      // Scope: HR all; manager own reports; employee self.
      const role = String((decoded as any).role || '');
      const isHr = HR_ROLES.includes(role);
      const isManager = role === 'manager';
      if (!isHr && !isManager) {
        const own = await db.employee.findFirst({ where: { userId: (decoded as any).userId }, select: { id: true } });
        if (!own || own.id !== employeeId) {
          return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers: corsHeaders() });
        }
      } else if (isManager && !isHr) {
        const mgr = await db.employee.findFirst({ where: { userId: (decoded as any).userId }, select: { id: true } });
        const target = await db.employee.findUnique({ where: { id: employeeId }, select: { reportingManagerId: true } });
        if (!mgr || target?.reportingManagerId !== mgr.id) {
          return NextResponse.json({ error: 'Forbidden — not your report' }, { status: 403, headers: corsHeaders() });
        }
      }

      const [enrollments, tasks] = await Promise.all([
        db.trainingEnrollment.findMany({
          where: { employeeId },
          include: { training: true },
          orderBy: { createdAt: 'desc' },
        }),
        db.onboardingTask.findMany({
          where: { employeeId, category: 'training' },
          orderBy: { dueDate: 'asc' },
        }),
      ]);

      const enrolledTitles = new Set(enrollments.map((e: any) => e.training?.title).filter(Boolean));
      const summary = {
        total: enrollments.length,
        completed: enrollments.filter((e: any) => e.status === 'completed').length,
        enrolled: enrollments.filter((e: any) => e.status === 'enrolled').length,
        failed: enrollments.filter((e: any) => e.status === 'failed').length,
        tasksPending: tasks.filter((t: any) => !['completed', 'waived', 'skipped'].includes(String(t.status))).length,
      };
      return NextResponse.json({ catalog, enrollments, tasks, summary, enrolledTitles: Array.from(enrolledTitles) }, { headers: corsHeaders() });
    }

    // HR overview — per-training enrollment counts.
    const role = String((decoded as any).role || '');
    if (!HR_ROLES.includes(role)) {
      return NextResponse.json({ error: 'Forbidden — HR/Admin access only' }, { status: 403, headers: corsHeaders() });
    }
    const counts = (await db.$queryRawUnsafe(
      `SELECT te."trainingId",
              COUNT(*)::int AS "assigned",
              COUNT(*) FILTER (WHERE te."status" = 'completed')::int AS "completed",
              COUNT(*) FILTER (WHERE te."status" = 'enrolled')::int AS "inProgress",
              COUNT(*) FILTER (WHERE te."status" = 'failed')::int AS "failed"
         FROM "TrainingEnrollment" te GROUP BY 1`,
    ).catch(() => [])) as any[];
    const countMap = new Map((counts as any[]).map((r) => [String(r.trainingId), r]));
    const catalogWithCounts = (catalog as any[]).map((t) => ({
      ...t,
      assigned: Number(countMap.get(String(t.id))?.assigned || 0),
      completed: Number(countMap.get(String(t.id))?.completed || 0),
      inProgress: Number(countMap.get(String(t.id))?.inProgress || 0),
      failed: Number(countMap.get(String(t.id))?.failed || 0),
    }));
    return NextResponse.json({ catalog: catalogWithCounts }, { headers: corsHeaders() });
  } catch (error) {
    console.error('[onboarding/trainings] GET failed:', error);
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
    if (!HR_ROLES.includes(String((decoded as any).role || '')) && String((decoded as any).role) !== 'manager') {
      return NextResponse.json({ error: 'Only HR/Admin/Manager can assign trainings' }, { status: 403, headers: corsHeaders() });
    }

    await ensureOnboardingSchema(db);
    const body = await request.json();
    const { employeeId, trainingId, dueDate } = body;
    if (!employeeId || !trainingId) {
      return NextResponse.json({ error: 'employeeId and trainingId are required' }, { status: 400, headers: corsHeaders() });
    }

    const training = await db.training.findUnique({ where: { id: String(trainingId) } });
    if (!training) return NextResponse.json({ error: 'Training not found' }, { status: 404, headers: corsHeaders() });

    const emp = await db.employee.findUnique({
      where: { id: String(employeeId) },
      select: { id: true, firstName: true, lastName: true, userId: true, dateOfJoining: true },
    });
    if (!emp) return NextResponse.json({ error: 'Employee not found' }, { status: 404, headers: corsHeaders() });

    // Idempotent assignment.
    const existing = await db.trainingEnrollment.findUnique({
      where: { trainingId_employeeId: { trainingId: String(trainingId), employeeId: String(employeeId) } },
    });
    if (existing) {
      return NextResponse.json({ ok: true, enrollment: existing, alreadyAssigned: true }, { headers: corsHeaders() });
    }

    const enrollment = await db.trainingEnrollment.create({
      data: { trainingId: String(trainingId), employeeId: String(employeeId), status: 'enrolled' },
      include: { training: true },
    });

    // Linked onboarding task (skip duplicate by task text).
    const dup = await db.onboardingTask.findFirst({
      where: { employeeId: String(employeeId), task: `Training: ${training.title}`, status: { notIn: ['completed', 'waived', 'skipped'] } },
      select: { id: true },
    });
    if (!dup) {
      const base = emp.dateOfJoining ? new Date(emp.dateOfJoining) : new Date();
      const due = dueDate ? new Date(dueDate) : new Date(base.getTime() + 7 * 86400000);
      await db.onboardingTask.create({
        data: {
          employeeId: String(employeeId),
          task: `Training: ${training.title}`,
          category: 'training',
          status: 'pending',
          dueDate: due,
          priority: 'medium',
          assignedBy: String((decoded as any).name || 'HR'),
          trainingModule: training.title,
          ownerRole: 'employee',
          notes: training.description || `Assigned from Induction & Training catalog (${training.category || 'general'})`,
        },
      });
    }

    // Notify employee.
    if (emp.userId) {
      await createNotification({
        tenantId: (decoded as any).tenantId || 'default-tenant',
        userId: emp.userId,
        title: 'Training assigned',
        message: `You have been assigned training "${training.title}".`,
        type: 'info',
        category: 'workflow',
        link: '/onboarding/my',
      }).catch(() => null);
    }

    await db.auditLog.create({
      data: {
        userId: (decoded as any).userId,
        action: 'ASSIGN_TRAINING',
        module: 'onboarding',
        details: `Assigned training "${training.title}" to ${[emp.firstName, emp.lastName].filter(Boolean).join(' ')}`,
      },
    }).catch(() => null);

    return NextResponse.json({ ok: true, enrollment }, { status: 201, headers: corsHeaders() });
  } catch (error) {
    console.error('[onboarding/trainings] POST failed:', error);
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
    const { enrollmentId, action } = body;
    if (!enrollmentId || !action) {
      return NextResponse.json({ error: 'enrollmentId and action are required' }, { status: 400, headers: corsHeaders() });
    }

    const enrollment = await db.trainingEnrollment.findUnique({
      where: { id: String(enrollmentId) },
      include: { training: true },
    });
    if (!enrollment) return NextResponse.json({ error: 'Enrollment not found' }, { status: 404, headers: corsHeaders() });

    const role = String((decoded as any).role || '');
    const isHr = HR_ROLES.includes(role);

    if (action === 'complete') {
      // HR or the owning employee may complete.
      if (!isHr) {
        const own = await db.employee.findFirst({ where: { userId: (decoded as any).userId }, select: { id: true } });
        if (!own || own.id !== enrollment.employeeId) {
          return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers: corsHeaders() });
        }
      }
      const score = body.score !== undefined && body.score !== null && body.score !== '' ? Number(body.score) : null;
      const updated = await db.trainingEnrollment.update({
        where: { id: String(enrollmentId) },
        data: {
          status: 'completed',
          completedDate: new Date(),
          score,
          feedback: body.feedback || null,
        },
        include: { training: true },
      });

      // Complete the linked open onboarding task(s).
      const tasks = await db.onboardingTask.findMany({
        where: {
          employeeId: enrollment.employeeId,
          category: 'training',
          task: { contains: String(enrollment.training?.title || '').substring(0, 60) },
          status: { notIn: ['completed', 'waived', 'skipped'] },
        },
        select: { id: true },
      });
      for (const t of tasks) {
        await db.onboardingTask.update({
          where: { id: t.id },
          data: {
            status: 'completed',
            completedDate: new Date(),
            evidenceNote: score !== null ? `Training completed — assessment score: ${score}` : 'Training completed',
            submittedAt: new Date(),
          },
        });
      }

      // Notify HR fan-out (ONB-008: right employee completed the right training).
      if (!isHr) {
        try {
          const hrUsers = await db.user.findMany({ where: { role: { in: HR_ROLES } }, select: { id: true } });
          for (const u of hrUsers as any[]) {
            await createNotification({
              tenantId: (decoded as any).tenantId || 'default-tenant',
              userId: u.id,
              title: 'Training completed',
              message: `${enrollment.training?.title || 'Training'} marked completed${score !== null ? ` (score: ${score})` : ''}.`,
              type: 'success',
              category: 'workflow',
              link: '/onboarding/training',
            }).catch(() => null);
          }
        } catch { /* non-fatal */ }
      }

      await db.auditLog.create({
        data: {
          userId: (decoded as any).userId,
          action: 'COMPLETE_TRAINING',
          module: 'onboarding',
          details: `Training "${enrollment.training?.title}" completed (score: ${score ?? 'n/a'})`,
        },
      }).catch(() => null);

      return NextResponse.json({ ok: true, enrollment: updated }, { headers: corsHeaders() });
    }

    if (action === 'schedule') {
      if (!isHr) return NextResponse.json({ error: 'Only HR/Admin can schedule training sessions' }, { status: 403, headers: corsHeaders() });
      const data: Record<string, unknown> = {};
      if (body.startDate) data.startDate = new Date(body.startDate);
      if (body.endDate) data.endDate = new Date(body.endDate);
      if (body.mode) data.mode = String(body.mode);
      if (body.location !== undefined) data.location = body.location;
      if (body.trainer !== undefined) data.trainer = body.trainer;
      if (body.status) data.status = String(body.status);
      const training = await db.training.update({ where: { id: enrollment.trainingId }, data });
      return NextResponse.json({ ok: true, training }, { headers: corsHeaders() });
    }

    if (action === 'drop' || action === 'fail') {
      if (!isHr) return NextResponse.json({ error: 'Only HR/Admin can update enrollment status' }, { status: 403, headers: corsHeaders() });
      const updated = await db.trainingEnrollment.update({
        where: { id: String(enrollmentId) },
        data: { status: action === 'drop' ? 'dropped' : 'failed' },
        include: { training: true },
      });
      return NextResponse.json({ ok: true, enrollment: updated }, { headers: corsHeaders() });
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400, headers: corsHeaders() });
  } catch (error) {
    console.error('[onboarding/trainings] PATCH failed:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}
