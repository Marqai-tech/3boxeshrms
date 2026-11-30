/**
 * POST /api/interviews/[id]/feedback
 *
 * Panel member submits their own separate feedback for an interview.
 * Each panel member gets their own feedback record — nobody can overwrite
 * another member's feedback.
 *
 * Body:
 *   { userId, technicalSkills, communication, experience, problemSolving,
 *     roleSuitability, culturalFit, strengths, concerns, rating, recommendation, comments }
 *
 * rating: 1-5
 * recommendation: strong_hire | hire | hold | next_round | reject
 */
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';
// CRITICAL FIX #8: import createNotification so HR feedback notification actually fires
import { createNotification } from '@/lib/notifications';

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

export async function OPTIONS() {
  return NextResponse.json({}, { headers: corsHeaders() });
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const db = await getDb(req);
  try {
    const token = getTokenFromHeaders(req as unknown as Request);
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid token' }, { status: 401, headers: corsHeaders() });

    const { id } = await params;
    const body = await req.json();

    // ─── Legacy / AI-review "time-stamped note" shape ───
    // The AI Interview Review tab posts { interviewerName, interviewerId,
    // timestampSec, sentiment, body, rating }. Store it as an InterviewFeedback
    // row using the original WAVE2-C columns (interviewerName/timestampSec/
    // sentiment/body/rating) attributed to the signed-in user.
    if (typeof body?.sentiment === 'string' && typeof body?.body === 'string') {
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
        await db.$executeRawUnsafe(`ALTER TABLE "InterviewFeedback" ADD COLUMN IF NOT EXISTS "timestampSec" INT`).catch(() => null);
        await db.$executeRawUnsafe(`ALTER TABLE "InterviewFeedback" ADD COLUMN IF NOT EXISTS "sentiment" TEXT`).catch(() => null);
        await db.$executeRawUnsafe(`ALTER TABLE "InterviewFeedback" ADD COLUMN IF NOT EXISTS "body" TEXT`).catch(() => null);
        await db.$executeRawUnsafe(`ALTER TABLE "InterviewFeedback" ADD COLUMN IF NOT EXISTS "interviewerName" TEXT`).catch(() => null);
        await db.$executeRawUnsafe(`ALTER TABLE "InterviewFeedback" ADD COLUMN IF NOT EXISTS "isFinal" BOOLEAN NOT NULL DEFAULT false`).catch(() => null);
        await db.$executeRawUnsafe(`ALTER TABLE "InterviewFeedback" ADD COLUMN IF NOT EXISTS "customFields" TEXT`).catch(() => null);
        const legacyId = `fb${Date.now()}${Math.random().toString(36).slice(2, 8)}`;
        await db.$executeRawUnsafe(
          `INSERT INTO "InterviewFeedback" ("id", "interviewId", "userId", "interviewerName", "timestampSec", "sentiment", "body", "rating", "submittedAt")
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())`,
          legacyId, id, String(decoded.userId || ''), body.interviewerName || null,
          Number.isFinite(Number(body.timestampSec)) ? Number(body.timestampSec) : null,
          String(body.sentiment || 'neutral'), String(body.body || ''),
          Number.isFinite(Number(body.rating)) ? Math.max(1, Math.min(5, Number(body.rating))) : null,
        );
        return NextResponse.json({ success: true, id: legacyId }, { headers: corsHeaders() });
      } catch (e) {
        console.error('[InterviewFeedback POST] legacy shape failed:', e);
        return NextResponse.json({ error: 'Failed to save the note' }, { status: 500, headers: corsHeaders() });
      }
    }

    const {
      userId,
      technicalSkills, communication, experience, problemSolving,
      roleSuitability, culturalFit, strengths, concerns,
      rating, recommendation, comments,
      customFields, // C-22: dynamic custom fields — array of {name, value}
    } = body;

    if (!userId) {
      return NextResponse.json({ error: 'userId is required' }, { status: 400, headers: corsHeaders() });
    }

    // CRITICAL FIX #7: The userId in the body MUST match the signed-in user's ID.
    // Email safety net for platform/tenant User copies with different ids
    // (same rule as accept-decline): both ids are the same person when their
    // User rows carry the same email.
    if (decoded.userId !== userId) {
      const samePerson = await db.$queryRawUnsafe(
        `SELECT 1 FROM "User" WHERE "id" = $1 AND LOWER("email") = LOWER($2) LIMIT 1`,
        userId, String(decoded.email || ''),
      ).catch(() => [] as any[]) as any[];
      if (!samePerson[0]) {
        return NextResponse.json({ error: 'You can only submit feedback as yourself.' }, { status: 403, headers: corsHeaders() });
      }
    }

    // CRITICAL FIX #7: Verify the user is actually assigned as a panel member
    // for this interview before allowing feedback submission. Exact userId
    // first, then email fallback — the panel row can carry the OTHER User
    // copy's id (platform vs tenant), and the feedback row must key on the
    // panel row's userId so GET (f."userId" = pm."userId") finds it.
    let panelUserId: string = userId;
    try {
      let assignment = await db.$queryRawUnsafe(
        `SELECT "id", "status", "userId" FROM "InterviewPanelMember" WHERE "interviewId" = $1 AND "userId" = $2 LIMIT 1`,
        id, userId,
      ) as any[];
      if (!assignment[0]) {
        assignment = await db.$queryRawUnsafe(
          `SELECT pm."id", pm."status", pm."userId" FROM "InterviewPanelMember" pm
            JOIN "User" u ON u."id" = pm."userId"
           WHERE pm."interviewId" = $1 AND LOWER(u."email") = LOWER($2) LIMIT 1`,
          id, String(decoded.email || ''),
        ) as any[];
        if (assignment[0]) panelUserId = String(assignment[0].userId);
      }
      if (!assignment[0]) {
        return NextResponse.json({ error: 'You are not assigned as a panel member for this interview.' }, { status: 403, headers: corsHeaders() });
      }
      if (assignment[0].status === 'declined') {
        return NextResponse.json({ error: 'You have declined this interview and cannot submit feedback.' }, { status: 403, headers: corsHeaders() });
      }
    } catch { /* table may not exist yet — proceed */ }

    // CRITICAL FIX #1: NEVER drop the table — this destroys ALL existing feedback.
    // Instead, use CREATE TABLE IF NOT EXISTS + ADD COLUMN IF NOT EXISTS to ensure
    // the table has all required columns without losing any data.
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
        "isFinal" BOOLEAN DEFAULT false,
        "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT NOW(),
        CONSTRAINT "InterviewFeedback_pkey" PRIMARY KEY ("id")
      )`);
    } catch (e) { console.warn('[Feedback] table create:', e instanceof Error ? e.message : e); }

    // Add missing columns if the table already existed from a previous version
    const addCols = [
      'ALTER TABLE "InterviewFeedback" ADD COLUMN IF NOT EXISTS "interviewId" TEXT',
      'ALTER TABLE "InterviewFeedback" ADD COLUMN IF NOT EXISTS "userId" TEXT',
      'ALTER TABLE "InterviewFeedback" ADD COLUMN IF NOT EXISTS "technicalSkills" TEXT',
      'ALTER TABLE "InterviewFeedback" ADD COLUMN IF NOT EXISTS "communication" TEXT',
      'ALTER TABLE "InterviewFeedback" ADD COLUMN IF NOT EXISTS "experience" TEXT',
      'ALTER TABLE "InterviewFeedback" ADD COLUMN IF NOT EXISTS "problemSolving" TEXT',
      'ALTER TABLE "InterviewFeedback" ADD COLUMN IF NOT EXISTS "roleSuitability" TEXT',
      'ALTER TABLE "InterviewFeedback" ADD COLUMN IF NOT EXISTS "culturalFit" TEXT',
      'ALTER TABLE "InterviewFeedback" ADD COLUMN IF NOT EXISTS "strengths" TEXT',
      'ALTER TABLE "InterviewFeedback" ADD COLUMN IF NOT EXISTS "concerns" TEXT',
      'ALTER TABLE "InterviewFeedback" ADD COLUMN IF NOT EXISTS "rating" INT',
      'ALTER TABLE "InterviewFeedback" ADD COLUMN IF NOT EXISTS "recommendation" TEXT',
      'ALTER TABLE "InterviewFeedback" ADD COLUMN IF NOT EXISTS "comments" TEXT',
      'ALTER TABLE "InterviewFeedback" ADD COLUMN IF NOT EXISTS "isFinal" BOOLEAN DEFAULT false',
      'ALTER TABLE "InterviewFeedback" ADD COLUMN IF NOT EXISTS "submittedAt" TIMESTAMP(3) DEFAULT NOW()',
      'ALTER TABLE "InterviewFeedback" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) DEFAULT NOW()',
      // C-22: dynamic custom fields — interviewer can create their own field
      // names + values (JSON array of {name, value} pairs). Stored as TEXT
      // to avoid schema migrations; parsed back to JSON on read.
      'ALTER TABLE "InterviewFeedback" ADD COLUMN IF NOT EXISTS "customFields" TEXT',
    ];
    for (const sql of addCols) {
      try { await db.$executeRawUnsafe(sql); } catch {}
    }
    try {
      await db.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "InterviewFeedback_interviewId_userId_idx" ON "InterviewFeedback"("interviewId", "userId")`);
    } catch {}

    const validRecommendations = ['strong_hire', 'hire', 'hold', 'next_round', 'reject'];
    // Phase 11 fix: Reject invalid recommendations instead of silently defaulting to 'hold'
    if (recommendation && !validRecommendations.includes(recommendation)) {
      return NextResponse.json({ error: `Invalid recommendation. Must be one of: ${validRecommendations.join(', ')}` }, { status: 400, headers: corsHeaders() });
    }
    const finalRecommendation = recommendation || 'hold';

    // Phase 11 fix: Validate rating range (1-5)
    if (rating !== undefined && rating !== null && rating !== '') {
      const ratingNum = Number(rating);
      if (isNaN(ratingNum) || ratingNum < 1 || ratingNum > 5) {
        return NextResponse.json({ error: 'Rating must be between 1 and 5.' }, { status: 400, headers: corsHeaders() });
      }
    }

    // Phase 11 fix: Check if feedback is already final — if so, don't allow overwrite
    // unless HR has reopened it. isFinal=false means it's a draft (can still edit).
    try {
      const existingFb = await db.$queryRawUnsafe(
        `SELECT "isFinal" FROM "InterviewFeedback" WHERE "interviewId" = $1 AND "userId" = $2 LIMIT 1`,
        id, panelUserId,
      ) as any[];
      if (existingFb[0]?.isFinal === true) {
        return NextResponse.json({ error: 'Feedback has been finalized and cannot be edited. Ask HR to reopen it.' }, { status: 403, headers: corsHeaders() });
      }
    } catch { /* table or column may not exist yet — allow */ }

    const isFinalFlag = body.isFinal === true;
    const feedbackId = `fb-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    // C-22: serialize customFields array as JSON string for storage
    const customFieldsJson = (customFields && Array.isArray(customFields) && customFields.length > 0)
      ? JSON.stringify(customFields.map((f: { name: string; value: string }) => ({ name: String(f.name || '').slice(0, 200), value: String(f.value || '').slice(0, 2000) })))
      : null;

    // BUG-8 fix: legacy InterviewFeedback deployments carry NOT NULL columns
    // ("interviewerName", "sentiment", "body") that the structured feedback
    // INSERT never supplied — every submission failed with 23502. Fill them
    // with sensible values; schema-sync also relaxes the constraints for
    // fresh/local databases, but existing production tables keep them.
    const interviewerName = decoded.name || decoded.email || 'Interviewer';
    const legacyBody = comments || (recommendation ? `Recommendation: ${recommendation}` : 'Structured interview feedback submitted');
    const legacySentiment = recommendation === 'strong_hire' || recommendation === 'hire' ? 'positive'
      : recommendation === 'no_hire' || recommendation === 'reject' ? 'negative'
      : 'neutral';

    // Use INSERT ... ON CONFLICT to handle both insert and update in one query.
    // This avoids issues with old table schemas from previous deploys.
    try {
      await db.$executeRawUnsafe(
        `INSERT INTO "InterviewFeedback"
         ("id", "interviewId", "userId", "technicalSkills", "communication", "experience", "problemSolving",
          "roleSuitability", "culturalFit", "strengths", "concerns", "rating", "recommendation", "comments", "isFinal", "customFields", "interviewerName", "sentiment", "body", "submittedAt", "updatedAt")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, NOW(), NOW())
         ON CONFLICT ("interviewId", "userId") DO UPDATE SET
           "technicalSkills" = EXCLUDED."technicalSkills",
           "communication" = EXCLUDED."communication",
           "experience" = EXCLUDED."experience",
           "problemSolving" = EXCLUDED."problemSolving",
           "roleSuitability" = EXCLUDED."roleSuitability",
           "culturalFit" = EXCLUDED."culturalFit",
           "strengths" = EXCLUDED."strengths",
           "concerns" = EXCLUDED."concerns",
           "rating" = EXCLUDED."rating",
           "recommendation" = EXCLUDED."recommendation",
           "comments" = EXCLUDED."comments",
           "isFinal" = EXCLUDED."isFinal",
           "customFields" = EXCLUDED."customFields",
           "updatedAt" = NOW()`,
        feedbackId, id, panelUserId,
        technicalSkills ?? null, communication ?? null, experience ?? null, problemSolving ?? null,
        roleSuitability ?? null, culturalFit ?? null, strengths ?? null, concerns ?? null,
        rating !== undefined && rating !== null && rating !== '' ? Number(rating) : null, finalRecommendation, comments ?? null,
        isFinalFlag, customFieldsJson, interviewerName, legacySentiment, legacyBody,
      );
    } catch (upsertErr) {
      // If ON CONFLICT fails (no unique constraint), try plain UPDATE then INSERT
      console.warn('[Feedback] upsert failed, trying update then insert:', upsertErr instanceof Error ? upsertErr.message : upsertErr);
      try {
        const updRes = await db.$executeRawUnsafe(
          `UPDATE "InterviewFeedback" SET "technicalSkills" = $1, "communication" = $2, "rating" = $3, "recommendation" = $4, "comments" = $5, "updatedAt" = NOW() WHERE "interviewId" = $6 AND "userId" = $7`,
          technicalSkills || null, communication || null, rating ? Number(rating) : null, finalRecommendation, comments || null, id, panelUserId,
        );
        if (updRes === 0) {
          // No rows updated — do plain INSERT
          await db.$executeRawUnsafe(
            `INSERT INTO "InterviewFeedback" ("id", "interviewId", "userId", "rating", "recommendation", "comments", "submittedAt", "updatedAt")
             VALUES ($1, $2, $3, $4, $5, $6, NOW(), NOW())`,
            feedbackId, id, panelUserId, rating ? Number(rating) : null, finalRecommendation, comments || null,
          );
        }
      } catch (e2) {
        throw e2;
      }
    }

    // ─── AUTO-COMPLETE THE ROUND (user requirement: once feedback is given for
    // a round, the interview updates itself — no manual "mark completed" trip).
    // Feedback implies the session happened: complete THIS round's interview
    // row (each round is its own Interview row), record the submitter's panel
    // attendance, and nudge the other accepted panel members who haven't
    // submitted yet so every round collects feedback. Never touches
    // completed / cancelled rows. ───
    try {
      await db.$executeRawUnsafe(
        `UPDATE "Interview" SET "status" = 'completed',
            "candidateAttendance" = COALESCE("candidateAttendance", 'attended'),
            "updatedAt" = NOW()
         WHERE "id" = $1 AND "status" IN ('scheduled', 'rescheduled')`,
        id,
      );
      await db.$executeRawUnsafe(
        `UPDATE "InterviewPanelMember" SET "attendance" = 'present', "updatedAt" = NOW()
         WHERE "interviewId" = $1 AND "userId" = $2 AND "attendance" IS NULL`,
        id, panelUserId,
      );
      const pendingCols = await db.$queryRawUnsafe(
        `SELECT pm."userId", u."email" FROM "InterviewPanelMember" pm
          LEFT JOIN "User" u ON u."id" = pm."userId"
         WHERE pm."interviewId" = $1 AND pm."userId" <> $2
           AND pm."status" = 'accepted'
           AND NOT EXISTS (SELECT 1 FROM "InterviewFeedback" f WHERE f."interviewId" = $1 AND f."userId" = pm."userId")`,
        id, panelUserId,
      ) as any[];
      for (const col of pendingCols) {
        if (!col.email) continue;
        await createNotification({
          tenantId: decoded.tenantId as string, userId: col.userId,
          title: 'Feedback pending — interview completed',
          message: `The interview you participated in was marked completed (feedback received from a panel member). Please submit your own feedback so HR has every round's evaluation.`,
          type: 'info', category: 'recruitment', link: '/my-interviews',
        }).catch(() => null);
      }
    } catch (autoErr) {
      console.warn('[InterviewFeedback] auto-complete failed (non-fatal):', autoErr instanceof Error ? autoErr.message : autoErr);
    }

    // Audit log
    await db.auditLog.create({
      data: {
        userId: decoded.userId as string,
        action: 'INTERVIEW_FEEDBACK_SUBMITTED',
        module: 'recruitment',
        details: `Feedback submitted for interview ${id} — rating: ${rating || 'N/A'}, recommendation: ${finalRecommendation}`,
      },
    }).catch(() => null);

    // GAP FIX #5: Notify HR when a panel member submits feedback — with the
    // candidate, round and the running feedback count so HR knows exactly
    // where the round stands (e.g. "Feedback 1 of 2 received").
    try {
      if (decoded.tenantId) {
        const hrUsers = await db.user.findMany({
          where: { tenantId: decoded.tenantId, role: { in: ['hr_admin', 'company_hr_admin', 'admin', 'tenant_admin'] }, status: 'active' },
          select: { id: true, email: true },
        }).catch(() => []);
        // NOTE: a previous band-aid filter (`!u.email?.includes('hr@marqaitech')`)
        // silently excluded HR users whose email matched that pattern from
        // feedback-submitted notifications. Removed per user instruction —
        // every active HR user receives the feedback notification.

        // Context for the notification: candidate, round, panel progress.
        let candName = '';
        let roundNo = 1;
        let fbCount = 0;
        let panelTotal = 0;
        try {
          const ctxRows = await db.$queryRawUnsafe(
            `SELECT ja."candidateName", i."round",
                    (SELECT COUNT(*) FROM "InterviewPanelMember" pm WHERE pm."interviewId" = i."id") AS "panelTotal",
                    (SELECT COUNT(*) FROM "InterviewFeedback" f WHERE f."interviewId" = i."id") AS "fbCount"
               FROM "Interview" i
               JOIN "JobApplication" ja ON ja."id" = i."jobApplicationId"
              WHERE i."id" = $1 LIMIT 1`,
            id,
          ) as Array<{ candidateName: string | null; round: number | null; panelTotal: number | string; fbCount: number | string }>;
          candName = ctxRows[0]?.candidateName || '';
          roundNo = Number(ctxRows[0]?.round || 1);
          panelTotal = Number(ctxRows[0]?.panelTotal || 0);
          fbCount = Number(ctxRows[0]?.fbCount || 0);
        } catch { /* non-fatal — fall back to the generic message */ }
        const who = decoded.name || decoded.email || 'A panel member';
        const subject = candName
          ? `Feedback ${fbCount}${panelTotal ? ` of ${panelTotal}` : ''} received — ${candName} (Round ${roundNo})`
          : 'Interview Feedback Submitted';
        const body = candName
          ? `${who} submitted feedback for ${candName} — Round ${roundNo}. Panel progress: ${fbCount}${panelTotal ? ` of ${panelTotal}` : ''} feedback${fbCount === 1 && panelTotal !== 1 ? 's' : ''} received. The round is marked completed; once every interviewer's feedback is in you can send the round feedback to the candidate from Interview Management.`
          : `A panel member has submitted feedback for interview ${id}. Rating: ${rating || 'N/A'}, Recommendation: ${finalRecommendation}.`;

        for (const hr of hrUsers) {
          await createNotification({
            tenantId: decoded.tenantId as string, userId: hr.id,
            title: subject,
            message: body,
            type: 'info', category: 'recruitment', link: '/interviews',
          }).catch(() => null);
        }
      }
    } catch { /* non-fatal */ }

    return NextResponse.json({ success: true, message: 'Feedback submitted' }, { headers: corsHeaders() });
  } catch (error) {
    console.error('[InterviewFeedback] error:', error);
    return NextResponse.json({ error: 'Internal server error', details: error instanceof Error ? error.message : String(error) }, { status: 500, headers: corsHeaders() });
  }
}

/**
 * GET /api/interviews/[id]/feedback
 *
 * Returns all panel member feedback for this interview.
 * HR/Admin can see all feedback. Panel members can only see their own.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const db = await getDb(req);
  try {
    const token = getTokenFromHeaders(req as unknown as Request);
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid token' }, { status: 401, headers: corsHeaders() });

    const { id } = await params;

    const HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin'];
    const isHr = HR_ROLES.includes((decoded.role as string) || '');

    let sql = `SELECT f.*, u."name" AS "memberName", u."email" AS "memberEmail"
               FROM "InterviewFeedback" f
               LEFT JOIN "User" u ON u."id" = f."userId"
               WHERE f."interviewId" = $1`;
    const sqlParams: unknown[] = [id];

    // Non-HR users can only see their own feedback
    if (!isHr) {
      sql += ` AND f."userId" = $2`;
      sqlParams.push(decoded.userId);
    }

    sql += ` ORDER BY f."submittedAt" DESC`;

    const feedback = await db.$queryRawUnsafe(sql, ...sqlParams).catch(() => []) as any[];

    // C-22: parse customFields JSON string back into an array for each feedback row
    for (const f of feedback) {
      if (f.customFields && typeof f.customFields === 'string') {
        try { f.customFields = JSON.parse(f.customFields); } catch { f.customFields = []; }
      } else if (!f.customFields) {
        f.customFields = [];
      }
    }

    return NextResponse.json({ feedback }, { headers: corsHeaders() });
  } catch (error) {
    console.error('[InterviewFeedback GET] error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}
