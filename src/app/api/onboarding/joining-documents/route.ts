/**
 * /api/onboarding/joining-documents — Joining documents & agreements (BRD 4.6).
 *
 * LEGAL NOTE (enforced in code + copy): a checkbox/typed name in the portal is
 * an ACKNOWLEDGEMENT, not a legally binding signature. The e-sign lifecycle
 * records exactly who did what and when, and documents are exchanged through
 * the product — SECRETS (passwords, API keys, credentials) are NEVER emailed
 * or embedded in agreement payloads.
 *
 * GET    ?employeeId= → { agreements (asc), employee summary,
 *                         preboardingDocuments (metadata only — no files) }
 *
 * PATCH  { agreementId, action, ... }:
 *   'send'         (HR)        → pending → 'sent', sentAt; audit + Notification to the
 *                                employee's login user ('Document awaiting signature')
 *   'mark-viewed'  (HR|owner)  → sent → 'viewed', viewedAt
 *   'sign'         (HR|owner) { signedByName } → sent|viewed → 'signed', signedAt
 *                                — signedByName min 3 chars
 *   'acknowledge'  (HR|owner)  → signed → 'acknowledged', acknowledgedAt
 *   'reject'       (HR)        { reason } → 'rejected', notes = reason
 *   State violations answer 409 with a clear message.
 *   All state changes audited as ONBOARDING_AGREEMENT_<ACTION>.
 *
 *   A checkbox is not a legal signature; never email secrets — the lifecycle
 *   below only records WHO acknowledged WHAT and WHEN, and notifications point
 *   at the portal without ever embedding document payloads or credentials.
 *
 * POST   { employeeId, name, category?, dueDate? } (HR only) → additional agreement row.
 *
 * Access: HR roles always; `manager` own reports; `employee` self.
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

async function loadEmployee(db: any, id: string) {
  return ((await db.$queryRawUnsafe(
    `SELECT e."id", e."employeeId", e."firstName", e."lastName", e."email", e."personalEmail",
            e."dateOfJoining", e."employeeStatus", e."userId", e."preboardingCandidateId",
            d."name" AS "departmentName", dg."title" AS "designationTitle",
            e."reportingManagerId"
       FROM "Employee" e
       LEFT JOIN "Department" d ON d."id" = e."departmentId"
       LEFT JOIN "Designation" dg ON dg."id" = e."designationId"
       WHERE e."id" = $1 LIMIT 1`,
    id,
  ).catch(() => [])) as any[])[0] || null;
}

function auditError(action: string, e: unknown) {
  console.error(`[onboarding/joining-documents] audit ${action} failed:`, e instanceof Error ? e.message : e);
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

    const role = String((decoded as any).role || '');
    if (!HR_ROLES.includes(role)) {
      const meRows = (await db.$queryRawUnsafe(
        `SELECT "id", "reportingManagerId" FROM "Employee" WHERE "userId" = $1 LIMIT 1`,
        (decoded as any).userId,
      ).catch(() => [])) as any[];
      const me = meRows[0];
      const isSelf = Boolean(me && me.id === employeeId);
      const isOwnReport = role === 'manager' && Boolean(me && me.id === employee.reportingManagerId);
      if (!isSelf && !isOwnReport) {
        return NextResponse.json({ error: 'Forbidden — you can only view your own joining documents' }, { status: 403, headers: corsHeaders() });
      }
    }

    const [agreements, docs] = await Promise.all([
      db.$queryRawUnsafe(
        `SELECT "id", "name", "category", "version", "source", "status", "dueDate", "generatedAt",
                "sentAt", "viewedAt", "signedAt", "signedByName", "acknowledgedAt", "notes", "fileUrl"
           FROM "OnboardingAgreement" WHERE "employeeId" = $1
           ORDER BY "createdAt" ASC`,
        employeeId,
      ).catch(() => []) as Promise<any[]>,
      employee.preboardingCandidateId
        ? db.$queryRawUnsafe(
            // Metadata only — fileData / file bytes are NEVER returned here.
            `SELECT "id", "documentType", "documentLabel", "status", "required", "fileName",
                    "version", "uploadedAt", "updatedAt", "reviewedAt", "rejectionReason"
               FROM "OnboardingDocument" WHERE "preboardingCandidateId" = $1
               ORDER BY "createdAt" ASC`,
            employee.preboardingCandidateId,
          ).catch(() => []) as Promise<any[]>
        : Promise.resolve([] as any[]),
    ]);

    return NextResponse.json({
      employee: {
        id: employee.id,
        employeeId: employee.employeeId,
        name: [employee.firstName, employee.lastName].filter(Boolean).join(' ').trim(),
        email: employee.email,
        personalEmail: employee.personalEmail,
        department: employee.departmentName || null,
        designation: employee.designationTitle || null,
        dateOfJoining: employee.dateOfJoining || null,
        employeeStatus: employee.employeeStatus || null,
        preboardingCandidateId: employee.preboardingCandidateId || null,
      },
      agreements,
      preboardingDocuments: docs,
    }, { headers: corsHeaders() });
  } catch (error) {
    console.error('[onboarding/joining-documents] GET failed:', error);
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
    if (!HR_ROLES.includes(String((decoded as any).role || ''))) {
      return NextResponse.json({ error: 'Forbidden — HR/Admin access only' }, { status: 403, headers: corsHeaders() });
    }

    const body = await request.json().catch(() => ({}));
    const employeeId = String(body.employeeId || '');
    const name = String(body.name || '').trim();
    if (!employeeId || !name) return NextResponse.json({ error: 'employeeId and name are required' }, { status: 400, headers: corsHeaders() });

    const employee = await loadEmployee(db, employeeId);
    if (!employee) return NextResponse.json({ error: 'Employee not found' }, { status: 404, headers: corsHeaders() });

    const category = String(body.category || 'joining_document');
    const dueDate = body.dueDate ? new Date(String(body.dueDate)) : null;
    if (body.dueDate && (!dueDate || isNaN(dueDate.getTime()))) {
      return NextResponse.json({ error: 'dueDate must be a valid date' }, { status: 400, headers: corsHeaders() });
    }
    const who = String((decoded as any).name || (decoded as any).email || 'HR');
    const userId = (decoded as any).userId as string;

    const id = `onba-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    await db.$executeRawUnsafe(
      `INSERT INTO "OnboardingAgreement"
         ("id","tenantId","employeeId","preboardingCandidateId","name","category","version","source","status","dueDate","generatedAt","createdById","createdAt","updatedAt")
       VALUES ($1,$2,$3,$4,$5,$6,'v1.0','manual','pending',$7,NOW(),$8,NOW(),NOW())`,
      id, String((decoded as any).tenantId || '') || null, employeeId, employee.preboardingCandidateId || null,
      name, category, dueDate, userId,
    );

    try {
      await db.auditLog.create({ data: { userId, action: 'ONBOARDING_AGREEMENT_CREATED', module: 'onboarding', details: `${employee.employeeId} ${employee.firstName} ${employee.lastName}: agreement '${name}' created (by ${who})` } });
    } catch (e) { auditError('CREATED', e); }

    const rows = (await db.$queryRawUnsafe(`SELECT * FROM "OnboardingAgreement" WHERE "id" = $1 LIMIT 1`, id).catch(() => [])) as any[];
    return NextResponse.json({ message: `Agreement '${name}' created`, agreement: rows[0] || null }, { status: 201, headers: corsHeaders() });
  } catch (error) {
    console.error('[onboarding/joining-documents] POST failed:', error);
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
    const agreementId = String(body.agreementId || '');
    const action = String(body.action || '');
    if (!agreementId || !action) return NextResponse.json({ error: 'agreementId and action are required' }, { status: 400, headers: corsHeaders() });

    const rows = (await db.$queryRawUnsafe(
      `SELECT a.*, e."employeeId" AS "empCode", e."firstName", e."lastName", e."userId" AS "empUserId", e."reportingManagerId"
         FROM "OnboardingAgreement" a
         LEFT JOIN "Employee" e ON e."id" = a."employeeId"
        WHERE a."id" = $1 LIMIT 1`,
      agreementId,
    ).catch(() => [])) as any[];
    const agreement = rows[0];
    if (!agreement) return NextResponse.json({ error: 'Agreement not found' }, { status: 404, headers: corsHeaders() });

    const role = String((decoded as any).role || '');
    const isHr = HR_ROLES.includes(role);
    const userId = (decoded as any).userId as string;
    const who = String((decoded as any).name || (decoded as any).email || 'HR');

    // Owner = the employee themself (their User row ↔ Employee row). HR always
    // may act; the owner may view/sign/acknowledge their own agreement; managers
    // have no signing rights (spec: HR or owner only).
    if (!isHr) {
      const meRows = (await db.$queryRawUnsafe(
        `SELECT "id" FROM "Employee" WHERE "userId" = $1 LIMIT 1`,
        userId,
      ).catch(() => [])) as any[];
      const me = meRows[0];
      const isOwner = Boolean(me && me.id === agreement.employeeId);
      if (!isOwner) {
        return NextResponse.json({ error: 'Forbidden — only HR or the owning employee can act on this agreement' }, { status: 403, headers: corsHeaders() });
      }
    }

    const label = `${agreement.empCode || agreement.employeeId} ${[agreement.firstName, agreement.lastName].filter(Boolean).join(' ')}: '${agreement.name}'`;

    if (action === 'send') {
      if (!isHr) return NextResponse.json({ error: 'Forbidden — only HR/Admin can send agreements for signature' }, { status: 403, headers: corsHeaders() });
      // State machine: pending → sent. Anything else is a 409.
      if (String(agreement.status) !== 'pending') {
        return NextResponse.json({ error: `Agreement cannot be sent from status '${agreement.status}' — only pending agreements can be sent`, currentStatus: agreement.status }, { status: 409, headers: corsHeaders() });
      }
      await db.$executeRawUnsafe(
        `UPDATE "OnboardingAgreement" SET "status" = 'sent', "sentAt" = NOW(), "updatedAt" = NOW() WHERE "id" = $1`,
        agreementId,
      );
      // In-app notification to the employee's login user (if one exists).
      // NEVER email secrets — the notification only points at the portal.
      const employeeName = [agreement.firstName, agreement.lastName].filter(Boolean).join(' ').trim() || agreement.empCode || 'New hire';
      if (agreement.empUserId) {
        try {
          await db.notification.create({
            data: {
              tenantId: String((decoded as any).tenantId || ''),
              userId: agreement.empUserId,
              title: 'Document awaiting signature',
              message: `${employeeName} — please review and sign`,
              type: 'info',
              category: 'onboarding',
              isRead: false,
              isEmailSent: false,
            },
          }).catch(() => null);
        } catch { /* notification is best-effort */ }
      }
      try {
        await db.auditLog.create({ data: { userId, action: 'ONBOARDING_AGREEMENT_SENT', module: 'onboarding', details: `${label} sent for signature by ${who}` } });
      } catch (e) { auditError('SENT', e); }
      return NextResponse.json({ message: 'Agreement sent for signature' }, { headers: corsHeaders() });
    }

    if (action === 'mark-viewed') {
      // State machine: sent → viewed (HR or the owning employee).
      if (String(agreement.status) !== 'sent') {
        return NextResponse.json({ error: `Agreement cannot be marked viewed from status '${agreement.status}' — it must be sent first`, currentStatus: agreement.status }, { status: 409, headers: corsHeaders() });
      }
      await db.$executeRawUnsafe(
        `UPDATE "OnboardingAgreement" SET "status" = 'viewed', "viewedAt" = NOW(), "updatedAt" = NOW() WHERE "id" = $1`,
        agreementId,
      );
      try {
        await db.auditLog.create({ data: { userId, action: 'ONBOARDING_AGREEMENT_VIEWED', module: 'onboarding', details: `${label} marked viewed by ${who}` } });
      } catch (e) { auditError('VIEWED', e); }
      return NextResponse.json({ message: 'Agreement marked as viewed' }, { headers: corsHeaders() });
    }

    if (action === 'sign') {
      const signedByName = String(body.signedByName || '').trim();
      if (signedByName.length < 3) return NextResponse.json({ error: 'signedByName must be at least 3 characters' }, { status: 400, headers: corsHeaders() });
      if (!['sent', 'viewed'].includes(String(agreement.status))) {
        return NextResponse.json({ error: 'Agreement must be sent (and not yet signed) before it can be signed', currentStatus: agreement.status }, { status: 409, headers: corsHeaders() });
      }
      // NOTE: this records an electronic acknowledgement of receipt.
      // A checkbox is not a legal signature; never email secrets. Wet-ink /
      // e-sign vendor execution remains the company's legal process where
      // legally required.
      await db.$executeRawUnsafe(
        `UPDATE "OnboardingAgreement" SET "status" = 'signed', "signedAt" = NOW(), "signedByName" = $2, "updatedAt" = NOW() WHERE "id" = $1`,
        agreementId, signedByName,
      );
      try {
        await db.auditLog.create({ data: { userId, action: 'ONBOARDING_AGREEMENT_SIGNED', module: 'onboarding', details: `${label} signed by ${signedByName} (recorded by ${who})` } });
      } catch (e) { auditError('SIGNED', e); }
      return NextResponse.json({ message: 'Agreement signed' }, { headers: corsHeaders() });
    }

    if (action === 'acknowledge') {
      if (String(agreement.status) !== 'signed') {
        return NextResponse.json({ error: 'Agreement must be signed before it can be acknowledged', currentStatus: agreement.status }, { status: 409, headers: corsHeaders() });
      }
      await db.$executeRawUnsafe(
        `UPDATE "OnboardingAgreement" SET "status" = 'acknowledged', "acknowledgedAt" = NOW(), "updatedAt" = NOW() WHERE "id" = $1`,
        agreementId,
      );
      try {
        await db.auditLog.create({ data: { userId, action: 'ONBOARDING_AGREEMENT_ACKNOWLEDGED', module: 'onboarding', details: `${label} acknowledged by ${who}` } });
      } catch (e) { auditError('ACKNOWLEDGED', e); }
      return NextResponse.json({ message: 'Agreement acknowledged' }, { headers: corsHeaders() });
    }

    if (action === 'reject') {
      if (!isHr) return NextResponse.json({ error: 'Forbidden — only HR/Admin can reject an agreement' }, { status: 403, headers: corsHeaders() });
      const reason = String(body.reason || '').trim();
      if (!reason) return NextResponse.json({ error: 'A rejection reason is required' }, { status: 400, headers: corsHeaders() });
      await db.$executeRawUnsafe(
        `UPDATE "OnboardingAgreement" SET "status" = 'rejected', "notes" = $2, "updatedAt" = NOW() WHERE "id" = $1`,
        agreementId, reason,
      );
      try {
        await db.auditLog.create({ data: { userId, action: 'ONBOARDING_AGREEMENT_REJECTED', module: 'onboarding', details: `${label} rejected by ${who} — reason: ${reason}` } });
      } catch (e) { auditError('REJECTED', e); }
      return NextResponse.json({ message: 'Agreement rejected' }, { headers: corsHeaders() });
    }

    return NextResponse.json({ error: `Unknown action '${action}'. Valid: send, mark-viewed, sign, acknowledge, reject` }, { status: 400, headers: corsHeaders() });
  } catch (error) {
    console.error('[onboarding/joining-documents] PATCH failed:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}
