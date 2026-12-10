/**
 * /api/onboarding/completion — Onboarding completion gates & authorized closure
 * (BRD 4.15).
 *
 * GET  ?employeeId= → completion review for one employee:
 *        gates: requiredTasks (all tasks complete-or-waived/skipped, blockers
 *               listed by name), agreements (all signed/acknowledged — vacuously
 *               passed when the org does not use agreements), itSetup, payroll,
 *               policy, training (per-category), joiningFinalized
 *               (preboarding joinedFinalizedAt — vacuously passed without a link)
 *        progress (percent), closure row, waivers (task/waivedReason/waivedByName/waivedAt).
 *
 * GET  ?scope=all   → completion review queue { rows: [{ employeeId, name,
 *                      closureStatus, blockers, progress, ... }] } (HR roles).
 *
 * POST { employeeId, action } (HR roles):
 *   'waive-task'   { taskId, reason } — reason min 5 chars; marks the task
 *                  'waived' with waivedReason/ById/ByName/At + audit.
 *   'close'        — recompute gates; ANY failed gate → 409 BLOCKED with the
 *                  blocker list; otherwise upsert OnboardingClosure
 *                  status='closed' (closedAt/closedById/closedByName,
 *                  progressPercent, note) + audit 'ONBOARDING_CLOSED'.
 *                  NOTE: closure is IMMUTABLE afterwards — no reopen path exists.
 *   'reopen'       — always 409: closed onboarding is immutable
 *                  (authorized correction only).
 */
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';
import { ensureOnboardingSchema } from '@/lib/onboarding-schema-guard';

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

export async function OPTIONS() {
  return NextResponse.json({}, { headers: corsHeaders() });
}

const HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin', 'hrhead'];

// Statuses that satisfy a task requirement; everything else (incl. 'blocked',
// 'submitted', 'pending', 'in_progress') is a blocker until waived or done.
const DONE_STATUSES = ['completed', 'waived', 'skipped'];
const OPEN_STATUSES = ['pending', 'in_progress', 'submitted', 'blocked'];

interface Gate {
  key: string;
  label: string;
  passed: boolean;
  source: string;
  detail: string;
}

async function loadEmployee(db: any, id: string) {
  return ((await db.$queryRawUnsafe(
    `SELECT e."id", e."employeeId", e."firstName", e."lastName", e."email", e."dateOfJoining",
            e."preboardingCandidateId", e."onboardingStatus", e."reportingManagerId",
            d."name" AS "departmentName", dg."title" AS "designationTitle"
       FROM "Employee" e
       LEFT JOIN "Department" d ON d."id" = e."departmentId"
       LEFT JOIN "Designation" dg ON dg."id" = e."designationId"
       WHERE e."id" = $1 LIMIT 1`,
    id,
  ).catch(() => [])) as any[])[0] || null;
}

/** Compute the completion gates + metrics for one employee. */
async function computeCompletion(db: any, employee: any) {
  const [taskRows, agreementRows, pbcRows, closureRows] = await Promise.all([
    db.$queryRawUnsafe(
      `SELECT "id", "task", "category", "status", "dueDate", "waivedReason", "waivedByName", "waivedAt"
         FROM "OnboardingTask" WHERE "employeeId" = $1`,
      employee.id,
    ).catch(() => []) as any[],
    db.$queryRawUnsafe(
      `SELECT "id", "name", "status" FROM "OnboardingAgreement" WHERE "employeeId" = $1`,
      employee.id,
    ).catch(() => []) as any[],
    employee.preboardingCandidateId
      ? db.$queryRawUnsafe(
          `SELECT "id", "joinedFinalizedAt" FROM "PreboardingCandidate" WHERE "id" = $1 LIMIT 1`,
          employee.preboardingCandidateId,
        ).catch(() => []) as any[]
      : Promise.resolve([] as any[]),
    db.$queryRawUnsafe(
      `SELECT "id", "status", "progressPercent", "waivers", "note", "closedAt", "closedById", "closedByName"
         FROM "OnboardingClosure" WHERE "employeeId" = $1 LIMIT 1`,
      employee.id,
    ).catch(() => []) as any[],
  ]);

  const now = Date.now();
  const open = taskRows.filter((t: any) => OPEN_STATUSES.includes(String(t.status || '')));
  const overdue = open.filter((t: any) => t.dueDate && new Date(t.dueDate).getTime() < now);
  const totalTasks = taskRows.length;
  const doneTasks = taskRows.filter((t: any) => DONE_STATUSES.includes(String(t.status || ''))).length;
  const progress = totalTasks ? Math.round((doneTasks / totalTasks) * 100) : 0;

  const gates: Gate[] = [];

  // 1. Required tasks — every task must be completed/waived/skipped.
  const blockers = open.map((t: any) => String(t.task));
  gates.push({
    key: 'requiredTasks',
    label: 'All onboarding tasks complete or waived',
    passed: blockers.length === 0,
    source: 'OnboardingTask',
    detail: blockers.length === 0
      ? `${doneTasks}/${totalTasks} tasks resolved`
      : `Open tasks (${blockers.length}): ${blockers.join(', ')}${overdue.length ? ` — ${overdue.length} overdue` : ''}`,
  });

  // 2. Agreements — all signed/acknowledged. Vacuously passed when the org
  //    does not use the agreements feature (zero rows).
  const pendingAgreements = agreementRows.filter((a: any) => !['signed', 'acknowledged'].includes(String(a.status || '')));
  gates.push({
    key: 'agreements',
    label: 'Joining documents signed / acknowledged',
    passed: pendingAgreements.length === 0,
    source: 'OnboardingAgreement',
    detail: agreementRows.length === 0
      ? 'No agreements generated (agreements feature not in use)'
      : pendingAgreements.length === 0
        ? `${agreementRows.length}/${agreementRows.length} signed or acknowledged`
        : `Awaiting: ${pendingAgreements.map((a: any) => `${a.name} (${a.status})`).join(', ')}`,
  });

  // 3-6. Per-category gates (informational — the same open tasks already block
  //      via required_tasks; kept explicit for the completion review UI).
  const categoryGate = (key: string, label: string, category: string): Gate => {
    const cat = taskRows.filter((t: any) => String(t.category || '') === category);
    const openInCat = cat.filter((t: any) => !DONE_STATUSES.includes(String(t.status || '')));
    return {
      key,
      label,
      passed: openInCat.length === 0,
      source: `OnboardingTask.category='${category}'`,
      detail: cat.length === 0 ? `No ${category} tasks` : openInCat.length === 0 ? `${cat.length}/${cat.length} resolved` : `Open: ${openInCat.map((t: any) => t.task).join(', ')}`,
    };
  };
  gates.push(categoryGate('payroll', 'Payroll setup completed', 'payroll_setup'));
  gates.push(categoryGate('itSetup', 'IT setup completed', 'it_setup'));
  gates.push(categoryGate('policy', 'Policy acknowledgements completed', 'compliance'));
  gates.push(categoryGate('training', 'Training completed', 'training'));

  // 6b. Buddy assigned (BRD §8.11 completion checklist).
  const buddyRows = (await db.$queryRawUnsafe(
    `SELECT e."buddyEmployeeId",
            (SELECT COUNT(*)::int FROM "OnboardingTask" t
              WHERE t."employeeId" = e."id" AND t."category" = 'buddy_setup') AS "buddyTasks",
            (SELECT COUNT(*)::int FROM "OnboardingTask" t
              WHERE t."employeeId" = e."id" AND t."category" = 'buddy_setup'
                AND t."status" IN ('completed','waived','skipped')) AS "buddyDone"
       FROM "Employee" e WHERE e."id" = $1 LIMIT 1`,
    employee.id,
  ).catch(() => [])) as any[];
  const buddy = buddyRows[0] || {};
  const buddyAssigned = Boolean(buddy.buddyEmployeeId) || (Number(buddy.buddyTasks || 0) > 0 && Number(buddy.buddyTasks) === Number(buddy.buddyDone || 0));
  gates.push({
    key: 'buddyAssigned',
    label: 'Buddy assigned',
    passed: buddyAssigned,
    source: 'Employee.buddyEmployeeId / buddy_setup tasks',
    detail: buddy.buddyEmployeeId ? 'Buddy assigned' : Number(buddy.buddyTasks || 0) > 0 ? 'Buddy setup task present but not resolved' : 'No buddy assigned — assign via Manager & Buddy screen',
  });

  // 6c. Initial follow-up (Day 1 check-in) — vacuously passed when the org
  //     does not schedule follow-ups.
  const followRows = (await db.$queryRawUnsafe(
    `SELECT COUNT(*)::int AS "total",
            COUNT(*) FILTER (WHERE "status" IN ('completed','waived','skipped'))::int AS "done"
       FROM "OnboardingTask" WHERE "employeeId" = $1 AND "category" IN ('follow_up','checkin')`,
    employee.id,
  ).catch(() => [])) as any[];
  const fTotal = Number(followRows[0]?.total || 0);
  const fDone = Number(followRows[0]?.done || 0);
  gates.push({
    key: 'initialFollowUp',
    label: 'Initial follow-up completed',
    passed: fTotal === 0 || fDone > 0,
    source: 'OnboardingTask.category=follow_up',
    detail: fTotal === 0 ? 'No follow-ups scheduled' : fDone > 0 ? `${fDone}/${fTotal} follow-ups resolved` : 'Follow-ups scheduled but none completed',
  });

  // 7. joiningFinalized — preboarding joining finalized. Vacuously passed for
  //    hires without a preboarding link (regular hires).
  const pbc = pbcRows[0] || null;
  gates.push({
    key: 'joiningFinalized',
    label: 'Joining finalized in preboarding',
    passed: !pbc || Boolean(pbc.joinedFinalizedAt),
    source: 'PreboardingCandidate.joinedFinalizedAt',
    detail: !pbc ? 'No preboarding link (regular hire)' : pbc.joinedFinalizedAt ? 'Joined finalized' : 'Joining not finalized — provisional hire',
  });

  const waivers = taskRows
    .filter((t: any) => String(t.status || '') === 'waived')
    .map((t: any) => ({
      taskId: t.id,
      task: t.task,
      waivedReason: t.waivedReason || null,
      waivedByName: t.waivedByName || null,
      waivedAt: t.waivedAt || null,
    }));

  return {
    employee,
    gates,
    progress,
    taskStats: { total: totalTasks, done: doneTasks, pending: open.length, overdue: overdue.length },
    waivers,
    closure: closureRows[0] || null,
    agreementRows,
  };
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

    // ── Completion review queue (all employees) ──
    if (searchParams.get('scope') === 'all' || !searchParams.get('employeeId')) {
      const rows = (await db.$queryRawUnsafe(
        `SELECT e."id", e."employeeId", e."firstName", e."lastName", e."email",
                e."onboardingStatus", e."dateOfJoining", d."name" AS "departmentName",
                oc."status" AS "closureStatus", oc."progressPercent" AS "closureProgress",
                oc."closedAt",
                (SELECT COUNT(*)::int FROM "OnboardingTask" t
                  WHERE t."employeeId" = e."id"
                    AND t."status" NOT IN ('completed','waived','skipped')) AS "blockersCount",
                (SELECT COUNT(*)::int FROM "OnboardingTask" t
                  WHERE t."employeeId" = e."id"
                    AND t."status" IN ('completed','waived','skipped')) AS "tasksDone",
                (SELECT COUNT(*)::int FROM "OnboardingTask" t
                  WHERE t."employeeId" = e."id") AS "tasksTotal"
           FROM "Employee" e
           LEFT JOIN "Department" d ON d."id" = e."departmentId"
           LEFT JOIN "OnboardingClosure" oc ON oc."employeeId" = e."id"
          WHERE e."status" = 'active'
            AND (oc."id" IS NOT NULL
                 OR e."onboardingStatus" IN ('in_progress','completed')
                 OR e."preboardingCandidateId" IS NOT NULL)
          ORDER BY COALESCE(oc."status", 'open') ASC, "blockersCount" DESC
          LIMIT 300`,
      ).catch(() => [])) as any[];

      const queue = rows.map((r) => {
        const tasksTotal = Number(r.tasksTotal || 0);
        const tasksDone = Number(r.tasksDone || 0);
        const blockersCount = Number(r.blockersCount || 0);
        return {
          id: r.id,
          employeeId: r.employeeId,
          name: [r.firstName, r.lastName].filter(Boolean).join(' ').trim(),
          email: r.email,
          department: r.departmentName || null,
          dateOfJoining: r.dateOfJoining || null,
          onboardingStatus: r.onboardingStatus || 'not_started',
          closureStatus: r.closureStatus ? String(r.closureStatus) : 'open',
          progressPercent: r.closureProgress !== null && r.closureProgress !== undefined ? Number(r.closureProgress) : null,
          // Spec-shaped fields: blockers (count) + progress (task completion %).
          blockers: blockersCount,
          progress: tasksTotal ? Math.round((tasksDone / tasksTotal) * 100) : 0,
          tasksTotal,
          tasksDone,
          closedAt: r.closedAt || null,
        };
      });

      return NextResponse.json({
        scope: 'all',
        rows: queue,
        queue,
        count: queue.length,
        readyToClose: queue.filter((q) => q.closureStatus !== 'closed' && q.blockers === 0).length,
      }, { headers: corsHeaders() });
    }

    // ── Single-employee completion review ──
    const employeeId = String(searchParams.get('employeeId'));
    const employee = await loadEmployee(db, employeeId);
    if (!employee) return NextResponse.json({ error: 'Employee not found' }, { status: 404, headers: corsHeaders() });

    const result = await computeCompletion(db, employee);
    const closure = result.closure;
    return NextResponse.json({
      employee: {
        id: employee.id,
        employeeId: employee.employeeId,
        name: [employee.firstName, employee.lastName].filter(Boolean).join(' ').trim(),
        email: employee.email,
        department: employee.departmentName || null,
        designation: employee.designationTitle || null,
        dateOfJoining: employee.dateOfJoining || null,
      },
      gates: result.gates,
      allGatesPassed: result.gates.every((g) => g.passed),
      progress: result.progress,
      taskStats: result.taskStats,
      waivers: result.waivers,
      closure: closure ? {
        id: closure.id,
        status: closure.status,
        progressPercent: closure.progressPercent,
        note: closure.note || null,
        closedAt: closure.closedAt || null,
        closedByName: closure.closedByName || null,
        // Immutable once closed — no reopen route exists (see POST below).
        readOnly: String(closure.status) === 'closed',
      } : null,
    }, { headers: corsHeaders() });
  } catch (error) {
    console.error('[onboarding/completion] GET failed:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}

export async function POST(request: NextRequest) {
  const db = await getDb(request);
  try {
    await ensureOnboardingSchema(db);
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token).catch(() => null);
    if (!decoded) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });
    if (!HR_ROLES.includes(String((decoded as any).role || ''))) {
      return NextResponse.json({ error: 'Forbidden — HR/Admin access only' }, { status: 403, headers: corsHeaders() });
    }

    const body = await request.json().catch(() => ({}));
    const action = String(body.action || '');
    const who = String((decoded as any).name || (decoded as any).email || 'HR');
    const userId = (decoded as any).userId as string;

    // ── reopen: a closed onboarding is immutable — always refused. ──
    // (authorized correction only — the audit trail carries the correction)
    if (action === 'reopen' || action === 'reopen-note') {
      return NextResponse.json({
        error: 'Closed onboarding is immutable (authorized correction only)',
        code: 'CLOSURE_IMMUTABLE',
      }, { status: 409, headers: corsHeaders() });
    }

    const employeeId = String(body.employeeId || '');
    if (!employeeId) return NextResponse.json({ error: 'employeeId required' }, { status: 400, headers: corsHeaders() });
    const employee = await loadEmployee(db, employeeId);
    if (!employee) return NextResponse.json({ error: 'Employee not found' }, { status: 404, headers: corsHeaders() });

    if (action === 'waive-task') {
      const taskId = String(body.taskId || '');
      const reason = String(body.reason || '').trim();
      if (!taskId) return NextResponse.json({ error: 'taskId required' }, { status: 400, headers: corsHeaders() });
      if (reason.length < 5) return NextResponse.json({ error: 'A meaningful waiver reason (min 5 chars) is required' }, { status: 400, headers: corsHeaders() });

      const taskRows = (await db.$queryRawUnsafe(
        `SELECT "id", "task", "status" FROM "OnboardingTask" WHERE "id" = $1 AND "employeeId" = $2 LIMIT 1`,
        taskId, employeeId,
      ).catch(() => [])) as any[];
      if (!taskRows.length) return NextResponse.json({ error: 'Task not found for this employee' }, { status: 404, headers: corsHeaders() });

      // Waiver fields recorded with the deciding actor (PB-39 / OB-40).
      // NOTE: raw SQL on purpose — the waiver columns are runtime columns
      // (schema-sync) that are NOT in the Prisma schema, so the delegate
      // would reject them with "Unknown argument".
      await db.$executeRawUnsafe(
        `UPDATE "OnboardingTask"
            SET "status" = 'waived', "waivedReason" = $2, "waivedById" = $3,
                "waivedByName" = $4, "waivedAt" = NOW(), "updatedAt" = NOW()
          WHERE "id" = $1`,
        taskId, reason, userId, who,
      );
      try {
        await db.auditLog.create({ data: { userId, action: 'ONBOARDING_TASK_WAIVED', module: 'onboarding', details: `${employee.employeeId} ${employee.firstName} ${employee.lastName}: task '${taskRows[0].task}' waived — reason: ${reason} (by ${who})` } });
      } catch { /* audit is best-effort */ }
      return NextResponse.json({ message: `Task waived: ${taskRows[0].task}` }, { headers: corsHeaders() });
    }

    if (action === 'submit-review') {
      // BRD §8.11 final actions — "Submit for Completion Review": HR Executive
      // submits; HR Admin authorizes closure. Closure status → review_requested.
      const result = await computeCompletion(db, employee);
      const closure = result.closure;
      if (closure && String(closure.status) === 'closed') {
        return NextResponse.json({ error: 'Onboarding is already closed', code: 'ALREADY_CLOSED' }, { status: 409, headers: corsHeaders() });
      }
      const note = String(body.note || '').trim() || 'Submitted for completion review';
      if (closure) {
        await db.$executeRawUnsafe(
          `UPDATE "OnboardingClosure" SET "status" = 'review_requested', "note" = $2, "updatedAt" = NOW() WHERE "id" = $1`,
          closure.id, note,
        );
      } else {
        await db.$executeRawUnsafe(
          `INSERT INTO "OnboardingClosure"
             ("id","tenantId","employeeId","status","progressPercent","note","createdById","createdAt","updatedAt")
           VALUES ($1,$2,$3,'review_requested',$4,$5,$6,NOW(),NOW())`,
          `onbc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          String((decoded as any).tenantId || '') || null,
          employeeId, result.progress, note, userId,
        );
      }
      try {
        await db.auditLog.create({ data: { userId, action: 'ONBOARDING_COMPLETION_SUBMITTED', module: 'onboarding', details: `${employee.employeeId}: completion review submitted at ${result.progress}% (by ${who})` } });
      } catch { /* best-effort */ }
      return NextResponse.json({ message: 'Completion review submitted — HR Admin approval required to close.', progress: result.progress }, { headers: corsHeaders() });
    }

    if (action === 'return-correction') {
      // BRD §8.11 — "Return for Correction": review_requested → open.
      const result = await computeCompletion(db, employee);
      const closure = result.closure;
      if (!closure) return NextResponse.json({ error: 'No closure record for this employee' }, { status: 404, headers: corsHeaders() });
      if (String(closure.status) === 'closed') {
        return NextResponse.json({ error: 'Closed onboarding is immutable', code: 'CLOSURE_IMMUTABLE' }, { status: 409, headers: corsHeaders() });
      }
      const note = String(body.note || '').trim();
      if (note.length < 5) return NextResponse.json({ error: 'A meaningful correction note (min 5 chars) is required' }, { status: 400, headers: corsHeaders() });
      await db.$executeRawUnsafe(
        `UPDATE "OnboardingClosure" SET "status" = 'open', "note" = $2, "updatedAt" = NOW() WHERE "id" = $1`,
        closure.id, note,
      );
      try {
        await db.auditLog.create({ data: { userId, action: 'ONBOARDING_COMPLETION_RETURNED', module: 'onboarding', details: `${employee.employeeId}: completion returned for correction — ${note} (by ${who})` } });
      } catch { /* best-effort */ }
      return NextResponse.json({ message: 'Returned for correction. Resolve the items and resubmit.' }, { headers: corsHeaders() });
    }

    if (action === 'close') {
      const result = await computeCompletion(db, employee);
      const closure = result.closure;

      // A closed closure is read-only forever.
      if (closure && String(closure.status) === 'closed') {
        return NextResponse.json({ error: 'Onboarding is already closed — closure records are immutable', code: 'ALREADY_CLOSED' }, { status: 409, headers: corsHeaders() });
      }

      // Recompute ALL gates — ANY failed gate blocks closure.
      const blockers = result.gates
        .filter((g) => !g.passed)
        .map((g) => ({ key: g.key, label: g.label, detail: g.detail }));
      if (blockers.length > 0) {
        return NextResponse.json({
          error: `Onboarding cannot be closed — ${blockers.length} gate(s) failed. Waive or complete the items first.`,
          code: 'BLOCKED',
          blockers,
          progress: result.progress,
        }, { status: 409, headers: corsHeaders() });
      }

      const note = String(body.note || '').trim() || null;
      if (closure) {
        await db.$executeRawUnsafe(
          `UPDATE "OnboardingClosure"
              SET "status" = 'closed', "progressPercent" = $2, "note" = COALESCE($3, "note"),
                  "closedAt" = NOW(), "closedById" = $4, "closedByName" = $5, "updatedAt" = NOW()
            WHERE "id" = $1`,
          closure.id, result.progress, note, userId, who,
        );
      } else {
        await db.$executeRawUnsafe(
          `INSERT INTO "OnboardingClosure"
             ("id","tenantId","employeeId","status","progressPercent","waivers","note","closedAt","closedById","closedByName","createdById","createdAt","updatedAt")
           VALUES ($1,$2,$3,'closed',$4,$5::jsonb,$6,NOW(),$7,$8,$9,NOW(),NOW())`,
          `onbc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          String((decoded as any).tenantId || '') || null,
          employeeId, result.progress,
          JSON.stringify(result.waivers), note, userId, who, userId,
        );
      }

      try {
        await db.auditLog.create({ data: { userId, action: 'ONBOARDING_CLOSED', module: 'onboarding', details: `${employee.employeeId} ${employee.firstName} ${employee.lastName}: onboarding closed at ${result.progress}%${note ? ` — note: ${note}` : ''} (by ${who}). Closure is read-only afterwards.` } });
      } catch { /* audit is best-effort */ }

      return NextResponse.json({
        message: 'Onboarding closed. The closure record is read-only — it cannot be reopened.',
        progressPercent: result.progress,
        waivers: result.waivers.length,
      }, { headers: corsHeaders() });
    }

    return NextResponse.json({ error: `Unknown action '${action}'. Valid: waive-task, submit-review, return-correction, close, reopen` }, { status: 400, headers: corsHeaders() });
  } catch (error) {
    console.error('[onboarding/completion] POST failed:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}
