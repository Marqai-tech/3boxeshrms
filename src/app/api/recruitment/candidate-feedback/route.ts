/**
 * /api/recruitment/candidate-feedback
 *
 * HR → Candidate feedback channel (reported gap: "how can HR send feedback /
 * a response to the candidate? That is missing").
 *
 *  POST  { candidateEmail, candidateName?, jobTitle?, applicationId?, message }
 *        → Stores an HR message in CandidateMessage (the candidate portal's
 *          notification feed reads exactly this table), then best-effort
 *          emails the candidate through the notification center using the
 *          existing `recruitment.candidate.status_changed` template
 *          (subject: "Update on your application — {{Job_Title}}", the
 *          feedback text rides in the {{Reason}} slot).
 *
 *  GET   ?candidateEmail=...  → the feedback history HR has sent to this
 *        candidate (newest first, 50). Used by the Find Candidates profile
 *        so HR sees previous responses before writing a new one.
 *
 * Auth: employee/staff JWT only (candidate tokens rejected on both verbs).
 */
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

export async function OPTIONS() {
  return NextResponse.json({}, { headers: CORS });
}

async function requireStaff(request: Request) {
  const token = getTokenFromHeaders(request);
  if (!token) return { decoded: null, error: 'Unauthorized', status: 401 as const };
  const decoded = await verifyToken(token);
  if (!decoded || (decoded as { kind?: string }).kind === 'candidate') {
    return { decoded: null, error: 'Staff access only', status: 403 as const };
  }
  return { decoded, error: null, status: 200 as const };
}

/** Older tenant DBs carry a runtime-added "message" column next to "body" —
 *  detect which columns actually exist so SELECT/INSERT never 4 xx's. */
async function messageColumns(db: Awaited<ReturnType<typeof getDb>>): Promise<{ hasMessage: boolean; hasBody: boolean }> {
  try {
    const rows = await db.$queryRawUnsafe<Array<{ column_name: string }>>(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'CandidateMessage' AND column_name IN ('message','body')`
    );
    const names = new Set(rows.map(r => r.column_name));
    return { hasMessage: names.has('message'), hasBody: names.has('body') };
  } catch {
    return { hasMessage: false, hasBody: true };
  }
}

export async function GET(req: NextRequest) {
  const db = await getDb(req);
  try {
    const { decoded, error, status } = await requireStaff(req as unknown as Request);
    if (!decoded) return NextResponse.json({ error }, { status, headers: CORS });

    const email = String(new URL(req.url).searchParams.get('candidateEmail') || '').trim().toLowerCase();
    if (!email) {
      return NextResponse.json({ error: 'candidateEmail is required' }, { status: 400, headers: CORS });
    }

    const cols = await messageColumns(db);
    const selectList = cols.hasMessage
      ? `"id","senderName","senderRole","body" AS "message","createdAt"`
      : `"id","senderName","senderRole","body" AS "message","createdAt"`;

    const rows = await db.$queryRawUnsafe<Array<{ id: string; senderName: string; senderRole: string; message: string; createdAt: string }>>(
      `SELECT ${selectList}
       FROM "CandidateMessage"
       WHERE LOWER("candidateEmail") = $1 AND "senderRole" <> 'candidate'
       ORDER BY "createdAt" DESC
       LIMIT 50`,
      email,
    ).catch(() => []);

    return NextResponse.json({
      feedback: rows.map(r => ({
        id: r.id,
        message: r.message || '',
        senderName: r.senderName || 'HR Team',
        senderRole: r.senderRole || 'hr',
        createdAt: r.createdAt,
      })),
    }, { headers: CORS });
  } catch (error: unknown) {
    console.error('GET /api/recruitment/candidate-feedback error:', error);
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Failed' }, { status: 500, headers: CORS });
  }
}

export async function POST(req: NextRequest) {
  const db = await getDb(req);
  try {
    const { decoded, error, status } = await requireStaff(req as unknown as Request);
    if (!decoded) return NextResponse.json({ error }, { status, headers: CORS });

    const body = await req.json().catch(() => ({} as Record<string, unknown>));
    const candidateEmail = String(body.candidateEmail || '').trim().toLowerCase();
    const candidateName = String(body.candidateName || '').trim();
    const jobTitle = String(body.jobTitle || '').trim();
    const message = String(body.message || '').trim();

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidateEmail)) {
      return NextResponse.json({ error: 'A valid candidateEmail is required' }, { status: 400, headers: CORS });
    }
    if (!message) {
      return NextResponse.json({ error: 'Feedback message is required' }, { status: 400, headers: CORS });
    }
    if (message.length > 4000) {
      return NextResponse.json({ error: 'Feedback message is too long (max 4000 characters)' }, { status: 400, headers: CORS });
    }

    // Resolve the sender identity for the portal feed. The JWT only carries
    // userId/email — look up the staff record so the candidate sees WHO sent
    // the feedback (e.g. "Anitha Reddy · HR") instead of a generic label.
    let senderName = String((decoded as { name?: string }).name || '').trim();
    const senderUserId = String((decoded as { userId?: string }).userId || '') || null;
    const senderEmail = String((decoded as { email?: string }).email || '').trim().toLowerCase();
    if (!senderName) {
      try {
        const staff = senderUserId
          ? await db.user.findUnique({ where: { id: senderUserId }, select: { name: true } })
          : await db.user.findFirst({ where: { email: senderEmail }, select: { name: true } });
        senderName = staff?.name?.trim() || senderEmail || 'HR Team';
      } catch {
        senderName = senderEmail || 'HR Team';
      }
    }

    // 1) Persist — lands instantly in the candidate's portal notification feed.
    const created = await db.candidateMessage.create({
      data: {
        candidateEmail,
        senderUserId,
        senderName,
        senderRole: 'hr',
        body: message,
      },
      select: { id: true, createdAt: true },
    });

    // 2) Best-effort email through the notification center. The candidate is
    //    not a staff user, so pass name+email as the recipient. Uses the
    //    catalog fallback template `recruitment.candidate.status_changed` —
    //    if the tenant DB has no template row, resolveTemplate builds it from
    //    the code catalog, so delivery never silently dies.
    let emailStatus: 'sent' | 'skipped' | 'failed' = 'skipped';
    try {
      // Job context for the email (job title + tenant id) — from the most
      // recent application of this candidate email.
      const app = await db.jobApplication.findFirst({
        where: { candidateEmail: { equals: candidateEmail, mode: 'insensitive' } },
        orderBy: { appliedDate: 'desc' },
        select: {
          candidateName: true,
          jobPosting: {
            select: {
              title: true,
              department: { select: { company: { select: { companyGroup: { select: { tenant: { select: { id: true } } } } } } } },
            },
          },
        },
      }).catch(() => null);

      const tenantId = app?.jobPosting?.department?.company?.companyGroup?.tenant?.id || '';
      if (tenantId) {
        const { dispatchNotification } = await import('@/lib/notification-center');
        const result = await dispatchNotification({
          tenantId,
          module: 'recruitment',
          eventKey: 'recruitment.candidate.status_changed',
          recipients: [{ name: candidateName || app?.candidateName || candidateEmail, email: candidateEmail }],
          vars: {
            Candidate_Name: candidateName || app?.candidateName || 'Candidate',
            Job_Title: jobTitle || app?.jobPosting?.title || 'your application',
            New_Status: 'Feedback from HR',
            Reason: message,
          },
          entity: { type: 'job_application', id: body.applicationId ? String(body.applicationId) : '', link: '/candidate-portal/dashboard' },
          suppressInApp: true, // candidate has no staff account — email only
          forceChannels: ['email'],
        });
        emailStatus = result.deliveries?.some(d => d.status === 'sent') ? 'sent' : 'skipped';
      }
    } catch (emailErr) {
      console.error('[candidate-feedback] email dispatch failed (non-fatal):', emailErr);
      emailStatus = 'failed';
    }

    return NextResponse.json({
      ok: true,
      id: created.id,
      createdAt: created.createdAt,
      emailStatus,
      message: 'Feedback sent to the candidate.',
    }, { headers: CORS });
  } catch (error: unknown) {
    console.error('POST /api/recruitment/candidate-feedback error:', error);
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Failed to send feedback' }, { status: 500, headers: CORS });
  }
}
