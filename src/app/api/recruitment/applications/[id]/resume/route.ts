/**
 * GET /api/recruitment/applications/[id]/resume
 *
 * Streams the candidate's uploaded resume FILE (not the raw base64 data URL)
 * for HR / interviewers / panel members.
 *
 * WHY THIS EXISTS (reported bug): the resume used to be shipped around as a
 * `data:application/pdf;base64,...` string and rendered via
 *   <iframe src="data:application/pdf;base64,...">   ← Chrome BLOCKS this
 *   <a href="data:..." target="_blank">              ← Chrome BLOCKS this
 * so HR saw a blank box / a dead button even though the resume WAS stored.
 * Chrome refuses to render (or navigate to) PDF data URLs. On top of that,
 * shipping multi-MB data URLs inside the candidate-search JSON blew past the
 * Vercel 4.5 MB response cap and truncated whole payloads.
 *
 * This endpoint fixes both problems: the frontend fetches the file WITH its
 * Authorization header, converts it to a Blob and uses
 * URL.createObjectURL(blob) for the iframe preview / new-tab open / download —
 * all of which work in every browser — while the payload stays tiny.
 *
 * Query params:
 *   ?download=1   → Content-Disposition: attachment (forces a file download)
 *   ?name=x.pdf   → suggested filename for the download
 *
 * Auth: employee/staff JWT (recruiters — only for applications stamped with
 * their own userId, i.e. candidates of requisitions assigned to them — plus
 * HR/Admin roles; candidate-kind tokens are rejected).
 * 2026-12 (user requirement): a recruiter can NEVER open another recruiter's
 * candidate resume — ownership comes from JobApplication.recruiterId.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    },
  });
}

function mimeFromDataUrl(dataUrl: string): string {
  const m = dataUrl.match(/^data:([^;,]+)[;,]/);
  return m?.[1] || 'application/octet-stream';
}

function extFromMime(mime: string): string {
  switch (mime) {
    case 'application/pdf': return 'pdf';
    case 'application/msword': return 'doc';
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': return 'docx';
    case 'text/plain': return 'txt';
    case 'application/rtf': return 'rtf';
    default: return 'pdf';
  }
}

/** Pull "Resume file: X" out of the notes column (where /api/public/apply stores it). */
function fileNameFromNotes(notes?: string | null): string | null {
  if (!notes) return null;
  if (notes.startsWith('{')) {
    try {
      const obj = JSON.parse(notes) as { raw?: string };
      if (obj?.raw) return fileNameFromNotes(obj.raw);
    } catch { /* plain text below */ }
    return null;
  }
  const m = notes.match(/Resume file:\s*([^\n]+)/i);
  return m?.[1]?.trim() || null;
}

function safeFileName(name: string, ext: string): string {
  const base = (name || 'resume').replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 120);
  return /\.[a-zA-Z0-9]{2,5}$/.test(base) ? base : `${base}.${ext}`;
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const db = await getDb(req);
  const CORS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
  try {
    const token = getTokenFromHeaders(req as unknown as Request);
    if (!token) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: CORS });
    }
    const decoded = await verifyToken(token);
    if (!decoded || (decoded as { kind?: string }).kind === 'candidate') {
      return NextResponse.json({ error: 'Staff access only' }, { status: 403, headers: CORS });
    }

    const { id } = await params;
    // Runtime column guard — un-synced tenant DBs may lack recruiterId yet.
    try { await db.$executeRawUnsafe(`ALTER TABLE "JobApplication" ADD COLUMN IF NOT EXISTS "recruiterId" TEXT`); } catch { /* already exists */ }
    const app = await db.jobApplication.findUnique({
      where: { id },
      select: { id: true, candidateName: true, resume: true, notes: true, recruiterId: true },
    });
    if (!app) {
      return NextResponse.json({ error: 'Application not found' }, { status: 404, headers: CORS });
    }
    // ─── 2026-12 (user requirement): recruiter ownership scoping ───
    // Recruiters may only open resumes of applications stamped with their own
    // userId (candidates of requisitions assigned to them). HR/Admin see all.
    // Other staff roles (employee, manager, finance, ...) are rejected —
    // resumes are candidate PII.
    const jwtRole = String((decoded as Record<string, unknown>).role || '');
    const RESUME_HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin'];
    if (!RESUME_HR_ROLES.includes(jwtRole) && jwtRole !== 'recruiter') {
      return NextResponse.json({ error: 'Only HR/Admin or recruiters can open candidate resumes' }, { status: 403, headers: CORS });
    }
    const jwtUserId = String((decoded as Record<string, unknown>).userId || '');
    if (jwtRole === 'recruiter' && app.recruiterId !== jwtUserId) {
      return NextResponse.json({ error: 'This candidate belongs to another recruiter\'s requisition' }, { status: 403, headers: CORS });
    }
    if (!app.resume) {
      return NextResponse.json({ error: 'No resume uploaded for this application' }, { status: 404, headers: CORS });
    }

    // Non-data-URL resumes (a plain https URL) — redirect to it directly.
    if (!app.resume.startsWith('data:')) {
      if (/^https?:\/\//i.test(app.resume)) {
        return NextResponse.redirect(app.resume, 302);
      }
      return NextResponse.json({ error: 'Unsupported resume format on file' }, { status: 415, headers: CORS });
    }

    const mime = mimeFromDataUrl(app.resume);
    const base64 = app.resume.slice(app.resume.indexOf(',') + 1);
    let buffer: Buffer;
    try {
      buffer = Buffer.from(base64, 'base64');
    } catch {
      return NextResponse.json({ error: 'Resume file on disk is corrupted' }, { status: 500, headers: CORS });
    }
    if (!buffer.length) {
      return NextResponse.json({ error: 'Resume file on disk is empty' }, { status: 406, headers: CORS });
    }

    const url = new URL(req.url);
    const isDownload = url.searchParams.get('download') === '1';
    const ext = extFromMime(mime);
    const suggested = url.searchParams.get('name')
      || fileNameFromNotes(app.notes)
      || `${(app.candidateName || 'candidate').replace(/[^a-zA-Z0-9]+/g, '_').toLowerCase()}_resume.${ext}`;
    const fileName = safeFileName(suggested, ext);

    const body = new Uint8Array(buffer);
    return new NextResponse(body, {
      status: 200,
      headers: {
        ...CORS,
        'Content-Type': mime,
        'Content-Length': String(buffer.length),
        'Content-Disposition': `${isDownload ? 'attachment' : 'inline'}; filename="${fileName}"`,
        'Cache-Control': 'private, max-age=60',
      },
    });
  } catch (error: unknown) {
    console.error('GET /api/recruitment/applications/[id]/resume error:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to load resume' },
      { status: 500, headers: CORS }
    );
  }
}
