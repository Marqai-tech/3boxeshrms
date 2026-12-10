/**
 * /api/onboarding/policy-assignments — Policy Acknowledgement wiring (BRD §8.9).
 *
 * GET ?employeeId=          → Policy catalog + employee's compliance tasks +
 *                             PolicyAcknowledgment records.
 * GET ?scope=all (HR)       → cross-employee pending-ack monitoring list.
 * POST { employeeId, policyId } (HR) → assign policy: creates compliance task
 *                             "Acknowledge <title> policy <version>".
 * PATCH { taskId, action: 'acknowledge' | 'reject' | 'clarify', comments? }
 *                             → employee (own) or HR records the decision;
 *                               creates/updates PolicyAcknowledgment record.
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

export async function GET(request: NextRequest) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token).catch(() => null);
    if (!decoded) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });

    await ensureOnboardingSchema(db);
    const { searchParams } = new URL(request.url);
    const employeeId = searchParams.get('employeeId');
    const scope = searchParams.get('scope');
    const role = String((decoded as any).role || '');

    let policies: any[] = [];
    try {
      policies = await db.policy.findMany({ where: { status: { in: ['active', 'published', 'ACTIVE'] } }, orderBy: { title: 'asc' }, take: 100 });
    } catch {
      policies = await db.policy.findMany({ orderBy: { title: 'asc' }, take: 100 }).catch(() => []);
    }

    if (scope === 'all') {
      // HR monitoring across employees.
      if (!HR_ROLES.includes(role)) {
        return NextResponse.json({ error: 'Forbidden — HR/Admin access only' }, { status: 403, headers: corsHeaders() });
      }
      const rows = (await db.$queryRawUnsafe(
        `SELECT t."id", t."task", t."status", t."dueDate", t."kra", t."completedDate",
                e."id" AS "employeeId", e."firstName", e."lastName", e."employeeId" AS "employeeCode",
                (SELECT pa."action" FROM "PolicyAcknowledgment" pa
                  WHERE pa."employeeId" = e."id" AND pa."policyId" = t."kra" LIMIT 1) AS "ackAction",
                (SELECT pa."acknowledgedAt" FROM "PolicyAcknowledgment" pa
                  WHERE pa."employeeId" = e."id" AND pa."policyId" = t."kra" LIMIT 1) AS "acknowledgedAt"
           FROM "OnboardingTask" t
           LEFT JOIN "Employee" e ON e."id" = t."employeeId"
          WHERE t."category" = 'compliance'
          ORDER BY CASE WHEN t."status" IN ('completed','waived','skipped') THEN 1 ELSE 0 END, t."dueDate" ASC
          LIMIT 200`,
      ).catch(() => [])) as any[];
      const assignments = (rows as any[]).map((r) => ({
        id: String(r.id),
        task: r.task,
        status: r.status,
        dueDate: r.dueDate,
        policyId: r.kra ? String(r.kra) : null,
        employeeId: r.employeeId ? String(r.employeeId) : null,
        employeeName: [r.firstName, r.lastName].filter(Boolean).join(' ').trim(),
        employeeCode: r.employeeCode,
        acknowledged: Boolean(r.ackAction === 'accepted' || r.acknowledgedAt),
        acknowledgedAt: r.acknowledgedAt || null,
        overdue: r.status !== 'completed' && r.status !== 'waived' && r.dueDate && new Date(r.dueDate) < new Date(),
      }));
      const summary = {
        total: assignments.length,
        acknowledged: assignments.filter((a) => a.acknowledged || a.status === 'completed').length,
        pending: assignments.filter((a) => !a.acknowledged && a.status !== 'completed' && a.status !== 'waived').length,
        overdue: assignments.filter((a) => a.overdue).length,
      };
      return NextResponse.json({ policies, assignments, summary }, { headers: corsHeaders() });
    }

    if (employeeId) {
      if (!HR_ROLES.includes(role) && role !== 'manager') {
        const own = await db.employee.findFirst({ where: { userId: (decoded as any).userId }, select: { id: true } });
        if (!own || own.id !== employeeId) return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers: corsHeaders() });
      }
      const [tasks, acks] = await Promise.all([
        db.onboardingTask.findMany({ where: { employeeId, category: 'compliance' }, orderBy: { dueDate: 'asc' } }),
        db.policyAcknowledgment.findMany({ where: { employeeId }, orderBy: { acknowledgedAt: 'desc' } }),
      ]);
      const summary = {
        assigned: tasks.length,
        acknowledged: acks.filter((a: any) => a.action === 'accepted').length,
        pending: tasks.filter((t: any) => !['completed', 'waived', 'skipped'].includes(String(t.status))).length,
      };
      return NextResponse.json({ policies, tasks, acknowledgments: acks, summary }, { headers: corsHeaders() });
    }

    return NextResponse.json({ policies }, { headers: corsHeaders() });
  } catch (error) {
    console.error('[onboarding/policy-assignments] GET failed:', error);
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
    if (!HR_ROLES.includes(String((decoded as any).role || ''))) {
      return NextResponse.json({ error: 'Only HR/Admin roles can assign policies' }, { status: 403, headers: corsHeaders() });
    }

    await ensureOnboardingSchema(db);
    const body = await request.json();
    const { employeeId, policyId, dueDate } = body;
    if (!employeeId || !policyId) {
      return NextResponse.json({ error: 'employeeId and policyId are required' }, { status: 400, headers: corsHeaders() });
    }

    const policy = await db.policy.findUnique({ where: { id: String(policyId) } });
    if (!policy) return NextResponse.json({ error: 'Policy not found' }, { status: 404, headers: corsHeaders() });

    const emp = await db.employee.findUnique({
      where: { id: String(employeeId) },
      select: { id: true, firstName: true, lastName: true, userId: true },
    });
    if (!emp) return NextResponse.json({ error: 'Employee not found' }, { status: 404, headers: corsHeaders() });

    const version = policy.version || 'v1.0';
    const taskText = `Acknowledge ${policy.title} policy ${version}`;

    // Duplicate prevention.
    const dup = await db.onboardingTask.findFirst({
      where: { employeeId: String(employeeId), task: taskText, status: { notIn: ['completed', 'waived', 'skipped'] } },
      select: { id: true },
    });
    if (dup) {
      return NextResponse.json({ ok: true, alreadyAssigned: true }, { headers: corsHeaders() });
    }

    const task = await db.onboardingTask.create({
      data: {
        employeeId: String(employeeId),
        task: taskText,
        category: 'compliance',
        status: 'pending',
        dueDate: dueDate ? new Date(dueDate) : new Date(Date.now() + 7 * 86400000),
        priority: 'medium',
        assignedBy: String((decoded as any).name || 'HR'),
        ownerRole: 'employee',
        kra: policy.id, // link the task to the policy id for ack lookup
        trainingModule: version,
        notes: `Read the policy in Policies & Handbook and acknowledge. Effective from ${policy.effectiveDate ? new Date(policy.effectiveDate).toISOString().substring(0, 10) : 'now'}.`,
      },
    });

    if (emp.userId) {
      await createNotification({
        tenantId: (decoded as any).tenantId || 'default-tenant',
        userId: emp.userId,
        title: 'Policy acknowledgement required',
        message: `Please read and acknowledge "${policy.title}" (${version}).`,
        type: 'warning',
        category: 'workflow',
        link: '/onboarding/my',
      }).catch(() => null);
    }

    await db.auditLog.create({
      data: {
        userId: (decoded as any).userId,
        action: 'ASSIGN_POLICY_ACK',
        module: 'onboarding',
        details: `Assigned policy "${policy.title}" (${version}) for acknowledgement`,
      },
    }).catch(() => null);

    return NextResponse.json({ ok: true, task }, { status: 201, headers: corsHeaders() });
  } catch (error) {
    console.error('[onboarding/policy-assignments] POST failed:', error);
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
    const { taskId, action } = body;
    if (!taskId || !action) {
      return NextResponse.json({ error: 'taskId and action are required' }, { status: 400, headers: corsHeaders() });
    }

    const task = await db.onboardingTask.findUnique({ where: { id: String(taskId) } });
    if (!task) return NextResponse.json({ error: 'Task not found' }, { status: 404, headers: corsHeaders() });

    const role = String((decoded as any).role || '');
    const isHr = HR_ROLES.includes(role);
    if (!isHr) {
      const own = await db.employee.findFirst({ where: { userId: (decoded as any).userId }, select: { id: true } });
      if (!own || own.id !== task.employeeId) {
        return NextResponse.json({ error: 'Forbidden — only the assigned employee or HR can act' }, { status: 403, headers: corsHeaders() });
      }
    }

    const emp = await db.employee.findUnique({
      where: { id: task.employeeId },
      select: { id: true, userId: true, firstName: true, lastName: true },
    });

    /** Resolve the linked Policy for a compliance task. Tasks created from
     *  template packages have task.kra = policyId; package-flat/legacy tasks
     *  only carry the title in the text ("Acknowledge X policy v1.0") — match
     *  against the Policy table so the acknowledgement is still recorded. */
    async function resolvePolicyId(): Promise<string | null> {
      if (task.kra) return String(task.kra);
      try {
        const text = String(task.task || '');
        const versionMatch = text.match(/v?(\d+\.\d+)/i);
        const version = versionMatch ? versionMatch[1] : null;
        let title = text.replace(/^acknowledge\s+/i, '').replace(/\s+policy.*$/i, '').trim();
        if (!title) return null;
        const policies = await db.policy.findMany({ where: { title: { contains: title } }, take: 5 });
        if (!policies.length) {
          // Fuzzy retry: try each significant word.
          const words = title.split(/\s+/).filter((w) => w.length > 3);
          for (const w of words) {
            const hits = await db.policy.findMany({ where: { title: { contains: w } }, take: 1 });
            if (hits.length) { policies.push(hits[0]); break; }
          }
        }
        if (!policies.length) return null;
        const byVersion = version ? policies.find((p) => String(p.version || '').replace(/^v/i, '') === version) : null;
        return String((byVersion || policies[0]).id);
      } catch {
        return null;
      }
    }

    if (action === 'acknowledge') {
      // Record PolicyAcknowledgment (idempotent per policy+employee+version).
      const policyId = await resolvePolicyId();
      if (policyId) {
        // Prefer the canonical policy version from the DB; fall back to the
        // version stamped on the task text.
        let version = task.trainingModule || 'v1.0';
        try {
          const polRow = await db.policy.findUnique({ where: { id: policyId }, select: { version: true } });
          if (polRow?.version) version = String(polRow.version).startsWith('v') ? String(polRow.version) : `v${polRow.version}`;
        } catch { /* keep task version */ }
        const method = isHr ? 'admin_marked' : 'self_service';
        try {
          await db.policyAcknowledgment.upsert({
            where: { policyId_employeeId_policyVersion: { policyId: String(policyId), employeeId: task.employeeId, policyVersion: version } },
            update: { action: 'accepted', method, acknowledgedAt: new Date(), acknowledgedById: String((decoded as any).userId || ''), comments: body.comments || null },
            create: { policyId: String(policyId), employeeId: task.employeeId, policyVersion: version, action: 'accepted', method, acknowledgedById: String((decoded as any).userId || ''), comments: body.comments || null },
          });
        } catch (e) {
          console.error('[policy-assignments] ack upsert failed (non-fatal):', e);
        }
      }
      await db.onboardingTask.update({
        where: { id: task.id },
        data: {
          status: 'completed',
          completedDate: new Date(),
          evidenceNote: body.comments ? `Acknowledged: ${body.comments}` : 'Policy read and acknowledged',
          submittedAt: new Date(),
        },
      });

      // Notify HR fan-out.
      try {
        const hrUsers = await db.user.findMany({ where: { role: { in: HR_ROLES } }, select: { id: true } });
        for (const u of hrUsers as any[]) {
          await createNotification({
            tenantId: (decoded as any).tenantId || 'default-tenant',
            userId: u.id,
            title: 'Policy acknowledged',
            message: `${[emp?.firstName, emp?.lastName].filter(Boolean).join(' ') || 'Employee'} acknowledged "${task.task}".`,
            type: 'success',
            category: 'workflow',
            link: '/onboarding/policies',
          }).catch(() => null);
        }
      } catch { /* non-fatal */ }

      return NextResponse.json({ ok: true }, { headers: corsHeaders() });
    }

    if (action === 'reject') {
      if (!body.comments) {
        return NextResponse.json({ error: 'Rejection/clarification requires remarks' }, { status: 400, headers: corsHeaders() });
      }
      const policyId = await resolvePolicyId();
      if (policyId) {
        const version = task.trainingModule || 'v1.0';
        const method = isHr ? 'admin_marked' : 'self_service';
        try {
          await db.policyAcknowledgment.upsert({
            where: { policyId_employeeId_policyVersion: { policyId: String(policyId), employeeId: task.employeeId, policyVersion: version } },
            update: { action: 'rejected', method, acknowledgedAt: new Date(), comments: body.comments },
            create: { policyId: String(policyId), employeeId: task.employeeId, policyVersion: version, action: 'rejected', method, comments: body.comments },
          });
        } catch { /* non-fatal */ }
      }
      await db.onboardingTask.update({
        where: { id: task.id },
        data: { status: 'blocked', notes: `Clarification requested: ${body.comments}` },
      });
      return NextResponse.json({ ok: true }, { headers: corsHeaders() });
    }

    if (action === 'clarify') {
      if (!body.comments) {
        return NextResponse.json({ error: 'Clarification requires a question' }, { status: 400, headers: corsHeaders() });
      }
      await db.onboardingTask.update({
        where: { id: task.id },
        data: { status: 'in_progress', notes: `${task.notes || ''}\nQuestion: ${body.comments}`.trim() },
      });
      return NextResponse.json({ ok: true }, { headers: corsHeaders() });
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400, headers: corsHeaders() });
  } catch (error) {
    console.error('[onboarding/policy-assignments] PATCH failed:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}
