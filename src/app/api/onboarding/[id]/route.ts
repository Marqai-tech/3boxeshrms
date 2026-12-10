import { NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';
import { createNotification } from '@/lib/notifications';

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

export async function OPTIONS() {
  return NextResponse.json({}, { headers: corsHeaders() });
}

const HR_ROLES_ONBOARD = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin'];
const VALID_STATUSES = ['pending', 'in_progress', 'submitted', 'completed', 'skipped', 'blocked'];

type Caller = {
  role: string;
  userId: string;
  employeeId: string | null;
  isHr: boolean;
};

async function resolveCaller(db: any, decoded: any): Promise<Caller> {
  const role = (decoded.role as string) || '';
  let employeeId: string | null = null;
  try {
    const emp = await db.employee.findFirst({ where: { userId: decoded.userId as string }, select: { id: true } });
    employeeId = emp?.id ?? null;
  } catch {
    employeeId = null;
  }
  return {
    role,
    userId: decoded.userId as string,
    employeeId,
    isHr: HR_ROLES_ONBOARD.includes(role),
  };
}

/**
 * Role-aware permission check for a single onboarding task.
 * BRD §3.2 — every permission enforced at backend/API level:
 *  - HR Admin / HR Executive: all tasks in the tenant
 *  - Manager: only tasks of their reporting employees
 *  - IT Admin: only IT setup tasks (or tasks with ownerRole 'it')
 *  - Finance: only payroll setup tasks (or tasks with ownerRole 'finance')
 *  - Employee: only their own tasks
 */
function canActOnTask(task: any, caller: Caller): boolean {
  if (caller.isHr) return true;
  if (caller.role === 'manager' && caller.employeeId && task.employee?.reportingManagerId === caller.employeeId) return true;
  if (caller.role === 'it_admin' && (task.category === 'it_setup' || task.ownerRole === 'it')) return true;
  if (caller.role === 'finance' && (task.category === 'payroll_setup' || task.ownerRole === 'finance')) return true;
  if (caller.role === 'employee' && task.employee?.userId === caller.userId) return true;
  return false;
}

async function notifyUser(db: any, tenantId: string, userId: string | null, title: string, message: string, link: string, type = 'info') {
  if (!userId) return;
  try {
    await createNotification({ tenantId, userId, title, message, type, category: 'onboarding', link });
  } catch (e) {
    console.error('Onboarding notification failed (non-fatal):', e);
  }
}

/** Notify all HR-role users in the tenant (ONB-003: task submitted/completed → HR notified). */
async function notifyHrUsers(db: any, tenantId: string, title: string, message: string, link: string) {
  try {
    const hrUsers = await db.user.findMany({
      where: { role: { in: HR_ROLES_ONBOARD }, tenantId },
      select: { id: true },
    });
    for (const u of hrUsers) {
      await notifyUser(db, tenantId, u.id, title, message, link);
    }
  } catch (e) {
    console.error('HR notification fan-out failed (non-fatal):', e);
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = await getDb(request);
  try {
    const { id } = await params;
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });

    const body = await request.json();
    const tenantId = decoded.tenantId as string;

    const task = await db.onboardingTask.findUnique({
      where: { id },
      include: {
        employee: {
          select: { id: true, firstName: true, lastName: true, employeeId: true, userId: true, reportingManagerId: true, reportingManager: { select: { userId: true } } },
        },
      },
    });
    if (!task) return NextResponse.json({ error: 'Task not found' }, { status: 404, headers: corsHeaders() });

    const caller = await resolveCaller(db, decoded);
    if (!canActOnTask(task, caller)) {
      return NextResponse.json({ error: 'You do not have permission to update this task' }, { status: 403, headers: corsHeaders() });
    }

    const data: Record<string, unknown> = {};
    const isSelfAction = !caller.isHr && caller.role !== 'manager';

    if (body.status !== undefined) {
      if (!VALID_STATUSES.includes(body.status)) {
        return NextResponse.json({ error: `Invalid status. Must be one of: ${VALID_STATUSES.join(', ')}` }, { status: 400, headers: corsHeaders() });
      }
      // Employees / IT / Finance acting on their own queues may only work the task
      // forward (start → submit → complete). Returning or skipping is HR-only.
      if (isSelfAction && !['in_progress', 'submitted', 'completed'].includes(body.status)) {
        return NextResponse.json({ error: 'Only HR can return, skip or block a task' }, { status: 403, headers: corsHeaders() });
      }
      data.status = body.status;
      if (body.status === 'completed') {
        data.completedDate = new Date();
      } else {
        data.completedDate = null;
      }
      if (body.status === 'submitted') {
        data.submittedAt = new Date();
        if (body.evidenceNote !== undefined) data.evidenceNote = String(body.evidenceNote || '');
      }
    }
    if (body.evidenceNote !== undefined && body.status === undefined) data.evidenceNote = String(body.evidenceNote || '');
    if (body.notes !== undefined) data.notes = body.notes;

    const updated = await db.onboardingTask.update({
      where: { id },
      data,
      include: { employee: { select: { firstName: true, lastName: true, employeeId: true } } },
    });

    const employeeName = `${task.employee?.firstName ?? ''} ${task.employee?.lastName ?? ''}`.trim() || task.employee?.employeeId || 'New hire';
    const taskName = task.task || 'Onboarding task';

    // ─── Notifications (BRD §11.2) ───
    if (body.status === 'submitted') {
      await notifyHrUsers(db, tenantId, 'Onboarding task awaiting review', `${employeeName} submitted "${taskName}" for review.`, '/onboarding/tasks');
      const mgrUser = (task.employee as any)?.reportingManager?.userId ?? null;
      if (mgrUser && mgrUser !== caller.userId) {
        await notifyUser(db, tenantId, mgrUser, 'Onboarding task submitted', `${employeeName} submitted "${taskName}".`, '/onboarding/tasks');
      }
      if (isSelfAction && task.employee?.userId) {
        await notifyUser(db, tenantId, task.employee.userId, 'Task submitted', `You submitted "${taskName}" for HR review.`, '/onboarding/my', 'success');
      }
    }
    if (body.status === 'completed') {
      if (!caller.isHr) {
        await notifyHrUsers(db, tenantId, 'Onboarding task completed', `${employeeName} completed "${taskName}".`, '/onboarding/tasks');
      }
      if (task.employee?.userId && task.employee.userId !== caller.userId) {
        await notifyUser(db, tenantId, task.employee.userId, 'Task completed', `"${taskName}" was marked complete.`, '/onboarding/my', 'success');
      }
    }
    if (body.status === 'pending' && caller.isHr && task.employee?.userId && task.employee.userId !== caller.userId) {
      await notifyUser(db, tenantId, task.employee.userId, 'Task returned for correction', `"${taskName}" was returned — please check the HR remarks.`, '/onboarding/my', 'warning');
    }

    return NextResponse.json({ task: updated }, { headers: corsHeaders() });
  } catch (error) {
    console.error('Update onboarding task error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = await getDb(request);
  try {
    const { id } = await params;
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });

    const body = await request.json();

    // C-004 fix: Only HR/Admin/managers (plus IT/Finance on their own queues) can edit tasks
    const task = await db.onboardingTask.findUnique({
      where: { id },
      include: {
        employee: {
          select: { id: true, firstName: true, lastName: true, employeeId: true, userId: true, reportingManagerId: true },
        },
      },
    });
    if (!task) return NextResponse.json({ error: 'Task not found' }, { status: 404, headers: corsHeaders() });

    const caller = await resolveCaller(db, decoded);
    if (!canActOnTask(task, caller)) {
      return NextResponse.json({ error: 'You do not have permission to update this task' }, { status: 403, headers: corsHeaders() });
    }

    // C-005 fix: Validate status transitions
    if (body.status !== undefined) {
      const validStatuses = ['pending', 'in_progress', 'completed', 'skipped', 'blocked', 'submitted'];
      if (!validStatuses.includes(body.status)) {
        return NextResponse.json({ error: `Invalid status. Must be one of: ${validStatuses.join(', ')}` }, { status: 400, headers: corsHeaders() });
      }
    }

    const data: Record<string, unknown> = {};
    if (body.task !== undefined) data.task = body.task;
    if (body.category !== undefined) data.category = body.category;
    if (body.status !== undefined) {
      data.status = body.status;
      // C-005 fix: Only set completedDate when transitioning TO completed, clear it when leaving
      if (body.status === 'completed') data.completedDate = new Date();
      else data.completedDate = null;
    }
    if (body.dueDate !== undefined) data.dueDate = body.dueDate ? new Date(body.dueDate) : null;
    if (body.notes !== undefined) data.notes = body.notes;
    // Role alignment + reminder fields
    if (body.priority !== undefined) data.priority = ['low', 'medium', 'high'].includes(body.priority) ? body.priority : 'medium';
    if (body.kra !== undefined) data.kra = body.kra || null;
    if (body.trainingModule !== undefined) data.trainingModule = body.trainingModule || null;
    if (body.mentorEmployeeId !== undefined) data.mentorEmployeeId = body.mentorEmployeeId || null;
    if (body.remindersEnabled !== undefined) data.remindersEnabled = Boolean(body.remindersEnabled);
    if (body.evidenceNote !== undefined) data.evidenceNote = String(body.evidenceNote || '');

    const updated = await db.onboardingTask.update({
      where: { id },
      data,
      include: { employee: { select: { firstName: true, lastName: true, employeeId: true } } },
    });

    // Notify the employee when an HR-owned edit lands on their checklist
    if (caller.isHr && task.employee?.userId && task.employee.userId !== caller.userId && (body.task !== undefined || body.dueDate !== undefined || body.status !== undefined)) {
      await notifyUser(db, decoded.tenantId as string, task.employee.userId, 'Checklist updated', `"${updated.task}" was updated by HR.`, '/onboarding/my');
    }

    return NextResponse.json({ task: updated }, { headers: corsHeaders() });
  } catch (error) {
    console.error('Update onboarding task error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = await getDb(request);
  try {
    const { id } = await params;
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });

    // Check if user is admin
    const user = await db.user.findUnique({ where: { id: decoded.userId as string } });
    if (!user || !['super_admin', 'tenant_admin', 'ceo', 'admin'].includes(user.role)) {
      return NextResponse.json({ error: 'Insufficient permissions' }, { status: 403, headers: corsHeaders() });
    }

    await db.onboardingTask.delete({ where: { id } });

    return NextResponse.json({ success: true }, { headers: corsHeaders() });
  } catch (error) {
    console.error('Delete onboarding task error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}
