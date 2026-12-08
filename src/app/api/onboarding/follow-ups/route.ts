/**
 * /api/onboarding/follow-ups — Day 1/7/15/30/60/90 check-in follow-ups (BRD 4.14).
 *
 * GET    ?employeeId= → follow-up tasks for the employee: category IN
 *                       ('follow_up','checkin') OR task ILIKE '%check-in%'
 *                       (also matches template milestone tasks generated with
 *                       category 'introduction' and a 'check-in' task name).
 *                       rescheduleHistory is parsed per task.
 *
 * POST   (HR/manager) { employeeId, day: 1|7|15|30|60|90, dueDate?, ownerEmployeeId? }
 *        → creates OnboardingTask task=`Day ${day} check-in`, category 'follow_up',
 *          ownerRole 'manager', dueDate = provided OR joining date + day days.
 *          Idempotent per (employee, task name, dueDate): returns the existing row.
 *
 * PATCH  { taskId, action }:
 *   'complete'        (HR | manager | owning employee*)
 *   'reschedule'      (HR | manager) { newDueDate, reason } — reason MANDATORY;
 *                     appends rescheduleHistory [{from,to,reason,by,at}] and
 *                     back-fills originalDueDate when null. The original date
 *                     is never lost.
 *   'record-feedback' (HR | manager | owning employee*) { feedback } → notes append
 *
 *   * Owning-employee rule (server-enforced): the employee may advance/annotate
 *     their own check-in ONLY while its status is 'in_progress' or 'submitted'
 *     (same rule as the shared task route). HR/managers always can.
 *
 * NOTE: follow-up outcomes NEVER auto-decide probation. Probation confirmation
 *       is a separate HR decision made in the probation module — check-in tasks
 *       only record feedback; no automated status transition happens here.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';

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
const VALID_DAYS = [1, 7, 15, 30, 60, 90];

function parseJson(raw: unknown): any {
  if (!raw) return [];
  if (typeof raw === 'string') { try { const v = JSON.parse(raw); return Array.isArray(v) ? v : (v && typeof v === 'object' ? [v] : []); } catch { return []; } }
  return Array.isArray(raw) ? raw : (raw && typeof raw === 'object' ? [raw] : []);
}

async function loadEmployee(db: any, id: string) {
  return ((await db.$queryRawUnsafe(
    `SELECT "id", "employeeId", "firstName", "lastName", "dateOfJoining", "userId", "reportingManagerId"
       FROM "Employee" WHERE "id" = $1 LIMIT 1`,
    id,
  ).catch(() => [])) as any[])[0] || null;
}

/**
 * Resolve the caller's relationship to the employee:
 *   { isHr, isManager (their reporting manager), isOwner (the employee themself) }
 */
async function resolveCaller(db: any, decoded: any, employee: any) {
  const role = String((decoded as any).role || '');
  const isHr = HR_ROLES.includes(role);
  if (isHr) return { isHr, isManager: true, isOwner: true, meId: null as string | null };
  const meRows = (await db.$queryRawUnsafe(
    `SELECT "id" FROM "Employee" WHERE "userId" = $1 LIMIT 1`,
    (decoded as any).userId,
  ).catch(() => [])) as any[];
  const meId = meRows[0]?.id ? String(meRows[0].id) : null;
  const isManager = role === 'manager' && Boolean(meId && meId === employee.reportingManagerId);
  const isOwner = Boolean(meId && meId === employee.id);
  return { isHr, isManager, isOwner, meId };
}

export async function GET(request: NextRequest) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token).catch(() => null);
    if (!decoded) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });

    const employeeId = new URL(request.url).searchParams.get('employeeId');
    if (!employeeId) return NextResponse.json({ error: 'employeeId required' }, { status: 400, headers: corsHeaders() });

    const employee = await loadEmployee(db, employeeId);
    if (!employee) return NextResponse.json({ error: 'Employee not found' }, { status: 404, headers: corsHeaders() });

    const { isHr, isManager, isOwner } = await resolveCaller(db, decoded, employee);
    if (!isHr && !isManager && !isOwner) {
      return NextResponse.json({ error: 'Forbidden — HR, the reporting manager, or the employee only' }, { status: 403, headers: corsHeaders() });
    }

    const rows = (await db.$queryRawUnsafe(
      `SELECT "id", "task", "category", "status", "priority", "dueDate", "originalDueDate",
              "completedDate", "notes", "ownerRole", "mentorEmployeeId",
              "assignedBy", "submittedAt", "evidenceNote", "rescheduleHistory", "createdAt", "updatedAt"
         FROM "OnboardingTask"
        WHERE "employeeId" = $1
          AND ("category" IN ('follow_up','checkin')
               OR "task" ILIKE '%check-in%'
               OR ("category" = 'introduction' AND "task" ILIKE '%check-in%'))
        ORDER BY "dueDate" ASC NULLS LAST, "createdAt" ASC`,
      employeeId,
    ).catch(() => [])) as any[];

    const tasks = rows.map((t) => ({
      id: t.id,
      task: t.task,
      category: t.category,
      status: t.status,
      priority: t.priority,
      dueDate: t.dueDate || null,
      originalDueDate: t.originalDueDate || null,
      completedDate: t.completedDate || null,
      notes: t.notes || null,
      ownerRole: t.ownerRole || null,
      mentorEmployeeId: t.mentorEmployeeId || null,
      assignedBy: t.assignedBy || null,
      rescheduleHistory: parseJson(t.rescheduleHistory),
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
    }));

    return NextResponse.json({
      employee: {
        id: employee.id,
        employeeId: employee.employeeId,
        name: [employee.firstName, employee.lastName].filter(Boolean).join(' ').trim(),
        dateOfJoining: employee.dateOfJoining || null,
      },
      tasks,
      count: tasks.length,
      // Probation is decided by HR in the probation module — check-ins never
      // auto-confirm or auto-extend probation.
      probationNote: 'Follow-up check-ins never auto-decide probation; confirmation is a separate HR decision.',
    }, { headers: corsHeaders() });
  } catch (error) {
    console.error('[onboarding/follow-ups] GET failed:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}

export async function POST(request: NextRequest) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token).catch(() => null);
    if (!decoded) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });

    const role = String((decoded as any).role || '');
    // HR or manager only — employees cannot self-schedule check-ins.
    if (!HR_ROLES.includes(role) && role !== 'manager') {
      return NextResponse.json({ error: 'Forbidden — HR/Admin/Manager access only' }, { status: 403, headers: corsHeaders() });
    }

    const body = await request.json().catch(() => ({}));
    const employeeId = String(body.employeeId || '');
    const day = Number(body.day);
    if (!employeeId) return NextResponse.json({ error: 'employeeId required' }, { status: 400, headers: corsHeaders() });
    if (!VALID_DAYS.includes(day)) return NextResponse.json({ error: `day must be one of: ${VALID_DAYS.join(', ')}` }, { status: 400, headers: corsHeaders() });

    const employee = await loadEmployee(db, employeeId);
    if (!employee) return NextResponse.json({ error: 'Employee not found' }, { status: 404, headers: corsHeaders() });

    // Manager scope: only their own reports.
    if (!HR_ROLES.includes(role)) {
      const meRows = (await db.$queryRawUnsafe(
        `SELECT "id" FROM "Employee" WHERE "userId" = $1 LIMIT 1`,
        (decoded as any).userId,
      ).catch(() => [])) as any[];
      const meId = meRows[0]?.id ? String(meRows[0].id) : null;
      if (!meId || meId !== employee.reportingManagerId) {
        return NextResponse.json({ error: 'Forbidden — managers can only schedule check-ins for their direct reports' }, { status: 403, headers: corsHeaders() });
      }
    }

    // Owner: explicit ownerEmployeeId, else the employee's reporting manager.
    const ownerEmployeeId = String(body.ownerEmployeeId || '') || employee.reportingManagerId || null;
    if (ownerEmployeeId) {
      const ownerRows = (await db.$queryRawUnsafe(
        `SELECT 1 FROM "Employee" WHERE "id" = $1 LIMIT 1`, ownerEmployeeId,
      ).catch(() => [])) as any[];
      if (!ownerRows.length) return NextResponse.json({ error: 'ownerEmployeeId does not exist' }, { status: 400, headers: corsHeaders() });
    }

    // Due date: explicit, else joining date + N days.
    let dueDate: Date | null = null;
    if (body.dueDate) {
      const d = new Date(String(body.dueDate));
      if (isNaN(d.getTime())) return NextResponse.json({ error: 'dueDate must be a valid date' }, { status: 400, headers: corsHeaders() });
      dueDate = d;
    } else if (employee.dateOfJoining) {
      const d = new Date(employee.dateOfJoining);
      d.setDate(d.getDate() + day);
      dueDate = d;
    }

    const taskName = `Day ${day} check-in`;

    // Idempotency per (employee, task name, dueDate) — return the existing row.
    if (dueDate) {
      const dupRows = (await db.$queryRawUnsafe(
        `SELECT "id", "task", "status", "dueDate" FROM "OnboardingTask"
          WHERE "employeeId" = $1 AND "task" = $2 AND "dueDate"::date = $3::date
          LIMIT 1`,
        employeeId, taskName, dueDate,
      ).catch(() => [])) as any[];
      if (dupRows.length > 0) {
        // Idempotent re-run: same employee + task + dueDate → return the
        // existing row, created:false (nothing duplicated).
        return NextResponse.json({ message: `Follow-up already scheduled: ${taskName}`, created: false, existing: true, task: dupRows[0] }, { headers: corsHeaders() });
      }
    }

    const who = String((decoded as any).name || (decoded as any).email || 'HR');
    const id = `onbt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    await db.$executeRawUnsafe(
      `INSERT INTO "OnboardingTask"
         ("id","employeeId","task","category","status","dueDate","assignedBy","priority","ownerRole","mentorEmployeeId","createdAt","updatedAt")
       VALUES ($1,$2,$3,'follow_up','pending',$4,$5,'medium','manager',$6,NOW(),NOW())`,
      id, employeeId, taskName, dueDate, who, ownerEmployeeId,
    );

    try {
      await db.auditLog.create({ data: { userId: (decoded as any).userId as string, action: 'ONBOARDING_FOLLOWUP_SCHEDULED', module: 'onboarding', details: `${employee.employeeId} ${employee.firstName} ${employee.lastName}: '${taskName}' scheduled${dueDate ? ` for ${dueDate.toISOString().slice(0, 10)}` : ''} (by ${who})` } });
    } catch { /* audit is best-effort */ }

    const created = (await db.$queryRawUnsafe(
      `SELECT "id", "task", "category", "status", "dueDate", "ownerRole", "mentorEmployeeId" FROM "OnboardingTask" WHERE "id" = $1 LIMIT 1`,
      id,
    ).catch(() => [])) as any[];
    return NextResponse.json({ message: `Follow-up scheduled: ${taskName}`, created: true, task: created[0] || null }, { status: 201, headers: corsHeaders() });
  } catch (error) {
    console.error('[onboarding/follow-ups] POST failed:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}

export async function PATCH(request: NextRequest) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token).catch(() => null);
    if (!decoded) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });

    const body = await request.json().catch(() => ({}));
    const taskId = String(body.taskId || '');
    const action = String(body.action || '');
    if (!taskId || !action) return NextResponse.json({ error: 'taskId and action are required' }, { status: 400, headers: corsHeaders() });

    const rows = (await db.$queryRawUnsafe(
      `SELECT t.*, e."employeeId" AS "empCode", e."firstName", e."lastName", e."reportingManagerId"
         FROM "OnboardingTask" t
         LEFT JOIN "Employee" e ON e."id" = t."employeeId"
        WHERE t."id" = $1 LIMIT 1`,
      taskId,
    ).catch(() => [])) as any[];
    const task = rows[0];
    if (!task) return NextResponse.json({ error: 'Follow-up task not found' }, { status: 404, headers: corsHeaders() });

    const role = String((decoded as any).role || '');
    const isHr = HR_ROLES.includes(role);
    const userId = (decoded as any).userId as string;
    const who = String((decoded as any).name || (decoded as any).email || 'HR');

    // Relationship: HR always; manager (reporting manager of the task's employee)
    // always; the owning employee only while status ∈ ('in_progress','submitted').
    const meRows = (await db.$queryRawUnsafe(
      `SELECT "id", "reportingManagerId" FROM "Employee" WHERE "userId" = $1 LIMIT 1`,
      userId,
    ).catch(() => [])) as any[];
    const me = meRows[0] || null;
    const isManager = role === 'manager' && Boolean(me && (me.id === task.reportingManagerId || me.id === task.mentorEmployeeId));
    const isOwnerEmployee = Boolean(me && me.id === task.employeeId);
    if (!isHr && !isManager && !isOwnerEmployee) {
      return NextResponse.json({ error: 'Forbidden — HR, the reporting manager, or the owning employee only' }, { status: 403, headers: corsHeaders() });
    }
    if (!isHr && !isManager && isOwnerEmployee && !['in_progress', 'submitted'].includes(String(task.status || ''))) {
      // Server-side enforcement: owners may only advance in_progress/submitted work.
      return NextResponse.json({ error: 'You can only act on your check-in while it is in progress or submitted' }, { status: 403, headers: corsHeaders() });
    }

    const label = `${task.empCode || task.employeeId} ${[task.firstName, task.lastName].filter(Boolean).join(' ')}: '${task.task}'`;
    const audit = async (act: string, details: string) => {
      try {
        await db.auditLog.create({ data: { userId, action: act, module: 'onboarding', details } });
      } catch { /* audit is best-effort */ }
    };

    if (action === 'complete') {
      await db.$executeRawUnsafe(
        `UPDATE "OnboardingTask" SET "status" = 'completed', "completedDate" = NOW(), "updatedAt" = NOW() WHERE "id" = $1`,
        taskId,
      );
      await audit('ONBOARDING_FOLLOWUP_COMPLETED', `${label} completed by ${who}`);
      return NextResponse.json({ message: 'Follow-up completed' }, { headers: corsHeaders() });
    }

    if (action === 'reschedule') {
      // Owners (the employee) may not reschedule their own check-in.
      if (!isHr && !isManager) {
        return NextResponse.json({ error: 'Forbidden — only HR/Admin/Manager can reschedule a follow-up' }, { status: 403, headers: corsHeaders() });
      }
      const newDueDateRaw = String(body.newDueDate || '');
      const reason = String(body.reason || '').trim();
      if (!newDueDateRaw) return NextResponse.json({ error: 'newDueDate required' }, { status: 400, headers: corsHeaders() });
      if (!reason) return NextResponse.json({ error: 'A reason is required to reschedule a follow-up' }, { status: 400, headers: corsHeaders() });
      const newDue = new Date(newDueDateRaw);
      if (isNaN(newDue.getTime())) return NextResponse.json({ error: 'newDueDate must be a valid date' }, { status: 400, headers: corsHeaders() });

      // Back-fill originalDueDate once — the ORIGINAL date is never lost.
      if (!task.originalDueDate && task.dueDate) {
        await db.$executeRawUnsafe(
          `UPDATE "OnboardingTask" SET "originalDueDate" = $2, "updatedAt" = NOW() WHERE "id" = $1`,
          taskId, new Date(task.dueDate),
        ).catch(() => 0);
      }
      const history = parseJson(task.rescheduleHistory);
      history.push({
        from: task.dueDate ? new Date(task.dueDate).toISOString() : null,
        to: newDue.toISOString(),
        reason,
        by: who,
        at: new Date().toISOString(),
      });
      await db.$executeRawUnsafe(
        `UPDATE "OnboardingTask" SET "dueDate" = $2, "rescheduleHistory" = $3::jsonb, "updatedAt" = NOW() WHERE "id" = $1`,
        taskId, newDue, JSON.stringify(history),
      );
      await audit('ONBOARDING_FOLLOWUP_RESCHEDULED', `${label} rescheduled ${task.dueDate ? new Date(task.dueDate).toISOString().slice(0, 10) : 'unset'} → ${newDue.toISOString().slice(0, 10)} — reason: ${reason} (by ${who})`);
      return NextResponse.json({ message: 'Follow-up rescheduled', rescheduleHistory: history }, { headers: corsHeaders() });
    }

    if (action === 'record-feedback') {
      const feedback = String(body.feedback || '').trim();
      if (!feedback) return NextResponse.json({ error: 'feedback required' }, { status: 400, headers: corsHeaders() });
      const stamped = `[${new Date().toISOString().slice(0, 16).replace('T', ' ')} ${who}] ${feedback}`;
      const existingNotes = String(task.notes || '');
      await db.$executeRawUnsafe(
        `UPDATE "OnboardingTask" SET "notes" = $2, "updatedAt" = NOW() WHERE "id" = $1`,
        taskId, existingNotes ? `${existingNotes}\n${stamped}` : stamped,
      );
      await audit('ONBOARDING_FOLLOWUP_FEEDBACK_RECORDED', `${label} feedback recorded by ${who}`);
      return NextResponse.json({ message: 'Feedback recorded' }, { headers: corsHeaders() });
    }

    return NextResponse.json({ error: `Unknown action '${action}'. Valid: complete, reschedule, record-feedback` }, { status: 400, headers: corsHeaders() });
  } catch (error) {
    console.error('[onboarding/follow-ups] PATCH failed:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}
