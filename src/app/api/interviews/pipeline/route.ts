/**
 * GET /api/interviews/pipeline
 *
 * ISSUE-4: HR lost track of WHO to interview next. This endpoint answers
 * exactly that: which candidates are ready for which interview round.
 *
 * Buckets (computed from data that already exists — no new tables):
 *   - round1Ready     : screening/shortlisted candidates with NO interviews yet
 *   - nextRoundReady  : candidates whose last completed round is N and nothing
 *                       is scheduled → ready for round N+1. Marked `isFinal`
 *                       when N+1 equals the job's interview-plan length.
 *   - inProgress      : an interview is currently scheduled for them
 *   - decisionPending : all planned rounds completed, no interview scheduled,
 *                       HR decision not yet recorded
 *
 * Response:
 * {
 *   round1Ready: PipelineCandidate[],
 *   nextRoundReady: Array<{ nextRound: number, isFinal: boolean, candidates: PipelineCandidate[] }>,
 *   inProgress: PipelineCandidate[],
 *   decisionPending: PipelineCandidate[],
 *   totals: { round1, nextRound, inProgress, decisionPending }
 * }
 *
 * PipelineCandidate: { applicationId, candidateName, candidateEmail, jobTitle,
 *                      lastRound, lastRoundType, lastCompletedAt, planTotal }
 */
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

export async function OPTIONS() {
  return NextResponse.json({}, { headers: corsHeaders() });
}

export async function GET(req: NextRequest) {
  const db = await getDb(req);
  try {
    const token = getTokenFromHeaders(req as unknown as Request);
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid token' }, { status: 401, headers: corsHeaders() });
    if (!['super_admin', 'tenant_admin', 'admin', 'hr_admin', 'company_hr_admin', 'ceo', 'recruiter'].includes(String(decoded.role || ''))) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers: corsHeaders() });
    }

    // One pass over active applications + their interview aggregates.
    // planTotal = length of the job's interviewPlan (same source ScheduleScreen uses).
    const rows = await db.$queryRawUnsafe(`
      SELECT ja."id", ja."candidateName", ja."candidateEmail", ja."status" AS "appStatus",
             jp."title" AS "jobTitle",
             CASE WHEN jp."interviewPlan" IS NULL OR jp."interviewPlan" = '' THEN 0
                  ELSE jsonb_array_length(jp."interviewPlan"::jsonb) END AS "planTotal",
             (SELECT MAX(i."round")  FROM "Interview" i WHERE i."jobApplicationId" = ja."id" AND i."status" = 'completed') AS "lastCompletedRound",
             (SELECT MAX(i."round")  FROM "Interview" i WHERE i."jobApplicationId" = ja."id") AS "maxRound",
             (SELECT COUNT(*)       FROM "Interview" i WHERE i."jobApplicationId" = ja."id" AND i."status" = 'scheduled') AS "scheduledCount",
             (SELECT i2."type"      FROM "Interview" i2 WHERE i2."jobApplicationId" = ja."id" AND i2."round" =
                    (SELECT MAX(i3."round") FROM "Interview" i3 WHERE i3."jobApplicationId" = ja."id" AND i3."status" = 'completed')
                    AND i2."status" = 'completed' LIMIT 1) AS "lastRoundType",
             (SELECT MAX(i4."date")::text FROM "Interview" i4 WHERE i4."jobApplicationId" = ja."id" AND i4."status" = 'completed') AS "lastCompletedAt"
      FROM "JobApplication" ja
      JOIN "JobPosting" jp ON jp."id" = ja."jobPostingId"
      WHERE ja."status" IN ('applied', 'screening', 'shortlisted', 'interview')
      ORDER BY ja."candidateName" ASC
      LIMIT 500
    `) as any[];

    const round1Ready: any[] = [];
    const nextRoundMap = new Map<number, { nextRound: number; isFinal: boolean; candidates: any[] }>();
    const inProgress: any[] = [];
    const decisionPending: any[] = [];

    for (const r of rows) {
      const c = {
        applicationId: r.id,
        candidateName: r.candidateName || r.candidateEmail,
        candidateEmail: r.candidateEmail,
        jobTitle: r.jobTitle,
        appStatus: r.appStatus,
        lastRound: Number(r.lastCompletedRound || 0),
        lastRoundType: r.lastRoundType || null,
        lastCompletedAt: r.lastCompletedAt || null,
        planTotal: Number(r.planTotal || 0),
      };
      const scheduled = Number(r.scheduledCount || 0);
      const last = Number(r.lastCompletedRound || 0);
      const everInterviewed = Number(r.maxRound || 0) > 0;

      if (scheduled > 0) {
        inProgress.push(c);
        continue;
      }
      if (!everInterviewed) {
        // Zero interviews → Round 1 ready. Include 'applied' (fresh resume) and
        // 'interview' (HR already moved them to the Interview stage — which the
        // scheduling screen itself requires). Excluding 'interview' here caused
        // the catch-22 where a candidate vanished from Round 1 Ready the moment
        // HR moved them forward, so no interview could ever be scheduled.
        if (['applied', 'screening', 'shortlisted', 'interview'].includes(String(r.appStatus))) round1Ready.push(c);
        continue;
      }
      const next = last + 1;
      const isFinal = c.planTotal > 0 ? next >= c.planTotal : false;
      if (c.planTotal > 0 && last >= c.planTotal) {
        decisionPending.push(c);
        continue;
      }
      const bucket = nextRoundMap.get(next) || { nextRound: next, isFinal, candidates: [] };
      bucket.isFinal = isFinal;
      bucket.candidates.push(c);
      nextRoundMap.set(next, bucket);
    }

    const nextRoundReady = Array.from(nextRoundMap.values()).sort((a, b) => a.nextRound - b.nextRound);

    return NextResponse.json({
      round1Ready,
      nextRoundReady,
      inProgress,
      decisionPending,
      totals: {
        round1: round1Ready.length,
        nextRound: nextRoundReady.reduce((s, b) => s + b.candidates.length, 0),
        inProgress: inProgress.length,
        decisionPending: decisionPending.length,
      },
    }, { headers: corsHeaders() });
  } catch (error) {
    console.error('GET /api/interviews/pipeline error:', error);
    return NextResponse.json({ error: 'Failed to compute pipeline' }, { status: 500, headers: corsHeaders() });
  }
}
