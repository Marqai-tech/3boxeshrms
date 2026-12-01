import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';
import { createNotification, sendNotificationEmail } from '@/lib/notifications';
import { sendConfiguredEmail } from '@/lib/configured-email';

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

export async function OPTIONS() {
  return NextResponse.json({}, { headers: corsHeaders() });
}

/**
 * Task 167: Interview scheduling API
 *
 * GET  /api/interviews — list interviews (filter by jobApplicationId, status, type, scope=mine)
 * POST /api/interviews — schedule a new interview
 *   Body: { jobApplicationId, type, date, time, duration, location, meetingUrl, panelMemberIds: string[] }
 *   - Creates Interview row
 *   - Stores panel member IDs in the interviewer field as comma-separated string
 *   - Notifies each panel member (in-app + email)
 *   - Updates JobApplication.status to 'interview'
 */
export async function GET(req: NextRequest) {
  const db = await getDb(req);
  try {
    const token = getTokenFromHeaders(req as unknown as Request);
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid token' }, { status: 401, headers: corsHeaders() });

    const url = new URL(req.url);
    const jobApplicationId = url.searchParams.get('jobApplicationId');
    const status = url.searchParams.get('status');
    const type = url.searchParams.get('type');
    const scope = url.searchParams.get('scope'); // 'mine' = interviews where I'm a panelist

    // Task 167: use RAW SQL for schema-drift resilience
    let sql = `SELECT i.*, ja."candidateName", ja."candidateEmail", jp."title" AS "jobTitle",
                      CASE WHEN jp."interviewPlan" IS NULL OR jp."interviewPlan" = '' THEN 0
                           ELSE jsonb_array_length(jp."interviewPlan"::jsonb) END AS "planTotal"
               FROM "Interview" i
               LEFT JOIN "JobApplication" ja ON ja."id" = i."jobApplicationId"
               LEFT JOIN "JobPosting" jp ON jp."id" = ja."jobPostingId"
               WHERE 1=1`;
    const params: unknown[] = [];
    let pIdx = 1;

    if (jobApplicationId) { sql += ` AND i."jobApplicationId" = $${pIdx++}`; params.push(jobApplicationId); }
    if (status) { sql += ` AND i."status" = $${pIdx++}`; params.push(status); }
    if (type) { sql += ` AND i."type" = $${pIdx++}`; params.push(type); }

    // 'mine' scope: interviews where the current user is a panel member.
    // InterviewPanelMember is the source of truth (confirmations + feedback
    // hang off it). The comma-separated `interviewer` column is only a
    // fallback for legacy rows — its sync (POST/replace-panel) is best-effort
    // try/catch, so a failed/stale sync would otherwise HIDE a panelist's
    // interview from their tab: they could not attend or give feedback even
    // though the panel row exists in the DB. When an interview has panel rows
    // the table decides; only interviews with no rows at all fall back to the
    // legacy string.
    if (scope === 'mine' && decoded.userId) {
      // Resolve the caller's email: in some tenants the platform User copy and
      // the tenant User copy carry DIFFERENT ids for the same person, so the
      // panel row (tenant id) can never equal the JWT userId — match by email
      // too, mirroring the UI's myPanel() safety net.
      const myEmailRows = await db.$queryRawUnsafe(
        `SELECT "email" FROM "User" WHERE "id" = $1 LIMIT 1`,
        decoded.userId,
      ).catch(() => [] as any[]) as any[];
      const myEmail = String(myEmailRows[0]?.email || '').toLowerCase().trim();
      const hasPanelTable = ((await db.$queryRawUnsafe(
        `SELECT to_regclass('public."InterviewPanelMember"') AS t`,
      ).catch(() => [] as any[])) as any[])[0]?.t != null;
      if (hasPanelTable && myEmail) {
        sql += ` AND ( EXISTS (SELECT 1 FROM "InterviewPanelMember" pmx
                               WHERE pmx."interviewId" = i."id"
                                 AND ( pmx."userId" = $${pIdx++}
                                    OR EXISTS (SELECT 1 FROM "User" ux
                                                WHERE ux."id" = pmx."userId"
                                                  AND LOWER(ux."email") = $${pIdx++}) ))
                     OR ( NOT EXISTS (SELECT 1 FROM "InterviewPanelMember" pmy
                                       WHERE pmy."interviewId" = i."id")
                           AND i."interviewer" LIKE $${pIdx++} ) )`;
        params.push(decoded.userId, myEmail, `%${decoded.userId}%`);
      } else if (hasPanelTable) {
        sql += ` AND ( EXISTS (SELECT 1 FROM "InterviewPanelMember" pmx
                               WHERE pmx."interviewId" = i."id" AND pmx."userId" = $${pIdx++})
                     OR ( NOT EXISTS (SELECT 1 FROM "InterviewPanelMember" pmy
                                       WHERE pmy."interviewId" = i."id")
                           AND i."interviewer" LIKE $${pIdx++} ) )`;
        params.push(decoded.userId, `%${decoded.userId}%`);
      } else {
        sql += ` AND i."interviewer" LIKE $${pIdx++}`;
        params.push(`%${decoded.userId}%`);
      }
    }

    sql += ` ORDER BY i."date" DESC, i."time" DESC LIMIT 100`;

    const interviews = await db.$queryRawUnsafe(sql, ...params).catch(() => []) as any[];

    // ─── Interviewer auto-enable (scope=mine backfill) ───
    // "Until an interview is scheduled, the My Interviews tab is inactive for
    // the employee": if this user IS a panel member on an existing interview
    // (scheduled before the toggle feature existed), flip User.isInterviewer
    // to true so the sidebar tab activates. HR's explicit OFF only wins when
    // no scheduled interview references them — i.e., we never un-flag here.
    if (scope === 'mine' && decoded.userId && interviews.length > 0) {
      try {
        await db.$executeRawUnsafe(
          `ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "isInterviewer" BOOLEAN NOT NULL DEFAULT false`
        ).catch(() => null);
        await db.$executeRawUnsafe(
          `UPDATE "User" SET "isInterviewer" = true WHERE "id" = $1 AND "isInterviewer" IS NOT TRUE`,
          decoded.userId,
        ).catch(() => null);
        // Mirror to the platform DB — /api/auth/me reads the platform copy first
        try {
          const { getPlatformDb } = await import('@/lib/tenant-db');
          const pdb = getPlatformDb();
          await pdb.$executeRawUnsafe(
            `ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "isInterviewer" BOOLEAN NOT NULL DEFAULT false`
          ).catch(() => null);
          await pdb.$executeRawUnsafe(
            `UPDATE "User" SET "isInterviewer" = true WHERE "id" = $1 AND "isInterviewer" IS NOT TRUE`,
            decoded.userId,
          ).catch(() => null);
        } catch {}
      } catch {}
    }

    // Task 167: For each interview, fetch panel members with their confirmation + feedback status
    for (const interview of interviews) {
      try {
        const panelMembers = await db.$queryRawUnsafe(
          `SELECT pm."id", pm."userId", pm."status", pm."reason", pm."respondedAt",
                  u."name" AS "memberName", u."email" AS "memberEmail",
                  e."firstName", e."lastName", e."designationId",
                  des."title" AS "designation",
                  CASE WHEN f."id" IS NOT NULL THEN true ELSE false END AS "hasFeedback",
                  f."rating" AS "feedbackRating", f."recommendation" AS "feedbackRecommendation"
           FROM "InterviewPanelMember" pm
           LEFT JOIN "User" u ON u."id" = pm."userId"
           LEFT JOIN "Employee" e ON e."userId" = pm."userId"
           LEFT JOIN "Designation" des ON des."id" = e."designationId"
           LEFT JOIN "InterviewFeedback" f ON f."interviewId" = pm."interviewId" AND f."userId" = pm."userId"
           WHERE pm."interviewId" = $1`,
          interview.id,
        ) as any[];
        interview.panelMembers = panelMembers.map(pm => ({
          id: pm.id,
          userId: pm.userId,
          name: pm.memberName || `${pm.firstName || ''} ${pm.lastName || ''}`.trim() || pm.memberEmail,
          email: pm.memberEmail,
          designation: pm.designation || '—',
          confirmationStatus: pm.status,
          reason: pm.reason,
          respondedAt: pm.respondedAt,
          hasFeedback: pm.hasFeedback,
          feedbackRating: pm.feedbackRating,
          feedbackRecommendation: pm.feedbackRecommendation,
        }));
        // UX fix (My Interviews tab): mark the caller's OWN panel row. The UI
        // used to match panel members by platform/tenant user id and email —
        // when the two User copies disagree the lookup failed and the
        // Accept/Decline/Different-time buttons stayed visible even after the
        // response was saved. The server now resolves the identity exactly
        // like the accept endpoint does (id first, then email), so the UI
        // always knows which row is "me".
        if (scope === 'mine') {
          const myEmailNorm = String(decoded.email || '').toLowerCase().trim();
          for (const pmObj of interview.panelMembers) {
            pmObj.isMe = (!!decoded.userId && pmObj.userId === decoded.userId) ||
              (!!myEmailNorm && !!pmObj.email && String(pmObj.email).toLowerCase() === myEmailNorm);
          }
        }
      } catch {
        interview.panelMembers = [];
      }
      // Fallback: some interviews (legacy rows or schedules created before the
      // panel-table feature) only carry the comma-separated `interviewer`
      // string. Resolve those IDs so the scheduled-interviews screen shows the
      // assigned panel instead of "No panel members assigned".
      if ((!interview.panelMembers || interview.panelMembers.length === 0) && interview.interviewer) {
        try {
          // User IDs come in TWO formats: classic UUIDs AND cuids
          // (e.g. "cmvrywcxg000007jtlfbsjxar"). The cuid check used to be
          // missing, so cuid segments fell through to the free-text branch and
          // the panel showed the RAW ID as the member name (HR bug report:
          // "Panel lead cmvrywcxg000007jtlfbsjxar"). Both are resolved now.
          const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
          const CUID_RE = /^c[a-z0-9]{20,40}$/i;
          const isUserId = (s: string) => UUID_RE.test(s) || CUID_RE.test(s);
          const segments = String(interview.interviewer).split(',').map((s: string) => s.trim()).filter(Boolean);
          // Legacy rows store free-text names ("Meera Bansal (HR)", "CEO Panel")
          // while newer rows store user IDs. Resolve only the ID segments via the
          // User table; name segments are used as-is so the panel always shows
          // the assigned interviewer instead of "No panel members assigned".
          const idSegments = segments.filter((s: string) => isUserId(s));
          let resolved: Record<string, any> = {};
          if (idSegments.length > 0) {
            const placeholders = idSegments.map((_, idx) => `$${idx + 1}`).join(',');
            const rows = await db.$queryRawUnsafe(
              `SELECT u."id" AS "userId", u."name" AS "memberName", u."email" AS "memberEmail",
                      e."firstName", e."lastName", des."title" AS "designation"
               FROM "User" u
               LEFT JOIN "Employee" e ON e."userId" = u."id"
               LEFT JOIN "Designation" des ON des."id" = e."designationId"
               WHERE u."id" IN (${placeholders})`,
              ...idSegments,
            ) as any[];
            resolved = Object.fromEntries((rows || []).map((r: any) => [r.userId, r]));
          }
          interview.panelMembers = segments.map((seg: string, idx: number) => {
            if (isUserId(seg)) {
              const row = resolved[seg];
              return {
                id: `fallback-${seg}`,
                userId: seg,
                name: row?.memberName || `${row?.firstName || ''} ${row?.lastName || ''}`.trim() || row?.memberEmail || 'Interviewer',
                email: row?.memberEmail || null,
                designation: row?.designation || '—',
                confirmationStatus: 'pending',
                reason: null,
                respondedAt: null,
                hasFeedback: false,
                feedbackRating: null,
                feedbackRecommendation: null,
              };
            }
            // Free-text legacy entry — split "Name (Role)" when possible.
            const paren = seg.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
            const name = (paren ? paren[1] : seg).trim() || seg;
            const role = paren ? paren[2].trim() : null;
            return {
              id: `fallback-name-${idx}`,
              userId: null,
              name,
              email: null,
              designation: role || '—',
              confirmationStatus: 'pending',
              reason: null,
              respondedAt: null,
              hasFeedback: false,
              feedbackRating: null,
              feedbackRecommendation: null,
            };
          });
        } catch {
          // Keep the (empty) panel list — the UI already handles it.
        }
      }
    }

    return NextResponse.json({ data: interviews }, { headers: corsHeaders() });
  } catch (error) {
    console.error('Interviews GET error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}

export async function POST(req: NextRequest) {
  const db = await getDb(req);
  try {
    const token = getTokenFromHeaders(req as unknown as Request);
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid token' }, { status: 401, headers: corsHeaders() });

    // Task 167: permission check — only HR/admin can schedule interviews
    const HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin', 'recruiter', 'recruiter_admin'];
    if (!HR_ROLES.includes((decoded.role as string) || '')) {
      return NextResponse.json({ error: 'Only HR/Admin can schedule interviews' }, { status: 403, headers: corsHeaders() });
    }

    const body = await req.json();
    const { jobApplicationId, type, date, time, duration, location, meetingUrl, panelMemberIds, panelMemberEmails } = body;

    // FIX: destructure spec fields up here too — the dynamic-round computation
    // and the active-interview guard below both reference `round`, so we need
    // it in scope before the original destructuring further down.
    const { round, mode, confirmationDeadline, feedbackDeadline, instructions, evaluationAreas, panelLeadId } = body;

    if (!jobApplicationId || !date) {
      return NextResponse.json({ error: 'Missing required fields: jobApplicationId, date' }, { status: 400, headers: corsHeaders() });
    }

    // Only candidates already moved to the Interview stage may be scheduled.
    // Screening and Shortlisted candidates must remain unschedulable until HR
    // explicitly advances them into Interview.
    // Keep this rule in the API so the scheduling modal cannot bypass the
    // recruitment pipeline.
    try {
      const appRows = await db.$queryRawUnsafe(
        `SELECT "status" FROM "JobApplication" WHERE "id" = $1 LIMIT 1`,
        jobApplicationId,
      ) as any[];
      const applicationStatus = String(appRows[0]?.status || '').toLowerCase();
      if (applicationStatus !== 'interview') {
        return NextResponse.json({
          error: `This candidate is in ${appRows[0]?.status || 'an ineligible'} status. Move the candidate to Interview before scheduling — go to Recruitment → Find Candidates and use "Move to Interview", then come back here to book the slot.`,
          code: 'APPLICATION_NOT_INTERVIEW_READY',
          applicationStatus: applicationStatus || null,
        }, { status: 409, headers: corsHeaders() });
      }
    } catch (e) {
      console.warn('[Interviews POST] application-stage check failed:', e instanceof Error ? e.message : e);
    }

    // Task 167: past date validation
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const interviewDate = new Date(date + 'T00:00:00');
    if (interviewDate < today) {
      return NextResponse.json({ error: 'Cannot schedule interviews in the past' }, { status: 400, headers: corsHeaders() });
    }

    // Task 167: duplicate scheduling prevention — check if there's already a
    // scheduled interview for this candidate on the same date + same time
    try {
      const existing = await db.$queryRawUnsafe(
        `SELECT "id" FROM "Interview"
         WHERE "jobApplicationId" = $1 AND "date"::date = $2::date
           AND "time" = $3 AND "status" = 'scheduled'
         LIMIT 1`,
        jobApplicationId, date, time || null,
      ) as any[];
      if (existing.length > 0) {
        return NextResponse.json({ error: 'An interview is already scheduled for this candidate on the same date and time' }, { status: 409, headers: corsHeaders() });
      }
    } catch {}

    // GUARD: prevent double-booking per candidate — block creation of a NEW
    // interview if this candidate already has an ACTIVE interview (status IN
    // 'scheduled', 'rescheduled'). The previous interview must be cancelled
    // or marked completed before a new round can be scheduled.
    //
    // Bypass: callers may pass `force=true` to override this guard — used by
    // the "Schedule Next Round" HR decision flow when the previous interview
    // was just marked completed in the same request batch.
    try {
      const activeInterviews = await db.$queryRawUnsafe(
        `SELECT "id", "type", "date", "time", "round", "status"
         FROM "Interview"
         WHERE "jobApplicationId" = $1
           AND "status" IN ('scheduled', 'rescheduled')
         ORDER BY "date" DESC, "createdAt" DESC
         LIMIT 1`,
        jobApplicationId,
      ) as any[];
      const forceOverride = body.force === true || body.bypassActiveCheck === true;
      if (activeInterviews.length > 0 && !forceOverride) {
        const ai = activeInterviews[0];
        const roundLabel = ai.round && Number(ai.round) > 1 ? ` (Round ${ai.round})` : '';
        const whenStr = ai.date
          ? new Date(ai.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) + (ai.time ? ` at ${ai.time}` : '')
          : 'upcoming';
        return NextResponse.json({
          error: `This candidate already has an active ${ai.type || 'interview'}${roundLabel} scheduled for ${whenStr}. Cancel or complete it before scheduling a new one.`,
          code: 'ACTIVE_INTERVIEW_EXISTS',
          activeInterviewId: ai.id,
          activeInterviewStatus: ai.status,
          activeInterviewRound: ai.round,
        }, { status: 409, headers: corsHeaders() });
      }
    } catch (e) {
      // Non-fatal: schema drift or DB error — log but continue
      console.warn('[Interviews POST] active-interview guard check failed:', e instanceof Error ? e.message : e);
    }

    // C-22: DYNAMIC INTERVIEW ROUND NUMBER — compute the round for this
    // application as MAX(existing round) + 1, ignoring cancelled interviews.
    // The client may explicitly pass `round` for override (used by the HR
    // "Schedule Next Round" decision flow), but the default behaviour is to
    // auto-compute so HR never has to think about round numbering.
    let computedRound: number;
    if (round !== undefined && round !== null && String(round).trim() !== '') {
      computedRound = Number(round);
    } else {
      try {
        const maxRoundRows = await db.$queryRawUnsafe(
          `SELECT COALESCE(MAX("round"), 0) AS "maxRound"
           FROM "Interview"
           WHERE "jobApplicationId" = $1
             AND "status" NOT IN ('cancelled', 'no_show')`,
          jobApplicationId,
        ) as any[];
        const maxRound = Number(maxRoundRows[0]?.maxRound || 0);
        computedRound = maxRound + 1;
      } catch {
        // Schema drift fallback — round column may not exist yet
        computedRound = 1;
      }
    }
    if (!Number.isFinite(computedRound) || computedRound < 1) {
      computedRound = 1;
    }

    // Sequential interview policy: a candidate may advance only after the
    // previous round is completed.  This is deliberately enforced server-side
    // so scheduling cannot skip a round through another client or API call.
    try {
      const previousRows = await db.$queryRawUnsafe(
        `SELECT "round", "type", "status"
         FROM "Interview"
         WHERE "jobApplicationId" = $1
           AND "status" NOT IN ('cancelled', 'no_show')
         ORDER BY "round" DESC NULLS LAST, "createdAt" DESC
         LIMIT 1`,
        jobApplicationId,
      ) as any[];
      const previous = previousRows[0];
      if (previous && previous.status !== 'completed') {
        return NextResponse.json({
          error: `Round ${Number(previous.round || 1)} must be completed before scheduling the next interview.`,
          code: 'PREVIOUS_INTERVIEW_NOT_COMPLETED',
          previousRound: Number(previous.round || 1),
          previousStatus: previous.status,
        }, { status: 409, headers: corsHeaders() });
      }
      // A job posting may define its own ordered interview plan. When present,
      // that plan is authoritative for the next round and prevents HR from
      // skipping or inventing rounds for this position. The generic
      // "Round 2 = Technical / Round 3+ = HR" rules below are only a fallback
      // for positions WITHOUT a plan — applying them to planned positions
      // contradicts the plan (e.g. a plan that defines Round 2 as an HR Round
      // could never be scheduled, blocking the whole pipeline).
      const planRows = await db.$queryRawUnsafe(
        `SELECT jp."interviewPlan" FROM "JobPosting" jp JOIN "JobApplication" ja ON ja."jobPostingId" = jp."id" WHERE ja."id" = $1 LIMIT 1`,
        jobApplicationId,
      ) as any[];
      const rawPlan = planRows[0]?.interviewPlan;
      const plan = rawPlan ? (typeof rawPlan === 'string' ? JSON.parse(rawPlan) : rawPlan) : null;
      const hasPlan = Array.isArray(plan) && plan.length > 0;

      if (hasPlan) {
        const planned = plan.find((r: any) => Number(r.sequence) === computedRound);
        if (!planned) {
          return NextResponse.json({ error: `All configured interview rounds for this position are complete.`, code: 'INTERVIEW_PLAN_COMPLETE' }, { status: 409, headers: corsHeaders() });
        }
        if (type && type !== planned.type) {
          return NextResponse.json({ error: `This position requires ${planned.name} for Round ${computedRound}.`, code: 'INTERVIEW_PLAN_TYPE_MISMATCH', expectedType: planned.type, expectedRound: computedRound }, { status: 409, headers: corsHeaders() });
        }
      } else {
        // No plan configured on the job → fall back to the default convention.
        if (computedRound === 2 && type && type !== 'technical') {
          return NextResponse.json({ error: 'Technical Round 2 must use the Technical Interview type.' }, { status: 400, headers: corsHeaders() });
        }
        if (computedRound >= 3 && type && type !== 'hr') {
          return NextResponse.json({ error: 'The final HR round must use the HR Interview type.' }, { status: 400, headers: corsHeaders() });
        }
      }
    } catch (e) {
      console.warn('[Interviews POST] sequential-round check failed:', e instanceof Error ? e.message : e);
    }

    // Validate interview type
    const validTypes = ['ai', 'technical', 'hr', 'offline_panel'];
    const interviewType = validTypes.includes(type) ? type : 'technical';

    // Phase 8 fix: Validate duration (must be positive, max 480 min = 8 hours)
    const durationNum = Number(duration) || 60;
    if (durationNum < 5 || durationNum > 480) {
      return NextResponse.json({ error: 'Duration must be between 5 and 480 minutes.' }, { status: 400, headers: corsHeaders() });
    }

    // Phase 8 fix: Validate time is not in the past (if date is today)
    if (time) {
      const interviewDateTime = new Date(`${date}T${time}:00`);
      if (interviewDateTime < new Date()) {
        return NextResponse.json({ error: 'Interview time cannot be in the past.' }, { status: 400, headers: corsHeaders() });
      }
    }

    // Store panel member IDs as comma-separated string in the interviewer field
    // Task 167: support both panelMemberIds (user IDs) and panelMemberEmails (emails)
    let panelMembers: string[] = [];
    if (Array.isArray(panelMemberIds) && panelMemberIds.length > 0) {
      panelMembers = panelMemberIds.filter(Boolean);
    } else if (Array.isArray(panelMemberEmails) && panelMemberEmails.length > 0) {
      // Resolve emails to user IDs
      for (const email of panelMemberEmails.filter(Boolean)) {
        try {
          const userRows = await db.$queryRawUnsafe(
            `SELECT "id" FROM "User" WHERE LOWER("email") = LOWER($1) LIMIT 1`, email,
          ) as any[];
          if (userRows[0]?.id) panelMembers.push(userRows[0].id);
        } catch {}
      }
    }
    const interviewerStr = panelMembers.join(',');

    // Phase 8 fix: Backend revalidation of panel members before saving
    // Check that each panel member is still active, not on leave, and has no time conflict
    if (panelMembers.length > 0) {
      const interviewStart = time ? new Date(`${date}T${time}:00`) : null;
      const interviewEnd = interviewStart ? new Date(interviewStart.getTime() + durationNum * 60000) : null;
      const dateStr = new Date(date).toISOString().slice(0, 10);

      for (const memberId of panelMembers) {
        // Check active status
        try {
          const empRows = await db.$queryRawUnsafe(
            `SELECT e."status" FROM "Employee" e WHERE e."userId" = $1 LIMIT 1`, memberId,
          ) as any[];
          if (!empRows[0] || empRows[0].status !== 'active') {
            return NextResponse.json({ error: `Panel member ${memberId} is not an active employee.` }, { status: 400, headers: corsHeaders() });
          }
        } catch { /* allow if Employee table lookup fails */ }

        // Check approved leave
        if (interviewStart) {
          try {
            const leaveRows = await db.$queryRawUnsafe(
              `SELECT lr."startDate", lr."endDate" FROM "LeaveRequest" lr
               JOIN "Employee" e ON e."id" = lr."employeeId"
               WHERE e."userId" = $1 AND lr."status" = 'approved'
                 AND $2::date >= lr."startDate" AND $2::date <= lr."endDate" LIMIT 1`,
              memberId, dateStr,
            ) as any[];
            if (leaveRows.length > 0) {
              return NextResponse.json({ error: `Panel member is on approved leave on ${dateStr}. Cannot assign.` }, { status: 400, headers: corsHeaders() });
            }
          } catch { /* allow if LeaveRequest table doesn't exist */ }

          // Check interview time overlap
          try {
            const conflictRows = await db.$queryRawUnsafe(
              `SELECT i."time", i."duration" FROM "Interview" i
               WHERE i."interviewer" LIKE $1 AND i."status" IN ('scheduled', 'rescheduled')
                 AND i."date"::date = $2::date AND i."time" IS NOT NULL`,
              `%${memberId}%`, dateStr,
            ) as any[];
            for (const c of conflictRows) {
              const cStart = new Date(`${dateStr}T${c.time}:00`);
              const cEnd = new Date(cStart.getTime() + (c.duration || 60) * 60000);
              if (interviewStart! < cEnd && interviewEnd! > cStart) {
                return NextResponse.json({ error: `Panel member has a conflicting interview at ${c.time}.` }, { status: 409, headers: corsHeaders() });
              }
            }
          } catch { /* allow if check fails */ }
        }
      }
    }

    // Ensure extended columns exist on Interview table
    const extendCols = [
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "round" INT DEFAULT 1',
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "mode" TEXT DEFAULT \'online\'',
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "confirmationDeadline" TIMESTAMP(3)',
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "feedbackDeadline" TIMESTAMP(3)',
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "instructions" TEXT',
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "evaluationAreas" TEXT',
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "panelLeadId" TEXT',
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "scheduledById" TEXT',
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "cancelReason" TEXT',
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "cancelledById" TEXT',
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "cancelledAt" TIMESTAMP(3)',
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "candidateAttendance" TEXT',
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "hrDecision" TEXT',
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "hrDecisionReason" TEXT',
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "hrDecisionById" TEXT',
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "hrDecisionAt" TIMESTAMP(3)',
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "panelLeadRecommendation" TEXT',
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "panelLeadNotes" TEXT',
    ];
    for (const sql of extendCols) {
      try { await db.$executeRawUnsafe(sql); } catch {}
    }

    // Extract spec fields from body (round, mode, confirmationDeadline,
    // feedbackDeadline, instructions, evaluationAreas, panelLeadId) — already
    // destructured near the top of the handler so the dynamic-round logic can
    // see `round`.

    // Create the interview via RAW SQL (schema-drift safe)
    const interviewId = `int-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    try {
      await db.$executeRawUnsafe(
        `INSERT INTO "Interview" ("id", "jobApplicationId", "type", "date", "time", "duration", "location", "meetingUrl", "interviewer", "status", "round", "mode", "confirmationDeadline", "feedbackDeadline", "instructions", "evaluationAreas", "panelLeadId", "scheduledById", "createdAt", "updatedAt")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'scheduled', $10, $11, $12, $13, $14, $15, $16, $17, NOW(), NOW())`,
        interviewId, jobApplicationId, interviewType,
        new Date(date), time || null, duration || null,
        location || null, meetingUrl || null, interviewerStr || null,
        computedRound, mode || 'online',
        confirmationDeadline ? new Date(confirmationDeadline) : null,
        feedbackDeadline ? new Date(feedbackDeadline) : null,
        instructions || null, evaluationAreas || null,
        panelLeadId || null, decoded.userId,
      );
    } catch (insertErr) {
      console.error('[Interviews POST] insert failed:', insertErr);
      return NextResponse.json({ error: 'Failed to schedule interview' }, { status: 500, headers: corsHeaders() });
    }

    // Update the job application status to 'interview'
    try {
      await db.$executeRawUnsafe(
        `UPDATE "JobApplication" SET "status" = 'interview', "updatedAt" = NOW() WHERE "id" = $1`,
        jobApplicationId,
      );
    } catch { /* non-fatal */ }

    // Task 167: Create InterviewPanelMember records for each panel member
    // with status 'pending' (Pending Confirmation)
    try {
      await db.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "InterviewPanelMember" (
        "id" TEXT NOT NULL,
        "interviewId" TEXT NOT NULL,
        "userId" TEXT NOT NULL,
        "status" TEXT NOT NULL DEFAULT 'pending',
        "reason" TEXT,
        "respondedAt" TIMESTAMP(3),
        "attendance" TEXT,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT NOW(),
        CONSTRAINT "InterviewPanelMember_pkey" PRIMARY KEY ("id")
      )`);
      await db.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "InterviewPanelMember_interviewId_idx" ON "InterviewPanelMember"("interviewId")`);
      await db.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "InterviewPanelMember_userId_idx" ON "InterviewPanelMember"("userId")`);
      // Ensure attendance column exists on older tables
      await db.$executeRawUnsafe(`ALTER TABLE "InterviewPanelMember" ADD COLUMN IF NOT EXISTS "attendance" TEXT`).catch(() => {});
    } catch {}

    for (const memberId of panelMembers) {
      try {
        const pmId = `pm-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        await db.$executeRawUnsafe(
          `INSERT INTO "InterviewPanelMember" ("id", "interviewId", "userId", "status", "createdAt", "updatedAt")
           VALUES ($1, $2, $3, 'pending', NOW(), NOW())`,
          pmId, interviewId, memberId,
        );
      } catch {}
    }

    // ─── Interviewer auto-enable ───
    // Scheduling someone onto an interview panel IS the signal that they take
    // interviews: flip User.isInterviewer = true for every panel member so
    // their "My Interviews" sidebar tab activates immediately (Sidebar.tsx
    // gates the tab on this flag). One-way only — scheduling never un-flags;
    // only HR/Admin can turn the toggle off explicitly.
    if (panelMembers.length > 0) {
      try {
        await db.$executeRawUnsafe(
          `ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "isInterviewer" BOOLEAN NOT NULL DEFAULT false`
        );
        await db.$executeRawUnsafe(
          `UPDATE "User" SET "isInterviewer" = true WHERE "id" = ANY($1::text[]) AND "isInterviewer" IS NOT TRUE`,
          panelMembers,
        );
        // Mirror to the platform DB — /api/auth/me reads the platform copy first
        try {
          const { getPlatformDb } = await import('@/lib/tenant-db');
          const pdb = getPlatformDb();
          await pdb.$executeRawUnsafe(
            `ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "isInterviewer" BOOLEAN NOT NULL DEFAULT false`
          ).catch(() => null);
          await pdb.$executeRawUnsafe(
            `UPDATE "User" SET "isInterviewer" = true WHERE "id" = ANY($1::text[]) AND "isInterviewer" IS NOT TRUE`,
            panelMembers,
          ).catch(() => null);
        } catch {}
      } catch (e) {
        console.warn('[Interviews POST] interviewer auto-enable failed (non-fatal):', (e as Error).message);
      }
    }

    // Audit log — who scheduled the interview (pt 24)
    await db.auditLog.create({
      data: { userId: decoded.userId as string, action: 'INTERVIEW_SCHEDULED', module: 'recruitment',
        details: `Interview ${interviewId} scheduled for ${jobApplicationId}. Type: ${interviewType}, Date: ${date}, Panel: ${panelMembers.length} member(s)${panelLeadId ? `, Lead: ${panelLeadId}` : ''}` },
    }).catch(() => null);

    // Fetch the application details for notifications
    const appRows = await db.$queryRawUnsafe(
      `SELECT "candidateName", "candidateEmail", "jobPostingId" FROM "JobApplication" WHERE "id" = $1 LIMIT 1`,
      jobApplicationId,
    ) as any[];
    const app = appRows[0];

    // Fetch job title
    let jobTitle = 'the position';
    if (app?.jobPostingId) {
      try {
        const jobRows = await db.$queryRawUnsafe(`SELECT "title" FROM "JobPosting" WHERE "id" = $1 LIMIT 1`, app.jobPostingId) as any[];
        if (jobRows[0]?.title) jobTitle = jobRows[0].title;
      } catch {}
    }

    // Notify each panel member via Notification Center (dispatchNotification)
    // GAP FIX #2: Migrate from raw createNotification to dispatchNotification so the
    // recruitment.interview.scheduled event fires with proper email + delivery log
    if (panelMembers.length > 0 && decoded.tenantId) {
      const typeLabels: Record<string, string> = {
        ai: 'AI Interview', technical: 'Technical Interview', hr: 'HR Interview', offline_panel: 'Panel Interview',
      };
      const typeLabel = typeLabels[interviewType] || 'Interview';
      const dateStr = new Date(date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
      const timeStr = time || 'TBD';
      // C-22: dynamic interview round number — compute the round for this
      // application (MAX existing round + 1, or 1 if this is the first).

      try {
        const { dispatchNotification } = await import('@/lib/notification-center');
        // Get panel member user details for email recipients
        const panelUsers = await db.user.findMany({
          where: { id: { in: panelMembers }, status: 'active' },
          select: { id: true, email: true, name: true },
        }).catch(() => []);
        // NOTE: a previous band-aid filter (`!u.email?.includes('hr@marqaitech')`)
        // silently excluded panel members whose email matched that pattern.
        // Removed per user instruction — every panel member receives their
        // interview-scheduled notification. The DB row for hr@marqaitech.com
        // itself will be retired separately via the cleanup script.

        if (panelUsers.length > 0) {
          await dispatchNotification({
            tenantId: decoded.tenantId as string,
            module: 'recruitment',
            eventKey: 'recruitment.interview.scheduled',
            recipients: panelUsers.map(u => ({ userId: u.id, email: u.email, name: u.name })),
            vars: {
              Candidate_Name: app?.candidateName || 'a candidate',
              Job_Title: jobTitle,
              Interview_Date: dateStr,
              Interview_Time: timeStr,
              Interview_Mode: location ? `Offline — ${location}` : meetingUrl ? `Online — ${meetingUrl}` : 'TBD',
              Interviewer_Name: typeLabel,
            },
            entity: { type: 'interview', id: interviewId, link: '/my-interviews' },
          }).catch((e) => { console.warn('[Interviews POST] Panel dispatchNotification failed:', e instanceof Error ? e.message : e); });
        }
      } catch { /* non-fatal */ }

      // Audit log
      await db.auditLog.create({
        data: {
          userId: decoded.userId as string,
          action: 'SCHEDULE_INTERVIEW',
          module: 'recruitment',
          details: `Scheduled ${interviewType} interview for ${app?.candidateName || jobApplicationId} on ${new Date(date).toLocaleDateString()}`,
        },
      }).catch(() => null);

      // Candidate notification is intentionally deferred until the assigned
      // interviewer accepts. Scheduling only sends the panel invitation.
    }

    return NextResponse.json({
      id: interviewId,
      jobApplicationId,
      type: interviewType,
      date, time, duration, location, meetingUrl,
      panelMembers: panelMembers,
      status: 'scheduled',
      // FIX: surface the computed round so the client can render the correct
      // "Round N" badge without re-fetching.
      round: computedRound,
      roundComputed: true,
    }, { status: 201, headers: corsHeaders() });
  } catch (error) {
    console.error('Interviews POST error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}

/**
 * PATCH /api/interviews — update interview (submit feedback/ratings, change status,
 *   reschedule, cancel with reason, record attendance, HR final decision)
 *
 * Body variants:
 *   { id, status?, feedback?, score? }                                     — basic update
 *   { id, action: 'reschedule', newDate, newTime, newDuration? }           — reschedule
 *   { id, action: 'cancel', cancelReason }                                 — cancel with reason
 *   { id, action: 'attendance', candidateAttendance?, panelAttendance? }  — record attendance
 *   { id, action: 'hr_decision', decision, reason? }                       — HR final decision
 *   { id, action: 'panel_lead_recommendation', recommendation, notes? }   — panel lead debrief
 */
export async function PATCH(req: NextRequest) {
  const db = await getDb(req);
  try {
    const token = getTokenFromHeaders(req as unknown as Request);
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid token' }, { status: 401, headers: corsHeaders() });

    const body = await req.json();
    const { id, status, feedback, score, action } = body;

    if (!id) return NextResponse.json({ error: 'Interview ID is required' }, { status: 400, headers: corsHeaders() });

    // ─── Ensure extended columns exist on Interview table ─────────────
    const extendCols = [
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "round" INT DEFAULT 1',
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "mode" TEXT DEFAULT \'online\'',
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "confirmationDeadline" TIMESTAMP(3)',
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "feedbackDeadline" TIMESTAMP(3)',
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "instructions" TEXT',
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "evaluationAreas" TEXT',
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "panelLeadId" TEXT',
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "scheduledById" TEXT',
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "cancelReason" TEXT',
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "cancelledById" TEXT',
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "cancelledAt" TIMESTAMP(3)',
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "candidateAttendance" TEXT',
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "hrDecision" TEXT',
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "hrDecisionReason" TEXT',
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "hrDecisionById" TEXT',
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "hrDecisionAt" TIMESTAMP(3)',
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "panelLeadRecommendation" TEXT',
      'ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "panelLeadNotes" TEXT',
    ];
    for (const sql of extendCols) {
      try { await db.$executeRawUnsafe(sql); } catch {}
    }

    const HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin', 'recruiter', 'recruiter_admin'];

    // ─── Action: RESCHEDULE (pt 12) ──────────────────────────────────
    if (action === 'reschedule') {
      if (!HR_ROLES.includes((decoded.role as string) || '')) {
        return NextResponse.json({ error: 'Only HR/Admin can reschedule interviews' }, { status: 403, headers: corsHeaders() });
      }
      const { newDate, newTime, newDuration } = body;
      if (!newDate) return NextResponse.json({ error: 'newDate is required for reschedule' }, { status: 400, headers: corsHeaders() });

      // Past date validation
      const today = new Date(); today.setHours(0, 0, 0, 0);
      if (new Date(newDate + 'T00:00:00') < today) {
        return NextResponse.json({ error: 'Cannot reschedule to a past date' }, { status: 400, headers: corsHeaders() });
      }

      await db.$executeRawUnsafe(
        `UPDATE "Interview" SET "date" = $1, "time" = $2, "duration" = $3, "status" = 'rescheduled', "updatedAt" = NOW() WHERE "id" = $4`,
        new Date(newDate), newTime || null, newDuration ? Number(newDuration) : null, id,
      );

      // Reset all panel member confirmations to pending
      try {
        await db.$executeRawUnsafe(
          `UPDATE "InterviewPanelMember" SET "status" = 'pending', "reason" = NULL, "respondedAt" = NULL, "updatedAt" = NOW() WHERE "interviewId" = $1`,
          id,
        );
      } catch {}

      // Notify panel members of reschedule
      try {
        if (decoded.tenantId) {
          const panelMembers = await db.$queryRawUnsafe(
            `SELECT pm."userId", u."name", u."email" FROM "InterviewPanelMember" pm LEFT JOIN "User" u ON u."id" = pm."userId" WHERE pm."interviewId" = $1`,
            id,
          ) as any[];
          for (const pm of panelMembers) {
            await createNotification({
              tenantId: decoded.tenantId as string, userId: pm.userId,
              title: 'Interview Rescheduled',
              message: `An interview has been rescheduled to ${newDate} at ${newTime || 'TBD'}. Please confirm your availability.`,
              type: 'workflow', category: 'recruitment', link: '/my-interviews',
            }).catch(() => null);
          }
        }
      } catch {}

      // FLOW RULE (user requirement): the candidate is NOT emailed on
      // reschedule. Panel confirmations were reset to pending above, and the
      // candidate hears about the new schedule only after every interviewer
      // has accepted — the accept-decline endpoint sends that email the
      // moment full panel acceptance is reached (same rule as fresh
      // scheduling, for every round).

      // Audit log
      await db.auditLog.create({
        data: { userId: decoded.userId as string, action: 'INTERVIEW_RESCHEDULED', module: 'recruitment',
          details: `Interview ${id} rescheduled to ${newDate} at ${newTime || 'TBD'}` },
      }).catch(() => null);

      return NextResponse.json({ success: true, message: 'Interview rescheduled — panel members notified' }, { headers: corsHeaders() });
    }

    // ─── Action: CANCEL with reason (pt 13) ────────────────────────────
    if (action === 'cancel') {
      if (!HR_ROLES.includes((decoded.role as string) || '')) {
        return NextResponse.json({ error: 'Only HR/Admin can cancel interviews' }, { status: 403, headers: corsHeaders() });
      }
      const { cancelReason } = body;
      if (!cancelReason || !cancelReason.trim()) {
        return NextResponse.json({ error: 'A cancellation reason is required' }, { status: 400, headers: corsHeaders() });
      }

      await db.$executeRawUnsafe(
        `UPDATE "Interview" SET "status" = 'cancelled', "cancelReason" = $1, "cancelledById" = $2, "cancelledAt" = NOW(), "updatedAt" = NOW() WHERE "id" = $3`,
        cancelReason, decoded.userId, id,
      );

      // Notify panel members of cancellation
      try {
        if (decoded.tenantId) {
          const panelMembers = await db.$queryRawUnsafe(
            `SELECT pm."userId" FROM "InterviewPanelMember" pm WHERE pm."interviewId" = $1`, id,
          ) as any[];
          for (const pm of panelMembers) {
            await createNotification({
              tenantId: decoded.tenantId as string, userId: pm.userId,
              title: 'Interview Cancelled',
              message: `An interview has been cancelled. Reason: ${cancelReason}`,
              type: 'warning', category: 'recruitment', link: '/my-interviews',
            }).catch(() => null);
          }
        }
      } catch {}

      // GAP FIX #4: Notify the CANDIDATE of cancellation (was missing)
      try {
        if (decoded.tenantId) {
          const interviewRow = await db.$queryRawUnsafe(
            `SELECT ja."candidateName", ja."candidateEmail", jp."title" AS "jobTitle", i."mode" AS "interviewMode"
             FROM "Interview" i
             JOIN "JobApplication" ja ON ja."id" = i."jobApplicationId"
             LEFT JOIN "JobPosting" jp ON jp."id" = ja."jobPostingId"
             WHERE i."id" = $1 LIMIT 1`, id,
          ) as any[];
          if (interviewRow[0]?.candidateEmail) {
            await sendConfiguredEmail({
              db, tenantId: decoded.tenantId as string,
              module: 'recruitment', eventKey: 'recruitment.interview.candidate_decision',
              to: interviewRow[0].candidateEmail,
              toName: interviewRow[0].candidateName || undefined,
              vars: {
                Decision: 'cancelled',
                Reason: `Reason: ${cancelReason}`,
                Job_Title: interviewRow[0].jobTitle || 'the position',
                Interview_Mode: interviewRow[0].interviewMode || 'TBD',
                Portal_Url: `${process.env.NEXT_PUBLIC_APP_URL || ''}/candidate-portal/interviews`,
              },
              entityType: 'interview', entityId: id, entityLink: '/recruitment',
              status: 'warning',
            }).catch(() => null);
          }
        }
      } catch {}

      // Audit log
      await db.auditLog.create({
        data: { userId: decoded.userId as string, action: 'INTERVIEW_CANCELLED', module: 'recruitment',
          details: `Interview ${id} cancelled by ${decoded.email || decoded.userId}. Reason: ${cancelReason}` },
      }).catch(() => null);

      return NextResponse.json({ success: true, message: 'Interview cancelled — panel members notified' }, { headers: corsHeaders() });
    }

    // ─── Action: SEND FEEDBACK REMINDER (NEW: HR feedback tracker) ──────
    // HR nudges panel members who have NOT submitted their feedback yet
    // (in-app notification + email). Members who already submitted are
    // skipped. Optionally targets one member via { userId }.
    if (action === 'send_feedback_reminder') {
      if (!HR_ROLES.includes((decoded.role as string) || '')) {
        return NextResponse.json({ error: 'Only HR/Admin can send feedback reminders' }, { status: 403, headers: corsHeaders() });
      }
      const { userId: onlyUserId } = body;
      try {
        const pendingRows = await db.$queryRawUnsafe(
          `SELECT pm."userId", u."email", u."name"
             FROM "InterviewPanelMember" pm
             LEFT JOIN "User" u ON u."id" = pm."userId"
            WHERE pm."interviewId" = $1
              AND pm."status" IN ('pending', 'accepted', 'requested_reschedule')
              AND (pm."userId" = $2 OR $2 IS NULL)
              AND NOT EXISTS (
                SELECT 1 FROM "InterviewFeedback" f
                 WHERE f."interviewId" = pm."interviewId" AND f."userId" = pm."userId"
              )`,
          id, onlyUserId || null,
        ) as any[];
        let sent = 0;
        const ivRows = await db.$queryRawUnsafe(
          `SELECT ja."candidateName", jp."title" AS "jobTitle", i."date"
             FROM "Interview" i
             JOIN "JobApplication" ja ON ja."id" = i."jobApplicationId"
             LEFT JOIN "JobPosting" jp ON jp."id" = ja."jobPostingId"
            WHERE i."id" = $1 LIMIT 1`, id,
        ) as any[];
        const iv = ivRows[0] || {};
        const ivDateStr = iv.date ? new Date(iv.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'TBD';
        for (const pm of pendingRows) {
          if (!pm.userId) continue;
          sent++;
          if (decoded.tenantId) {
            await createNotification({
              tenantId: decoded.tenantId as string, userId: pm.userId,
              title: 'Feedback Reminder',
              message: 'HR is waiting for your interview feedback. Please submit it in My Interviews.',
              type: 'warning', category: 'recruitment', link: '/my-interviews',
            }).catch(() => null);
          }
          if (pm.email) {
            await sendConfiguredEmail({
              db, tenantId: decoded.tenantId as string,
              module: 'recruitment', eventKey: 'recruitment.interview.feedback_pending',
              to: pm.email, toName: pm.name || undefined,
              vars: {
                Candidate_Name: iv.candidateName || 'the candidate',
                Job_Title: iv.jobTitle || 'the position',
                Interview_Date: ivDateStr,
                Portal_Url: `${process.env.NEXT_PUBLIC_APP_URL || ''}/my-interviews`,
              },
              entityType: 'interview', entityId: id, entityLink: '/my-interviews',
              status: 'warning',
            }).catch(() => null);
          }
        }
        return NextResponse.json({ success: true, message: `Reminder sent to ${sent} panel member(s)` }, { headers: corsHeaders() });
      } catch (e) {
        return NextResponse.json({ error: 'Failed to send reminders' }, { status: 500, headers: corsHeaders() });
      }
    }

    // ─── Action: HR FINAL FEEDBACK → CANDIDATE (NEW: LOCKED-3) ──────────
    // HR writes the consolidated final feedback (based on the panel feedbacks)
    // and takes the decision. The final feedback is stored on the interview
    // and delivered to the CANDIDATE — in the candidate portal AND by email.
    // Individual interviewer feedbacks are never exposed to the candidate.
    if (action === 'final_feedback') {
      if (!HR_ROLES.includes((decoded.role as string) || '')) {
        return NextResponse.json({ error: 'Only HR/Admin can send final feedback' }, { status: 403, headers: corsHeaders() });
      }
      const { finalFeedback, finalDecision } = body;
      const validDecisions = ['cleared', 'rejected', 'next_round', 'on_hold'];
      if (!finalFeedback || !String(finalFeedback).trim()) {
        return NextResponse.json({ error: 'Final feedback text is required' }, { status: 400, headers: corsHeaders() });
      }
      if (!validDecisions.includes(finalDecision)) {
        return NextResponse.json({ error: `Decision must be one of: ${validDecisions.join(', ')}` }, { status: 400, headers: corsHeaders() });
      }

      // ─── FEEDBACK GATE: every panel member must have submitted feedback ───
      // HR can only send the consolidated feedback to the candidate once the
      // panel is done — e.g. 2 interviewers → both feedbacks received; a
      // single interviewer → that one feedback received. Otherwise the send
      // is rejected with the exact pending count.
      // NOTE: the InterviewFeedback table is lazy-migrated on first feedback
      // submit. If it does not exist yet, ZERO feedbacks have been submitted —
      // that is a BLOCK, not an allow.
      try {
        await db.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "InterviewFeedback" (
          "id" TEXT NOT NULL,
          "interviewId" TEXT NOT NULL,
          "userId" TEXT NOT NULL,
          "technicalSkills" TEXT,
          "communication" TEXT,
          "experience" TEXT,
          "problemSolving" TEXT,
          "roleSuitability" TEXT,
          "culturalFit" TEXT,
          "strengths" TEXT,
          "concerns" TEXT,
          "rating" INT,
          "recommendation" TEXT,
          "comments" TEXT,
          "interviewerName" TEXT,
          "timestampSec" INT,
          "sentiment" TEXT,
          "body" TEXT,
          "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "isFinal" BOOLEAN NOT NULL DEFAULT false,
          "customFields" TEXT,
          CONSTRAINT "InterviewFeedback_pkey" PRIMARY KEY ("id")
        )`);
        const panelState = await db.$queryRawUnsafe(
          `SELECT pm."userId",
                  CASE WHEN f."id" IS NOT NULL THEN true ELSE false END AS "hasFeedback"
             FROM "InterviewPanelMember" pm
             LEFT JOIN "InterviewFeedback" f ON f."interviewId" = pm."interviewId" AND f."userId" = pm."userId"
            WHERE pm."interviewId" = $1`, id,
        ) as any[];
        const totalPanel = panelState.length;
        const gotFeedback = panelState.filter(p => p.hasFeedback).length;
        if (totalPanel > 0 && gotFeedback < totalPanel) {
          return NextResponse.json(
            { error: `Cannot send yet — panel feedback pending: ${gotFeedback} of ${totalPanel} received. ${totalPanel - gotFeedback} interviewer${totalPanel - gotFeedback > 1 ? 's have' : ' has'} not submitted feedback. Use Send Reminder, then send the feedback once all are in.` },
            { status: 409, headers: corsHeaders() },
          );
        }
      } catch (gateErr) {
        // Only a missing PANEL table means "nobody to wait for" — allow.
        // Any other failure (e.g. InterviewFeedback still missing) must BLOCK,
        // because "cannot read feedback" is not "all feedback received".
        const gateMsg = String((gateErr as Error)?.message || '');
        if (!/InterviewPanelMember/.test(gateMsg)) {
          return NextResponse.json(
            { error: 'Cannot verify panel feedback right now — send blocked. Please try again in a moment.' },
            { status: 503, headers: corsHeaders() },
          );
        }
        console.warn('[Interviews PATCH] panel table missing — no panel to wait for:', gateMsg);
      }

      // Lazy-migrate the final feedback columns (codebase pattern)
      try {
        await db.$executeRawUnsafe(`ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "finalFeedback" TEXT`);
        await db.$executeRawUnsafe(`ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "finalDecision" TEXT`);
        await db.$executeRawUnsafe(`ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "finalFeedbackById" TEXT`);
        await db.$executeRawUnsafe(`ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "finalFeedbackAt" TIMESTAMP`);
      } catch {}

      await db.$executeRawUnsafe(
        `UPDATE "Interview" SET "finalFeedback" = $1, "finalDecision" = $2, "finalFeedbackById" = $3, "finalFeedbackAt" = NOW(), "updatedAt" = NOW() WHERE "id" = $4`,
        String(finalFeedback), finalDecision, decoded.userId as string, id,
      );

      // Deliver to the CANDIDATE: portal (columns read by candidate-portal
      // interviews GET) + email with the decision and the feedback text.
      try {
        const candRows = await db.$queryRawUnsafe(
          `SELECT ja."candidateName", ja."candidateEmail", jp."title" AS "jobTitle",
                  i."round",
                  CASE WHEN jp."interviewPlan" IS NULL OR jp."interviewPlan" = '' THEN 0
                       ELSE jsonb_array_length(jp."interviewPlan"::jsonb) END AS "planTotal"
             FROM "Interview" i
             JOIN "JobApplication" ja ON ja."id" = i."jobApplicationId"
             LEFT JOIN "JobPosting" jp ON jp."id" = ja."jobPostingId"
            WHERE i."id" = $1 LIMIT 1`, id,
        ) as any[];
        const cand = candRows[0];
        if (cand?.candidateEmail) {
          const decisionLabel: Record<string, string> = {
            cleared: 'Cleared',
            next_round: 'Cleared for the Next Round',
            rejected: 'Not Selected',
            on_hold: 'On Hold',
          };
          const curRound = Number(cand.round || 1);
          const planTotal = Number(cand.planTotal || 0);
          const roundsLeft = planTotal > 0 ? Math.max(planTotal - curRound, 0) : null;
          const roundInfo = planTotal > 0
            ? `Round ${curRound} of ${planTotal}${roundsLeft === 0 ? ' — final round' : ` — ${roundsLeft} round${roundsLeft === 1 ? '' : 's'} left`}`
            : `Round ${curRound}`;
          await sendConfiguredEmail({
            db, tenantId: decoded.tenantId as string,
            module: 'recruitment', eventKey: 'recruitment.interview.final_feedback',
            to: cand.candidateEmail,
            toName: cand.candidateName || undefined,
            vars: {
              Decision: decisionLabel[finalDecision] || String(finalDecision),
              Job_Title: cand.jobTitle || 'the position',
              Round: roundInfo,
              Rounds_Left: roundsLeft === null ? 'N/A' : String(roundsLeft),
              Feedback_Text: String(finalFeedback),
              Portal_Url: `${process.env.NEXT_PUBLIC_APP_URL || ''}/candidate-portal/interviews`,
            },
            entityType: 'interview', entityId: id, entityLink: '/candidate-portal/interviews',
            status: finalDecision === 'rejected' ? 'warning' : 'approved',
          }).catch(() => null);
        }
      } catch {}

      // Audit log
      await db.auditLog.create({
        data: { userId: decoded.userId as string, action: 'INTERVIEW_FINAL_FEEDBACK', module: 'recruitment',
          details: `Final feedback (${finalDecision}) sent to candidate for interview ${id}` },
      }).catch(() => null);

      return NextResponse.json({ success: true, message: 'Final feedback saved and sent to the candidate (portal + email)' }, { headers: corsHeaders() });
    }

    // ─── Action: MARK COMPLETED ─────────────────────────────────────────
    // HR marks the interview as completed. Optionally records attendance in
    // the same call (so HR doesn't have to do two PATCH calls).
    //
    // Body: { id, action: 'mark_completed',
    //         candidateAttendance?: 'attended' | 'late' | 'no_show' | 'reschedule_required',
    //         panelAttendance?: [{userId, attendance: 'present' | 'late' | 'absent' | 'replacement_joined'}] }
    //
    // Sets interview.status = 'completed' AND records attendance (if provided).
    // Sends a feedback-pending notification to every accepted panel member so
    // they know the interview is done and they should submit their feedback.
    if (action === 'mark_completed') {
      // Issue-2 fix: the INTERVIEWER (assigned panel member) knows whether the
      // session actually happened, so they can mark it completed too — HR then
      // sees 'completed' automatically on their screen without manual updates.
      // HR/Admin keep the same ability; everyone else is rejected.
      const callerIsHr = HR_ROLES.includes((decoded.role as string) || '');
      let callerPanelUserId: string | null = null;
      if (!callerIsHr) {
        const pmRows = await db.$queryRawUnsafe(
          `SELECT pm."userId" FROM "InterviewPanelMember" pm
            WHERE pm."interviewId" = $1 AND pm."userId" = $2 LIMIT 1`,
          id, decoded.userId,
        ).catch(() => []) as Array<{ userId: string }>;
        if (pmRows[0]) {
          callerPanelUserId = pmRows[0].userId;
        } else {
          // Email fallback — platform/tenant User copies can carry different
          // ids for the same person (mirrors the UI's myPanel() safety net).
          const emRows = await db.$queryRawUnsafe(
            `SELECT pm."userId" FROM "InterviewPanelMember" pm
               JOIN "User" u ON u."id" = pm."userId"
              WHERE pm."interviewId" = $1 AND LOWER(u."email") = LOWER($2) LIMIT 1`,
            id, String(decoded.email || ''),
          ).catch(() => []) as Array<{ userId: string }>;
          if (emRows[0]) callerPanelUserId = emRows[0].userId;
        }
        if (!callerPanelUserId) {
          return NextResponse.json({ error: 'Only HR/Admin or an assigned panel member can mark interviews as completed' }, { status: 403, headers: corsHeaders() });
        }
      }

      // Read current interview (validate status — only 'scheduled' interviews can be completed)
      const existingRows = await db.$queryRawUnsafe(
        `SELECT "id", "status", "jobApplicationId", "date", "time", "type"
         FROM "Interview" WHERE "id" = $1 LIMIT 1`, id,
      // Use Record<string, unknown> instead of `any` — we read properties by name,
      // which works on Record<string, unknown> when cast through unknown first.
      ) as unknown as Array<{ id: string; status: string; jobApplicationId: string; date: string; time: string | null; type: string }>;
      if (!existingRows[0]) {
        return NextResponse.json({ error: 'Interview not found' }, { status: 404, headers: corsHeaders() });
      }
      if (existingRows[0].status === 'completed') {
        return NextResponse.json({ error: 'Interview is already marked as completed' }, { status: 400, headers: corsHeaders() });
      }
      if (existingRows[0].status === 'cancelled') {
        return NextResponse.json({ error: 'Cannot mark a cancelled interview as completed' }, { status: 400, headers: corsHeaders() });
      }

      // 1) Set interview status = 'completed'
      await db.$executeRawUnsafe(
        `UPDATE "Interview" SET "status" = 'completed', "updatedAt" = NOW() WHERE "id" = $1`,
        id,
      );

      // 2) Optionally record candidate attendance
      const { candidateAttendance, panelAttendance } = body;
      const validCandidateAttendance = ['attended', 'late', 'no_show', 'reschedule_required'];
      const validPanelAttendance = ['present', 'late', 'absent', 'replacement_joined'];

      // Issue-2 fix: a panelist marking the session completed implies the
      // candidate attended (same default HR's UI uses). An explicit body value
      // always wins; HR callers without a value keep the old optional behavior.
      const effectiveCandidateAttendance =
        candidateAttendance && validCandidateAttendance.includes(candidateAttendance)
          ? candidateAttendance
          : (callerPanelUserId ? 'attended' : undefined);

      if (effectiveCandidateAttendance) {
        await db.$executeRawUnsafe(
          `UPDATE "Interview" SET "candidateAttendance" = $1, "updatedAt" = NOW() WHERE "id" = $2`,
          effectiveCandidateAttendance, id,
        );
      }

      // Issue-2 fix: record the marking panelist themselves as present so the
      // HR attendance screen reflects them without a second manual step.
      if (callerPanelUserId) {
        try {
          await db.$executeRawUnsafe(
            `UPDATE "InterviewPanelMember" SET "attendance" = 'present', "updatedAt" = NOW() WHERE "interviewId" = $1 AND "userId" = $2`,
            id, callerPanelUserId,
          );
        } catch { /* non-fatal */ }
      }

      // 3) Optionally record panel member attendance
      if (panelAttendance && Array.isArray(panelAttendance)) {
        for (const pa of panelAttendance) {
          if (pa.userId && pa.attendance && validPanelAttendance.includes(pa.attendance)) {
            try {
              await db.$executeRawUnsafe(
                `UPDATE "InterviewPanelMember" SET "attendance" = $1, "updatedAt" = NOW() WHERE "interviewId" = $2 AND "userId" = $3`,
                pa.attendance, id, pa.userId,
              );
            } catch {}
          }
        }
      }

      // Move the application forward only after every configured interview
      // round is completed. Offer creation/sending remains the next HR action.
      try {
        const planRows = await db.$queryRawUnsafe(
          `SELECT "interviewPlan" FROM "JobPosting" jp
           JOIN "JobApplication" ja ON ja."jobPostingId" = jp."id"
           WHERE ja."id" = $1 LIMIT 1`,
          existingRows[0].jobApplicationId,
        ) as any[];
        const rawPlan = planRows[0]?.interviewPlan;
        const plan = typeof rawPlan === 'string' ? JSON.parse(rawPlan) : rawPlan;
        const requiredRounds = Array.isArray(plan) ? plan.length : 0;
        if (requiredRounds > 0) {
          const completedRows = await db.$queryRawUnsafe(
            `SELECT DISTINCT "round" FROM "Interview" WHERE "jobApplicationId"=$1 AND "status"='completed'`,
            existingRows[0].jobApplicationId,
          ) as any[];
          const completedRounds = new Set(completedRows.map((r: any) => Number(r.round || 1)));
          if (Array.from({ length: requiredRounds }, (_, i) => i + 1).every((round) => completedRounds.has(round))) {
            await db.$executeRawUnsafe(
              `UPDATE "JobApplication" SET "status"='interview_completed', "updatedAt"=NOW() WHERE "id"=$1 AND "status"='interview'`,
              existingRows[0].jobApplicationId,
            );
          }
        }
      } catch (e) {
        console.warn('[Interview Complete] Could not advance application stage:', e instanceof Error ? e.message : e);
      }

      // 4) Notify all accepted panel members to submit their feedback
      try {
        const panelRows = await db.$queryRawUnsafe(
          `SELECT pm."userId", u."name", u."email"
           FROM "InterviewPanelMember" pm
           LEFT JOIN "User" u ON u."id" = pm."userId"
           WHERE pm."interviewId" = $1 AND pm."status" = 'accepted'`,
          id,
        ) as unknown as Array<{ userId: string | null; name: string | null; email: string | null }>;

        // Fetch candidate name + job title for the notification body
        const detailRows = await db.$queryRawUnsafe(
          `SELECT i."date", i."time", ja."candidateName", jp."title" AS "jobTitle"
           FROM "Interview" i
           LEFT JOIN "JobApplication" ja ON ja."id" = i."jobApplicationId"
           LEFT JOIN "JobPosting" jp ON jp."id" = ja."jobPostingId"
           WHERE i."id" = $1 LIMIT 1`,
          id,
        ) as unknown as Array<{ date: string | null; time: string | null; candidateName: string | null; jobTitle: string | null }>;
        const detail = detailRows[0] || {};

        for (const pm of panelRows) {
          if (!pm.userId) continue;
          await createNotification({
            tenantId: decoded.tenantId as string, userId: pm.userId,
            title: 'Interview Completed — Submit Feedback',
            message: `The interview with ${detail.candidateName || 'the candidate'} (${detail.jobTitle || 'position'}) on ${detail.date ? new Date(detail.date).toLocaleDateString() : 'TBD'} at ${detail.time || 'TBD'} has been marked as completed. Please submit your feedback now.`,
            type: 'info', category: 'recruitment', link: '/my-interviews',
          }).catch(() => null);
        }

        // 4b) The "complete interview" update comes FROM THE INTERVIEWER —
        // when a panel member (not HR) marked the session done, notify every
        // HR user immediately (in-app + email) so the update reaches HR
        // without any manual HR-side action.
        if (callerPanelUserId) {
          const hrUsers = await db.user.findMany({
            where: { role: { in: HR_ROLES }, status: 'active' },
            select: { id: true, email: true },
          }).catch(() => [] as Array<{ id: string; email: string | null }>);
          const who = String(decoded.name || decoded.email || 'The interviewer');
          const whenStr = detail.date ? new Date(detail.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'TBD';
          const cand = detail.candidateName || 'the candidate';
          const role = detail.jobTitle || 'position';
          for (const hr of hrUsers) {
            const notif = await createNotification({
              tenantId: decoded.tenantId as string, userId: hr.id,
              title: `Interview completed by ${who} — ${cand}`,
              message: `${who} marked the interview with ${cand} (${role}) on ${whenStr} at ${detail.time || 'TBD'} as completed. The round status updated automatically on Interview Management — panel feedback is collected next.`,
              type: 'success', category: 'recruitment', link: '/interviews',
            }).catch(() => null);
            if (notif?.id && hr.email) {
              await sendNotificationEmail(db, decoded.tenantId as string, notif, hr.email,
                `Interview completed by ${who} — ${cand}`,
                `<p><b>${who}</b> marked the interview completed — candidate <b>${cand}</b> (${role}), ${whenStr} at ${detail.time || 'TBD'}.</p><p>The status updated automatically on the Interview Management screen; no manual HR action is needed. Panel members have been asked to submit their feedback, after which you can send the round feedback to the candidate.</p>`,
              ).catch(() => null);
            }
          }
        }
      } catch { /* non-fatal */ }

      // 5) Audit log
      await db.auditLog.create({
        data: { userId: decoded.userId as string, action: 'INTERVIEW_MARKED_COMPLETED', module: 'recruitment',
          details: `Marked interview ${id} as completed (candidate attendance: ${body.candidateAttendance || 'N/A'})` },
      }).catch(() => null);

      return NextResponse.json({ success: true, message: 'Interview marked as completed. Panel members notified to submit feedback.' }, { headers: corsHeaders() });
    }

    // ─── Action: ATTENDANCE (pt 15) ───────────────────────────────────
    if (action === 'attendance') {
      if (!HR_ROLES.includes((decoded.role as string) || '')) {
        return NextResponse.json({ error: 'Only HR/Admin can record attendance' }, { status: 403, headers: corsHeaders() });
      }
      const { candidateAttendance, panelAttendance } = body;
      const validCandidateAttendance = ['attended', 'late', 'no_show', 'reschedule_required'];
      const validPanelAttendance = ['present', 'late', 'absent', 'replacement_joined'];

      if (candidateAttendance && !validCandidateAttendance.includes(candidateAttendance)) {
        return NextResponse.json({ error: `Invalid candidate attendance. Must be: ${validCandidateAttendance.join(', ')}` }, { status: 400, headers: corsHeaders() });
      }

      if (candidateAttendance) {
        await db.$executeRawUnsafe(
          `UPDATE "Interview" SET "candidateAttendance" = $1, "updatedAt" = NOW() WHERE "id" = $2`,
          candidateAttendance, id,
        );
      }

      // Record panel member attendance
      if (panelAttendance && Array.isArray(panelAttendance)) {
        for (const pa of panelAttendance) {
          if (pa.userId && pa.attendance && validPanelAttendance.includes(pa.attendance)) {
            try {
              await db.$executeRawUnsafe(
                `UPDATE "InterviewPanelMember" SET "attendance" = $1, "updatedAt" = NOW() WHERE "interviewId" = $2 AND "userId" = $3`,
                pa.attendance, id, pa.userId,
              );
            } catch {}
          }
        }
      }

      // Audit log
      await db.auditLog.create({
        data: { userId: decoded.userId as string, action: 'INTERVIEW_ATTENDANCE_RECORDED', module: 'recruitment',
          details: `Attendance recorded for interview ${id}: candidate=${candidateAttendance || 'N/A'}` },
      }).catch(() => null);

      return NextResponse.json({ success: true, message: 'Attendance recorded' }, { headers: corsHeaders() });
    }

    // ─── Action: HR FINAL DECISION (pt 19-20) ─────────────────────────
    if (action === 'hr_decision') {
      if (!HR_ROLES.includes((decoded.role as string) || '')) {
        return NextResponse.json({ error: 'Only HR/Admin can make final decisions' }, { status: 403, headers: corsHeaders() });
      }
      const { decision, reason: decisionReason, nextRound, sendHoldEmail } = body;

      // Delegate to the shared decision service so the HR Decision dropdown
      // (on /interviews) and the Candidate Status dropdown's interview-related
      // transitions (on /recruitment) can both use the exact same code path —
      // no possibility of divergent rules or duplicate emails.
      const { recordHrDecision, HR_DECISIONS } = await import('@/lib/interview-decision');
      if (!decision || !HR_DECISIONS.includes(decision)) {
        return NextResponse.json(
          { error: `Invalid decision. Must be one of: ${HR_DECISIONS.join(', ')}` },
          { status: 400, headers: corsHeaders() },
        );
      }

      const result = await recordHrDecision({
        db,
        tenantId: String(decoded.tenantId || ''),
        actingUserId: String(decoded.userId || ''),
        actingUserEmail: ((decoded as Record<string, unknown>).email as string) || '',
        interviewId: id,
        decision,
        reason: decisionReason,
        nextRound,
        sendHoldEmail,
        origin: new URL(req.url).origin,
      });

      if (!result.success) {
        return NextResponse.json(
          { error: result.error || 'Failed to record decision' },
          { status: 400, headers: corsHeaders() },
        );
      }

      return NextResponse.json(
        {
          success: true,
          message: `Decision recorded: ${decision}`,
          decision: result.decision,
          newAppStatus: result.newAppStatus,
          newInterviewId: result.newInterviewId,
          newOfferId: result.newOfferId,
          emailSent: result.emailSent,
          emailError: result.emailError,
          hrNotified: result.hrNotified,
          auditLogged: result.auditLogged,
        },
        { headers: corsHeaders() },
      );
    }

    // ─── Action: PANEL LEAD RECOMMENDATION (pt 18) ────────────────────
    if (action === 'panel_lead_recommendation') {
      const { recommendation, notes } = body;
      const validRecs = ['strong_hire', 'hire', 'hold', 'next_round', 'reject'];
      if (!recommendation || !validRecs.includes(recommendation)) {
        return NextResponse.json({ error: `Invalid recommendation. Must be: ${validRecs.join(', ')}` }, { status: 400, headers: corsHeaders() });
      }

      // Phase 9 fix: Verify the caller is the assigned panel lead (or HR/Admin override)
      try {
        const leadRow = await db.$queryRawUnsafe(
          `SELECT "panelLeadId" FROM "Interview" WHERE "id" = $1 LIMIT 1`, id,
        ) as any[];
        const panelLeadId = leadRow[0]?.panelLeadId;
        if (panelLeadId && panelLeadId !== decoded.userId && !HR_ROLES.includes((decoded.role as string) || '')) {
          return NextResponse.json({ error: 'Only the assigned panel lead or HR can submit the combined recommendation.' }, { status: 403, headers: corsHeaders() });
        }
      } catch { /* allow if column doesn't exist yet */ }

      await db.$executeRawUnsafe(
        `UPDATE "Interview" SET "panelLeadRecommendation" = $1, "panelLeadNotes" = $2, "updatedAt" = NOW() WHERE "id" = $3`,
        recommendation, notes || null, id,
      );

      // Audit log
      await db.auditLog.create({
        data: { userId: decoded.userId as string, action: 'INTERVIEW_PANEL_LEAD_RECOMMENDATION', module: 'recruitment',
          details: `Panel lead recommendation for interview ${id}: ${recommendation}` },
      }).catch(() => null);

      return NextResponse.json({ success: true, message: 'Panel lead recommendation submitted' }, { headers: corsHeaders() });
    }

    // ─── Basic status/feedback update (existing behavior) ─────────────
    const sets: string[] = [];
    const params: unknown[] = [];
    let pIdx = 1;

    if (status !== undefined) {
      const validStatuses = ['scheduled', 'completed', 'cancelled', 'rescheduled'];
      if (!validStatuses.includes(status)) {
        return NextResponse.json({ error: `Invalid status. Must be: ${validStatuses.join(', ')}` }, { status: 400, headers: corsHeaders() });
      }
      sets.push(`"status" = $${pIdx++}`); params.push(status);
    }
    if (feedback !== undefined) { sets.push(`"feedback" = $${pIdx++}`); params.push(feedback); }
    if (score !== undefined) { sets.push(`"score" = $${pIdx++}`); params.push(Number(score) || null); }
    sets.push(`"updatedAt" = NOW()`);
    params.push(id);

    await db.$executeRawUnsafe(
      `UPDATE "Interview" SET ${sets.join(', ')} WHERE "id" = $${pIdx}`,
      ...params,
    );

    // Audit log
    await db.auditLog.create({
      data: {
        userId: decoded.userId as string,
        action: 'UPDATE_INTERVIEW',
        module: 'recruitment',
        details: `Updated interview ${id}: ${status ? `status=${status}` : ''} ${feedback ? `feedback submitted` : ''}`,
      },
    }).catch(() => null);

    return NextResponse.json({ success: true, id, status, feedback, score }, { headers: corsHeaders() });
  } catch (error) {
    console.error('Interviews PATCH error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}
