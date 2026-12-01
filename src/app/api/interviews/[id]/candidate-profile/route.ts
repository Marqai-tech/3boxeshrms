/**
 * GET /api/interviews/[id]/candidate-profile
 *
 * Resume-style candidate profile for the interview screens (reported need:
 * "the interviewer must be able to see the candidate's profile / resume
 * clearly from My Interviews"). Returns the JobApplication details, the
 * linked Candidate professional record, the latest AI resume parse
 * (skills / experience / education / certifications / summary) and the raw
 * resume file URL — everything a panel member needs in one call.
 *
 * Access: authenticated staff who are on this interview's panel, or
 * HR / admin users.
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

/* Candidate.skills is "comma-separated or JSON array" — normalise both. */
function parseSkills(raw?: string | null): string[] {
  if (!raw) return [];
  const value = raw.trim();
  if (!value) return [];
  if (value.startsWith('[')) {
    try {
      const v = JSON.parse(value);
      return Array.isArray(v) ? v.filter(x => typeof x === 'string' && x.trim()) : [];
    } catch { /* fall through to comma split */ }
  }
  return value.split(',').map(s => s.trim()).filter(Boolean);
}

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

    // ─── 1) Interview → application (falls back to treating the id as a
    //     JobApplication id, so the Hiring-Pipeline "ready" cards on the
    //     interview dashboard can deep-link candidate profiles for
    //     candidates who have no interview rows yet) ───
    let applicationId: string | null = null;
    const ivRows = await db.$queryRawUnsafe<Array<{ jobApplicationId: string }>>(
      `SELECT "jobApplicationId" FROM "Interview" WHERE "id" = $1 LIMIT 1`,
      id
    );
    const interview = (ivRows as Array<{ jobApplicationId: string }>)?.[0];
    if (interview?.jobApplicationId) {
      applicationId = interview.jobApplicationId;
    } else {
      const appRow = await db.$queryRawUnsafe<Array<{ id: string }>>(
        `SELECT "id" FROM "JobApplication" WHERE "id" = $1 LIMIT 1`,
        id
      ).catch(() => [] as Array<{ id: string }>);
      applicationId = appRow?.[0]?.id || null;
    }
    if (!applicationId) {
      return NextResponse.json({ error: 'Interview or application not found' }, { status: 404, headers: corsHeaders() });
    }

    // ─── 2) Access gate: panel member of THIS interview, or HR / admin ───
    const role = String((decoded as { role?: string }).role || '').toLowerCase();
    const isPrivileged = role.includes('hr') || role.includes('admin') || role.includes('super');
    if (!isPrivileged) {
      if (!interview) {
        return NextResponse.json({ error: 'Only HR / panel members can view candidate profiles.' }, { status: 403, headers: corsHeaders() });
      }
      const member = await db.$queryRawUnsafe<Array<{ id: string }>>(
        `SELECT "id" FROM "InterviewPanelMember" WHERE "interviewId" = $1 AND "userId" = $2 LIMIT 1`,
        id,
        (decoded as { userId?: string }).userId || ''
      );
      if (!member?.length) {
        return NextResponse.json({ error: 'Only panel members of this interview can view the candidate profile.' }, { status: 403, headers: corsHeaders() });
      }
    }

    // ─── 3) Application + posting + linked candidate + latest resume parse ───
    const app = await db.jobApplication.findUnique({
      where: { id: applicationId },
      select: {
        id: true,
        candidateName: true,
        candidateEmail: true,
        candidatePhone: true,
        resume: true,
        coverLetter: true,
        status: true,
        appliedDate: true,
        rating: true,
        notes: true,
        expectedSalary: true,
        source: true,
        jobPosting: { select: { title: true, location: true, type: true } },
        candidate: {
          select: {
            currentJobTitle: true,
            currentCompany: true,
            currentLocation: true,
            totalExperience: true,
            noticePeriod: true,
            currentCTC: true,
            expectedCTC: true,
            currency: true,
            skills: true,
            highestQualification: true,
            university: true,
            graduationYear: true,
            phone: true,
          },
        },
        resumeParses: { orderBy: { createdAt: 'desc' as const }, take: 1 },
      },
    }).catch(() => null);

    if (!app) {
      return NextResponse.json({ error: 'Job application not found' }, { status: 404, headers: corsHeaders() });
    }

    // ─── 4) Latest AI resume parse (structured fields are stored as JSON) ───
    const parse = app.resumeParses?.[0] || null;
    let parsed: {
      phone?: string; location?: string; summary?: string;
      skills?: string[];
      experience?: unknown[];
      education?: unknown[];
      certifications?: unknown[];
    } | null = null;
    if (parse?.parsedData) {
      try {
        const v = JSON.parse(parse.parsedData);
        if (v && typeof v === 'object') parsed = v;
      } catch { parsed = null; }
    }

    const cand = app.candidate;
    const asArray = (v: unknown): Array<Record<string, unknown>> =>
      Array.isArray(v) ? (v.filter(x => x && typeof x === 'object') as Array<Record<string, unknown>>) : [];

    return NextResponse.json({
      ok: true,
      profile: {
        // Identity / contact
        name: app.candidateName,
        email: app.candidateEmail,
        phone: app.candidatePhone || parsed?.phone || cand?.phone || null,
        location: parsed?.location || cand?.currentLocation || null,
        // Role applied for
        appliedRole: app.jobPosting?.title || null,
        jobLocation: app.jobPosting?.location || null,
        employmentType: app.jobPosting?.type || null,
        applicationStatus: app.status,
        appliedDate: app.appliedDate,
        source: app.source,
        rating: app.rating,
        notes: app.notes,
        expectedSalary: app.expectedSalary,
        // Professional snapshot (linked candidate record)
        currentTitle: cand?.currentJobTitle || null,
        currentCompany: cand?.currentCompany || null,
        totalExperience: cand?.totalExperience ?? null,
        noticePeriodDays: cand?.noticePeriod ?? null,
        currentCTC: cand?.currentCTC ?? null,
        expectedCTC: cand?.expectedCTC ?? null,
        currency: cand?.currency || 'INR',
        highestQualification: cand?.highestQualification || null,
        university: cand?.university || null,
        graduationYear: cand?.graduationYear ?? null,
        // Parsed resume content
        skills: (parsed?.skills?.length ? parsed.skills : parseSkills(cand?.skills)) || [],
        summary: parsed?.summary || null,
        experience: asArray(parsed?.experience),
        education: asArray(parsed?.education),
        certifications: Array.isArray(parsed?.certifications)
          ? (parsed?.certifications as Array<Record<string, unknown> | string>)
          : [],
        // Raw resume file + parse metadata.
        // RESUME FIX: the multi-MB base64 data URL is no longer shipped in
        // this JSON (it slowed the slide-over to a crawl and could truncate
        // the whole response). The frontend streams the file from
        // /api/recruitment/applications/[id]/resume via a Blob URL, which
        // also fixes Chrome blocking PDF data URLs in iframes / new tabs.
        applicationId: app.id,
        resumeAvailable: !!app.resume,
        resumeName: (() => {
          const n = app.notes || '';
          if (!n) return null;
          const raw = n.startsWith('{') ? (() => { try { return (JSON.parse(n) as { raw?: string }).raw || ''; } catch { return ''; } })() : n;
          const m = raw.match(/Resume file:\s*([^\n]+)/i);
          return m?.[1]?.trim() || null;
        })(),
        resumeFormat: parse?.sourceFormat || null,
        resumeParsedAt: parse?.createdAt || null,
        resumeConfidence: typeof parse?.confidence === 'number' ? parse.confidence : null,
        coverLetter: app.coverLetter || null,
      },
    }, { headers: corsHeaders() });
  } catch (error: unknown) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Could not load candidate profile.' },
      { status: 500, headers: corsHeaders() }
    );
  }
}
