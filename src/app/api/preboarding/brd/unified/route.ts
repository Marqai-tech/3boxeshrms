/**
 * GET /api/preboarding/brd/unified — the ONE endpoint powering the new
 * simplified Preboarding module (7 tabs: Dashboard, Send Invitation,
 * Review Documents, Initiate BGV, Create Employee, Reports, Settings data).
 *
 * Design (per HR's process — one step at a time, ALL candidates visible in
 * every tab, like the interview-management candidate list):
 *
 *   STEP 1  Send Invitation   — offer accepted → HR mails the candidate a
 *                               portal link; candidate uploads documents and
 *                               fills My Profile.
 *   STEP 2  Review Documents  — HR approves / rejects each document
 *                               (rejection remarks mandatory → re-upload).
 *   STEP 3  Initiate BGV      — HR starts the background check with a vendor.
 *   STEP 4  Create Employee   — HR issues the auto Employee ID (MarqNNN
 *                               continues from the last number) + HR-created
 *                               password → invitation email → HIRED.
 *
 * Access: Full Access = hired AND BGV passed; Not Full Access = hired but
 * BGV still in process / failed (Leave & Attendance view-only — src/lib/bgv-access.ts).
 *
 * Every row carries everything all tabs need, so each tab is ONE fetch plus
 * its action call to the existing endpoints (initiation, documents, bgv,
 * convert-to-employee). No business rules are duplicated here.
 *
 * Auth: HR/admin roles.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { getTokenFromHeaders, verifyToken } from '@/lib/auth';
import {
  HR_ROLES, deriveStage, ensurePreboardingId, parsePortalDetails, STAGE_LABELS,
} from '@/lib/preboarding';
import { isBgvCleared } from '@/lib/bgv-access';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

export async function OPTIONS() {
  return NextResponse.json({}, { headers: CORS });
}

const ACTIVE_PB_STATUSES = "('bgv_pending','provisional_employee','active_employee')";

/** Fallback invitation document checklist (mirrors the initiation route). */
const DEFAULT_DOCS = [
  { label: 'Aadhaar Card', requirement: 'Required' },
  { label: 'PAN Card', requirement: 'Required' },
  { label: 'Educational Certificate', requirement: 'Required' },
  { label: 'Previous Employment Experience Letter', requirement: 'Optional' },
  { label: 'Bank Account Proof', requirement: 'Required' },
  { label: 'Address Proof', requirement: 'Optional' },
];

function slugType(label: string): string {
  return String(label || 'document').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'document';
}

export async function GET(req: NextRequest) {
  const db = await getDb(req);
  try {
    const token = getTokenFromHeaders(req);
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: CORS });
    const decoded = await verifyToken(token).catch(() => null);
    if (!decoded) return NextResponse.json({ error: 'Invalid token' }, { status: 401, headers: CORS });
    if (!HR_ROLES.includes(String(decoded.role || ''))) {
      return NextResponse.json({ error: 'Forbidden — HR/Admin access only' }, { status: 403, headers: CORS });
    }

    // ─────────────────────────────────────────────────────────────
    // 1. Preboarding candidates (the full universe of step 2-4 rows)
    // ─────────────────────────────────────────────────────────────
    const rows = await db.$queryRawUnsafe(
      `SELECT pbc."id", pbc."preboardingId", pbc."preboardingStage", pbc."candidateName", pbc."candidateEmail", pbc."candidatePhone",
              pbc."jobTitle", pbc."departmentId", pbc."designationId", pbc."reportingManagerId",
              pbc."employmentType", pbc."workLocation", pbc."joiningDate", pbc."startDate", pbc."offerId",
              pbc."onboardingStatus", pbc."status", pbc."backgroundCheckStatus", pbc."companyEmail",
              pbc."ctc", pbc."currency", pbc."employeeId", pbc."activatedAt", pbc."createdAt",
              pbc."portalDetails", pbc."portalSubmittedAt",
              pbc."correctionNote", pbc."readyToJoinAt", pbc."joiningConfirmed",
              pbc."didNotJoinAt", pbc."cancelledAt", pbc."hrAssignedTo", pbc."recruiterName",
              pbc."branch", pbc."companyId", pbc."branchId", pbc."offerDate"
       FROM "PreboardingCandidate" pbc
       ORDER BY pbc."createdAt" DESC
       LIMIT 300`,
    ).catch(() => []) as any[];

    // Reference maps (resolved once)
    const deptRows = await db.$queryRawUnsafe(`SELECT id, name FROM "Department"`).catch(() => []) as any[];
    const desigRows = await db.$queryRawUnsafe(`SELECT id, title FROM "Designation"`).catch(() => []) as any[];
    const deptMap = new Map(deptRows.map((d: any) => [d.id, d.name]));
    const desigMap = new Map(desigRows.map((d: any) => [d.id, d.title]));
    const companyRows = await db.$queryRawUnsafe(`SELECT id, name FROM "Company" WHERE status = 'active'`).catch(() => []) as any[];
    const companyMap = new Map(companyRows.map((c: any) => [c.id, c.name]));
    const branchRows = await db.$queryRawUnsafe(`SELECT id, name FROM "Branch"`).catch(() => []) as any[];
    const branchMap = new Map(branchRows.map((b: any) => [b.id, b.name]));

    let managerMap = new Map<string, string>();
    let empCodeMap = new Map<string, string>();
    try {
      const mgrRows = await db.$queryRawUnsafe(`SELECT id, "firstName", "lastName", "employeeId" FROM "Employee" LIMIT 1000`) as any[];
      managerMap = new Map(mgrRows.map((m: any) => [m.id, [m.firstName, m.lastName].filter(Boolean).join(' ')]));
      empCodeMap = new Map(mgrRows.filter((m: any) => m.employeeId).map((m: any) => [m.id, m.employeeId]));
    } catch { /* Employee table may be empty */ }

    // ─────────────────────────────────────────────────────────────
    // 2. Documents — fetched once, grouped by preboarding candidate
    // ─────────────────────────────────────────────────────────────
    const docRows = await db.$queryRawUnsafe(
      `SELECT d."preboardingCandidateId", d."status", d."required", d."uploadedAt"
       FROM "OnboardingDocument" d LIMIT 4000`,
    ).catch(() => []) as any[];
    const docsByPb = new Map<string, { total: number; uploaded: number; approved: number; submitted: number; rejected: number; resubmission: number }>();
    for (const d of docRows) {
      const key = String(d.preboardingCandidateId || '');
      if (!key) continue;
      const agg = docsByPb.get(key) || { total: 0, uploaded: 0, approved: 0, submitted: 0, rejected: 0, resubmission: 0 };
      agg.total += 1;
      if (d.uploadedAt) agg.uploaded += 1;
      if (d.status === 'approved') agg.approved += 1;
      else if (d.status === 'submitted') agg.submitted += 1;
      else if (d.status === 'rejected') agg.rejected += 1;
      else if (d.status === 'resubmission_requested') agg.resubmission += 1;
      docsByPb.set(key, agg);
    }

    // ─────────────────────────────────────────────────────────────
    // 3. BGV cases — latest case per candidate (DISTINCT ON)
    // ─────────────────────────────────────────────────────────────
    const bgvRows = await db.$queryRawUnsafe(
      `SELECT DISTINCT ON (r."preboardingCandidateId")
              r."preboardingCandidateId", r."caseNumber", r."status", r."createdAt", r."updatedAt",
              vc."name" AS "vendorName",
              (SELECT COUNT(*)::int FROM "BgvCheck" c WHERE c."bgvRequestId" = r."id") AS "checksTotal",
              (SELECT COUNT(*)::int FROM "BgvCheck" c WHERE c."bgvRequestId" = r."id" AND c."status" <> 'pending') AS "checksDone"
       FROM "BgvRequest" r
       LEFT JOIN "VendorCompany" vc ON vc."id" = r."vendorCompanyId"
       WHERE r."preboardingCandidateId" IS NOT NULL
       ORDER BY r."preboardingCandidateId", r."createdAt" DESC`,
    ).catch(() => []) as any[];
    const bgvByPb = new Map(bgvRows.map((r: any) => [String(r.preboardingCandidateId), r]));

    // ─────────────────────────────────────────────────────────────
    // 4. Sent invitations (PreboardingInitiation invited rows)
    // ─────────────────────────────────────────────────────────────
    const invitedRows = await db.$queryRawUnsafe(
      `SELECT i."offerId", i."candidateEmail", i."invitedAt"
       FROM "PreboardingInitiation" i
       WHERE i."status" = 'invited'
       ORDER BY i."invitedAt" DESC LIMIT 500`,
    ).catch(() => []) as any[];
    const invitedByOffer = new Map<string, any>();
    const invitedByEmail = new Map<string, any>();
    for (const i of invitedRows) {
      if (i.offerId && !invitedByOffer.has(String(i.offerId))) invitedByOffer.set(String(i.offerId), i);
      const em = String(i.candidateEmail || '').toLowerCase();
      if (em && !invitedByEmail.has(em)) invitedByEmail.set(em, i);
    }

    // ─────────────────────────────────────────────────────────────
    // 5. Accepted offers NOT yet in preboarding → "To Invite" rows
    // ─────────────────────────────────────────────────────────────
    const offerRows = await db.$queryRawUnsafe(
      `SELECT o."id", o."candidateName", o."candidateEmail", o."position", o."department",
              o."offeredCTC", o."offeredSalary", o."joiningDate", o."respondedAt", o."jobPostingId"
       FROM "Offer" o
       WHERE o."status" = 'accepted'
         AND NOT EXISTS (
           SELECT 1 FROM "PreboardingCandidate" p
           WHERE LOWER(p."candidateEmail") = LOWER(o."candidateEmail")
             AND p."onboardingStatus" IN ${ACTIVE_PB_STATUSES})
       ORDER BY o."respondedAt" DESC NULLS LAST
       LIMIT 200`,
    ).catch(() => []) as any[];

    // Department id suggestion for the invite popup (match by name)
    const deptByName = new Map(deptRows.map((d: any) => [String(d.name).toLowerCase(), d.id]));

    // ─────────────────────────────────────────────────────────────
    // 6. Meta for the action popups (departments / vendors / checklist)
    // ─────────────────────────────────────────────────────────────
    const vendors = await db.$queryRawUnsafe(
      `SELECT "id", "name" FROM "VendorCompany" WHERE "status"='active' ORDER BY "name" ASC LIMIT 100`,
    ).catch(() => []) as any[];
    const checklistSetting = await db.$queryRawUnsafe(
      `SELECT "value" FROM "Setting" WHERE "category"='preboarding' AND "key"='documentChecklist' LIMIT 1`,
    ).catch(() => []) as any[];
    let documentChecklist: Array<{ label: string; requirement: string }> = DEFAULT_DOCS;
    try {
      if (checklistSetting[0]?.value) {
        const parsed = typeof checklistSetting[0].value === 'string' ? JSON.parse(checklistSetting[0].value) : checklistSetting[0].value;
        if (Array.isArray(parsed) && parsed.length) {
          documentChecklist = parsed
            .filter((d: any) => d && d.label)
            .map((d: any) => ({ label: String(d.label), requirement: d.requirement === 'Optional' ? 'Optional' : 'Required' }));
        }
      }
    } catch { /* fallback list stays */ }
    const bgvTimingSetting = await db.$queryRawUnsafe(
      `SELECT "value" FROM "Setting" WHERE "category"='preboarding' AND "key"='bgvTiming' LIMIT 1`,
    ).catch(() => []) as any[];
    const bgvTiming = String(bgvTimingSetting[0]?.value || 'parallel') === 'strict' ? 'strict' : 'parallel';
    const flagRows = await db.$queryRawUnsafe(
      `SELECT "key", "value" FROM "Setting" WHERE "category"='preboarding' AND "key" IN ('joiningDateRequired','ctcRequired','fullAccessRequiresBgv')`,
    ).catch(() => []) as any[];
    const flagMap = new Map(flagRows.map((r: any) => [String(r.key), String(r.value)]));
    const joiningDateRequired = flagMap.get('joiningDateRequired') !== 'false';
    const ctcRequired = flagMap.get('ctcRequired') !== 'false';
    const fullAccessRequiresBgv = flagMap.get('fullAccessRequiresBgv') !== 'false';

    // ─────────────────────────────────────────────────────────────
    // 7. Build unified rows
    // ─────────────────────────────────────────────────────────────
    interface UniRow {
      key: string; source: 'preboarding' | 'offer';
      id: string; preboardingId: string | null; offerId: string | null;
      candidateName: string; candidateEmail: string; candidatePhone?: string | null;
      jobTitle: string | null; department: string | null; departmentId: string | null;
      suggestedDepartmentId: string | null; designation: string | null;
      reportingManager: string | null; company: string | null; branch: string | null;
      recruiter: string | null; hrAssignedTo: string | null;
      joiningDate: string | null; offerDate: string | null; respondedAt: string | null;
      ctc: number | null; currency: string | null; employmentType: string | null; workLocation: string | null;
      // step 1
      invitationSent: boolean; invitedAt: string | null;
      // step 2
      docsTotal: number; docsUploaded: number; docsApproved: number; docsSubmitted: number;
      docsRejected: number; docsResubmission: number;
      docOverall: 'none' | 'awaiting_upload' | 'in_review' | 'rejected' | 'resubmission' | 'approved';
      profileSubmitted: boolean; portalSubmittedAt: string | null;
      correctionNote: string | null;
      // step 3
      bgvStatus: string | null; bgvLabel: string; bgvCaseNumber: string | null; bgvVendorName: string | null;
      bgvInitiatedAt: string | null; bgvUpdatedAt: string | null; bgvChecksTotal: number | null; bgvChecksDone: number | null;
      bgvInitiated: boolean; bgvPassed: boolean; bgvFailed: boolean;
      // step 4
      employeeId: string | null; employeeCode: string | null; loginEmail: string | null;
      hired: boolean; hiredAt: string | null; fullAccess: boolean | null;
      accessLabel: 'Full Access' | 'Not Full Access' | null;
      // lifecycle
      stage: string; stageLabel: string; cancelled: boolean; didNotJoin: boolean; joiningConfirmed: boolean;
      createdAt: string | null;
    }

    const all: UniRow[] = [];

    for (const pb of rows) {
      const preboardingId = await ensurePreboardingId(db, pb);
      const docs = docsByPb.get(pb.id) || { total: 0, uploaded: 0, approved: 0, submitted: 0, rejected: 0, resubmission: 0 };
      const bgv = bgvByPb.get(pb.id) || null;
      const bgvStatus = pb.backgroundCheckStatus ? String(pb.backgroundCheckStatus) : (bgv ? 'in_progress' : 'pending');
      const bgvInitiated = Boolean(bgv) || ['in_progress', 'cleared', 'approved', 'passed', 'failed'].includes(bgvStatus);
      const bgvPassed = isBgvCleared(bgvStatus);
      const bgvFailed = bgvStatus === 'failed' || bgvStatus === 'rejected';
      const allApproved = docs.total > 0 && docs.approved === docs.total;
      const invitedInfo = pb.offerId ? invitedByOffer.get(String(pb.offerId)) : invitedByEmail.get(String(pb.candidateEmail).toLowerCase());
      const hired = Boolean(pb.employeeId);
      const cancelled = Boolean(pb.cancelledAt) || pb.preboardingStage === 'cancelled';
      const didNotJoin = Boolean(pb.didNotJoinAt) || pb.preboardingStage === 'did_not_join';
      const stage = deriveStage(pb);
      const details = parsePortalDetails(pb.portalDetails);
      const profileSubmitted = Boolean(pb.portalSubmittedAt) || Object.keys(details).length > 0;

      const docOverall: UniRow['docOverall'] =
        docs.total === 0 ? 'none'
          : allApproved ? 'approved'
            : docs.resubmission > 0 || docs.rejected > 0 ? (docs.rejected > 0 ? 'rejected' : 'resubmission')
              : docs.submitted > 0 || docs.uploaded > 0 ? 'in_review'
                : 'awaiting_upload';

      const fullAccess = hired ? bgvPassed : null;
      all.push({
        key: `pb:${pb.id}`, source: 'preboarding',
        id: pb.id, preboardingId, offerId: pb.offerId || null,
        candidateName: pb.candidateName, candidateEmail: pb.candidateEmail, candidatePhone: pb.candidatePhone || null,
        jobTitle: pb.jobTitle || null,
        department: pb.departmentId ? (deptMap.get(pb.departmentId) || null) : null,
        departmentId: pb.departmentId || null,
        suggestedDepartmentId: pb.departmentId || null,
        designation: pb.designationId ? (desigMap.get(pb.designationId) || null) : null,
        reportingManager: pb.reportingManagerId ? (managerMap.get(pb.reportingManagerId) || null) : null,
        company: pb.companyId ? (companyMap.get(pb.companyId) || null) : null,
        branch: pb.branchId ? (branchMap.get(pb.branchId) || null) : (pb.branch || null),
        recruiter: pb.recruiterName || null, hrAssignedTo: pb.hrAssignedTo || null,
        joiningDate: pb.joiningDate || pb.startDate || null, offerDate: pb.offerDate || null,
        respondedAt: null, ctc: pb.ctc ?? pb.offeredSalary ?? null, currency: pb.currency || 'INR',
        employmentType: pb.employmentType || null, workLocation: pb.workLocation || null,
        invitationSent: true, invitedAt: invitedInfo?.invitedAt || null,
        docsTotal: docs.total, docsUploaded: docs.uploaded, docsApproved: docs.approved,
        docsSubmitted: docs.submitted, docsRejected: docs.rejected, docsResubmission: docs.resubmission,
        docOverall, profileSubmitted, portalSubmittedAt: pb.portalSubmittedAt || null,
        correctionNote: pb.correctionNote || null,
        bgvStatus,
        bgvLabel: bgvPassed ? 'BGV Passed' : bgvFailed ? 'BGV Failed' : bgvInitiated ? 'BGV In Process' : 'BGV Not Initiated',
        bgvCaseNumber: bgv?.caseNumber || null, bgvVendorName: bgv?.vendorName || null,
        bgvInitiatedAt: bgv?.createdAt || null, bgvUpdatedAt: bgv?.updatedAt || null,
        bgvChecksTotal: bgv?.checksTotal ?? null, bgvChecksDone: bgv?.checksDone ?? null,
        bgvInitiated, bgvPassed, bgvFailed,
        employeeId: pb.employeeId || null,
        employeeCode: pb.employeeId ? (empCodeMap.get(pb.employeeId) || null) : null,
        loginEmail: pb.companyEmail || null,
        hired, hiredAt: pb.activatedAt || null, fullAccess,
        accessLabel: hired ? (bgvPassed ? 'Full Access' : 'Not Full Access') : null,
        stage, stageLabel: STAGE_LABELS[stage] || stage,
        cancelled, didNotJoin, joiningConfirmed: Boolean(pb.joiningConfirmed),
        createdAt: pb.createdAt || null,
      });
    }

    const pbEmails = new Set(all.map(r => String(r.candidateEmail).toLowerCase()));
    for (const o of offerRows) {
      const email = String(o.candidateEmail || '').toLowerCase();
      const invitedInfo = invitedByOffer.get(String(o.id)) || invitedByEmail.get(email);
      // Skip offers whose candidate already has an active preboarding record
      // (they appear above as preboarding rows).
      if (pbEmails.has(email)) continue;
      all.push({
        key: `offer:${o.id}`, source: 'offer',
        id: o.id, preboardingId: null, offerId: o.id,
        candidateName: o.candidateName, candidateEmail: o.candidateEmail, candidatePhone: null,
        jobTitle: o.position || null,
        department: o.department || null, departmentId: null,
        suggestedDepartmentId: o.department ? (deptByName.get(String(o.department).toLowerCase()) || null) : null,
        designation: null, reportingManager: null, company: null, branch: null,
        recruiter: null, hrAssignedTo: null,
        joiningDate: o.joiningDate || null, offerDate: null, respondedAt: o.respondedAt || null,
        ctc: Number(o.offeredCTC) || Number(o.offeredSalary) || null, currency: 'INR',
        employmentType: null, workLocation: null,
        invitationSent: Boolean(invitedInfo), invitedAt: invitedInfo?.invitedAt || null,
        docsTotal: 0, docsUploaded: 0, docsApproved: 0, docsSubmitted: 0, docsRejected: 0, docsResubmission: 0,
        docOverall: 'none', profileSubmitted: false, portalSubmittedAt: null, correctionNote: null,
        bgvStatus: null, bgvLabel: 'BGV Not Initiated', bgvCaseNumber: null, bgvVendorName: null,
        bgvInitiatedAt: null, bgvUpdatedAt: null, bgvChecksTotal: null, bgvChecksDone: null,
        bgvInitiated: false, bgvPassed: false, bgvFailed: false,
        employeeId: null, employeeCode: null, loginEmail: null,
        hired: false, hiredAt: null, fullAccess: null, accessLabel: null,
        stage: 'to_invite', stageLabel: 'To Invite',
        cancelled: false, didNotJoin: false, joiningConfirmed: false,
        createdAt: o.respondedAt || null,
      });
    }

    // ─────────────────────────────────────────────────────────────
    // 8. Counts — dashboard cards + pipeline buckets
    // ─────────────────────────────────────────────────────────────
    const active = all.filter(r => !r.cancelled && !r.didNotJoin);
    const hiredRows = all.filter(r => r.hired);
    const stepOf = (r: UniRow): string => {
      if (r.cancelled) return 'cancelled';
      if (r.didNotJoin) return 'did_not_join';
      if (r.hired) return 'hired';
      if (r.source === 'offer') return r.invitationSent ? 'awaiting_candidate' : 'to_invite';
      if (!(r.docsTotal > 0 && r.docsApproved === r.docsTotal)) {
        if (!r.profileSubmitted && r.docsUploaded === 0) return 'awaiting_candidate';
        return 'pending_review';
      }
      if (r.bgvPassed || r.bgvInitiated) return 'employee_to_create';
      return 'bgv_to_initiate';
    };
    const pipeline = { toInvite: 0, awaitingCandidate: 0, pendingReview: 0, bgvToInitiate: 0, employeeToCreate: 0, hired: 0 };
    for (const r of active) {
      const s = stepOf(r);
      if (s === 'to_invite') pipeline.toInvite += 1;
      else if (s === 'awaiting_candidate') pipeline.awaitingCandidate += 1;
      else if (s === 'pending_review') pipeline.pendingReview += 1;
      else if (s === 'bgv_to_initiate') pipeline.bgvToInitiate += 1;
      else if (s === 'employee_to_create') pipeline.employeeToCreate += 1;
      else if (s === 'hired') pipeline.hired += 1;
    }

    const counts = {
      // HR's six cards
      hired: hiredRows.length,
      bgvInProcess: active.filter(r => r.bgvInitiated && !r.bgvPassed && !r.bgvFailed).length,
      bgvPassed: all.filter(r => r.bgvPassed).length,
      bgvFailed: all.filter(r => r.bgvFailed).length,
      fullAccess: hiredRows.filter(r => r.fullAccess).length,
      notFullAccess: hiredRows.filter(r => r.fullAccess === false).length,
      // pipeline
      ...pipeline,
      // extras
      total: all.length,
      inPreboarding: all.filter(r => r.source === 'preboarding').length,
      didNotJoin: all.filter(r => r.didNotJoin).length,
      cancelled: all.filter(r => r.cancelled).length,
      resubmissionRequested: active.filter(r => r.docsResubmission > 0 || r.docsRejected > 0).length,
    };

    // ─────────────────────────────────────────────────────────────
    // 9. Needs-your-action list (HR-actionable only, priority order)
    // ─────────────────────────────────────────────────────────────
    const needsAction = active
      .map(r => {
        const s = stepOf(r);
        if (s === 'pending_review') {
          return { id: r.id, preboardingId: r.preboardingId, candidateName: r.candidateName, candidateEmail: r.candidateEmail, tab: 'documents', action: 'Review documents', detail: `${r.docsApproved}/${r.docsTotal} documents approved${r.docsRejected ? ` · ${r.docsRejected} rejected` : ''}` };
        }
        if (s === 'bgv_to_initiate') {
          return { id: r.id, preboardingId: r.preboardingId, candidateName: r.candidateName, candidateEmail: r.candidateEmail, tab: 'bgv', action: 'Initiate BGV', detail: 'All documents approved' };
        }
        if (s === 'employee_to_create') {
          return { id: r.id, preboardingId: r.preboardingId, candidateName: r.candidateName, candidateEmail: r.candidateEmail, tab: 'employee', action: 'Create employee', detail: r.bgvPassed ? 'BGV passed — ready to hire' : 'BGV in process — hire is allowed (parallel)' };
        }
        return null;
      })
      .filter(Boolean)
      .slice(0, 12);

    // Optional filters
    const sp = new URL(req.url).searchParams;
    let out = all;
    const search = (sp.get('search') || '').trim().toLowerCase();
    if (search) {
      out = out.filter(r => [r.candidateName, r.candidateEmail, r.preboardingId, r.jobTitle, r.employeeCode]
        .some(v => String(v || '').toLowerCase().includes(search)));
    }
    const step = sp.get('step');
    if (step) out = out.filter(r => stepOf(r) === step);

    return NextResponse.json({
      rows: out,
      counts,
      needsAction,
      meta: {
        departments: deptRows.map((d: any) => ({ id: d.id, name: d.name })),
        vendors: vendors.map((v: any) => ({ id: v.id, name: v.name })),
        documentChecklist,
        bgvTiming,
        joiningDateRequired,
        ctcRequired,
        fullAccessRequiresBgv,
        standardChecks: [
          { type: 'identity', label: 'Identity Verification (Aadhaar/PAN)' },
          { type: 'address', label: 'Address Verification' },
          { type: 'education', label: 'Education Verification' },
          { type: 'employment', label: 'Previous Employment Verification' },
          { type: 'criminal', label: 'Criminal Record Check' },
          { type: 'reference', label: 'Reference Check' },
        ],
      },
      total: out.length,
    }, { headers: CORS });
  } catch (error) {
    console.error('[preboarding/brd/unified] GET failed:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: CORS });
  }
}
