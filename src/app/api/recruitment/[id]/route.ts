import { NextResponse } from 'next/server';
import { getDb, getPlatformDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';
import { isTestPlatformHost } from '@/lib/tenant-filter';
import { sendConfiguredEmail } from '@/lib/configured-email';
import { releaseLegacyPendingApprovals } from '@/lib/job-approval';

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

/**
 * Tenant-scoped where clause for JobPosting (enforces REQ-SEC-CAND-05).
 * Chain: JobPosting → Department → Company → CompanyGroup → Tenant.
 * Super admins bypass. Test platform hosts (beta/QA) also bypass — the HR
 * user's JWT tenantId may point at a different tenant DB than the one the
 * data actually lives in (the test-marqaitech tenant DB), so the strict
 * tenant filter would 404 valid records. On test hosts we trust the DB
 * routing (getDb already routes to the correct test tenant DB) and skip
 * the per-row tenant chain check.
 */
function tenantJobPostingFilter(id: string, decoded: Record<string, any> | null, request?: Request) {
  if (!decoded) return { id };
  if (decoded.role === 'super_admin') return { id };
  // Test platform hosts (beta, localhost) — bypass tenant chain filter
  if (request) {
    const host = request.headers.get('x-tenant-domain') || request.headers.get('host') || '';
    if (isTestPlatformHost(host.split(':')[0])) return { id };
  }
  return {
    id,
    department: {
      company: {
        companyGroup: { tenantId: decoded.tenantId as string },
      },
    },
  };
}

/** Tenant-scoped where clause for JobApplication (via JobPosting → Department → ... → Tenant). */
function tenantApplicationFilter(id: string, decoded: Record<string, any> | null, request?: Request) {
  if (!decoded) return { id };
  if (decoded.role === 'super_admin') return { id };
  // Test platform hosts — bypass tenant chain filter (same reason as above)
  if (request) {
    const host = request.headers.get('x-tenant-domain') || request.headers.get('host') || '';
    if (isTestPlatformHost(host.split(':')[0])) return { id };
  }
  return {
    id,
    jobPosting: {
      department: {
        company: {
          companyGroup: { tenantId: decoded.tenantId as string },
        },
      },
    },
  };
}

// BUG-REC-NO-ROLE-CHECK (QA 2026-12): PUT / PATCH / DELETE on this route had
// NO role check at all — any authenticated employee in the tenant could edit,
// publish or DELETE a job posting (cascading all of its applications) and
// move candidate stages. Gate them the same way POST gates creation:
// HR/Admin roles, or the requisition's assigned recruiter (they own the
// posting created from their requisition).
const MANAGE_POSTING_HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin'];

async function canManagePosting(
  db: { $executeRawUnsafe: (q: string, ...v: unknown[]) => Promise<number>; $queryRawUnsafe: (q: string, ...v: unknown[]) => Promise<Array<Record<string, unknown>>> },
  decoded: Record<string, unknown>,
  posting: { requisitionId?: string | null } | null,
): Promise<boolean> {
  if (!decoded) return false;
  if (MANAGE_POSTING_HR_ROLES.includes(String(decoded.role || ''))) return true;
  if (decoded.role === 'recruiter' && decoded.userId && posting?.requisitionId) {
    try {
      await db.$executeRawUnsafe(`ALTER TABLE "Requisition" ADD COLUMN IF NOT EXISTS "assignedRecruiterId" TEXT`);
      const rows = await db.$queryRawUnsafe(
        `SELECT 1 FROM "Requisition" WHERE "id" = $1 AND "assignedRecruiterId" = $2 LIMIT 1`,
        String(posting.requisitionId), String(decoded.userId),
      );
      return rows.length > 0;
    } catch { return false; }
  }
  return false;
}

export async function OPTIONS() {
  return NextResponse.json({}, { headers: corsHeaders() });
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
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

    const { id } = await params;
    const jobPosting = await db.jobPosting.findFirst({
      where: tenantJobPostingFilter(id, decodedRec, request),
      include: {
        department: {
          select: { id: true, name: true },
        },
        applications: {
          // ─── 2026-12 (user requirement): recruiter ownership scoping ───
          // Recruiters only see applications stamped with their own userId —
          // candidates of requisitions assigned to THEM. HR/Admin see all.
          ...(decodedRec.role === 'recruiter' && decodedRec.userId
            ? { where: { recruiterId: String(decodedRec.userId) } }
            : {}),
          // RESUME FIX (same as the list route): never ship the raw base64
          // resume in the payload — the applicant's profile shows
          // resumeAvailable and the file streams from
          // /api/recruitment/applications/[id]/resume.
          select: {
            id: true,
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
            coverLetter: true,
            resume: true,
          },
          orderBy: { appliedDate: 'desc' },
        },
        _count: {
          select: { applications: true },
        },
      },
    });

    if (!jobPosting) {
      return NextResponse.json(
        { error: 'Job posting not found' },
        { status: 404, headers: corsHeaders() }
      );
    }

    // ─── 2026-12 (user requirement): candidate-detail access gate ───
    // Only HR/Admin roles and recruiters may see application details
    // (name/email/phone). Recruiters are additionally scoped to their OWN
    // applications by the where-clause above; every other staff role
    // (employee, manager, finance, ...) gets an empty applications array.
    const CANDIDATE_DETAIL_HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin'];
    const canSeeCandidates = CANDIDATE_DETAIL_HR_ROLES.includes(String(decodedRec.role || ''))
      || (decodedRec.role === 'recruiter' && !!decodedRec.userId);
    if (!canSeeCandidates && jobPosting.applications) {
      (jobPosting as { applications?: unknown }).applications = [];
    }

    // RESUME FIX — swap the raw resume blob for a lightweight availability
    // boolean per application (the resume streams from its own endpoint).
    if (jobPosting.applications) {
      const apps = jobPosting.applications as Array<Record<string, unknown>>;
      for (const a of apps) {
        a.resumeAvailable = typeof a.resume === 'string' && a.resume.length > 0;
        delete a.resume;
      }
    }

    return NextResponse.json(
      { jobPosting },
      { headers: corsHeaders() }
    );
  } catch (error) {
    console.error('Get job posting error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500, headers: corsHeaders() }
    );
  }
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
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

    const { id } = await params;

    // Check if job posting exists AND belongs to caller's tenant
    const existing = await db.jobPosting.findFirst({
      where: tenantJobPostingFilter(id, decodedRec, request),
    });
    if (!existing) {
      return NextResponse.json(
        { error: 'Job posting not found' },
        { status: 404, headers: corsHeaders() }
      );
    }

    // BUG-REC-NO-ROLE-CHECK: PUT previously had NO role check.
    if (!(await canManagePosting(db, decodedRec, existing))) {
      return NextResponse.json(
        { error: 'Only HR/Admin or the requisition\'s assigned recruiter can edit or publish this job posting' },
        { status: 403, headers: corsHeaders() }
      );
    }

    const body = await request.json();
    const {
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
      hiringTeam,
      status,
      goLiveAt,
    } = body;

    // If moving to a new department, verify it's in the same tenant
    if (departmentId && departmentId !== existing.departmentId) {
      const newDept = await db.department.findFirst({
        where: {
          id: departmentId,
          company: {
            companyGroup: { tenantId: decodedRec.tenantId as string },
          },
        },
      });
      if (!newDept) {
        return NextResponse.json(
          { error: 'Target department not found in your tenant' },
          { status: 404, headers: corsHeaders() }
        );
      }
    }

    const updateData: Record<string, unknown> = {};
    if (title !== undefined) updateData.title = title;
    if (departmentId !== undefined) updateData.departmentId = departmentId;
    if (position !== undefined) updateData.position = position;
    if (location !== undefined) updateData.location = location;
    if (type !== undefined) updateData.type = type;
    if (experience !== undefined) updateData.experience = experience;
    if (salary !== undefined) updateData.salary = salary;
    if (description !== undefined) updateData.description = description;
    if (requirements !== undefined) updateData.requirements = requirements;
    if (vacancies !== undefined) updateData.vacancies = parseInt(String(vacancies)) || 1;
    if (closingDate !== undefined) updateData.closingDate = closingDate ? new Date(closingDate) : null;
    if (status !== undefined) updateData.status = status;
    if (interviewPlan !== undefined) {
      try {
        const parsed = typeof interviewPlan === 'string' ? JSON.parse(interviewPlan) : interviewPlan;
        if (!Array.isArray(parsed) || parsed.length === 0 || parsed.some((r: any) => !String(r?.name || '').trim() || !['technical', 'hr', 'ai', 'client'].includes(r?.type))) throw new Error('invalid');
        updateData.interviewPlan = JSON.stringify(parsed.map((r: any, i: number) => ({ sequence: i + 1, name: String(r.name).trim(), type: r.type })));
      } catch {
        return NextResponse.json({ error: 'Interview plan must be a valid non-empty JSON array with name and type for every round.' }, { status: 400, headers: corsHeaders() });
      }
    }

    if (hiringTeam !== undefined) {
      updateData.hiringTeam = hiringTeam ? (typeof hiringTeam === 'string' ? hiringTeam : JSON.stringify(hiringTeam)) : null;
    }

    // ─── Edit lock REMOVED (2026-12) ───
    // The lock existed only for the job-posting approval flow, which has been
    // removed: a posting created from an approved requisition is authorized by
    // that requisition's approval, and HR edits publish directly. All postings
    // are editable by authorized roles again (same rule as requisitions).

    // ─── Approval routing on save REMOVED ───
    // Saving an edit no longer re-enters any approval chain — the update is
    // applied exactly as submitted (draft stays draft, open publishes).

    // Runtime column safety: hiringTeam is a new additive column; create it
    // if the tenant DB hasn't been schema-synced yet (P2022 guard).
    try {
      await db.$executeRawUnsafe(`ALTER TABLE "JobPosting" ADD COLUMN IF NOT EXISTS "hiringTeam" TEXT`);
    } catch { /* already exists */ }

    // Fix-6 (2026-12): scheduled publishing — a PUT may store the posting as
    // status 'scheduled' with goLiveAt = the recruiter's chosen slot (the
    // recruitment GET flips it to 'open' once the slot passes). Validate the
    // pair: 'scheduled' requires a FUTURE goLiveAt; going live now clears it.
    if (goLiveAt !== undefined || status === 'scheduled') {
      try {
        await db.$executeRawUnsafe(`ALTER TABLE "JobPosting" ADD COLUMN IF NOT EXISTS "goLiveAt" TIMESTAMP(3)`);
      } catch { /* already exists */ }
      if (status === 'scheduled') {
        const when = goLiveAt ? new Date(goLiveAt) : null;
        if (!when || Number.isNaN(when.getTime()) || when.getTime() <= Date.now()) {
          return NextResponse.json(
            { error: 'A scheduled publish needs a valid future date and time' },
            { status: 400, headers: corsHeaders() }
          );
        }
        updateData.goLiveAt = when;
      } else if (goLiveAt !== undefined) {
        updateData.goLiveAt = goLiveAt ? new Date(goLiveAt) : null;
      }
    }

    const jobPosting = await db.jobPosting.update({
      where: { id },
      data: updateData,
      include: {
        department: {
          select: { id: true, name: true },
        },
      },
    });

    await db.auditLog.create({
      data: {
        userId: decoded.userId as string,
        action: 'UPDATE_JOB_POSTING',
        module: 'recruitment',
        details: `Updated job posting: ${jobPosting.title}`,
      },
    }).catch(() => null);

    // ─── BUG-JOB-PUBLISH-NOTIF (QA 2026-12, user requirement "all notification") ───
    // The publish screen promises "Who gets notified: hiring manager · you
    // (assigned)" — deliver on it. When a posting goes live (status → 'open'),
    // notify the requisition's assigned recruiter and hiring manager.
    if (updateData.status === 'open') {
      try {
        const reqRows = jobPosting.requisitionId
          ? await db.$queryRawUnsafe(
              `SELECT "assignedRecruiterId", "hiringManagerId" FROM "Requisition" WHERE "id" = $1 LIMIT 1`,
              String(jobPosting.requisitionId),
            ) as Array<{ assignedRecruiterId: string | null; hiringManagerId: string | null }>
          : [];
        const req = reqRows?.[0];
        const recipientIds = Array.from(new Set([req?.assignedRecruiterId, req?.hiringManagerId]
          .filter((v): v is string => !!v)));
        if (recipientIds.length > 0) {
          // Keep only ids that resolve to real users (hiringManagerId may point
          // at an employee row on some tenants — skip those silently).
          const users = await db.user.findMany({
            where: { id: { in: recipientIds }, status: 'active' },
            select: { id: true },
          });
          if (users.length > 0) {
            const { dispatchNotification } = await import('@/lib/notification-center');
            await dispatchNotification({
              tenantId: decoded.tenantId as string,
              module: 'recruitment',
              eventKey: 'recruitment.job.posted',
              recipients: users.map((u) => ({ userId: u.id })),
              vars: {
                Job_Title: jobPosting.title,
                Department: jobPosting.department?.name || '—',
                Published_By: String(decoded.name || decoded.email || 'HR'),
              },
              entity: { type: 'job_posting', id, link: `/recruitment/${id}` },
              origin: request.headers.get('origin') || undefined,
            }).catch(() => null);
          }
        }
      } catch { /* publish notification is best-effort — never block the publish */ }
    }

    return NextResponse.json(
      { jobPosting, resubmitted: false },
      { headers: corsHeaders() }
    );
  } catch (error) {
    console.error('Update job posting error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500, headers: corsHeaders() }
    );
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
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

    const { id } = await params;
    const body = await request.json();
    const { status, feedback, aiFeedbackDraft, recruiterNotes, tags } = body;

    // Try to update as job posting first (tenant-scoped)
    const jobPosting = await db.jobPosting.findFirst({
      where: tenantJobPostingFilter(id, decodedRec, request),
    });
    if (jobPosting) {
      // BUG-REC-NO-ROLE-CHECK: PATCH on a posting previously had NO role check
      // (any authenticated employee could publish/close/hold a posting).
      if (!(await canManagePosting(db, decodedRec, jobPosting))) {
        return NextResponse.json(
          { error: 'Only HR/Admin or the requisition\'s assigned recruiter can update this job posting' },
          { status: 403, headers: corsHeaders() }
        );
      }
      const updateData: Record<string, unknown> = {};
      if (status !== undefined) updateData.status = status;

      // Publishing ('open') is direct now — the job-posting approval flow was
      // removed (2026-12). The requisition→posting gate (budget_approved) in
      // the POST handler remains the only approval-related check.
      releaseLegacyPendingApprovals(db).catch(() => null);

      const updated = await db.jobPosting.update({
        where: { id },
        data: updateData,
        include: {
          department: {
            select: { id: true, name: true },
          },
        },
      });

      return NextResponse.json(
        { jobPosting: updated },
        { headers: corsHeaders() }
      );
    }

    // Try to update as application (tenant-scoped via jobPosting → department → company → group → tenant)
    const application = await db.jobApplication.findFirst({
      where: tenantApplicationFilter(id, decodedRec, request),
    });
    if (application) {
      // GAP FIX #10: Add 'withdrawn' and 'talent_pool' to valid statuses
      const validStatuses = ['applied', 'screening', 'shortlisted', 'interview', 'interview_completed', 'offered', 'offer_accepted', 'offer_declined', 'offer_expired', 'preboarding', 'bgv_in_progress', 'bgv_passed', 'hired', 'rejected', 'withdrawn', 'talent_pool'];
      if (status !== undefined && !validStatuses.includes(status)) {
        return NextResponse.json(
          { error: `Invalid status. Must be one of: ${validStatuses.join(', ')}` },
          { status: 400, headers: corsHeaders() }
        );
      }

      // Acceptance, preboarding, BGV and hiring stages are controlled by
      // their domain actions; they must not be set from the generic stage
      // transition (Find Candidates "Move to Offer" etc.).
      //
      // 'offered' IS reachable from here, but only from the Interview stage
      // (interview / interview_completed) — that is the Find Candidates
      // "Move to Offer" flow. After the move, HR creates + releases the
      // actual offer from the Offer Management tab (the offers API requires
      // the application to be in 'offered' status). Everything below Offer
      // (accepted / declined / expired / preboarding / BGV / hired) remains
      // strictly action-driven.
      const actionDrivenStatuses = ['offer_accepted', 'offer_declined', 'offer_expired', 'preboarding', 'bgv_in_progress', 'bgv_passed', 'hired'];
      if (status !== undefined && actionDrivenStatuses.includes(status) && status !== application.status) {
        return NextResponse.json(
          { error: `${status} is controlled by its workflow action. Use Offer Management, Preboarding, or BGV actions instead.` },
          { status: 409, headers: corsHeaders() },
        );
      }

      // Phase 7 fix: Prevent invalid status transitions
      // 'offered' can only be reached from the Interview stage.
      if (status === 'offered' && !['interview', 'interview_completed', 'offered', 'hired'].includes(application.status)) {
        return NextResponse.json(
          {
            error: `Cannot move to Offered without completing the Interview stage first (current status: ${application.status}). Move the candidate to Interview first, then complete the interview rounds.`,
            code: 'OFFER_REQUIRES_INTERVIEW_STAGE',
          },
          { status: 400, headers: corsHeaders() }
        );
      }
      // Offer gate: when the job defines an interview plan, every configured
      // round must be completed before the candidate can advance to Offer.
      if (status === 'offered' && ['interview', 'interview_completed'].includes(application.status)) {
        try {
          const planRows = await db.$queryRawUnsafe(
            `SELECT jp."interviewPlan" FROM "JobPosting" jp WHERE jp."id" = $1 LIMIT 1`,
            application.jobPostingId,
          ) as any[];
          const rawPlan = planRows[0]?.interviewPlan;
          if (rawPlan) {
            const plan = typeof rawPlan === 'string' ? JSON.parse(rawPlan) : rawPlan;
            const requiredRounds = Array.isArray(plan) ? plan.length : 0;
            const completedRows = await db.$queryRawUnsafe(
              `SELECT "round", "status", "hrDecision" FROM "Interview" WHERE "jobApplicationId" = $1 AND "status" = 'completed' ORDER BY "round" ASC`,
              application.id,
            ) as any[];
            const completedRounds = new Set(completedRows.map((r: any) => Number(r.round || 1)));
            const missing = Array.from({ length: requiredRounds }, (_, i) => i + 1).filter((round) => !completedRounds.has(round));
            if (missing.length > 0) {
              return NextResponse.json({
                error: `Cannot move to Offered. Complete all configured interview rounds first (from the Interviews page: mark each round completed). Missing rounds: ${missing.join(', ')}.`,
                code: 'INTERVIEW_PLAN_INCOMPLETE',
                missingRounds: missing,
              }, { status: 409, headers: corsHeaders() });
            }
          }
        } catch (e) {
          console.warn('[Recruitment PATCH] interview plan gate failed:', e instanceof Error ? e.message : e);
        }
      }
      if (status === 'hired' && !['bgv_passed', 'hired'].includes(application.status)) {
        return NextResponse.json(
          { error: 'Cannot move to Hired until BGV has passed. Current status: ' + application.status },
          { status: 400, headers: corsHeaders() }
        );
      }

      // Task 166/167: idempotency — don't re-update DB if status is the same,
      // BUT still send the candidate email (the user might be re-triggering the
      // notification manually). Only skip the DB write, not the email.
      const isSameStatus = status !== undefined && status === application.status;
      if (isSameStatus) {
        // Skip the DB update but continue to the email notification below.
        // Set 'updated' to the existing application so the email code has the data.
        const updated = application;
        // Task 166/167: notify the candidate of status change (email)
        if (status !== undefined && updated.candidateEmail) {
          try {
            const { sendEmail } = await import('@/lib/email');
            const { sendTenantEmail } = await import('@/lib/notification-channels');
            const statusLabels: Record<string, string> = {
              screening: 'Under Screening',
              shortlisted: 'Shortlisted',
              interview: 'Selected for Interview',
              interview_completed: 'Interview Completed',
              offered: 'Offer Extended',
              offer_accepted: 'Offer Accepted — Awaiting Preboarding',
              offer_declined: 'Offer Declined',
              offer_expired: 'Offer Expired',
              preboarding: 'Preboarding – BGV Pending',
              bgv_in_progress: 'BGV In Progress',
              bgv_passed: 'BGV Passed',
              hired: 'Hired',
              rejected: 'Rejected',
            };
            const statusLabel = statusLabels[status] || status;
            let jobTitle = 'the position';
            try {
              const jobRows = await db.$queryRawUnsafe(
                `SELECT jp."title" FROM "JobPosting" jp
                 JOIN "JobApplication" ja ON ja."jobPostingId" = jp."id"
                 WHERE ja."id" = $1 LIMIT 1`, id,
              ) as any[];
              if (jobRows[0]?.title) jobTitle = jobRows[0].title;
            } catch {}

            let emailSent = false;
            let emailError = '';
            // Template-driven status email (Notification Center; admin-editable).
            // The helper internally falls back to tenant SMTP on failure.
            try {
              const emailRes = await sendConfiguredEmail({
                db, tenantId: String(decoded.tenantId || ''),
                module: 'recruitment', eventKey: 'recruitment.candidate.status_changed',
                to: updated.candidateEmail,
                toName: updated.candidateName || undefined,
                vars: {
                  Candidate_Name: updated.candidateName || 'Candidate',
                  Job_Title: jobTitle,
                  New_Status: statusLabel,
                  Reason: status === 'rejected' ? 'We appreciate your interest and wish you the best in your job search.' : status === 'interview' ? 'Please watch for further communication regarding interview scheduling.' : status === 'offered' ? 'Congratulations! Please check your email for offer details.' : '',
                  Portal_Url: `${process.env.NEXT_PUBLIC_APP_URL || ''}/candidate-portal`,
                },
                entityType: 'job_application', entityId: String(id), entityLink: '/recruitment',
                status: status === 'rejected' ? 'warning' : status === 'hired' ? 'approved' : 'info',
              });
              emailSent = emailRes.sent;
              emailError = emailRes.error || emailRes.skipped || '';
            } catch (e) { emailError = e instanceof Error ? e.message : String(e); }
            console.log(`[Recruitment PATCH] Candidate email (re-send) to ${updated.candidateEmail}: ${emailSent ? 'SENT' : 'FAILED'} — ${emailError}`);
          } catch (emailErr) {
            console.warn('[Recruitment PATCH] Candidate email failed (non-fatal):', emailErr instanceof Error ? emailErr.message : emailErr);
          }
        }
        return NextResponse.json(
          { application, message: 'Status unchanged — notification re-sent' },
          { headers: corsHeaders() }
        );
      }

      const updateData: Record<string, unknown> = {};
      if (status !== undefined) updateData.status = status;
      // AI-generated rejection feedback stored as JSON in `notes` field
      // (REQ-STAT-05/06 — HR can review the AI draft before publishing)
      if (aiFeedbackDraft !== undefined) {
        updateData.notes = JSON.stringify({
          ...(application.notes ? tryParseNotes(application.notes) : {}),
          aiFeedbackDraft,
          aiFeedbackReviewed: false,
          aiFeedbackPublishedAt: null,
        });
      }
      if (feedback !== undefined) {
        // HR has approved + published the AI feedback
        updateData.notes = JSON.stringify({
          ...(application.notes ? tryParseNotes(application.notes) : {}),
          aiFeedback: feedback,
          aiFeedbackReviewed: true,
          aiFeedbackPublishedAt: new Date().toISOString(),
        });
      }
      // Find Candidates redesign — recruiter notes + tags persist inside the
      // notes JSON next to the AI feedback keys. tryParseNotes keeps legacy
      // plain-text notes under `raw`, and merges compose with the aiFeedback
      // blocks above, so no existing data is lost.
      if (recruiterNotes !== undefined || tags !== undefined) {
        const baseNotes = (updateData.notes
          ? tryParseNotes(updateData.notes as string)
          : application.notes ? tryParseNotes(application.notes) : {}) as Record<string, unknown>;
        const nextNotes: Record<string, unknown> = { ...baseNotes };
        if (recruiterNotes !== undefined) nextNotes.recruiterNotes = recruiterNotes;
        if (tags !== undefined) nextNotes.tags = tags;
        updateData.notes = JSON.stringify(nextNotes);
      }

      const updated = await db.jobApplication.update({
        where: { id },
        data: updateData,
      });

      await db.auditLog.create({
        data: {
          userId: decoded.userId as string,
          action: 'UPDATE_APPLICATION_STATUS',
          module: 'recruitment',
          details: `Updated application status for ${updated.candidateName} to ${status}`,
        },
      }).catch(() => null);

      // Task 166/167: notify the candidate of status change (email)
      if (status !== undefined && updated.candidateEmail) {
        try {
          const { sendEmail } = await import('@/lib/email');
          const { sendTenantEmail } = await import('@/lib/notification-channels');
          const statusLabels: Record<string, string> = {
            screening: 'Under Screening',
            shortlisted: 'Shortlisted',
            interview: 'Selected for Interview',
            interview_completed: 'Interview Completed',
              offered: 'Offer Extended',
              offer_accepted: 'Offer Accepted — Awaiting Preboarding',
              offer_declined: 'Offer Declined',
              offer_expired: 'Offer Expired',
            preboarding: 'Preboarding – BGV Pending',
            bgv_in_progress: 'BGV In Progress',
            bgv_passed: 'BGV Passed',
            hired: 'Hired',
            rejected: 'Rejected',
          };
          const statusLabel = statusLabels[status] || status;
          // Fetch the job title via RAW SQL (jobPosting variable might be null)
          let jobTitle = 'the position';
          try {
            const jobRows = await db.$queryRawUnsafe(
              `SELECT jp."title" FROM "JobPosting" jp
               JOIN "JobApplication" ja ON ja."jobPostingId" = jp."id"
               WHERE ja."id" = $1 LIMIT 1`, id,
            ) as any[];
            if (jobRows[0]?.title) jobTitle = jobRows[0].title;
          } catch {}

          // Template-driven status email (Notification Center; admin-editable).
          // The helper internally falls back to tenant SMTP on failure.
          let emailSent = false;
          let emailError = '';
          try {
            const emailRes = await sendConfiguredEmail({
              db, tenantId: String(decoded.tenantId || ''),
              module: 'recruitment', eventKey: 'recruitment.candidate.status_changed',
              to: updated.candidateEmail,
              toName: updated.candidateName || undefined,
              vars: {
                Candidate_Name: updated.candidateName || 'Candidate',
                Job_Title: jobTitle,
                New_Status: statusLabel,
                Reason: status === 'rejected' ? 'We appreciate your interest and wish you the best in your job search.' : status === 'interview' ? 'Please watch for further communication regarding interview scheduling.' : status === 'offered' ? 'Congratulations! Please check your email for offer details.' : '',
                Portal_Url: `${process.env.NEXT_PUBLIC_APP_URL || ''}/candidate-portal`,
              },
              entityType: 'job_application', entityId: String(id), entityLink: '/recruitment',
              status: status === 'rejected' ? 'warning' : status === 'hired' ? 'approved' : 'info',
            });
            emailSent = emailRes.sent;
            emailError = emailRes.error || emailRes.skipped || '';
          } catch (e) {
            emailError = e instanceof Error ? e.message : String(e);
          }
          console.log(`[Recruitment PATCH] Candidate email to ${updated.candidateEmail}: ${emailSent ? 'SENT' : 'FAILED'} — ${emailError}`);
        } catch (emailErr) {
          console.warn('[Recruitment PATCH] Candidate email failed (non-fatal):', emailErr instanceof Error ? emailErr.message : emailErr);
        }
      }

      // C-23: Auto-sync referral status with the new application status.
      // Finds any Referral rows matching this candidate's email and advances
      // them to match (interviewed / offered / hired + bonus / rejected).
      if (status && updated.candidateEmail) {
        try {
          const { syncReferralStatus } = await import('@/lib/referral-sync');
          // Fetch the job title for the email body
          let jobTitle = 'the position';
          try {
            const jobRows = await db.$queryRawUnsafe(
              `SELECT jp."title" FROM "JobPosting" jp
               JOIN "JobApplication" ja ON ja."jobPostingId" = jp."id"
               WHERE ja."id" = $1 LIMIT 1`, id,
            ) as Array<{ title: string }>;
            if (jobRows[0]?.title) jobTitle = jobRows[0].title;
          } catch {}
          const origin = new URL(request.url).origin;
          await syncReferralStatus(db, String(decoded.tenantId || ''), updated.candidateEmail, status, jobTitle, { origin });
        } catch (e) {
          console.warn('[Recruitment PATCH] Referral sync failed (non-fatal):', e instanceof Error ? e.message : e);
        }
      }

      return NextResponse.json(
        { application: updated },
        { headers: corsHeaders() }
      );
    }

    return NextResponse.json(
      { error: 'Record not found' },
      { status: 404, headers: corsHeaders() }
    );
  } catch (error) {
    console.error('Patch recruitment error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500, headers: corsHeaders() }
    );
  }
}

function tryParseNotes(s: string): Record<string, unknown> {
  try { return JSON.parse(s) as Record<string, unknown>; } catch { return { raw: s }; }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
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

    const { id } = await params;

    // Check if job posting exists AND belongs to caller's tenant
    const existing = await db.jobPosting.findFirst({
      where: tenantJobPostingFilter(id, decodedRec, request),
      include: { _count: { select: { applications: true } } },
    });
    if (!existing) {
      return NextResponse.json(
        { error: 'Job posting not found' },
        { status: 404, headers: corsHeaders() }
      );
    }

    // BUG-REC-NO-ROLE-CHECK: DELETE previously had NO role check — any
    // authenticated employee could delete a posting and cascade-erase every
    // application on it.
    if (!(await canManagePosting(db, decodedRec, existing))) {
      return NextResponse.json(
        { error: 'Only HR/Admin or the requisition\'s assigned recruiter can delete this job posting' },
        { status: 403, headers: corsHeaders() }
      );
    }

    // Delete associated applications first
    await db.jobApplication.deleteMany({
      where: { jobPostingId: id },
    });

    // Delete the job posting
    await db.jobPosting.delete({
      where: { id },
    });

    // BUG-REC-DELETE-ORPHANS-REQ (QA 2026-12): when the deleted posting was
    // created from a requisition, the requisition stayed stuck at
    // status='in_progress' with a dangling jobPostingId pointing at the
    // deleted row — the assigned recruiter could then NEVER create the
    // posting again (POST gate 400s "Requisition must be fully approved").
    // Release the requisition back to its approved state so the flow can be
    // redone, and only when no OTHER posting still references it.
    if (existing.requisitionId) {
      const deletedReqId: string = existing.requisitionId;
      try {
        const other = await db.jobPosting.findFirst({ where: { requisitionId: deletedReqId } });
        if (!other) {
          await db.$executeRawUnsafe(
            `UPDATE "Requisition" SET "jobPostingId" = NULL, "status" = CASE WHEN "status" = 'in_progress' THEN 'approved' ELSE "status" END, "updatedAt" = NOW() WHERE "id" = $1`,
            deletedReqId,
          );
        }
      } catch { /* non-fatal — never block the delete itself */ }
    }

    await db.auditLog.create({
      data: {
        userId: decoded.userId as string,
        action: 'DELETE_JOB_POSTING',
        module: 'recruitment',
        details: `Deleted job posting: ${existing.title}`,
      },
    }).catch(() => null);

    return NextResponse.json(
      { message: 'Job posting deleted successfully' },
      { headers: corsHeaders() }
    );
  } catch (error) {
    console.error('Delete job posting error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500, headers: corsHeaders() }
    );
  }
}
