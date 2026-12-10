/**
 * /api/onboarding/employees/[id] — Onboarding profile 360 (BRD 4.x).
 *
 * GET    — full onboarding profile: employee + org names, preboarding link,
 *          tasks grouped by category (with per-category progress), agreements,
 *          joining documents (metadata ONLY — never file bytes), BGV case,
 *          closure record and the onboarding audit timeline + computed metrics.
 *
 * PATCH  — HR/Admin actions ({ action, ... }):
 *   'assign-buddy'         { buddyEmployeeId }
 *   'assign-manager'       { reportingManagerId }
 *   'update-joining-date'  { dateOfJoining, reason }  — reason REQUIRED (audit keeps prior date)
 *   'generate-agreements'  — creates Employment Agreement / NDA / Code of Conduct
 *                            rows (status pending, generatedAt now) — idempotent
 *                            per employee+name
 *   'open-closure'         — creates the OnboardingClosure row if missing
 *
 * Access: HR roles (full); `manager` limited to own reports; `employee` only self.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, PATCH, OPTIONS',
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

function parseJson(raw: unknown): any {
  if (!raw) return null;
  if (typeof raw === 'string') { try { return JSON.parse(raw); } catch { return null; } }
  return raw;
}

/** Default agreement set generated for a new hire (BRD 4.6). */
const DEFAULT_AGREEMENTS = [
  { name: 'Employment Agreement', category: 'joining_document' },
  { name: 'Non-Disclosure Agreement', category: 'joining_document' },
  { name: 'Code of Conduct', category: 'joining_document' },
];

/**
 * Tenant id for OnboardingAgreement/OnboardingClosure rows. The tables carry a
 * nullable tenantId column; the Employee table has NO tenantId column (tenant
 * isolation comes from getDb() routing), so we take the JWT tenant when
 * available and leave NULL otherwise (the row lives inside the tenant DB
 * either way).
 */
function tenantIdOrNull(decoded: any): string | null {
  return String((decoded as any).tenantId || '') || null;
}

async function loadEmployee(db: any, id: string) {
  return ((await db.$queryRawUnsafe(
    `SELECT e.*, d."name" AS "departmentName", dg."title" AS "designationTitle",
            br."name" AS "branchName", c."name" AS "companyName",
            (SELECT (m."firstName" || ' ' || m."lastName") FROM "Employee" m WHERE m."id" = e."reportingManagerId") AS "managerName",
            (SELECT (b."firstName" || ' ' || b."lastName") FROM "Employee" b WHERE b."id" = e."buddyEmployeeId") AS "buddyName"
       FROM "Employee" e
       LEFT JOIN "Department" d ON d."id" = e."departmentId"
       LEFT JOIN "Designation" dg ON dg."id" = e."designationId"
       LEFT JOIN "Branch" br ON br."id" = e."branchId"
       LEFT JOIN "Company" c ON c."id" = e."companyId"
       WHERE e."id" = $1 LIMIT 1`,
    id,
  ).catch(() => [])) as any[])[0] || null;
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token).catch(() => null);
    if (!decoded) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });

    const { id } = await params;
    const role = String((decoded as any).role || '');
    const employee = await loadEmployee(db, id);
    if (!employee) return NextResponse.json({ error: 'Employee not found' }, { status: 404, headers: corsHeaders() });

    // Access: HR full; manager → own reports only; employee → self only.
    if (!HR_ROLES.includes(role)) {
      const meRows = (await db.$queryRawUnsafe(
        `SELECT "id", "reportingManagerId" FROM "Employee" WHERE "userId" = $1 LIMIT 1`,
        (decoded as any).userId,
      ).catch(() => [])) as any[];
      const me = meRows[0];
      const isSelf = Boolean(me && me.id === id);
      const isOwnReport = role === 'manager' && Boolean(me && me.id === employee.reportingManagerId);
      if (!isSelf && !isOwnReport) {
        return NextResponse.json({ error: 'Forbidden — you can only view your own onboarding profile' }, { status: 403, headers: corsHeaders() });
      }
    }

    const auditEmail = String(employee.personalEmail || employee.email || '~~~never-matches~~~');

    const [pbcRows, taskRows, agreementRows, docRows, bgvRows, closureRows, auditRows] = await Promise.all([
      employee.preboardingCandidateId
        ? db.$queryRawUnsafe(
            `SELECT "id", "candidateName", "candidateEmail", "candidatePhone", "jobTitle",
                    "preboardingId", "preboardingStage", "backgroundCheckStatus", "onboardingStatus",
                    "employeeId", "joinedFinalizedAt", "portalDetails", "readyToJoinAt", "actualJoiningDate", "joiningDate"
               FROM "PreboardingCandidate" WHERE "id" = $1 LIMIT 1`,
            employee.preboardingCandidateId,
          ).catch(() => []) as Promise<any[]>
        : Promise.resolve([] as any[]),
      db.$queryRawUnsafe(
        `SELECT "id", "task", "category", "status", "dueDate", "completedDate", "notes", "priority",
                "ownerRole", "assignedBy", "templateId", "evidenceNote", "submittedAt", "rescheduleHistory"
           FROM "OnboardingTask" WHERE "employeeId" = $1 ORDER BY "dueDate" ASC NULLS LAST, "createdAt" ASC`,
        id,
      ).catch(() => []) as Promise<any[]>,
      db.$queryRawUnsafe(
        `SELECT "id", "name", "category", "version", "source", "status", "dueDate", "generatedAt",
                "sentAt", "viewedAt", "signedAt", "signedByName", "acknowledgedAt", "notes", "fileUrl"
           FROM "OnboardingAgreement" WHERE "employeeId" = $1 ORDER BY "createdAt" ASC`,
        id,
      ).catch(() => []) as Promise<any[]>,
      employee.preboardingCandidateId
        ? db.$queryRawUnsafe(
            // Metadata only — fileData/file bytes are NEVER returned here.
            `SELECT "id", "documentType", "documentLabel", "status", "required", "fileName", "version",
                    "uploadedAt", "updatedAt", "reviewedAt", "reviewNotes", "rejectionReason"
               FROM "OnboardingDocument" WHERE "preboardingCandidateId" = $1 ORDER BY "createdAt" ASC`,
            employee.preboardingCandidateId,
          ).catch(() => []) as Promise<any[]>
        : Promise.resolve([] as any[]),
      employee.preboardingCandidateId
        ? db.$queryRawUnsafe(
            `SELECT "id", "caseNumber", "status", "checks", "dueDate", "createdAt", "updatedAt"
               FROM "BgvRequest" WHERE "preboardingCandidateId" = $1
               ORDER BY "createdAt" DESC LIMIT 1`,
            employee.preboardingCandidateId,
          ).catch(() => []) as Promise<any[]>
        : Promise.resolve([] as any[]),
      db.$queryRawUnsafe(
        `SELECT "id", "status", "progressPercent", "waivers", "note", "closedAt", "closedById", "closedByName", "createdAt", "updatedAt"
           FROM "OnboardingClosure" WHERE "employeeId" = $1 LIMIT 1`,
        id,
      ).catch(() => []) as Promise<any[]>,
      db.$queryRawUnsafe(
        `SELECT "id", "action", "module", "details", "createdAt"
           FROM "AuditLog"
          WHERE "module" ILIKE '%onboarding%' AND ("details" ILIKE $1 OR "details" ILIKE $2)
          ORDER BY "createdAt" DESC LIMIT 50`,
        `%${employee.employeeId || id}%`,
        `%${auditEmail}%`,
      ).catch(() => []) as Promise<any[]>,
    ]);

    const pbc = pbcRows[0] || null;

    // ── Tasks grouped by category + computed metrics ──
    const DONE = ['completed', 'waived'];
    const OPEN = ['pending', 'in_progress', 'submitted', 'blocked'];
    const now = Date.now();
    const byCategory: Record<string, any> = {};
    let pendingCount = 0;
    let overdueCount = 0;
    for (const t of taskRows) {
      const cat = String(t.category || 'general');
      if (!byCategory[cat]) byCategory[cat] = { category: cat, total: 0, completed: 0, waived: 0, overdue: 0, tasks: [] };
      const c = byCategory[cat];
      c.total += 1;
      if (t.status === 'completed') c.completed += 1;
      if (t.status === 'waived') c.waived += 1;
      if (OPEN.includes(String(t.status || ''))) pendingCount += 1;
      const due = t.dueDate ? new Date(t.dueDate).getTime() : null;
      const isOverdue = due !== null && due < now && !DONE.includes(String(t.status)) && String(t.status) !== 'skipped';
      if (isOverdue) { c.overdue += 1; overdueCount += 1; }
      c.tasks.push({
        id: t.id,
        task: t.task,
        status: t.status,
        dueDate: t.dueDate || null,
        completedDate: t.completedDate || null,
        priority: t.priority || null,
        ownerRole: t.ownerRole || null,
        notes: t.notes || null,
        evidenceNote: t.evidenceNote || null,
        rescheduleHistory: parseJson(t.rescheduleHistory) || [],
      });
    }
    const categories = Object.values(byCategory).map((c: any) => ({
      category: c.category,
      total: c.total,
      completed: c.completed,
      waived: c.waived,
      overdue: c.overdue,
      progressPct: c.total ? Math.round(((c.completed + c.waived) / c.total) * 100) : 0,
      tasks: c.tasks,
    }));
    const totalTasks = taskRows.length;
    const doneTasks = taskRows.filter((t: any) => DONE.includes(String(t.status || ''))).length;
    const completionPct = totalTasks ? Math.round((doneTasks / totalTasks) * 100) : 0;

    // Derived onboarding status (same rule as the list route).
    const closure = closureRows[0] || null;
    let onboardingStatus: string;
    if (closure && String(closure.status) === 'closed') onboardingStatus = 'completed';
    else if (pbc && pbc.employeeId && !pbc.joinedFinalizedAt) onboardingStatus = 'provisional';
    else onboardingStatus = String(employee.onboardingStatus || 'not_started') || 'not_started';

    return NextResponse.json({
      employee: {
        id: employee.id,
        employeeId: employee.employeeId,
        name: [employee.firstName, employee.lastName].filter(Boolean).join(' ').trim(),
        email: employee.email,
        personalEmail: employee.personalEmail,
        phone: employee.phone,
        avatar: employee.avatar || null,
        department: employee.departmentName || null,
        designation: employee.designationTitle || null,
        branch: employee.branchName || null,
        company: employee.companyName || null,
        manager: employee.managerName || null,
        reportingManagerId: employee.reportingManagerId || null,
        buddy: employee.buddyName || null,
        buddyEmployeeId: employee.buddyEmployeeId || null,
        dateOfJoining: employee.dateOfJoining || null,
        employeeStatus: employee.employeeStatus || null,
        employeeType: employee.employeeType || null,
        workMode: employee.workMode || null,
        status: employee.status || null,
        onboardingStatus,
      },
      preboarding: pbc ? {
        preboardingId: pbc.id,
        preboardingCode: pbc.preboardingId || null,
        candidateName: pbc.candidateName,
        candidateEmail: pbc.candidateEmail,
        stage: pbc.preboardingStage || null,
        backgroundCheckStatus: pbc.backgroundCheckStatus || null,
        onboardingStatus: pbc.onboardingStatus || null,
        joinedFinalizedAt: pbc.joinedFinalizedAt || null,
        readyToJoinAt: pbc.readyToJoinAt || null,
        joiningDate: pbc.actualJoiningDate || pbc.joiningDate || null,
        portalDetails: parseJson(pbc.portalDetails) || {},
      } : null,
      accessTier: pbc
        ? (pbc.joinedFinalizedAt ? 'full' : isBgvCleared(pbc.backgroundCheckStatus) ? 'pending_joining' : 'onboarding_only')
        : 'full',
      tasks: {
        total: totalTasks,
        completed: doneTasks,
        pending: pendingCount,
        overdue: overdueCount,
        completionPct,
        categories,
      },
      agreements: agreementRows,
      documents: docRows, // metadata only — no fileData columns
      bgv: bgvRows[0] ? {
        id: bgvRows[0].id,
        caseNumber: bgvRows[0].caseNumber || null,
        status: bgvRows[0].status || null,
        checks: parseJson(bgvRows[0].checks) || [],
        dueDate: bgvRows[0].dueDate || null,
        updatedAt: bgvRows[0].updatedAt || null,
      } : null,
      closure: closure ? {
        id: closure.id,
        status: closure.status,
        progressPercent: closure.progressPercent,
        note: closure.note || null,
        closedAt: closure.closedAt || null,
        closedByName: closure.closedByName || null,
        // closure is immutable once closed — no reopen route exists.
        readOnly: String(closure.status) === 'closed',
      } : null,
      auditTimeline: auditRows,
    }, { headers: corsHeaders() });
  } catch (error) {
    console.error('[onboarding/employees/[id]] GET failed:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token).catch(() => null);
    if (!decoded) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });
    if (!HR_ROLES.includes(String((decoded as any).role || ''))) {
      return NextResponse.json({ error: 'Forbidden — HR/Admin access only' }, { status: 403, headers: corsHeaders() });
    }

    const { id } = await params;
    const employee = await loadEmployee(db, id);
    if (!employee) return NextResponse.json({ error: 'Employee not found' }, { status: 404, headers: corsHeaders() });

    const body = await request.json().catch(() => ({}));
    const action = String(body.action || '');
    const who = String((decoded as any).name || (decoded as any).email || 'HR');
    const userId = (decoded as any).userId as string;
    const audit = async (act: string, details: string) => {
      try {
        await db.auditLog.create({ data: { userId, action: act, module: 'onboarding', details } });
      } catch { /* audit is best-effort */ }
    };
    const nameOf = async (employeePkId: string) => {
      const rows = (await db.$queryRawUnsafe(
        `SELECT ("firstName" || ' ' || "lastName") AS name FROM "Employee" WHERE "id" = $1 LIMIT 1`,
        employeePkId,
      ).catch(() => [])) as any[];
      return rows[0]?.name || null;
    };

    if (action === 'assign-buddy') {
      const buddyEmployeeId = String(body.buddyEmployeeId || '');
      if (!buddyEmployeeId) return NextResponse.json({ error: 'buddyEmployeeId required' }, { status: 400, headers: corsHeaders() });
      if (buddyEmployeeId === id) return NextResponse.json({ error: 'An employee cannot be their own buddy' }, { status: 400, headers: corsHeaders() });
      const buddyName = await nameOf(buddyEmployeeId);
      if (!buddyName) return NextResponse.json({ error: 'Buddy employee not found' }, { status: 404, headers: corsHeaders() });
      await db.$executeRawUnsafe(
        `UPDATE "Employee" SET "buddyEmployeeId" = $1, "updatedAt" = NOW() WHERE "id" = $2`,
        buddyEmployeeId, id,
      );
      // Keep open Day-1 buddy tasks in sync with the new assignment.
      await db.$executeRawUnsafe(
        `UPDATE "OnboardingTask" SET "buddyEmployeeId" = $1, "updatedAt" = NOW()
          WHERE "employeeId" = $2 AND "category" = 'buddy_setup' AND "status" NOT IN ('completed','waived','skipped')`,
        buddyEmployeeId, id,
      ).catch(() => 0);
      await audit('ONBOARDING_BUDDY_ASSIGNED', `${employee.employeeId} ${employee.firstName} ${employee.lastName}: buddy set to ${buddyName} by ${who}`);
      return NextResponse.json({ message: `Buddy assigned: ${buddyName}` }, { headers: corsHeaders() });
    }

    if (action === 'assign-manager') {
      const reportingManagerId = String(body.reportingManagerId || '');
      if (!reportingManagerId) return NextResponse.json({ error: 'reportingManagerId required' }, { status: 400, headers: corsHeaders() });
      if (reportingManagerId === id) return NextResponse.json({ error: 'An employee cannot report to themselves' }, { status: 400, headers: corsHeaders() });
      const managerName = await nameOf(reportingManagerId);
      if (!managerName) return NextResponse.json({ error: 'Manager employee not found' }, { status: 404, headers: corsHeaders() });
      await db.$executeRawUnsafe(
        `UPDATE "Employee" SET "reportingManagerId" = $1, "updatedAt" = NOW() WHERE "id" = $2`,
        reportingManagerId, id,
      );
      await audit('ONBOARDING_MANAGER_ASSIGNED', `${employee.employeeId} ${employee.firstName} ${employee.lastName}: reporting manager set to ${managerName} by ${who}`);
      return NextResponse.json({ message: `Reporting manager assigned: ${managerName}` }, { headers: corsHeaders() });
    }

    if (action === 'update-joining-date') {
      const dateOfJoining = String(body.dateOfJoining || '');
      const reason = String(body.reason || '').trim();
      if (!dateOfJoining) return NextResponse.json({ error: 'dateOfJoining required' }, { status: 400, headers: corsHeaders() });
      if (!reason) return NextResponse.json({ error: 'A reason is required to change the joining date' }, { status: 400, headers: corsHeaders() });
      const d = new Date(dateOfJoining);
      if (isNaN(d.getTime())) return NextResponse.json({ error: 'dateOfJoining must be a valid date' }, { status: 400, headers: corsHeaders() });
      // The prior date is preserved verbatim in the audit trail (never overwritten).
      const prior = employee.dateOfJoining ? new Date(employee.dateOfJoining).toISOString().slice(0, 10) : null;
      await db.$executeRawUnsafe(
        `UPDATE "Employee" SET "dateOfJoining" = $1, "updatedAt" = NOW() WHERE "id" = $2`,
        d, id,
      );
      await audit('ONBOARDING_JOINING_DATE_CHANGED', `${employee.employeeId} ${employee.firstName} ${employee.lastName}: joining date ${prior || 'unset'} → ${d.toISOString().slice(0, 10)} — reason: ${reason} (by ${who})`);
      return NextResponse.json({ message: `Joining date updated to ${d.toISOString().slice(0, 10)}`, priorDate: prior }, { headers: corsHeaders() });
    }

    if (action === 'generate-agreements') {
      const existing = (await db.$queryRawUnsafe(
        `SELECT "name" FROM "OnboardingAgreement" WHERE "employeeId" = $1`,
        id,
      ).catch(() => [])) as any[];
      const existingNames = new Set(existing.map((r: any) => String(r.name)));
      const created: string[] = [];
      for (const def of DEFAULT_AGREEMENTS) {
        // Idempotent: skip when an agreement with the same name already exists.
        if (existingNames.has(def.name)) continue;
        await db.$executeRawUnsafe(
          `INSERT INTO "OnboardingAgreement"
             ("id","tenantId","employeeId","preboardingCandidateId","name","category","version","source","status","generatedAt","createdById","createdAt","updatedAt")
           VALUES ($1,$2,$3,$4,$5,$6,'v1.0','generated','pending',NOW(),$7,NOW(),NOW())`,
          `onba-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          tenantIdOrNull(decoded), id, employee.preboardingCandidateId || null,
          def.name, def.category, userId,
        );
        created.push(def.name);
      }
      await audit('ONBOARDING_AGREEMENTS_GENERATED', `${employee.employeeId} ${employee.firstName} ${employee.lastName}: ${created.length ? `generated ${created.join(', ')}` : 'all standard agreements already exist'} (by ${who})`);
      return NextResponse.json({ message: created.length ? `Generated: ${created.join(', ')}` : 'Standard agreements already generated', created }, { headers: corsHeaders() });
    }

    if (action === 'open-closure') {
      const existing = (await db.$queryRawUnsafe(
        `SELECT "id", "status" FROM "OnboardingClosure" WHERE "employeeId" = $1 LIMIT 1`,
        id,
      ).catch(() => [])) as any[];
      if (existing.length > 0) {
        return NextResponse.json({ message: 'Closure record already exists', closureId: existing[0].id, status: existing[0].status }, { headers: corsHeaders() });
      }
      // Seed the closure with the CURRENT task completion percent.
      const pctRows = (await db.$queryRawUnsafe(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE "status" IN ('completed','waived','skipped'))::int AS done
           FROM "OnboardingTask" WHERE "employeeId" = $1`,
        id,
      ).catch(() => [])) as any[];
      const total = Number(pctRows[0]?.total || 0);
      const done = Number(pctRows[0]?.done || 0);
      const progressPercent = total ? Math.round((done / total) * 100) : 0;
      const closureId = `onbc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      await db.$executeRawUnsafe(
        `INSERT INTO "OnboardingClosure" ("id","tenantId","employeeId","status","progressPercent","createdById","createdAt","updatedAt")
         VALUES ($1,$2,$3,'open',$4,$5,NOW(),NOW())`,
        closureId, tenantIdOrNull(decoded), id, progressPercent, userId,
      );
      await audit('ONBOARDING_CLOSURE_OPENED', `${employee.employeeId} ${employee.firstName} ${employee.lastName}: onboarding closure opened at ${progressPercent}% (by ${who})`);
      return NextResponse.json({ message: 'Onboarding closure opened', closureId, progressPercent }, { headers: corsHeaders() });
    }

    if (action === 'set-onboarding-status') {
      // BRD §8.2 statuses — On Hold / Cancelled / resume (In Progress).
      const status = String(body.status || '').trim();
      if (!['on_hold', 'cancelled', 'in_progress', 'not_started'].includes(status)) {
        return NextResponse.json({ error: 'status must be one of on_hold | cancelled | in_progress | not_started' }, { status: 400, headers: corsHeaders() });
      }
      const reason = String(body.reason || '').trim();
      await db.$executeRawUnsafe(
        `UPDATE "Employee" SET "onboardingStatus" = $2, "updatedAt" = NOW() WHERE "id" = $1`,
        id, status,
      );
      await audit('ONBOARDING_STATUS_SET', `${employee.employeeId} ${employee.firstName} ${employee.lastName}: onboarding status set to ${status}${reason ? ` — ${reason}` : ''} (by ${who})`);
      return NextResponse.json({ message: `Onboarding status set to ${status}` }, { headers: corsHeaders() });
    }

    return NextResponse.json({ error: `Unknown action '${action}'. Valid: assign-buddy, assign-manager, update-joining-date, generate-agreements, open-closure, set-onboarding-status` }, { status: 400, headers: corsHeaders() });
  } catch (error) {
    console.error('[onboarding/employees/[id]] PATCH failed:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}
