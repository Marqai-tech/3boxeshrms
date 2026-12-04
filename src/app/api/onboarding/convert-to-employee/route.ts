/**
 * POST /api/onboarding/convert-to-employee — the ONE path that turns an
 * onboarding candidate into a full employee ("Hired").
 *
 * Flow (per HR's process):
 *   1. Candidate accepts offer → fills all My Profile screens + uploads
 *      documents in the Candidate Portal (preboarding wizard).
 *   2. HR reviews the documents in Onboarding Review and approves them.
 *   3. HR initiates BGV (vendor or manual).
 *   4. HR converts the candidate to an employee HERE — status becomes
 *      "hired" and login details are created:
 *        • Employee ID auto-continues from the last number (Marq018 → Marq019)
 *        • The password is set by HR
 *        • An invitation with the login details goes to the candidate's email
 *   5. The new employee logs into the HRMS portal. Their My Profile is
 *      auto-populated from the candidate portal My Profile (personal,
 *      address, family, education). Bank details are NOT collected in the
 *      candidate portal — the employee fills them later in HRMS My Profile.
 *   6. Until BGV is approved the employee has view-only access to Leave and
 *      Attendance only (see src/lib/bgv-access.ts); once BGV is approved and
 *      passed they get full employee access automatically.
 *
 * Gate: every uploaded document must be APPROVED by HR first (documents
 * review + accept). BGV may still be in process — the restriction above
 * covers that window.
 *
 * Auth: HR/admin roles.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { getTokenFromHeaders, verifyToken, hashPassword } from '@/lib/auth';
import { HR_ROLES, parsePortalDetails, notifyCandidate, audit, ensurePreboardingId } from '@/lib/preboarding';
import { sendConfiguredEmail } from '@/lib/configured-email';
import { resolveEmployeeCompanyId } from '@/lib/employee-company';
import { findJoiningBlockers } from '@/lib/onboarding-documents';
import { nextMarqEmployeeCode } from '@/lib/employee-code';
import { isBgvCleared } from '@/lib/bgv-access';

/**
 * Settings ▸ Preboarding ▸ "BGV timing" (Setting category 'preboarding',
 * key 'bgvTiming'): 'parallel' (default — employee can be created while BGV
 * is in process; the hire then has view-only access until BGV passes) or
 * 'strict' (employee creation is blocked until BGV is passed).
 */
async function readBgvTiming(db: any, tenantId: string | null): Promise<'parallel' | 'strict'> {
  try {
    const rows = await db.$queryRawUnsafe(
      `SELECT "value" FROM "Setting" WHERE "category"='preboarding' AND "key"='bgvTiming' AND ("tenantId" = $1 OR "tenantId" IS NULL) LIMIT 1`,
      tenantId,
    ) as any[];
    return String(rows[0]?.value || 'parallel') === 'strict' ? 'strict' : 'parallel';
  } catch { return 'parallel'; }
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

export async function OPTIONS() {
  return NextResponse.json({}, { headers: CORS });
}

async function loadCandidate(db: any, preboardingCandidateId: string) {
  const pbRows = await db.$queryRawUnsafe(
    `SELECT * FROM "PreboardingCandidate" WHERE "id" = $1 LIMIT 1`,
    preboardingCandidateId,
  ).catch(() => []) as any[];
  if (!pbRows.length) return null;
  const pb = pbRows[0];
  const docs = await db.$queryRawUnsafe(
    `SELECT "id", "documentType", "documentLabel", "status", "required" FROM "OnboardingDocument" WHERE "preboardingCandidateId" = $1 ORDER BY "createdAt" ASC`,
    preboardingCandidateId,
  ).catch(() => []) as any[];
  return { pb, docs };
}

/**
 * GET ?preboardingCandidateId=… → modal prefill: the NEXT auto employee code,
 * prefilled employment fields and dropdown options + readiness state.
 */
export async function GET(req: NextRequest) {
  const db = await getDb(req);
  try {
    const token = getTokenFromHeaders(req);
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: CORS });
    const decoded = await verifyToken(token).catch(() => null);
    if (!decoded || !HR_ROLES.includes(String(decoded.role || ''))) {
      return NextResponse.json({ error: 'Forbidden — HR/Admin access only' }, { status: 403, headers: CORS });
    }

    const preboardingCandidateId = new URL(req.url).searchParams.get('preboardingCandidateId');
    if (!preboardingCandidateId) return NextResponse.json({ error: 'preboardingCandidateId required' }, { status: 400, headers: CORS });

    const loaded = await loadCandidate(db, preboardingCandidateId);
    if (!loaded) return NextResponse.json({ error: 'Preboarding candidate not found' }, { status: 404, headers: CORS });
    const { pb, docs } = loaded;

    const alreadyLinked = Boolean(pb.employeeId);
    const blockers = await findJoiningBlockers(db, preboardingCandidateId);
    const allDocsApproved = docs.length > 0 && blockers.length === 0 && docs.every((d: any) => d.status === 'approved');
    const bgvTiming = await readBgvTiming(db, String((decoded as any).tenantId || '') || null);
    const bgvOk = bgvTiming === 'parallel' || isBgvCleared(pb.backgroundCheckStatus);

    const [departments, designations, managers] = await Promise.all([
      db.$queryRawUnsafe(`SELECT id, name FROM "Department" ORDER BY name ASC LIMIT 200`).catch(() => []) as any,
      db.$queryRawUnsafe(`SELECT id, title FROM "Designation" ORDER BY title ASC LIMIT 300`).catch(() => []) as any,
      db.$queryRawUnsafe(`SELECT id, "firstName", "lastName", "employeeId" FROM "Employee" ORDER BY "firstName" ASC LIMIT 300`).catch(() => []) as any,
    ]);

    return NextResponse.json({
      candidate: {
        id: pb.id,
        candidateName: pb.candidateName,
        candidateEmail: pb.candidateEmail,
        candidatePhone: pb.candidatePhone || null,
        jobTitle: pb.jobTitle || null,
        companyEmail: pb.companyEmail || null,
        departmentId: pb.departmentId || null,
        designationId: pb.designationId || null,
        reportingManagerId: pb.reportingManagerId || null,
        employmentType: pb.employmentType || 'full_time',
        workMode: pb.workMode || 'office',
        workLocation: pb.workLocation || null,
        dateOfJoining: pb.actualJoiningDate || pb.joiningDate || pb.startDate || null,
        ctc: pb.ctc ?? pb.offeredSalary ?? null,
        bgvStatus: pb.backgroundCheckStatus || 'pending',
        onboardingStatus: pb.onboardingStatus || 'candidate',
        employeeLinked: alreadyLinked,
      },
      // The employee ID that will be issued on create (auto — continues from
      // the last Marq number, e.g. Marq018 → Marq019).
      nextEmployeeCode: await nextMarqEmployeeCode(db),
      readiness: {
        documentsTotal: docs.length,
        documentsApproved: docs.filter((d: any) => d.status === 'approved').length,
        allDocsApproved,
        blockers,
        canCreate: !alreadyLinked && allDocsApproved && bgvOk,
        bgvTiming,
        bgvStatus: pb.backgroundCheckStatus || 'pending',
        bgvBlocking: !bgvOk,
        alreadyLinked,
      },
      options: {
        departments: departments.map((d: any) => ({ id: d.id, name: d.name })),
        designations: designations.map((d: any) => ({ id: d.id, title: d.title })),
        managers: managers.map((m: any) => ({ id: m.id, name: [m.firstName, m.lastName].filter(Boolean).join(' '), employeeId: m.employeeId })),
      },
    }, { headers: CORS });
  } catch (error) {
    console.error('[onboarding/convert-to-employee] GET failed:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: CORS });
  }
}

/**
 * POST { preboardingCandidateId, password, companyEmail?, departmentId?,
 *        designationId?, reportingManagerId?, dateOfJoining?, employmentType?,
 *        workMode? }
 *
 * Creates the employee (status hired), issues the auto Employee ID, sets the
 * HR-provided password and emails the invitation to the candidate.
 */
export async function POST(req: NextRequest) {
  const db = await getDb(req);
  try {
    const token = getTokenFromHeaders(req);
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: CORS });
    const decoded = await verifyToken(token).catch(() => null);
    if (!decoded || !HR_ROLES.includes(String(decoded.role || ''))) {
      return NextResponse.json({ error: 'Forbidden — HR/Admin access only' }, { status: 403, headers: CORS });
    }
    const tenantId = String((decoded as any).tenantId || '') || null;

    const body = await req.json().catch(() => ({}));
    const preboardingCandidateId = String(body.preboardingCandidateId || '');
    const password = String(body.password || '');
    if (!preboardingCandidateId) return NextResponse.json({ error: 'preboardingCandidateId required' }, { status: 400, headers: CORS });
    if (password.length < 8) {
      return NextResponse.json({ error: 'Set a login password for the employee (minimum 8 characters). You create it — it is sent in the invitation.' }, { status: 400, headers: CORS });
    }

    const loaded = await loadCandidate(db, preboardingCandidateId);
    if (!loaded) return NextResponse.json({ error: 'Preboarding candidate not found' }, { status: 404, headers: CORS });
    const { pb, docs } = loaded;
    const details = parsePortalDetails(pb.portalDetails);
    const preboardingId = await ensurePreboardingId(db, pb);

    // ─── Gate 1: no duplicate employee ───
    if (pb.employeeId) {
      return NextResponse.json({ error: `An employee record is already linked to this candidate.`, code: 'ALREADY_CONVERTED' }, { status: 409, headers: CORS });
    }
    const existingByPb = await db.$queryRawUnsafe(
      `SELECT "id", "employeeId" FROM "Employee" WHERE "preboardingCandidateId" = $1 LIMIT 1`,
      preboardingCandidateId,
    ).catch(() => []) as any[];
    if (existingByPb.length > 0) {
      return NextResponse.json({ error: `An employee record (${existingByPb[0].employeeId}) is already linked to this candidate.`, code: 'ALREADY_CONVERTED' }, { status: 409, headers: CORS });
    }

    // ─── Gate 2: ALL documents reviewed & accepted (approved) by HR ───
    if (docs.length === 0) {
      return NextResponse.json({ error: 'The candidate has not uploaded any documents yet.', code: 'NO_DOCUMENTS' }, { status: 409, headers: CORS });
    }
    const blockers = await findJoiningBlockers(db, preboardingCandidateId);
    const notApproved = docs.filter((d: any) => d.status !== 'approved');
    if (blockers.length > 0 || notApproved.length > 0) {
      const labels = (blockers.length ? blockers : notApproved).map((b: any) => b.documentLabel).join(', ');
      return NextResponse.json({
        error: `Documents must be reviewed and accepted by HR before creating the employee. Not approved yet: ${labels}.`,
        code: 'DOCUMENTS_NOT_APPROVED', blockers,
      }, { status: 409, headers: CORS });
    }

    // ─── Gate 2b (configurable): BGV must be PASSED before hire ───
    // Preboarding Settings → "Require BGV passed before creating the employee".
    // Default OFF — BGV may run in parallel and the hire gets restricted
    // (view-only Leave & Attendance) access until it passes.
    const bgvGateRow = await db.$queryRawUnsafe(
      `SELECT "value" FROM "Setting" WHERE "category"='preboarding' AND "key"='bgvRequiredBeforeHire' AND "companyId" IS NULL
         AND ($1::text IS NULL OR "tenantId" = $1) LIMIT 1`,
      String((decoded as any).tenantId || '') || null,
    ).catch(() => []) as any[];
    const bgvRequired = bgvGateRow[0]?.value === 'true';
    const bgvMarker = String(pb.backgroundCheckStatus || '').toLowerCase();
    const bgvCleared = ['cleared', 'approved', 'passed'].includes(bgvMarker);
    if (bgvRequired && !bgvCleared) {
      return NextResponse.json({
        error: `Preboarding Settings require BGV to be PASSED before creating the employee. Current BGV status: ${pb.backgroundCheckStatus || 'pending'}. Initiate/complete BGV first, or turn the rule off in Preboarding Settings.`,
        code: 'BGV_NOT_PASSED',
      }, { status: 409, headers: CORS });
    }

    // ─── Gate 3 (configurable — Settings ▸ Preboarding ▸ BGV timing): ───
    // 'strict' blocks employee creation until BGV is passed; 'parallel'
    // (default) allows the hire while BGV is in process (view-only access
    // until cleared — src/lib/bgv-access.ts).
    const bgvTiming = await readBgvTiming(db, tenantId);
    if (bgvTiming === 'strict' && !isBgvCleared(pb.backgroundCheckStatus)) {
      return NextResponse.json({
        error: `Strict BGV timing is enabled in Preboarding Settings: employee creation is blocked until BGV is passed. Current BGV status: ${pb.backgroundCheckStatus || 'pending'}.`,
        code: 'BGV_NOT_PASSED',
      }, { status: 409, headers: CORS });
    }

    // ─── Employment fields (prefilled from preboarding, HR can adjust) ───
    const deptId = body.departmentId || pb.departmentId || null;
    const desigId = body.designationId || pb.designationId || null;
    const mgrId = body.reportingManagerId || pb.reportingManagerId || null;
    const doj = body.dateOfJoining || pb.actualJoiningDate || pb.joiningDate || pb.startDate || null;
    if (!deptId) return NextResponse.json({ error: 'Department is required.' }, { status: 400, headers: CORS });
    if (!desigId) return NextResponse.json({ error: 'Designation is required.' }, { status: 400, headers: CORS });

    // HR-assigned company email — falls back to the stored companyEmail, then
    // the candidate's personal email so the login always works.
    const requestedCompanyEmail = String(body.companyEmail || '').trim().toLowerCase();
    if (requestedCompanyEmail && requestedCompanyEmail !== String(pb.companyEmail || '').toLowerCase()) {
      await db.$executeRawUnsafe(
        `UPDATE "PreboardingCandidate" SET "companyEmail"=$1, "updatedAt"=NOW() WHERE "id"=$2`,
        requestedCompanyEmail, preboardingCandidateId,
      ).catch(() => 0);
      pb.companyEmail = requestedCompanyEmail;
    }
    const loginEmail = String(pb.companyEmail || pb.candidateEmail || '').toLowerCase();

    // ─── Auto Employee ID — continues from the last Marq number ───
    const empCode = await nextMarqEmployeeCode(db);

    // ─── Provision the login with the HR-created password ───
    const hashedPassword = await hashPassword(password);
    const userRow = await db.$queryRawUnsafe(`SELECT "id" FROM "User" WHERE "email"=$1 LIMIT 1`, loginEmail).catch(() => []) as any[];
    let userId: string;
    if (userRow.length > 0) {
      userId = userRow[0].id;
      await db.$executeRawUnsafe(
        `UPDATE "User" SET "password"=$1, "role"='employee', "status"='active', "updatedAt"=NOW() WHERE "id"=$2`,
        hashedPassword, userId,
      ).catch(() => 0);
    } else {
      const newUserId = `usr-hire-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      await db.$executeRawUnsafe(
        `INSERT INTO "User" ("id","email","password","name","role","status","tenantId","createdAt","updatedAt")
         VALUES ($1,$2,$3,$4,'employee','active',$5,NOW(),NOW())`,
        newUserId, loginEmail, hashedPassword, pb.candidateName || '', tenantId,
      ).catch((e: any) => { throw new Error(`Login create failed: ${e.message}`); });
      userId = newUserId;
    }

    const empId = `emp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const jDate = doj ? new Date(doj) : new Date();

    // Validate FK references exist before insert
    if (deptId) { const d = await db.$queryRawUnsafe(`SELECT 1 FROM "Department" WHERE id=$1 LIMIT 1`, deptId) as any[]; if (!d.length) throw new Error(`Department does not exist`); }
    if (desigId) { const d = await db.$queryRawUnsafe(`SELECT 1 FROM "Designation" WHERE id=$1 LIMIT 1`, desigId) as any[]; if (!d.length) throw new Error(`Designation does not exist`); }
    if (mgrId) { const d = await db.$queryRawUnsafe(`SELECT 1 FROM "Employee" WHERE id=$1 LIMIT 1`, mgrId) as any[]; if (!d.length) throw new Error(`Reporting manager does not exist`); }

    const companyId = await resolveEmployeeCompanyId(db, deptId, mgrId);
    await db.$executeRawUnsafe(`ALTER TABLE "Employee" ADD COLUMN IF NOT EXISTS "preboardingCandidateId" TEXT`).catch(() => 0);

    // ─── Auto-populate the HRMS My Profile from the candidate portal
    //     My Profile (personal, address, family). Bank details are NOT
    //     collected in the candidate portal — the employee fills them in
    //     HRMS My Profile later (mapped here only for legacy data). ───
    const nameParts = String(pb.candidateName || '').trim().split(/\s+/);
    const personal = details.personal || {};
    const address = details.address || {};
    const family = details.family || {};
    const bank = details.bank || {}; // legacy only — bank step removed from the candidate portal
    const permanentAddress = [address.permanentAddressLine1, address.permanentAddressLine2].filter(Boolean).join(', ') || null;
    const nullIfEmpty = (v: unknown) => (v === null || v === undefined || String(v).trim() === '' ? null : v);

    await db.$executeRawUnsafe(
      `INSERT INTO "Employee" ("id", "employeeId", "firstName", "lastName", "email", "phone",
                                "userId", "companyId", "departmentId", "designationId", "reportingManagerId",
                                "dateOfJoining", "employeeStatus", "employeeType", "workMode",
                                "status", "credentialsStatus",
                                "personalEmail", "dateOfBirth", "gender", "maritalStatus", "nationality",
                                "address", "city", "state", "zipCode", "country",
                                "emergencyContactName", "emergencyContactPhone",
                                "bankName", "bankAccountNo", "bankIfscCode", "panNumber",
                                "preboardingCandidateId",
                                "createdAt", "updatedAt")
       VALUES ($1, $2, $3, $4, $5, $6,
               $7, $8, $9, $10, $11,
               $12, 'probation', $13, $14,
               'active', 'active',
               $15, $16, $17, $18, $19,
               $20, $21, $22, $23, $24,
               $25, $26,
               $27, $28, $29, $30,
               $31,
               NOW(), NOW())`,
      empId, empCode,
      personal.firstName || nameParts[0] || pb.candidateName,
      personal.lastName || nameParts.slice(1).join(' ') || nameParts[0] || '',
      loginEmail, pb.candidatePhone || personal.mobileNumber || null,
      userId, companyId, deptId, desigId, mgrId,
      jDate,
      body.employmentType || pb.employmentType || 'full_time',
      body.workMode || pb.workMode || 'office',
      pb.candidateEmail,
      nullIfEmpty(personal.dateOfBirth) ? new Date(personal.dateOfBirth as string) : null,
      nullIfEmpty(personal.gender),
      nullIfEmpty(personal.maritalStatus),
      nullIfEmpty(personal.nationality),
      permanentAddress,
      nullIfEmpty(address.permanentCity),
      nullIfEmpty(address.permanentState),
      nullIfEmpty(address.permanentPincode),
      nullIfEmpty(address.permanentCountry),
      nullIfEmpty(family.emergencyContactName),
      nullIfEmpty(family.emergencyContactMobile),
      nullIfEmpty(bank.bankName),
      nullIfEmpty(bank.accountNumber),
      nullIfEmpty(bank.ifscCode),
      nullIfEmpty(bank.panNumber),
      preboardingCandidateId,
    );

    // ─── Education records from the candidate portal My Profile ───
    try {
      const eduRecords: any[] = Array.isArray(details.education?.records) ? details.education.records : [];
      for (const rec of eduRecords.slice(0, 10)) {
        const degree = [rec.qualification, rec.specialization].filter(Boolean).join(' — ');
        if (!degree && !rec.institutionName) continue;
        await db.$executeRawUnsafe(
          `INSERT INTO "Qualification" ("id","employeeId","degree","institution","year","createdAt","updatedAt")
           VALUES ($1,$2,$3,$4,$5,NOW(),NOW())`,
          `qua-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, empId,
          degree || null, rec.institutionName || rec.universityBoard || null,
          Number(rec.endYear) || new Date().getFullYear(),
        ).catch(() => 0);
      }
      // Skills mirror from the recruitment profile (best-effort)
      const candRows = pb.jobApplicationId
        ? await db.$queryRawUnsafe(
            `SELECT c."skills" FROM "JobApplication" ja JOIN "Candidate" c ON c."id" = ja."candidateId"
             WHERE ja."id"=$1 LIMIT 1`, pb.jobApplicationId).catch(() => []) as any[]
        : [];
      const cand = candRows[0];
      if (cand?.skills) {
        let skills: string[] = [];
        const raw = String(cand.skills).trim();
        if (raw.startsWith('[')) { try { const arr = JSON.parse(raw); if (Array.isArray(arr)) skills = arr.map((s: any) => String(s).trim()).filter(Boolean); } catch { /* fall through */ } }
        if (skills.length === 0) skills = raw.split(',').map((s: string) => s.trim()).filter(Boolean);
        for (const skill of skills.slice(0, 30)) {
          await db.$executeRawUnsafe(
            `INSERT INTO "EmployeeSkill" ("id","employeeId","skill","level","createdAt","updatedAt")
             VALUES ($1,$2,$3,'intermediate',NOW(),NOW())`,
            `esk-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, empId, skill,
          ).catch(() => 0);
        }
      }
    } catch { /* profile mirroring is best-effort */ }

    // ─── Mark the pipeline HIRED ───
    await db.$executeRawUnsafe(
      `UPDATE "PreboardingCandidate"
          SET "employeeId"=$1, "onboardingStatus"='active_employee', "status"='joined',
              "preboardingStage"='joined', "activatedAt"=NOW(), "accountProvisioned"=TRUE,
              "companyEmail"=$2, "updatedAt"=NOW()
        WHERE "id"=$3`,
      empId, loginEmail, preboardingCandidateId,
    );
    if (pb.jobApplicationId) {
      await db.$executeRawUnsafe(
        `UPDATE "JobApplication" SET "status"='hired', "updatedAt"=NOW() WHERE "id"=$1`,
        pb.jobApplicationId,
      ).catch(() => 0);
      await db.$executeRawUnsafe(
        `UPDATE "Candidate" c SET "status"='hired', "hiredAt"=NOW()
           FROM "JobApplication" ja
          WHERE ja."id"=$1 AND c."id" = ja."candidateId"`,
        pb.jobApplicationId,
      ).catch(() => 0);
    }

    await notifyCandidate(db, pb.candidateEmail,
      `Congratulations! You are hired as a full-time employee. Employee ID: ${empCode}. Your HRMS login details have been emailed to you.`);
    await audit(db, (decoded as any).userId, 'CONVERT_CANDIDATE_TO_EMPLOYEE', 'onboarding',
      `${preboardingId} ${pb.candidateName}: hired — employee ${empCode}, login ${loginEmail}, dept ${deptId}, designation ${desigId}, manager ${mgrId || '—'}, DOJ ${jDate.toISOString().slice(0, 10)}`);

    // ─── Invitation with the login details → candidate's email ───
    const loginUrlBase = process.env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_BASE_URL || 'https://3boxes-hrms-inky.vercel.app';
    const loginUrl = `${loginUrlBase}/login`;
    const emailVars = {
      Employee_Name: personal.firstName || nameParts[0] || pb.candidateName || 'there',
      Employee_Id: empCode,
      Login_Email: loginEmail,
      Login_Password: password,
      Login_Url: loginUrl,
    };
    // Primary target: the candidate's email. A copy goes to the company
    // login email as well so the credentials are discoverable in both boxes.
    const emailTargets = Array.from(new Set([String(pb.candidateEmail || '').toLowerCase(), loginEmail].filter(Boolean)));
    let emailSent = false;
    for (const target of emailTargets) {
      const result = await sendConfiguredEmail({
        db, tenantId: tenantId || '',
        module: 'onboarding', eventKey: 'onboarding.employee.hired_invitation',
        to: target,
        toName: emailVars.Employee_Name,
        vars: emailVars,
        entityType: 'preboarding_candidate', entityId: preboardingCandidateId, entityLink: '/onboarding-review',
        status: 'welcome',
      }).catch(() => null);
      if (result && (result as any).sent === true) emailSent = true;
    }

    if (tenantId) {
      try {
        await db.notification.create({ data: { userId, tenantId, title: 'Welcome to the team!', message: `You are hired! Employee ID: ${empCode}. Log in with your Employee ID or company email.`, type: 'success', category: 'onboarding', isRead: false, isEmailSent: emailSent } }).catch(() => null);
      } catch { /* non-fatal */ }
    }

    return NextResponse.json({
      message: `Employee created — ${pb.candidateName} is now HIRED. Employee ID ${empCode} (auto). Invitation ${emailSent ? 'emailed to ' + pb.candidateEmail : 'could not be emailed — share the details below manually'}.`,
      employeeRowId: empId,
      employeeCode: empCode,
      loginEmail,
      personalEmail: pb.candidateEmail || null,
      password,
      loginUrl,
      emailSent,
      preboardingId,
      bgvStatus: pb.backgroundCheckStatus || 'pending',
    }, { status: 201, headers: CORS });
  } catch (error) {
    console.error('[onboarding/convert-to-employee] POST failed:', error);
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Internal server error' }, { status: 500, headers: CORS });
  }
}
