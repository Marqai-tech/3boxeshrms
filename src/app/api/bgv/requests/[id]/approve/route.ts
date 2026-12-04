import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { getAuthInfo } from '@/lib/companyScope';

const CORS = { 'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type, Authorization' };
export async function OPTIONS() { return NextResponse.json({}, { headers: CORS }); }

/** POST /api/bgv/requests/[id]/approve — HR approves BGV → triggers employee activation */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const db = await getDb(req);
  try {
    const auth = await getAuthInfo(req);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: CORS });
    const actorId: string = auth.userId;
    const isAdmin = ['super_admin','tenant_admin','ceo','admin','hr_admin','company_hr_admin','hrhead'].includes(auth.role);
    if (!isAdmin) return NextResponse.json({ error: 'Forbidden — HR/Admin only' }, { status: 403, headers: CORS });

    const { id: requestId } = await params;
    const body = await req.json().catch(() => ({}));
    const reason = String(body?.reason || '').slice(0, 1000);
    const reqRows = await db.$queryRawUnsafe(`SELECT * FROM "BgvRequest" WHERE "id"=$1 LIMIT 1`, requestId).catch(() => []) as any[];
    if (reqRows.length === 0) return NextResponse.json({ error: 'Request not found' }, { status: 404, headers: CORS });
    const bgvReq = reqRows[0];
    if (bgvReq.status === 'approved_by_hr') return NextResponse.json({ error: 'Already approved' }, { status: 409, headers: CORS });
    if (['rejected_by_hr', 'cancelled'].includes(bgvReq.status)) {
      return NextResponse.json({ error: `Case is ${bgvReq.status} — it cannot be approved.` }, { status: 409, headers: CORS });
    }

    // Update the LATEST submitted report version + request status.
    await db.$executeRawUnsafe(`UPDATE "BgvReport" SET "hrDecision"='approved',"hrDecisionById"=$1,"hrDecisionAt"=NOW(),"hrDecisionReason"=$2 WHERE "bgvRequestId"=$3 AND "version" = (SELECT MAX("version") FROM "BgvReport" WHERE "bgvRequestId"=$3)`, auth.userId, reason || null, requestId).catch(() => 0);
    await db.$executeRawUnsafe(`UPDATE "BgvRequest" SET "status"='approved_by_hr',"updatedAt"=NOW() WHERE "id"=$1`, requestId);

    // Notify vendor admin(s) + investigator of the final approval.
    try {
      const { notifyBgvEvent } = await import('@/lib/bgv');
      const recipients = await db.$queryRawUnsafe(
        `SELECT "email","id" FROM "VendorUser" WHERE "vendorCompanyId"=$1 AND "status"='active' AND ("role"='vendor_admin' OR "id"=$2) LIMIT 5`,
        bgvReq.vendorCompanyId, bgvReq.assignedVendorUserId || '__none__',
      ).catch(() => []) as any[];
      for (const r of recipients) {
        await notifyBgvEvent({
          db, event: 'approved', recipient: r.email, bgvRequestId: requestId,
          vendorCompanyId: bgvReq.vendorCompanyId, vendorUserId: r.id,
          subject: `BGV decision: approved — case ${bgvReq.caseNumber || requestId}`,
          html: `<p>HR approved BGV case <b>${bgvReq.caseNumber || requestId}</b> (${bgvReq.candidateName || bgvReq.candidateEmail}).</p><p>The vendor report v-latest was accepted; the case is closed. Candidate onboarding is handled by HR.</p>`,
        });
      }
    } catch { /* notification must never fail the API */ }

    // If there's a linked PreboardingCandidate, sync its BGV outcome.
    //
    // 2026-12 rework: approving a vendor BGV case now ONLY changes the
    // verification outcome. It NEVER creates/updates employee records, issues
    // employee IDs, resets passwords or sends activation emails — the ONE
    // path that turns a candidate into a hired employee with login details is
    // Onboarding Review → "Create Employee (Hired)"
    // (POST /api/onboarding/convert-to-employee).
    //
    //   • Employee already linked (created while BGV was in process) →
    //     backgroundCheckStatus='cleared' unlocks FULL employee access (the
    //     view-only Leave & Attendance restriction lifts automatically).
    //   • No employee yet → candidate parked at onboardingStatus='bgv_cleared';
    //     HR creates the employee (auto Employee ID + login + invitation to the
    //     candidate's email) from Onboarding Review.
    if (bgvReq.preboardingCandidateId) {
      const pbRows = await db.$queryRawUnsafe(`SELECT * FROM "PreboardingCandidate" WHERE "id"=$1 LIMIT 1`, bgvReq.preboardingCandidateId).catch(() => []) as any[];
      if (pbRows.length > 0) {
        const pb = pbRows[0];

        // Always sync the candidate-level BGV outcome first (fixes the stale
        // 'in_progress' that re-showed the Initiate BGV form after approval).
        if (pb.backgroundCheckStatus !== 'cleared') {
          await db.$executeRawUnsafe(`UPDATE "PreboardingCandidate" SET "backgroundCheckStatus"='cleared',"updatedAt"=NOW() WHERE "id"=$1`, pb.id).catch(() => 0);
        }

        const personalEmail = String(pb.candidateEmail || '').toLowerCase();
        const companyEmailLower = String(pb.companyEmail || '').toLowerCase();
        const existingEmpRows = await db.$queryRawUnsafe(
          `SELECT id, "employeeId", "userId" FROM "Employee"
            WHERE "id" = $1
               OR "preboardingCandidateId" = $4
               OR ($2 <> '' AND "email" = $2)
               OR ($3 <> '' AND "email" = $3)
            LIMIT 1`,
          pb.employeeId || '__none__', companyEmailLower, personalEmail, bgvReq.preboardingCandidateId,
        ).catch(() => []) as any[];

        if (existingEmpRows.length > 0) {
          // Employee exists (created via Create Employee while BGV was in
          // process) → approval unlocks full employee access. No password
          // reset, no new employee ID, no activation email.
          const emp = existingEmpRows[0];
          if (emp.userId && auth.tenantId) {
            try {
              await db.notification.create({ data: { userId: emp.userId, tenantId: auth.tenantId, title: 'BGV approved — full access enabled', message: 'Your background verification is approved. You now have full employee access to the HRMS portal.', type: 'success', category: 'onboarding', isRead: false, isEmailSent: false } }).catch(() => null);
            } catch {}
          }
          await db.auditLog.create({ data: { userId: actorId, action: 'BGV_APPROVED_FULL_ACCESS_ENABLED', module: 'bgv', details: `Approved BGV request ${requestId} — employee ${emp.employeeId} (${pb.candidateName}) now has full employee access` } }).catch(() => null);
          return NextResponse.json({
            message: `BGV approved — ${emp.employeeId} now has full employee access (Leave & Attendance are no longer view-only).`,
            employeeCode: emp.employeeId, status: 'approved_by_hr', nextStep: 'none',
          }, { headers: CORS });
        }

        // No employee yet → park at bgv_cleared; HR creates it explicitly.
        await db.$executeRawUnsafe(`UPDATE "PreboardingCandidate" SET "onboardingStatus"='bgv_cleared',"backgroundCheckStatus"='cleared',"updatedAt"=NOW() WHERE "id"=$1`, pb.id).catch(() => 0);
        await db.auditLog.create({ data: { userId: actorId, action: 'BGV_APPROVED', module: 'bgv', details: `Approved BGV request ${requestId} — ${pb.candidateName} cleared, awaiting employee creation` } }).catch(() => null);
        return NextResponse.json({
          message: `BGV approved for ${pb.candidateName}. Next step: Onboarding Review → Create Employee — the Employee ID is issued automatically and the login invitation goes to the candidate's email.`,
          status: 'approved_by_hr', nextStep: 'create_employee',
        }, { headers: CORS });
      }
    }

    await db.auditLog.create({ data: { userId: actorId, action: 'BGV_APPROVED', module: 'bgv', details: `Approved BGV request ${requestId}` } }).catch(() => null);
    return NextResponse.json({ message: 'BGV approved.', status: 'approved_by_hr' }, { headers: CORS });
  } catch (error) {
    console.error('BGV approve error:', error);
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Internal server error' }, { status: 500, headers: CORS });
  }
}
