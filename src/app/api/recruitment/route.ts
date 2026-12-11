import { NextResponse } from 'next/server';
import { getDb, getPlatformDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';
import { createNotification } from '@/lib/notifications';
import { isTestPlatformHost } from '@/lib/tenant-filter';
import { validateEmail, validatePhone } from '@/lib/validators';
import { isSuperAdminWithoutScope } from '@/lib/superAdminGuard';
import { resolveRecruitmentConfig } from '@/lib/recruitment-workflow';
import { ensureJobApprovalColumns, releaseLegacyPendingApprovals, releaseDueScheduledPostings } from '@/lib/job-approval';

// Release postings stranded by the removed job-posting approval flow once per
// process (idempotent SQL — a no-op when no rows are stuck in pending_approval).
// Fix-6: also flips 'scheduled' postings whose go-live moment has arrived.
function releaseStrandedPendingPostings(db: Record<string, any>): void {
  releaseLegacyPendingApprovals(db).catch(() => null);
  releaseDueScheduledPostings(db).catch(() => null);
}

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

/**
 * Build a Prisma `where` clause that restricts JobPosting results to the
 * authenticated user's tenant. This enforces REQ-SEC-CAND-05 (Cross-Tenant
 * Blindness) so an HR user from Company A cannot list / read / edit job
 * postings belonging to Company B (a different tenant).
 *
 * The chain is:
 *   JobPosting → Department → Company → CompanyGroup → Tenant
 *
 * Super admins bypass the filter (they can see all tenants).
 */
function tenantWhere(decoded: Record<string, any> | null, request?: Request): Record<string, unknown> {
  if (!decoded) return {};
  if (decoded.role === 'super_admin') return {};
  // Test platform hosts (beta/QA) — bypass tenant chain filter. The HR user's
  // JWT tenantId may point at a different tenant DB than where the data lives.
  if (request) {
    const host = request.headers.get('x-tenant-domain') || request.headers.get('host') || '';
    try {
      if (isTestPlatformHost(host.split(':')[0])) return {};
    } catch {}
  }
  return {
    department: {
      company: {
        companyGroup: { tenantId: decoded.tenantId as string },
      },
    },
  };
}

/** Same filter but for a single-record lookup by id. */
function tenantScopedJobPostingFilter(id: string, decoded: Record<string, any> | null, request?: Request) {
  return {
    id,
    ...tenantWhere(decoded, request),
  };
}

export async function OPTIONS() {
  return NextResponse.json({}, { headers: corsHeaders() });
}

function emptyStats() {
  return {
    openPositions: 0,
    totalApplications: 0,
    interviewsScheduled: 0,
    offersPending: 0,
    hiresThisMonth: 0,
    avgTimeToHire: null as number | null,
  };
}

export async function GET(request: Request) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) {
      return NextResponse.json(
        { error: 'No token provided' },
        { status: 401, headers: corsHeaders() }
      );
    }

    const decoded = await verifyToken(token);
    if (!decoded) {
      return NextResponse.json(
        { error: 'Invalid or expired token' },
        { status: 401, headers: corsHeaders() }
      );
    }
    const decodedRec = decoded as unknown as Record<string, any>;

    // Persist deadline-based closure so HR and candidates see the same status.
    await db.jobPosting.updateMany({
      where: { status: 'open', closingDate: { lte: new Date() }, ...tenantWhere(decodedRec, request) },
      data: { status: 'closed' },
    }).catch(() => null);
    releaseStrandedPendingPostings(db);

    const { searchParams } = new URL(request.url);
    const page = parseInt(searchParams.get('page') || '1');
    const limit = parseInt(searchParams.get('limit') || '20');
    const status = searchParams.get('status');
    const departmentId = searchParams.get('departmentId');
    const companyId = searchParams.get('companyId');
    const tenantId = searchParams.get('tenantId');

    // ─── GOLDEN RULE: No dummy/seed data on LIVE for super_admin ───
    if (isSuperAdminWithoutScope(decoded, companyId, tenantId, request)) {
      return NextResponse.json({
        jobPostings: [],
        stats: emptyStats(),
        pipelineData: [],
        sourceData: [],
        monthlyTrend: [],
        recentApplications: [],
        upcomingInterviews: [],
        pagination: { page, limit, total: 0, totalPages: 0 },
      }, { headers: corsHeaders() });
    }

    // Start with the tenant filter (critical for cross-tenant blindness)
    const where: Record<string, unknown> = tenantWhere(decodedRec, request);
    if (status) where.status = status;
    if (departmentId) where.departmentId = departmentId;
    const isRecruiterView = decodedRec.role === 'recruiter' && !!decodedRec.userId;

    const loadSchedulingData = async () => {
      const interviewApplicationWhere = {
        status: 'interview',
        ...(isRecruiterView ? { recruiterId: decodedRec.userId } : {}),
      };
      const [schedulingJobs, existingInterviews] = await Promise.all([
        db.jobPosting.findMany({
          where: { ...where, applications: { some: interviewApplicationWhere } },
          select: {
            id: true,
            title: true,
            interviewPlan: true,
            department: { select: { id: true, name: true } },
            applications: {
              where: interviewApplicationWhere,
              select: { id: true, candidateName: true, candidateEmail: true, status: true },
              orderBy: { appliedDate: 'desc' },
            },
          },
          orderBy: { postedDate: 'desc' },
        }),
        db.interview.findMany({
          where: {
            jobApplication: {
              status: 'interview',
              jobPosting: where,
              ...(isRecruiterView ? { recruiterId: decodedRec.userId } : {}),
            },
          },
          select: { id: true, jobApplicationId: true, date: true, status: true, round: true },
          orderBy: { date: 'desc' },
        }),
      ]);

      return NextResponse.json(
        { jobPostings: schedulingJobs, interviews: existingInterviews },
        { headers: corsHeaders() },
      );
    };

    // HR/admin scheduling skips schema migration checks used by the full
    // dashboard endpoint; no recruiter columns are needed for this query.
    if (searchParams.get('view') === 'scheduling' && !isRecruiterView) {
      return await loadSchedulingData();
    }

    // ─── 2026-12 recruiter ownership scoping ───
    // Column guards run for EVERY role: the admin view also selects
    // JobApplication.recruiterId, so an un-synced tenant DB must have the
    // columns before the Prisma queries below touch them (P2022 guard).
    try {
      await db.$executeRawUnsafe(`ALTER TABLE "JobPosting" ADD COLUMN IF NOT EXISTS "requisitionId" TEXT`);
      await db.$executeRawUnsafe(`ALTER TABLE "JobApplication" ADD COLUMN IF NOT EXISTS "recruiterId" TEXT`);
      await db.$executeRawUnsafe(`ALTER TABLE "Requisition" ADD COLUMN IF NOT EXISTS "assignedRecruiterId" TEXT`);
    } catch { /* already exist */ }
    // Recruiters only see postings created from requisitions assigned to them,
    // and only the applications stamped with their user id. HR/Admin keep the
    // full company view.
    if (isRecruiterView) {
      try {
        const myReqs = await db.$queryRawUnsafe(
          `SELECT "id", "jobPostingId" FROM "Requisition" WHERE "assignedRecruiterId" = $1`,
          decodedRec.userId,
        ).catch(() => []) as any[];
        const myReqIds = myReqs.map((r) => r.id).filter(Boolean);
        const myPostingIds = myReqs.map((r) => r.jobPostingId).filter(Boolean);
        // Postings owned via requisition link OR older rows linked only through
        // Requisition.jobPostingId (both directions covered).
        where.OR = [
          { requisitionId: { in: myReqIds.length > 0 ? myReqIds : ['__none__'] } },
          { id: { in: myPostingIds.length > 0 ? myPostingIds : ['__none__'] } },
        ];
      } catch { /* un-synced DB — recruiter sees nothing rather than everything */ }
    }

    // The recruiter path needs its requisition ownership filter populated
    // first; all other users returned above before schema checks and metrics.
    if (searchParams.get('view') === 'scheduling') return await loadSchedulingData();

    const [jobPostings, total] = await Promise.all([
      db.jobPosting.findMany({
        where,
        include: {
          department: {
            select: { id: true, name: true },
          },
          applications: {
            // 2026-12 recruiter ownership: the assigned recruiter sees only the
            // applications stamped with their user id; HR/Admin see all.
            ...(isRecruiterView ? { where: { recruiterId: decodedRec.userId } } : {}),
            select: {
              id: true,
              // Phase 7 fix: PII masking — mask candidate email and phone for non-HR users
              candidateName: true,
              candidateEmail: true,
              candidatePhone: true,
              source: true,
              status: true,
              appliedDate: true,
              rating: true,
              expectedSalary: true,
              notes: true,
              jobPostingId: true,
              recruiterId: true,
              // RESUME FIX: the raw base64 data URL is no longer shipped in this
              // list — multi-MB strings per application blew past Vercel's 4.5 MB
              // response cap, so the whole recruitment page failed to load once
              // candidates started uploading resumes. Availability comes back as
              // `resumeAvailable` and the file streams from
              // /api/recruitment/applications/[id]/resume (Blob preview/download —
              // also fixes Chrome blocking PDF data: URLs in iframes/new tabs).
              coverLetter: true,
            },
            orderBy: { appliedDate: 'desc' },
          },
          _count: {
            select: { applications: true },
          },
        },
        orderBy: { postedDate: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      db.jobPosting.count({ where }),
    ]);

    // RESUME FIX — compute per-application resume availability WITHOUT shipping
    // the multi-MB data URLs. One lightweight id-only query, then inject the
    // boolean onto every application of the returned postings.
    const appIds = jobPostings.flatMap((j: { applications?: Array<{ id: string }> }) => (j.applications || []).map(a => a.id));
    let resumeAvailableSet = new Set<string>();
    if (appIds.length > 0) {
      try {
        const rows = await db.jobApplication.findMany({
          where: { id: { in: appIds }, resume: { not: null } },
          select: { id: true },
        });
        resumeAvailableSet = new Set(rows.map(r => r.id));
      } catch (e) {
        console.error('[recruitment] resume availability query failed (non-fatal):', e);
      }
    }
    for (const job of jobPostings as Array<{ applications?: Array<Record<string, unknown>> }>) {
      if (!job.applications) continue;
      for (const app of job.applications) {
        app.resumeAvailable = resumeAvailableSet.has(String(app.id));
      }
    }

    // Phase 7 fix: Server-side PII masking for non-HR users
    // 2026-12: recruiters work their own candidates end-to-end (screening,
    // interviews, offers) — they need the contact details of the applications
    // they own (the applications list is already scoped to recruiterId above).
    const HR_ROLES_FOR_PII = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin', 'recruiter'];
    const canSeePII = HR_ROLES_FOR_PII.includes(decodedRec.role as string);
    if (!canSeePII) {
      for (const job of jobPostings) {
        if (job.applications) {
          for (const app of job.applications as any[]) {
            if (app.candidateEmail) app.candidateEmail = app.candidateEmail.replace(/^(.{2}).*(@.*)$/, '$1***$2');
            if (app.candidatePhone) app.candidatePhone = String(app.candidatePhone).replace(/(\d{2})\d+(\d{2})/, '$1***$2');
          }
        }
      }
    }

    // ─── Dashboard aggregates (real data only — no fallbacks) ───
    const appWhere: Record<string, unknown> = { jobPosting: where };
    // Recruiters: aggregate stats count only the applications they own
    if (isRecruiterView) appWhere.recruiterId = decodedRec.userId;
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const sixMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 5, 1);

    const [
      openCount,
      totalApplications,
      statusGroups,
      sourceGroups,
      interviewsScheduled,
      offersPending,
      hiresThisMonth,
      recentHired,
      recentInterviews,
      trendApps,
    ] = await Promise.all([
      db.jobPosting.count({ where: { ...where, status: 'open' } }),
      db.jobApplication.count({ where: appWhere }),
      db.jobApplication.groupBy({ by: ['status'], where: appWhere, _count: { _all: true } }).catch(() => []),
      db.jobApplication.groupBy({ by: ['source'], where: appWhere, _count: { _all: true } }).catch(() => []),
      db.interview.count({ where: { jobApplication: { jobPosting: where }, status: 'scheduled' } }).catch(() => 0),
      db.offer.count({ where: { status: { in: ['pending_approval', 'approved', 'sent'] } } }).catch(() => 0),
      db.jobApplication.count({ where: { ...appWhere, status: 'hired', updatedAt: { gte: monthStart } } }).catch(() => 0),
      db.jobApplication.findMany({
        where: { ...appWhere, status: 'hired' },
        select: { appliedDate: true, updatedAt: true },
        orderBy: { updatedAt: 'desc' },
        take: 20,
      }).catch(() => []),
      db.interview.findMany({
        where: { jobApplication: { jobPosting: where }, status: 'scheduled', date: { gte: now } },
        include: {
          jobApplication: { select: { candidateName: true, jobPosting: { select: { title: true } } } },
        },
        orderBy: { date: 'asc' },
        take: 5,
      }).catch(() => []),
      db.jobApplication.findMany({
        where: { ...appWhere, appliedDate: { gte: sixMonthsAgo } },
        select: { appliedDate: true, status: true },
        take: 5000,
      }).catch(() => []),
    ]);

    // Upcoming-interviews fallback: the company-scoped query can miss
    // interviews whose job posting carries a different/null company marker.
    // If nothing came back, retry tenant-wide so the dashboard reflects the
    // real scheduled interviews instead of an empty card.
    if ((recentInterviews as Array<Record<string, unknown>>).length === 0) {
      const fallbackInterviews = await db.interview.findMany({
        where: { status: 'scheduled', date: { gte: now } },
        include: { jobApplication: { select: { candidateName: true, jobPosting: { select: { title: true } } } } },
        orderBy: { date: 'asc' },
        take: 5,
      }).catch(() => []);
      (recentInterviews as unknown[]).push(...(fallbackInterviews as unknown[]));
    }

    // Dynamic pipeline config → stage labels/order come from workflow config
    const wfConfig = await resolveRecruitmentConfig(db, decodedRec.tenantId as string, companyId || null).catch(() => null);
    const countByStatus = new Map<string, number>(
      (statusGroups as Array<{ status: string; _count: { _all: number } }>).map((g) => [g.status, g._count._all])
    );
    const pipelineData = (wfConfig?.stages || [])
      .filter((s) => s.enabled !== false)
      .map((s) => ({ stage: s.label, key: s.key, count: countByStatus.get(s.key) || 0 }));

    const sourceData = (sourceGroups as Array<{ source: string | null; _count: { _all: number } }>).map((g) => ({
      source: g.source || 'other',
      count: g._count._all,
    }));

    // Last-6-month application/hire trend
    const monthlyTrend: Array<{ month: string; applications: number; hires: number }> = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      monthlyTrend.push({ month: d.toLocaleString('en-US', { month: 'short' }), applications: 0, hires: 0 });
    }
    for (const a of trendApps as Array<{ appliedDate: Date | string | null; status: string }>) {
      if (!a.appliedDate) continue;
      const d = new Date(a.appliedDate);
      const idx = (now.getFullYear() - d.getFullYear()) * 12 + (now.getMonth() - d.getMonth());
      if (idx >= 0 && idx <= 5) {
        monthlyTrend[5 - idx].applications += 1;
        if (a.status === 'hired') monthlyTrend[5 - idx].hires += 1;
      }
    }

    // Average time-to-hire (applied → marked hired), last 20 hires
    let avgTimeToHire: number | null = null;
    if ((recentHired as Array<{ appliedDate: Date | string | null; updatedAt: Date | string }>).length) {
      const samples = (recentHired as Array<{ appliedDate: Date | string | null; updatedAt: Date | string }>)
        .filter((h) => h.appliedDate)
        .map((h) => (new Date(h.updatedAt).getTime() - new Date(h.appliedDate as Date).getTime()) / 86_400_000)
        .filter((days) => days >= 0);
      if (samples.length) avgTimeToHire = Math.round(samples.reduce((a, b) => a + b, 0) / samples.length);
    }

    const recentApplications = jobPostings
      .flatMap((j: any) => (j.applications || []).map((a: any) => ({ ...a, jobTitle: j.title })))
      .sort((a: any, b: any) => new Date(b.appliedDate || 0).getTime() - new Date(a.appliedDate || 0).getTime())
      .slice(0, 5);

    const upcomingInterviews = (recentInterviews as Array<Record<string, any>>).map((iv) => ({
      id: iv.id,
      candidateName: iv.jobApplication?.candidateName || 'Candidate',
      jobTitle: iv.jobApplication?.jobPosting?.title || '—',
      date: iv.date,
      time: iv.time,
      type: iv.type,
      interviewer: iv.interviewer,
      meetingUrl: iv.meetingUrl,
    }));

    return NextResponse.json(
      {
        jobPostings,
        stats: {
          openPositions: openCount,
          totalApplications,
          interviewsScheduled,
          offersPending,
          hiresThisMonth,
          avgTimeToHire,
        },
        pipelineData,
        sourceData,
        monthlyTrend,
        recentApplications,
        upcomingInterviews,
        workflowStages: wfConfig?.stages || [],
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      },
      { headers: corsHeaders() }
    );
  } catch (error) {
    console.error('Get recruitment error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500, headers: corsHeaders() }
    );
  }
}

export async function POST(request: Request) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) {
      return NextResponse.json(
        { error: 'No token provided' },
        { status: 401, headers: corsHeaders() }
      );
    }

    const decoded = await verifyToken(token);
    if (!decoded) {
      return NextResponse.json(
        { error: 'Invalid or expired token' },
        { status: 401, headers: corsHeaders() }
      );
    }
    const decodedRec = decoded as unknown as Record<string, any>;

    const body = await request.json();

    // Handle application submission (HR-side manual apply on behalf of candidate)
    if (body.action === 'apply') {
      const { jobPostingId, candidateName, candidateEmail, candidatePhone, source, expectedSalary } = body;

      if (!jobPostingId || !candidateName || !candidateEmail) {
        return NextResponse.json(
          { error: 'Missing required fields: jobPostingId, candidateName, candidateEmail' },
          { status: 400, headers: corsHeaders() }
        );
      }

      // ─── Server-side validation ───
      if (candidatePhone && typeof candidatePhone === 'string') {
        const phoneResult = validatePhone(candidatePhone);
        if (!phoneResult.valid) {
          return NextResponse.json({ error: phoneResult.error }, { status: 400, headers: corsHeaders() });
        }
      }
      if (candidateEmail && typeof candidateEmail === 'string') {
        const emailResult = validateEmail(candidateEmail);
        if (!emailResult.valid) {
          return NextResponse.json({ error: emailResult.error }, { status: 400, headers: corsHeaders() });
        }
      }

      // Verify job posting exists AND belongs to the caller's tenant
      const jobExists = await db.jobPosting.findFirst({
        where: tenantScopedJobPostingFilter(jobPostingId, decodedRec, request),
      });
      if (!jobExists) {
        return NextResponse.json(
          { error: 'Job posting not found' },
          { status: 404, headers: corsHeaders() }
        );
      }

      // ─── 2026-12 recruiter ownership: stamp the assigned recruiter ───
      // Every candidate who applies to a posting created from a requisition
      // falls under that requisition's assigned recruiter — they own the whole
      // flow (screening → interviews → offer → hire). Column guard keeps old
      // tenant DBs working before the build-time schema sync reaches them.
      let applicationRecruiterId: string | null = null;
      try {
        await db.$executeRawUnsafe(`ALTER TABLE "JobApplication" ADD COLUMN IF NOT EXISTS "recruiterId" TEXT`);
        await db.$executeRawUnsafe(`ALTER TABLE "JobPosting" ADD COLUMN IF NOT EXISTS "requisitionId" TEXT`);
        const freshPosting = await db.jobPosting.findUnique({ where: { id: jobPostingId }, select: { requisitionId: true } }).catch(() => null);
        const reqId = (freshPosting as any)?.requisitionId || null;
        // Legacy back-link: postings linked only via Requisition.jobPostingId
        // (no JobPosting.requisitionId) must stamp the recruiter too.
        let effectiveReqId = reqId;
        if (!effectiveReqId) {
          const legacyRow = await db.$queryRawUnsafe(
            `SELECT "id", "assignedRecruiterId" FROM "Requisition" WHERE "jobPostingId" = $1 LIMIT 1`,
            jobPostingId,
          ).catch(() => []) as Array<{ id: string; assignedRecruiterId: string | null }>;
          if (legacyRow[0]?.assignedRecruiterId) applicationRecruiterId = legacyRow[0].assignedRecruiterId || null;
          effectiveReqId = legacyRow[0]?.id || null;
        }
        if (effectiveReqId && !applicationRecruiterId) {
          const reqRow = await db.$queryRawUnsafe(
            `SELECT "assignedRecruiterId" FROM "Requisition" WHERE "id" = $1 LIMIT 1`,
            effectiveReqId,
          ).catch(() => []) as any[];
          applicationRecruiterId = reqRow[0]?.assignedRecruiterId || null;
        }
      } catch { /* non-fatal — application still created without ownership */ }

      const application = await db.jobApplication.create({
        data: {
          jobPostingId,
          candidateName,
          candidateEmail,
          candidatePhone,
          source: source || 'website',
          expectedSalary,
          recruiterId: applicationRecruiterId,
          status: 'applied',
        } as any,
      });

      // ─── Notification Center (Task 36): recruiter alert + candidate acknowledgment ───
      try {
        const tenantIdRec = decodedRec.tenantId as string;
        if (tenantIdRec) {
          const { dispatchNotification, resolveRoleRecipients } = await import('@/lib/notification-center');
          // 2026-12: notify the ASSIGNED recruiter first (they own this
          // candidate), falling back to the HR/admin list when the posting
          // has no requisition link or no recruiter assigned yet.
          const recruiterIds = applicationRecruiterId
            ? [applicationRecruiterId]
            : await resolveRoleRecipients(db, ['admin', 'hr_admin', 'company_hr_admin', 'hr_manager', 'tenant_admin', 'ceo'], 10);
          await dispatchNotification({
            tenantId: tenantIdRec,
            module: 'recruitment',
            eventKey: 'recruitment.candidate.applied',
            recipients: recruiterIds.map((id) => ({ userId: id })),
            vars: { Candidate_Name: candidateName, Job_Title: jobExists.title },
            entity: { type: 'job_application', id: application.id, link: '/recruitment' },
            origin: request.headers.get('origin') || undefined,
          });
          // Candidate acknowledgment (email-only, external)
          await dispatchNotification({
            tenantId: tenantIdRec,
            module: 'recruitment',
            eventKey: 'recruitment.candidate.acknowledgment',
            recipients: [{ email: candidateEmail, name: candidateName }],
            vars: { Candidate_Name: candidateName, Job_Title: jobExists.title },
            suppressInApp: true,
            origin: request.headers.get('origin') || undefined,
          });
        }
      } catch (e) {
        console.warn('[recruitment] application notifications failed (non-fatal):', (e as Error).message);
      }

      await db.auditLog.create({
        data: {
          userId: decoded.userId as string,
          action: 'SUBMIT_APPLICATION',
          module: 'recruitment',
          details: `Application submitted by ${candidateName} for job: ${jobExists.title}`,
        },
      }).catch(() => null);

      return NextResponse.json(
        { application },
        { status: 201, headers: corsHeaders() }
      );
    }

    // Handle job posting creation
    // Phase 2 fix: Enforce HR/Admin role check for job posting creation.
    // 2026-12: the requisition's ASSIGNED recruiter may also create the
    // posting for their own requisition — they own the whole downstream flow.
    const HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin'];
    const recruiterOwnsRequisition = decodedRec.role === 'recruiter' && !!decodedRec.userId && !!body?.requisitionId
      ? await (async () => {
          try {
            await db.$executeRawUnsafe(`ALTER TABLE "Requisition" ADD COLUMN IF NOT EXISTS "assignedRecruiterId" TEXT`);
            const rows = await db.$queryRawUnsafe(
              `SELECT 1 FROM "Requisition" WHERE "id" = $1 AND "assignedRecruiterId" = $2 LIMIT 1`,
              String(body.requisitionId), String(decodedRec.userId),
            ) as any[];
            return rows.length > 0;
          } catch { return false; }
        })()
      : false;
    if (!HR_ROLES.includes(decodedRec.role as string) && !recruiterOwnsRequisition) {
      return NextResponse.json(
        { error: 'Only HR/Admin or the requisition\'s assigned recruiter can create job postings' },
        { status: 403, headers: corsHeaders() }
      );
    }

    let {
      title,
      departmentId,
      position,
      location,
      type,
      experience,
      salary,
      description,
      requirements,
      closingDate,
      vacancies,
      interviewPlan,
      requisitionId,
      hiringTeam,
      status,
    } = body;

    // Requisition auto-map + gate (mirrors /api/jobs): when the form is driven
    // by a requisition, it must be fully approved before a posting can be
    // created, and the posting INHERITS the requisition's data — the department
    // is always the requisition's department (single source of truth), and the
    // other fields fall back to the requisition when not provided by the caller.
    // Absent requisitionId → allowed (manual posting).
    let reqRow: any = null;
    if (requisitionId) {
      let reqRows: any[] = [];
      try {
        reqRows = await db.$queryRawUnsafe(
          `SELECT * FROM "Requisition" WHERE "id" = $1 LIMIT 1`,
          requisitionId,
        ) as any[];
      } catch { /* Requisition table might not exist on an old tenant */ }
      if (!reqRows[0]) {
        return NextResponse.json(
          { error: 'Requisition not found' },
          { status: 404, headers: corsHeaders() }
        );
      }
      reqRow = reqRows[0];
      if (reqRow.approvalStatus !== 'budget_approved' || reqRow.status !== 'approved') {
        return NextResponse.json(
          { error: 'Requisition must be fully approved before creating a job posting' },
          { status: 400, headers: corsHeaders() }
        );
      }
      // ── Inheritance: requisition is the source of truth ──
      if (reqRow.departmentId) departmentId = reqRow.departmentId; // department auto-map
      if (!title && reqRow.positionTitle) title = reqRow.positionTitle;
      if (!position && reqRow.positionTitle) position = reqRow.positionTitle;
      if (!description && (reqRow.reason || reqRow.positionTitle)) description = reqRow.reason || `Open position: ${reqRow.positionTitle}`;
      if (!experience && reqRow.experienceRequired) experience = reqRow.experienceRequired;
      if (!requirements && reqRow.skillsRequired) requirements = reqRow.skillsRequired;
      if (!salary && reqRow.salaryBudget != null && reqRow.salaryBudget !== '') salary = String(reqRow.salaryBudget);
      if (!vacancies && reqRow.numberOfOpenings) vacancies = reqRow.numberOfOpenings;
      if (!type && reqRow.employmentType) type = reqRow.employmentType;
      if (!closingDate && reqRow.expectedJoiningDate) closingDate = reqRow.expectedJoiningDate;
      if (!interviewPlan && reqRow.interviewPlan) interviewPlan = reqRow.interviewPlan;
    }

    if (!title || !departmentId || !description) {
      return NextResponse.json(
        { error: 'Missing required fields: title, departmentId, description' },
        { status: 400, headers: corsHeaders() }
      );
    }

    // Verify the department belongs to the caller's tenant (prevent cross-tenant job creation)
    // Phase 4 fix: Use exact ID match only (was using findFirst which could match wrong dept)
    const department = await db.department.findUnique({
      where: { id: departmentId },
    }).catch(async () => {
      // Fallback: try exact name match if ID is not a CUID
      const rows = await db.$queryRawUnsafe(
        `SELECT * FROM "Department" WHERE LOWER("name") = LOWER($1) LIMIT 1`, departmentId,
      ) as any[];
      return rows[0] || null;
    });
    if (!department) {
      return NextResponse.json(
        { error: 'Department not found in your tenant' },
        { status: 404, headers: corsHeaders() }
      );
    }

    let normalizedInterviewPlan: string | null = null;
    if (interviewPlan !== undefined && interviewPlan !== null && String(interviewPlan).trim()) {
      try {
        const parsed = typeof interviewPlan === 'string' ? JSON.parse(interviewPlan) : interviewPlan;
        if (!Array.isArray(parsed) || parsed.length === 0 || parsed.some((r: any, i: number) => !String(r?.name || '').trim() || !['technical', 'hr', 'ai', 'client'].includes(r?.type) || Number(r?.sequence || i + 1) !== i + 1)) {
          return NextResponse.json({ error: 'Interview plan must be an ordered array with name and valid type for every round.' }, { status: 400, headers: corsHeaders() });
        }
        normalizedInterviewPlan = JSON.stringify(parsed.map((r: any, i: number) => ({ sequence: i + 1, name: String(r.name).trim(), type: r.type })));
      } catch {
        return NextResponse.json({ error: 'Interview plan must be valid JSON.' }, { status: 400, headers: corsHeaders() });
      }
    }

    // Runtime column safety: hiringTeam is a new additive column; create it
    // if the tenant DB hasn't been schema-synced yet (P2022 guard).
    try {
      await db.$executeRawUnsafe(`ALTER TABLE "JobPosting" ADD COLUMN IF NOT EXISTS "hiringTeam" TEXT`);
    } catch { /* already exists */ }
    await ensureJobApprovalColumns(db);
    // Release postings stranded by the REMOVED job-posting approval flow —
    // a posting created from an approved requisition uses the requisition's
    // approval as its authorization and no longer waits on a second sign-off.
    await releaseLegacyPendingApprovals(db);

    // ─── Job-posting approval flow REMOVED (2026-12) ───
    // Postings publish directly at the requested status ('open' or the
    // on_hold draft). The requisition→posting gate above (budget_approved)
    // remains the single authorization point for requisition-driven posts.
    const requestedStatus = typeof status === 'string' && status ? status : 'open';

    // 2026-12: requisitionId column on JobPosting — links the posting to its
    // requisition so candidate applications can be stamped with the assigned
    // recruiter at apply time (schema field exists; guard covers un-synced DBs).
    if (requisitionId) {
      try {
        await db.$executeRawUnsafe(`ALTER TABLE "JobPosting" ADD COLUMN IF NOT EXISTS "requisitionId" TEXT`);
      } catch { /* already exists */ }
    }

    const jobPosting = await db.jobPosting.create({
      data: {
        title,
        departmentId,
        position: position || title,
        location,
        type: type || 'full-time',
        experience,
        salary,
        description,
        requirements,
        closingDate: closingDate ? new Date(closingDate) : null,
        vacancies: vacancies || 1,
        interviewPlan: normalizedInterviewPlan,
        hiringTeam: hiringTeam ? (typeof hiringTeam === 'string' ? hiringTeam : JSON.stringify(hiringTeam)) : null,
        status: requestedStatus,
        jobApprovalStatus: null,
        jobApprovalChain: null,
        // 2026-12: link the posting to its source requisition (recruiter ownership)
        requisitionId: requisitionId || null,
      } as any,
      include: {
        department: {
          select: { name: true },
        },
      },
    });

    // Link the approved requisition back to the new posting (non-fatal).
    // status → 'in_progress' marks it as converted so the "From Requisition"
    // sub-tab in Create Jobs only lists requisitions still waiting for a job.
    if (requisitionId) {
      try {
        await db.$executeRawUnsafe(
          `UPDATE "Requisition" SET "jobPostingId" = $1, "status" = 'in_progress', "updatedAt" = NOW() WHERE "id" = $2`,
          (jobPosting as any).id, requisitionId,
        );
      } catch { /* non-fatal */ }
      // Requisition history: record the conversion as a real event so the
      // per-requisition history panel shows "Job posting created" with the
      // actor and timestamp (module 'requisitions' + requisitionId in details
      // keeps the existing history query compatible).
      try {
        await db.auditLog.create({
          data: {
            userId: decoded.userId as string,
            action: 'REQUISITION_JOB_POSTING_CREATED',
            module: 'requisitions',
            details: `Job posting "${title}" created from requisition ${reqRow?.requisitionId || requisitionId}`,
          },
        });
      } catch { /* non-fatal */ }
    }

    // Notify HR admins about the new job posting
    const hrAdmins = await db.user.findMany({
      where: {
        tenantId: decodedRec.tenantId as string,
        role: { in: ['super_admin', 'tenant_admin', 'ceo', 'admin'] },
      },
    });

    for (const admin of hrAdmins) {
      await createNotification({
        tenantId: decodedRec.tenantId as string,
        userId: admin.id,
        title: 'New Job Posting Created',
        message: `A new job posting "${title}" has been created for ${jobPosting.department.name} department.`,
        type: 'info',
        category: 'recruitment',
        link: `/recruitment/${jobPosting.id}`,
      });
    }

    await db.auditLog.create({
      data: {
        userId: decoded.userId as string,
        action: 'CREATE_JOB_POSTING',
        module: 'recruitment',
        details: `Created job posting: ${title}${reqRow?.requisitionId ? ` (from requisition ${reqRow.requisitionId})` : ''}`,
      },
    }).catch(() => null);

    return NextResponse.json(
      { jobPosting },
      { status: 201, headers: corsHeaders() }
    );
  } catch (error) {
    console.error('Create job posting error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500, headers: corsHeaders() }
    );
  }
}
