/**
 * R82 — POST /api/hr-letters/letters/[id]/send — email the letter to its
 * recipient ("Send" on a generated letter) and, for offer letters, drive the
 * Direct Offline Hire flow end to end.
 *
 * Body: { email?, note?, markSentOnly? }
 *   email        — recipient address; falls back to letter.recipientEmail /
 *                  candidate e-mail / employee e-mail from the dataSnapshot
 *   note         — optional personal message from HR
 *   markSentOnly — legacy behaviour: mark 'sent' WITHOUT emailing or
 *                  provisioning anything
 *
 * For offer_letter + a valid address the route provisions:
 *   1. An Offer row (accessToken) linked to the letter via Offer.sourceLetterId
 *      — the candidate's portal dashboard shows the pending offer and
 *      /offer/<token> is the accept/decline page.
 *   2. Candidate-portal login credentials — User(role 'candidate') +
 *      CandidatePortalUser(passwordHash) — so the SAME email carries the
 *      letter, the accept link and the portal login.
 * On acceptance, /api/offers/accept/[token] provisions the Employee record and
 * emails the "Direct Offline Hire — next steps" mail with the ESS wizard link
 * so the hire completes the remaining details in the Employee module.
 */
import { NextResponse } from 'next/server';
import { getDb, getPlatformDb } from '@/lib/tenant-db';
import { resolveCompanyScope } from '@/lib/companyScope';
import { ensureLetterSchema, reRenderLetterHtml, letterTypeMeta } from '@/lib/hr-letters';
import { hashPassword } from '@/lib/auth';
import { generateRandomPassword } from '@/lib/invite-email';
import { sendTenantEmail } from '@/lib/notification-channels';

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization' };
export async function OPTIONS() { return NextResponse.json({}, { headers }); }

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Extract <style> blocks + inner <body> from the full letter document. */
function extractLetterEmailParts(html: string): { css: string; body: string } {
  const safe = String(html || '');
  const css = Array.from(safe.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)).map((m) => m[1]).join('\n');
  const bodyMatch = safe.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  let body = bodyMatch ? bodyMatch[1] : safe;
  // decorative corner ribbons rely on absolute clip-path positioning — strip
  // them so the letter reads cleanly inside an email client
  body = body.replace(/<div class="lh-corner"[^>]*><\/div>/g, '');
  return { css, body };
}

function btn(label: string, url: string): string {
  return `<a href="${url}" style="display:inline-block;background:#16254E;color:#ffffff;text-decoration:none;font-weight:600;font-size:13px;padding:10px 18px;border-radius:8px;margin:4px 8px 4px 0">${label}</a>`;
}

function credBox(title: string, email: string, password: string, loginUrl: string): string {
  return `<div style="border:1.5px solid #16254E;border-radius:10px;padding:14px 16px;margin:14px 0;background:#f6f8fb">
    <div style="font-size:12px;font-weight:700;color:#16254E;letter-spacing:.4px;margin-bottom:8px">${title}</div>
    <div style="font-size:13px;color:#1e293b;line-height:1.9">
      <strong>Login URL:</strong> <a href="${loginUrl}" style="color:#16254E">${loginUrl}</a><br/>
      <strong>Email:</strong> ${email}<br/>
      <strong>Password:</strong> <span style="font-family:monospace;background:#e2e8f0;border-radius:4px;padding:2px 6px">${password}</span>
    </div>
    <div style="font-size:11px;color:#64748b;margin-top:8px">Please change your password after signing in. Keep these credentials confidential.</div>
  </div>`;
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = await getDb(request);
  try {
    const scope = await resolveCompanyScope(request);
    if (!scope) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers });
    await ensureLetterSchema(db);
    const { id } = await params;
    const body = await request.json().catch(() => ({}));

    const rows = await db.$queryRawUnsafe(`SELECT * FROM "Letter" WHERE "id" = $1 LIMIT 1`, id) as any[];
    if (!rows?.[0]) return NextResponse.json({ error: 'Letter not found' }, { status: 404, headers });
    const letter = rows[0];
    const data: Record<string, any> = (typeof letter.dataSnapshot === 'object' && letter.dataSnapshot && !Array.isArray(letter.dataSnapshot))
      ? { ...letter.dataSnapshot } : {};

    // ── legacy path: mark sent without emailing ──
    if (body.markSentOnly === true) {
      await db.$executeRawUnsafe(`UPDATE "Letter" SET "status" = 'sent', "updatedAt" = NOW() WHERE "id" = $1`, id);
      return NextResponse.json({ success: true, emailSent: false, markedSentOnly: true }, { headers });
    }

    // ── resolve the recipient email (UI field → stored → snapshot) ──
    const email = String(body.email || '').trim().toLowerCase()
      || String(letter.recipientEmail || '').trim().toLowerCase()
      || String(data.candidateEmail || '').trim().toLowerCase()
      || String(data.employeeEmail || '').trim().toLowerCase();
    if (!email || !EMAIL_RE.test(email)) {
      return NextResponse.json({ error: 'A valid recipient Email ID is required — add it in the generate form or the send dialog.' }, { status: 400, headers });
    }

    // ── re-render at send time (current letterhead + CTC annexure) ──
    let content = letter.content;
    try { content = (await reRenderLetterHtml(db, scope, letter)).content; } catch { /* snapshot fallback */ }

    // ── tenant base URL for the links in the email ──
    let baseUrl = '';
    const origin = request.headers.get('origin');
    if (origin && /^https?:\/\//i.test(origin)) baseUrl = origin.replace(/\/$/, '');
    if (!baseUrl && scope.tenantId) {
      try {
        const tenant = await getPlatformDb().tenant.findUnique({ where: { id: scope.tenantId }, select: { domain: true, slug: true } });
        if (tenant?.domain) baseUrl = `https://${tenant.domain}`;
        else if (tenant?.slug) baseUrl = `https://${tenant.slug}.3boxeshrms.com`;
      } catch { /* keep fallback */ }
    }
    if (!baseUrl) baseUrl = 'https://marqaitechgroup.3boxeshrms.com';

    // ═══ Direct Offline Hire provisioning (offer letters only) ═══
    const isOffer = letter.type === 'offer_letter';
    const recipientDisplayName = String(letter.recipientName || data.candidateName || data.employeeName || 'Candidate');
    let acceptUrl: string | null = null;
    let offerToken: string | null = null;
    let credentials: { email: string; password: string; loginUrl: string } | null = null;
    const warnings: string[] = [];

    if (isOffer) {
      // 1) Offer row with an accept token (linked to this letter)
      try {
        await db.$executeRawUnsafe(`ALTER TABLE "Offer" ADD COLUMN IF NOT EXISTS "sourceLetterId" TEXT`).catch(() => null);
        const ctcBreakdown = data.ctcBreakdown && typeof data.ctcBreakdown === 'object' ? data.ctcBreakdown : null;
        const ctcAnnual = Number(ctcBreakdown?.ctcAnnual || data.ctcAnnual || String(data.ctc || '').replace(/[^0-9.]/g, '') || 0) || 0;
        const grossMonthly = Number(ctcBreakdown?.grossSalary?.monthly || 0) || (ctcAnnual ? Math.round(ctcAnnual / 12) : 0);
        const joining = (() => { const d = new Date(String(data.joiningDate || '')); return isNaN(d.getTime()) ? new Date(Date.now() + 30 * 86400000) : d; })();
        const position = String(data.jobTitle || data.designation || 'Team Member');
        const department = String(data.department || '') || null;

        // candidate from Recruitment ATS when the letter was generated for an
        // application; else try to match a Candidate by the recipient email.
        // Offer.candidateId is NOT NULL in the tenant schema — '' when unknown.
        let candidateId: string = '';
        if (String(letter.sourceModule || '') === 'recruitment' && letter.sourceId) {
          try {
            const app = await db.$queryRawUnsafe(`SELECT "candidateId" FROM "JobApplication" WHERE "id" = $1 LIMIT 1`, String(letter.sourceId)) as any[];
            candidateId = app?.[0]?.candidateId || '';
          } catch { /* best-effort */ }
        }
        if (!candidateId && email) {
          try {
            const cand = await db.$queryRawUnsafe(`SELECT "id" FROM "Candidate" WHERE LOWER("email") = $1 LIMIT 1`, email) as any[];
            candidateId = cand?.[0]?.id || '';
          } catch { /* best-effort */ }
        }

        const mintToken = () => `off_${(globalThis.crypto?.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/-/g, '')}`;
        const existing = await db.$queryRawUnsafe(`SELECT * FROM "Offer" WHERE "sourceLetterId" = $1 LIMIT 1`, id) as any[];
        if (existing?.[0]) {
          offerToken = existing[0].accessToken || null;
          if (!offerToken) {
            offerToken = mintToken();
            await db.$executeRawUnsafe(`UPDATE "Offer" SET "accessToken" = $1, "updatedAt" = NOW() WHERE "id" = $2`, offerToken, existing[0].id);
          }
        } else {
          offerToken = mintToken();
          const offerId = `offr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
          await db.$executeRawUnsafe(
            `INSERT INTO "Offer" ("id","candidateId","candidateName","candidateEmail","position","department","offeredSalary","offeredCurrency","offeredCTC","salaryBreakdown","joiningDate","probationPeriod","status","accessToken","sentAt","sourceLetterId","createdAt","updatedAt")
             VALUES ($1,$2,$3,$4,$5,$6,$7,'INR',$8,$9,$10,180,'sent',$11,NOW(),$12,NOW(),NOW())`,
            offerId, candidateId, recipientDisplayName, email, position, department,
            grossMonthly || 0, ctcAnnual || null, ctcBreakdown ? JSON.stringify(ctcBreakdown) : null,
            joining, offerToken, id,
          );
        }
        if (offerToken) acceptUrl = `${baseUrl}/offer/${offerToken}`;
      } catch (e) {
        warnings.push(`Offer link provisioning failed: ${(e as Error).message}`);
      }

      // 2) Candidate portal login credentials (skipped for employee accounts)
      try {
        const hired = await db.employee.findFirst({ where: { OR: [{ email }, { personalEmail: email }] }, select: { id: true } }).catch(() => null);
        const existingUser = await db.user.findUnique({ where: { email }, select: { id: true, role: true } }).catch(() => null);
        const isEmployeeAccount = !!hired || (!!existingUser && existingUser.role !== 'candidate');
        if (!isEmployeeAccount) {
          const pwd = generateRandomPassword();
          const hash = await hashPassword(pwd);
          if (!existingUser) {
            await db.user.create({
              data: { email, password: hash, name: recipientDisplayName, role: 'candidate', tenantId: scope.tenantId, status: 'active' },
            });
          } else {
            await db.user.update({ where: { id: existingUser.id }, data: { password: hash } });
          }
          await db.candidatePortalUser.upsert({
            where: { candidateEmail: email },
            create: { candidateEmail: email, candidateName: recipientDisplayName, passwordHash: hash, passwordSetAt: new Date() },
            update: { candidateName: recipientDisplayName, passwordHash: hash, passwordSetAt: new Date() },
          });
          credentials = { email, password: pwd, loginUrl: `${baseUrl}/login` };
        }
      } catch (e) {
        warnings.push(`Portal credentials provisioning failed: ${(e as Error).message}`);
      }
    }

    // ═══ Build the email (letter embedded + links + credentials) ═══
    const typeLabel = letterTypeMeta(letter.type)?.label || 'Letter';
    const companyName = String(data.companyName || '');
    const first = recipientDisplayName.trim().split(/\s+/)[0] || 'there';
    const { css, body: letterBody } = extractLetterEmailParts(content);
    const noteHtml = body.note
      ? `<div style="border-left:3px solid #16254E;background:#f8fafc;padding:10px 14px;margin:12px 0;font-size:13px;color:#334155;white-space:pre-line">${String(body.note).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</div>`
      : '';

    const emailHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"/>
<link href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700&amp;display=swap" rel="stylesheet"/>
<style>${css}
  .letter-page { width: 100% !important; min-height: auto !important; padding: 28px !important; box-sizing: border-box !important; }
  .lh-foot { position: static !important; margin-top: 18px; }
</style></head>
<body style="margin:0;padding:0;background:#eef1f6">
<div style="background:#eef1f6;padding:24px 12px;font-family:'Poppins','Segoe UI',Arial,sans-serif">
  <div style="max-width:820px;margin:0 auto">
    <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:22px 26px;margin-bottom:16px;font-size:14px;color:#1e293b;line-height:1.7">
      <p style="margin:0 0 10px">Dear ${first},</p>
      <p style="margin:0 0 10px">Please find your <strong>${typeLabel}</strong>${companyName ? ` from <strong>${companyName}</strong>` : ''} below.${isOffer ? ' Your candidate portal login details and the link to view &amp; accept the offer are included in this email.' : ''}</p>
      ${noteHtml}
      ${acceptUrl ? btn('View &amp; Accept your offer', acceptUrl) : ''}
      ${credentials ? btn('Go to candidate portal', `${baseUrl}/candidate-portal/dashboard`) : ''}
      ${credentials ? credBox('YOUR CANDIDATE PORTAL LOGIN', credentials.email, credentials.password, credentials.loginUrl) : ''}
      ${isOffer && !acceptUrl && !credentials ? `<div style="font-size:12px;color:#64748b">Sign in to the portal with your registered email to view and accept this offer.</div>` : ''}
      <p style="margin:14px 0 0">Kind regards,<br/><strong>HR Team</strong>${companyName ? `, ${companyName}` : ''}</p>
    </div>
    <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden">
      <div class="letter-page">${letterBody}</div>
    </div>
    <div style="max-width:820px;margin:10px auto 0;font-size:11px;color:#94a3b8;text-align:center">This is an automated message from the ${companyName || 'HR'} HR Letters system.</div>
  </div>
</div>
</body></html>`;

    const subject = String(letter.title || `${typeLabel}${companyName ? ` from ${companyName}` : ''}`).slice(0, 180);

    // ═══ Deliver (tenant SMTP → env fallback, circuit-breaker aware) ═══
    let emailResult: { success: boolean; error?: string; usedFallback?: boolean } = { success: false, error: 'Email not attempted' };
    try {
      emailResult = scope.tenantId
        ? await sendTenantEmail(db, scope.tenantId, { to: email, subject, html: emailHtml })
        : { success: false, error: 'Tenant not resolved — email not sent' };
    } catch (e) {
      emailResult = { success: false, error: (e as Error).message };
    }

    if (emailResult.success) {
      await db.$executeRawUnsafe(`UPDATE "Letter" SET "status" = 'sent', "recipientEmail" = $2, "updatedAt" = NOW() WHERE "id" = $1`, id, email);
    }

    return NextResponse.json({
      success: true,
      emailSent: emailResult.success,
      emailError: emailResult.success ? null : (emailResult.error || 'Email delivery failed — check Settings → SMTP Email'),
      emailUsedFallback: !!emailResult.usedFallback,
      recipient: email,
      offerToken,
      acceptUrl,
      portalCredentials: credentials,
      warnings,
      letterStatus: emailResult.success ? 'sent' : letter.status,
    }, { headers });
  } catch (e) {
    console.error('POST /api/hr-letters/letters/[id]/send error:', e);
    return NextResponse.json({ error: 'Failed to send letter' }, { status: 500, headers });
  }
}
