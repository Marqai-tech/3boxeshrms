import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { getAuthInfo } from '@/lib/companyScope';
import { findJoiningBlockers } from '@/lib/onboarding-documents';

const CORS = { 'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'PATCH, POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type, Authorization' };
export async function OPTIONS() { return NextResponse.json({}, { headers: CORS }); }

export async function PATCH(req: NextRequest) {
  const db = await getDb(req);
  try {
    const auth = await getAuthInfo(req);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: CORS });
    const isAdmin = ['super_admin','tenant_admin','ceo','admin','hr_admin','company_hr_admin'].includes(auth.role);
    if (!isAdmin) return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers: CORS });

    const body = await req.json();
    const { preboardingCandidateId, bgvStatus, notes } = body || {};
    if (!preboardingCandidateId) return NextResponse.json({ error: 'preboardingCandidateId required' }, { status: 400, headers: CORS });
    if (!['pending','in_progress','approved','failed'].includes(bgvStatus))
      return NextResponse.json({ error: 'bgvStatus must be: pending, in_progress, approved, or failed' }, { status: 400, headers: CORS });

    const pbRows = await db.$queryRawUnsafe(`SELECT * FROM "PreboardingCandidate" WHERE "id" = $1 LIMIT 1`, preboardingCandidateId).catch(() => []) as any[];
    if (pbRows.length === 0) return NextResponse.json({ error: 'Not found' }, { status: 404, headers: CORS });
    const pb = pbRows[0];

    const dbStatus = bgvStatus === 'approved' ? 'cleared' : bgvStatus === 'in_progress' ? 'in_progress' : bgvStatus === 'failed' ? 'failed' : 'pending';
    await db.$executeRawUnsafe(`UPDATE "PreboardingCandidate" SET "backgroundCheckStatus"=$1,"bgvNotes"=$2,"updatedAt"=NOW() WHERE "id"=$3`, dbStatus, notes||null, preboardingCandidateId).catch(() => 0);

    // Keep the recruitment pipeline aligned with the onboarding gate.
    if (pb.jobApplicationId && bgvStatus === 'in_progress') {
      await db.$executeRawUnsafe(`UPDATE "JobApplication" SET "status"='bgv_in_progress', "updatedAt"=NOW() WHERE "id"=$1`, pb.jobApplicationId).catch(() => 0);
    }

    if (bgvStatus === 'approved') {
      // BRD 5.9/6.2 — approving BGV requires every required document approved;
      // rejected/pending required docs block BGV approval.
      const blockers = await findJoiningBlockers(db, preboardingCandidateId);
      if (blockers.length) {
        return NextResponse.json({
          error: `Cannot approve BGV — ${blockers.length} required document${blockers.length > 1 ? 's are' : ' is'} not approved: ${blockers.map((b) => `${b.documentLabel} (${b.status})`).join(', ')}. Resolve document verification first (BRD 5.9).`,
          code: 'DOCUMENTS_NOT_APPROVED', blockers,
        }, { status: 409, headers: CORS });
      }

      // ─── BGV approved = ONLY the verification outcome changes. ───
      // Employee creation is a separate HR action: Onboarding Review →
      // "Create Employee (Hired)" (docs must be reviewed & accepted first).
      // This route never creates logins, resets passwords or issues employee
      // IDs anymore — those happen exclusively in
      // POST /api/onboarding/convert-to-employee.
      const linkedEmpRows = await db.$queryRawUnsafe(
        `SELECT e."id", e."employeeId", e."userId", e."firstName", e."email"
           FROM "Employee" e
          WHERE e."id" = $1 OR e."preboardingCandidateId" = $2
          LIMIT 1`,
        pb.employeeId || '__none__', preboardingCandidateId,
      ).catch(() => []) as any[];
      const linkedEmp = linkedEmpRows[0] || null;

      if (linkedEmp) {
        // The employee already exists (created via Create Employee while BGV
        // was in process) → BGV passing now unlocks FULL employee access.
        await db.$executeRawUnsafe(
          `UPDATE "PreboardingCandidate" SET "backgroundCheckStatus"='cleared', "bgvNotes"=$1, "updatedAt"=NOW() WHERE "id"=$2`,
          notes || 'BGV approved — full employee access enabled', preboardingCandidateId,
        ).catch(() => 0);
        if (pb.jobApplicationId) {
          await db.$executeRawUnsafe(`UPDATE "JobApplication" SET "status"='hired', "updatedAt"=NOW() WHERE "id"=$1`, pb.jobApplicationId).catch(() => 0);
        }
        if (linkedEmp.userId) {
          try {
            await db.notification.create({ data: {
              userId: linkedEmp.userId, tenantId: auth.tenantId || '',
              title: 'BGV approved — full access enabled',
              message: `Your background verification is approved. You now have full employee access to the HRMS portal.`,
              type: 'success', category: 'onboarding', isRead: false, isEmailSent: false,
            } }).catch(() => null);
          } catch {}
        }
        await db.auditLog.create({ data: { userId: auth.userId, action: 'BGV_APPROVED_FULL_ACCESS_ENABLED', module: 'onboarding', details: `BGV approved for ${pb.candidateName}. Employee ${linkedEmp.employeeId} now has full employee access (view-only Leave/Attendance restriction lifted).` } }).catch(() => null);

        return NextResponse.json({
          message: `BGV Approved! ${linkedEmp.employeeId} now has full employee access (Leave & Attendance are no longer view-only).`,
          bgvStatus: 'approved',
          onboardingStatus: pb.onboardingStatus || 'active_employee',
          employeeId: linkedEmp.id,
          employeeCode: linkedEmp.employeeId,
        }, { headers: CORS });
      }

      // No employee yet → park at BGV cleared. HR creates the employee (with
      // login details) from Onboarding Review whenever ready.
      await db.$executeRawUnsafe(
        `UPDATE "PreboardingCandidate" SET "onboardingStatus"='bgv_cleared', "backgroundCheckStatus"='cleared', "updatedAt"=NOW() WHERE "id"=$1`,
        preboardingCandidateId,
      ).catch(() => 0);
      if (pb.jobApplicationId) {
        await db.$executeRawUnsafe(`UPDATE "JobApplication" SET "status"='bgv_passed', "updatedAt"=NOW() WHERE "id"=$1`, pb.jobApplicationId).catch(() => 0);
      }
      await db.$executeRawUnsafe(
        `INSERT INTO "CandidateMessage" ("id","candidateEmail","senderRole","message","createdAt","updatedAt")
         VALUES ($1,$2,'system',$3,NOW(),NOW())`,
        `msg-${Date.now()}-${Math.random().toString(36).slice(2,6)}`, pb.candidateEmail,
        `Your background verification has been approved. HR will now create your employee login — you will receive the details by email.`,
      ).catch(() => 0);
      await db.auditLog.create({ data: { userId: auth.userId, action: 'BGV_APPROVED_PARKED', module: 'onboarding', details: `BGV approved for ${pb.candidateName}. Candidate parked at BGV Cleared — create the employee via Onboarding Review → Create Employee.` } }).catch(() => null);

      return NextResponse.json({
        message: 'BGV Approved. Candidate parked at "BGV Cleared" — create the employee (login details + auto Employee ID) from Onboarding Review → Create Employee.',
        bgvStatus: 'approved',
        onboardingStatus: 'bgv_cleared',
      }, { headers: CORS });

    } else if (bgvStatus === 'failed') {
      await db.$executeRawUnsafe(`UPDATE "PreboardingCandidate" SET "onboardingStatus"='bgv_failed',"updatedAt"=NOW() WHERE "id"=$1`, preboardingCandidateId).catch(() => 0);
      await db.$executeRawUnsafe(`INSERT INTO "CandidateMessage" ("id","candidateEmail","senderRole","message","createdAt","updatedAt") VALUES ($1,$2,'system',$3,NOW(),NOW())`, `msg-${Date.now()}`, pb.candidateEmail, `Your background verification has not been cleared. Please contact HR.`).catch(() => 0);
      await db.auditLog.create({ data: { userId: auth.userId, action: 'BGV_FAILED', module: 'onboarding', details: `BGV failed for ${pb.candidateName}` } }).catch(() => null);
      return NextResponse.json({ message: 'BGV Failed. Employee NOT terminated.', bgvStatus: 'failed', onboardingStatus: 'bgv_failed' }, { headers: CORS });

    } else {
      await db.auditLog.create({ data: { userId: auth.userId, action: `BGV_STATUS_${bgvStatus.toUpperCase()}`, module: 'onboarding', details: `BGV status → ${bgvStatus}` } }).catch(() => null);
      return NextResponse.json({ message: `BGV status: ${bgvStatus}`, bgvStatus }, { headers: CORS });
    }
  } catch (error) {
    console.error('BGV update error:', error);
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Internal server error' }, { status: 500, headers: CORS });
  }
}
