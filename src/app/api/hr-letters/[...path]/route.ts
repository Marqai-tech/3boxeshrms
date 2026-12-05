/**
 * HR Letters API — single consolidated route (all endpoints behind one
 * serverless function). Vercel Hobby plan allows max 12 Serverless Functions
 * per deployment, so the original 8 route files were merged into this
 * catch-all dispatcher. Endpoints (unchanged URLs):
 *
 *   GET    /api/hr-letters/letters                 — list generated letters
 *   POST   /api/hr-letters/letters                 — generate a letter
 *   GET    /api/hr-letters/letters/{id}            — letter incl. re-rendered content
 *   PATCH  /api/hr-letters/letters/{id}            — status / title update
 *   DELETE /api/hr-letters/letters/{id}            — delete letter
 *   POST   /api/hr-letters/letters/{id}/send       — email + offline-hire provisioning
 *   GET    /api/hr-letters/templates               — list templates
 *   POST   /api/hr-letters/templates               — create template
 *   GET    /api/hr-letters/templates/{id}          — template detail
 *   PATCH  /api/hr-letters/templates/{id}          — update template
 *   DELETE /api/hr-letters/templates/{id}          — delete template
 *   POST   /api/hr-letters/templates/generate      — AI-draft a template
 *   GET    /api/hr-letters/letterhead              — letterhead config
 *   PUT    /api/hr-letters/letterhead              — upsert letterhead
 *   POST   /api/hr-letters/letterhead/analyze      — AI letterhead builder (PDF/text)
 */
import { NextResponse } from 'next/server';
import { getDb, getPlatformDb } from '@/lib/tenant-db';
import { resolveCompanyScope } from '@/lib/companyScope';
import {
  ensureLetterSchema, reRenderLetterHtml, generateTemplateWithAI, companyContext,
  renderTemplate, wrapWithLetterhead, letterTypeMeta, DEFAULT_TEMPLATES,
  extractMergeFields, resolveLetterCompanyId, applyCtcAnnexure,
} from '@/lib/hr-letters';
import { LETTER_TYPES, SIGNATORY_FIELDS } from '@/lib/hr-letters-catalog';
import { hashPassword } from '@/lib/auth';
import { generateRandomPassword } from '@/lib/invite-email';
import { sendTenantEmail } from '@/lib/notification-channels';
import { getZAI } from '@/lib/zai';

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization' };
export async function OPTIONS() { return NextResponse.json({}, { headers }); }

/* ══════════════════════ LETTERS (collection) ══════════════════════ */

/** GET /api/hr-letters/letters — generated letters (optionally filtered). */
async function lettersGET(request: Request) {
  const db = await getDb(request);
  try {
    const scope = await resolveCompanyScope(request);
    if (!scope) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers });
    await ensureLetterSchema(db);
    const u = new URL(request.url);
    const conditions: string[] = [];
    const params: any[] = [];
    if (scope.companyId) { params.push(scope.companyId); conditions.push(`"companyId" = $${params.length}`); }
    for (const [key, col] of [['type', 'type'], ['sourceModule', 'sourceModule'], ['sourceId', 'sourceId'], ['status', 'status'], ['employeeId', 'employeeId']] as const) {
      const value = u.searchParams.get(key);
      if (value) { params.push(value); conditions.push(`"${col}" = $${params.length}`); }
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = await db.$queryRawUnsafe(`SELECT * FROM "Letter" ${where} ORDER BY "createdAt" DESC LIMIT 200`, ...params) as any[];
    return NextResponse.json({ letters: rows }, { headers });
  } catch (e) {
    console.error('GET /api/hr-letters/letters error:', e);
    return NextResponse.json({ error: 'Failed to fetch letters' }, { status: 500, headers });
  }
}

/**
 * POST /api/hr-letters/letters — generate a letter: pick the template (by id,
 * else by type for the company, else the built-in standard), merge module
 * data (+ employee / candidate enrichment), wrap it on the company letterhead
 * and persist it.
 * Body: { templateId?, type, data?, employeeId?, candidateApplicationId?,
 *         recipientName?, recipientEmail?, sourceModule?, sourceId?,
 *         companyId?, persist? (default true), title? }
 *
 * R80 — the company is resolved deterministically (CompanySwitcher param →
 * body.companyId → employeeId's company → the user's own employee company →
 * the tenant's primary operating company), so letters carry the correct
 * letterhead even when the switcher never selected a company.
 */
async function lettersPOST(request: Request) {
  const db = await getDb(request);
  try {
    const scope = await resolveCompanyScope(request);
    if (!scope) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers });
    await ensureLetterSchema(db);
    const body = await request.json();
    const type = String(body.type || 'custom');
    if (!letterTypeMeta(type)) return NextResponse.json({ error: `Unknown letter type: ${type}` }, { status: 400, headers });

    // ── R80: resolve the company FIRST (letterhead + templates + persist depend on it)
    const companyId = await resolveLetterCompanyId(db, scope, body.companyId, body.employeeId);

    // ── template resolution: explicit id → company default for the type → builtin
    let template: { id: string | null; subject: string; body: string; useLetterhead: boolean } | null = null;
    if (body.templateId) {
      const rows = await db.$queryRawUnsafe(`SELECT * FROM "LetterTemplate" WHERE "id" = $1 LIMIT 1`, String(body.templateId)) as any[];
      if (rows?.[0]) template = { id: rows[0].id, subject: rows[0].subject, body: rows[0].body, useLetterhead: rows[0].useLetterhead !== false };
    }
    if (!template) {
      const rows = companyId
        ? await db.$queryRawUnsafe(`SELECT * FROM "LetterTemplate" WHERE "type" = $1 AND "status" = 'active' AND ("companyId" = $2 OR "companyId" IS NULL) ORDER BY ("companyId" = $2) DESC, "updatedAt" DESC LIMIT 1`, type, companyId) as any[]
        : await db.$queryRawUnsafe(`SELECT * FROM "LetterTemplate" WHERE "type" = $1 AND "status" = 'active' ORDER BY "updatedAt" DESC LIMIT 1`, type) as any[];
      if (rows?.[0]) template = { id: rows[0].id, subject: rows[0].subject, body: rows[0].body, useLetterhead: rows[0].useLetterhead !== false };
    }
    if (!template) {
      const builtin = DEFAULT_TEMPLATES[type] || DEFAULT_TEMPLATES.custom;
      template = { id: null, subject: builtin.subject, body: builtin.body, useLetterhead: true };
    }

    // ── letterhead fetched BEFORE data assembly so print-facing defaults
    //    (company print name, signatory) can seed the merge data
    let lh: any = null;
    if (companyId && template.useLetterhead) {
      const lhRows = await db.$queryRawUnsafe(`SELECT * FROM "CompanyLetterhead" WHERE "companyId" = $1 AND "isActive" = true ORDER BY "updatedAt" DESC LIMIT 1`, companyId) as any[];
      lh = lhRows?.[0] || null;
    }

    // ── data assembly: explicit data + candidate enrichment + employee enrichment + standard fields
    const data: Record<string, unknown> = { ...(typeof body.data === 'object' && body.data ? body.data : {}) };

    // R80 — candidate enrichment from Recruitment (JobApplication → JobPosting → Department)
    const candidateAppId = String(body.candidateApplicationId
      || (String(body.sourceModule || '') === 'recruitment' ? body.sourceId : '')
      || '').trim();
    if (candidateAppId) {
      try {
        const rows = await db.$queryRawUnsafe(
          `SELECT a."candidateName", a."candidateEmail", a."expectedSalary", j."title" AS "jobTitle", j."position" AS "jobPosition", j."location" AS "jobLocation", j."salary" AS "jobSalary", d."name" AS "deptName"
           FROM "JobApplication" a JOIN "JobPosting" j ON j."id" = a."jobPostingId" LEFT JOIN "Department" d ON d."id" = j."departmentId"
           WHERE a."id" = $1 LIMIT 1`, candidateAppId) as any[];
        const cand = rows?.[0];
        if (cand) {
          data.candidateName = data.candidateName || cand.candidateName || '';
          data.jobTitle = data.jobTitle || cand.jobTitle || cand.jobPosition || '';
          data.department = data.department || cand.deptName || '';
          data.postingLocation = data.postingLocation || cand.jobLocation || '';
          data.ctc = data.ctc || cand.expectedSalary || cand.jobSalary || '';
          data.candidateEmail = data.candidateEmail || cand.candidateEmail || '';
        }
      } catch { /* enrichment is best-effort */ }
    }

    if (body.employeeId) {
      try {
        const rows = await db.$queryRawUnsafe(
          `SELECT e."firstName", e."lastName", e."employeeId" AS "empCode", e."dateOfJoining", e."email", d."name" AS "deptName", des."title" AS "desgTitle"
           FROM "Employee" e LEFT JOIN "Department" d ON d."id" = e."departmentId" LEFT JOIN "Designation" des ON des."id" = e."designationId"
           WHERE e."id" = $1 LIMIT 1`, String(body.employeeId)) as any[];
        const emp = rows?.[0];
        if (emp) {
          data.employeeName = `${emp.firstName || ''} ${emp.lastName || ''}`.trim();
          data.employeeCode = emp.empCode || '';
          data.designation = data.designation || emp.desgTitle || '';
          data.department = data.department || emp.deptName || '';
          data.joiningDate = data.joiningDate || (emp.dateOfJoining ? new Date(emp.dateOfJoining).toISOString().slice(0, 10) : '');
          data.employeeEmail = emp.email || '';
        }
      } catch { /* enrichment is best-effort */ }
    }
    const companyRows = companyId
      ? await db.$queryRawUnsafe(`SELECT "name" FROM "Company" WHERE "id" = $1 LIMIT 1`, companyId) as any[] : [];
    // print-facing company name: the letterhead spelling wins (it is what
    // appears on the letterhead itself), then the Company row, then a fallback
    data.companyName = data.companyName || lh?.companyName || companyRows?.[0]?.name || 'the Company';
    // R80 — signatory defaults from the letterhead so offer/appointment letters
    // sign as "For <company> / <name> / <title>" without retyping
    data.signatoryName = data.signatoryName || lh?.signatureName || '';
    data.signatoryTitle = data.signatoryTitle || lh?.signatureTitle || '';
    data.date = data.date || new Date().toISOString().slice(0, 10);

    // ── render + letterhead
    // R82 — offer letters may carry the payroll CTC-calculator structure
    // (data.ctcBreakdown): normalise {{ctc}} to the formatted annual figure,
    // inject the "Annexure — Compensation Structure" table (inline when the
    // template declares {{ctcBreakupTable}}, otherwise appended after the body).
    const { bodyHtml: ctcBodyHtml, annexHtml: ctcAnnexHtml } = applyCtcAnnexure(template.body, data);
    const rendered = renderTemplate(ctcBodyHtml, data);
    const renderedSubject = renderTemplate(template.subject || '', data).replace(/<[^>]+>/g, '').trim();
    const content = template.useLetterhead
      ? wrapWithLetterhead(rendered + ctcAnnexHtml, lh, String(data.companyName || ''))
      : wrapWithLetterhead(rendered + ctcAnnexHtml, null, String(data.companyName || ''));

    // ── persist
    const title = String(body.title || `${letterTypeMeta(type)?.label || 'Letter'}${data.employeeName || body.recipientName || data.candidateName ? ` — ${data.employeeName || body.recipientName || data.candidateName}` : ` — ${data.date}`}`);
    const id = `ltr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    if (body.persist !== false) {
      await db.$executeRawUnsafe(
        `INSERT INTO "Letter" ("id","companyId","templateId","type","title","content","employeeId","recipientName","recipientEmail","sourceModule","sourceId","dataSnapshot","status","generatedById") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,'generated',$13)`,
        id, companyId || null, template.id, type, title, content, body.employeeId ? String(body.employeeId) : null,
        body.recipientName ? String(body.recipientName) : (data.candidateName ? String(data.candidateName) : null), body.recipientEmail ? String(body.recipientEmail) : null,
        body.sourceModule ? String(body.sourceModule) : null, body.sourceId ? String(body.sourceId) : null,
        JSON.stringify(data), scope.userId || null,
      );
    }
    return NextResponse.json({
      letter: { id, type, title, subject: renderedSubject, content, mergeFieldsUsed: extractMergeFields(template.body) },
      persisted: body.persist !== false,
      resolvedCompanyId: companyId || null,
    }, { status: 201, headers });
  } catch (e) {
    console.error('POST /api/hr-letters/letters error:', e);
    return NextResponse.json({ error: 'Failed to generate letter' }, { status: 500, headers });
  }
}

/* ══════════════════════ LETTER (single) ══════════════════════ */

/**
 * GET /api/hr-letters/letters/{id} — full letter incl. rendered content.
 * R81b — the content is RE-RENDERED from the letter's dataSnapshot with the
 * CURRENT letterhead + template, so every stored letter instantly reflects
 * letterhead improvements (the stored snapshot stays as the fallback when
 * re-rendering is impossible). The letters list carries only metadata; the
 * View dialog always goes through this route, so what you view is always
 * the company's current letterhead format.
 */
async function letterGET(request: Request, id: string) {
  const db = await getDb(request);
  try {
    const scope = await resolveCompanyScope(request);
    if (!scope) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers });
    await ensureLetterSchema(db);
    const rows = await db.$queryRawUnsafe(`SELECT * FROM "Letter" WHERE "id" = $1 LIMIT 1`, id) as any[];
    if (!rows?.[0]) return NextResponse.json({ error: 'Letter not found' }, { status: 404, headers });
    const row = rows[0];
    let content = row.content;
    let reRendered = false;
    try {
      // R82 — shared re-render (current letterhead + template + CTC annexure)
      const re = await reRenderLetterHtml(db, scope, row);
      content = re.content;
      reRendered = re.reRendered;
    } catch {
      content = row.content; // snapshot fallback
    }
    return NextResponse.json({ letter: { ...row, content }, reRendered }, { headers });
  } catch (e) {
    console.error('GET /api/hr-letters/letters/[id] error:', e);
    return NextResponse.json({ error: 'Failed to fetch letter' }, { status: 500, headers });
  }
}

/** PATCH /api/hr-letters/letters/{id} — status / title updates (sent/archived). */
async function letterPATCH(request: Request, id: string) {
  const db = await getDb(request);
  try {
    const scope = await resolveCompanyScope(request);
    if (!scope) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers });
    await ensureLetterSchema(db);
    const body = await request.json();
    const sets: string[] = [];
    const vals: any[] = [];
    const push = (col: string, value: any, cast = '') => { vals.push(value); sets.push(`"${col}" = $${vals.length}${cast}`); };
    if (body.status !== undefined) push('status', String(body.status));
    if (body.title !== undefined) push('title', String(body.title));
    if (sets.length === 0) return NextResponse.json({ error: 'Nothing to update' }, { status: 400, headers });
    push('updatedAt', new Date());
    await db.$executeRawUnsafe(`UPDATE "Letter" SET ${sets.join(', ')} WHERE "id" = '${id.replace(/'/g, '')}'`, ...vals);
    const rows = await db.$queryRawUnsafe(`SELECT * FROM "Letter" WHERE "id" = $1 LIMIT 1`, id) as any[];
    return NextResponse.json({ letter: rows?.[0] || null }, { headers });
  } catch (e) {
    console.error('PATCH /api/hr-letters/letters/[id] error:', e);
    return NextResponse.json({ error: 'Failed to update letter' }, { status: 500, headers });
  }
}

/** DELETE /api/hr-letters/letters/{id} */
async function letterDELETE(request: Request, id: string) {
  const db = await getDb(request);
  try {
    const scope = await resolveCompanyScope(request);
    if (!scope) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers });
    if (scope.scope === 'self') return NextResponse.json({ error: 'Only administrators can delete letters' }, { status: 403, headers });
    await ensureLetterSchema(db);
    await db.$executeRawUnsafe(`DELETE FROM "Letter" WHERE "id" = $1`, id);
    return NextResponse.json({ success: true }, { headers });
  } catch (e) {
    console.error('DELETE /api/hr-letters/letters/[id] error:', e);
    return NextResponse.json({ error: 'Failed to delete letter' }, { status: 500, headers });
  }
}

/* ══════════════════════ LETTER SEND ══════════════════════ */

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

/**
 * POST /api/hr-letters/letters/{id}/send — email the letter to its recipient
 * ("Send" on a generated letter) and, for offer letters, drive the Direct
 * Offline Hire flow end to end.
 *
 * Body: { email?, note?, markSentOnly? }
 * For offer_letter + a valid address the route provisions an Offer row
 * (accessToken) linked to the letter plus candidate-portal login credentials,
 * and the SAME email carries the letter, the accept link and the portal login.
 */
async function letterSendPOST(request: Request, id: string) {
  const db = await getDb(request);
  try {
    const scope = await resolveCompanyScope(request);
    if (!scope) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers });
    await ensureLetterSchema(db);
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

/* ══════════════════════ TEMPLATES (collection) ══════════════════════ */

/** GET /api/hr-letters/templates — active templates for the company scope. */
async function templatesGET(request: Request) {
  const db = await getDb(request);
  try {
    const scope = await resolveCompanyScope(request);
    if (!scope) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers });
    await ensureLetterSchema(db);
    const rows = scope.companyId
      ? await db.$queryRawUnsafe(`SELECT * FROM "LetterTemplate" WHERE "companyId" = $1 OR "companyId" IS NULL ORDER BY "updatedAt" DESC`, scope.companyId)
      : await db.$queryRawUnsafe(`SELECT * FROM "LetterTemplate" ORDER BY "updatedAt" DESC`) as any[];
    return NextResponse.json({ templates: rows }, { headers });
  } catch (e) {
    console.error('GET /api/hr-letters/templates error:', e);
    return NextResponse.json({ error: 'Failed to fetch letter templates' }, { status: 500, headers });
  }
}

/** POST /api/hr-letters/templates — create a template (manual or saved AI draft). */
async function templatesPOST(request: Request) {
  const db = await getDb(request);
  try {
    const scope = await resolveCompanyScope(request);
    if (!scope) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers });
    if (scope.scope === 'self') return NextResponse.json({ error: 'Only administrators can manage letter templates' }, { status: 403, headers });
    await ensureLetterSchema(db);
    const body = await request.json();
    const name = String(body.name || '').trim();
    const type = String(body.type || 'custom').trim();
    const templateBody = String(body.body || '').trim();
    if (!name) return NextResponse.json({ error: 'Template name is required' }, { status: 400, headers });
    if (!letterTypeMeta(type)) return NextResponse.json({ error: `Unknown letter type: ${type}` }, { status: 400, headers });
    if (!templateBody) return NextResponse.json({ error: 'Template body is required' }, { status: 400, headers });
    // R80 — attach the template to the resolved company (switcher param →
    // body.companyId → the tenant's primary operating company) instead of the
    // raw scope, which is null for admins who never picked a company.
    const companyId = await resolveLetterCompanyId(db, scope, body.companyId);
    const mergeFields = Array.isArray(body.mergeFields) && body.mergeFields.length
      ? JSON.stringify(body.mergeFields)
      : JSON.stringify(extractMergeFields(templateBody).map((k) => ({ key: k, label: k.replace(/_/g, ' ') })));
    const id = `lt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    await db.$executeRawUnsafe(
      `INSERT INTO "LetterTemplate" ("id","companyId","name","type","subject","body","mergeFields","moduleMappings","aiGenerated","sourceType","useLetterhead","status","createdById") VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10,$11,'active',$12)`,
      id, companyId || null, name, type, String(body.subject || ''), templateBody, mergeFields,
      JSON.stringify(Array.isArray(body.moduleMappings) ? body.moduleMappings : []),
      body.aiGenerated === true, body.sourceType === 'ai' ? 'ai' : 'manual', body.useLetterhead !== false, scope.userId || null,
    );
    const rows = await db.$queryRawUnsafe(`SELECT * FROM "LetterTemplate" WHERE "id" = $1`, id) as any[];
    return NextResponse.json({ template: rows[0], signatoryFields: SIGNATORY_FIELDS }, { status: 201, headers });
  } catch (e) {
    console.error('POST /api/hr-letters/templates error:', e);
    return NextResponse.json({ error: 'Failed to create letter template' }, { status: 500, headers });
  }
}

/* ══════════════════════ TEMPLATE (single) ══════════════════════ */

/** GET /api/hr-letters/templates/{id} */
async function templateGET(request: Request, id: string) {
  const db = await getDb(request);
  try {
    const scope = await resolveCompanyScope(request);
    if (!scope) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers });
    await ensureLetterSchema(db);
    const rows = await db.$queryRawUnsafe(`SELECT * FROM "LetterTemplate" WHERE "id" = $1 LIMIT 1`, id) as any[];
    if (!rows?.[0]) return NextResponse.json({ error: 'Template not found' }, { status: 404, headers });
    return NextResponse.json({ template: rows[0] }, { headers });
  } catch (e) {
    console.error('GET /api/hr-letters/templates/[id] error:', e);
    return NextResponse.json({ error: 'Failed to fetch template' }, { status: 500, headers });
  }
}

/** PATCH /api/hr-letters/templates/{id} — update (incl. module mappings). */
async function templatePATCH(request: Request, id: string) {
  const db = await getDb(request);
  try {
    const scope = await resolveCompanyScope(request);
    if (!scope) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers });
    if (scope.scope === 'self') return NextResponse.json({ error: 'Only administrators can manage letter templates' }, { status: 403, headers });
    await ensureLetterSchema(db);
    const body = await request.json();
    const sets: string[] = [];
    const vals: any[] = [];
    const push = (col: string, value: any, cast = '') => { vals.push(value); sets.push(`"${col}" = $${vals.length}${cast}`); };
    if (body.name !== undefined) push('name', String(body.name));
    if (body.type !== undefined) push('type', String(body.type));
    if (body.subject !== undefined) push('subject', String(body.subject));
    if (body.body !== undefined) push('body', String(body.body));
    if (body.mergeFields !== undefined) push('mergeFields', JSON.stringify(body.mergeFields), '::jsonb');
    if (body.moduleMappings !== undefined) push('moduleMappings', JSON.stringify(body.moduleMappings), '::jsonb');
    if (body.useLetterhead !== undefined) push('useLetterhead', body.useLetterhead === true);
    if (body.status !== undefined) push('status', String(body.status));
    if (body.aiGenerated !== undefined) push('aiGenerated', body.aiGenerated === true);
    if (body.sourceType !== undefined) push('sourceType', String(body.sourceType));
    if (sets.length === 0) return NextResponse.json({ error: 'Nothing to update' }, { status: 400, headers });
    push('updatedAt', new Date());
    await db.$executeRawUnsafe(`UPDATE "LetterTemplate" SET ${sets.join(', ')} WHERE "id" = '${id.replace(/'/g, '')}'`, ...vals);
    const rows = await db.$queryRawUnsafe(`SELECT * FROM "LetterTemplate" WHERE "id" = $1 LIMIT 1`, id) as any[];
    return NextResponse.json({ template: rows?.[0] || null }, { headers });
  } catch (e) {
    console.error('PATCH /api/hr-letters/templates/[id] error:', e);
    return NextResponse.json({ error: 'Failed to update template' }, { status: 500, headers });
  }
}

/** DELETE /api/hr-letters/templates/{id} */
async function templateDELETE(request: Request, id: string) {
  const db = await getDb(request);
  try {
    const scope = await resolveCompanyScope(request);
    if (!scope) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers });
    if (scope.scope === 'self') return NextResponse.json({ error: 'Only administrators can manage letter templates' }, { status: 403, headers });
    await ensureLetterSchema(db);
    await db.$executeRawUnsafe(`DELETE FROM "LetterTemplate" WHERE "id" = $1`, id);
    return NextResponse.json({ success: true }, { headers });
  } catch (e) {
    console.error('DELETE /api/hr-letters/templates/[id] error:', e);
    return NextResponse.json({ error: 'Failed to delete template' }, { status: 500, headers });
  }
}

/* ══════════════════════ TEMPLATE AI GENERATE ══════════════════════ */

/**
 * POST /api/hr-letters/templates/generate — AI-draft (or re-draft) a letter
 * template for the given type. Falls back to the built-in standard template
 * when the AI service is not configured or fails, so the module always works.
 * Body: { type, prompt?, templateId? (regenerate existing), persist?, name? }
 */
async function templatesGeneratePOST(request: Request) {
  const db = await getDb(request);
  try {
    const scope = await resolveCompanyScope(request);
    if (!scope) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers });
    if (scope.scope === 'self') return NextResponse.json({ error: 'Only administrators can generate letter templates' }, { status: 403, headers });
    await ensureLetterSchema(db);
    const body = await request.json();
    const type = String(body.type || 'custom');
    if (!letterTypeMeta(type)) return NextResponse.json({ error: `Unknown letter type: ${type}` }, { status: 400, headers });

    let existingBody: string | null = null;
    if (body.templateId) {
      const rows = await db.$queryRawUnsafe(`SELECT "body" FROM "LetterTemplate" WHERE "id" = $1 LIMIT 1`, String(body.templateId)) as any[];
      existingBody = rows?.[0]?.body || null;
    }
    const companyName = await companyContext(db, scope.companyId);
    const result = await generateTemplateWithAI({
      type,
      companyName,
      userPrompt: body.prompt ? String(body.prompt).slice(0, 800) : null,
      existingBody,
    });

    let template = null;
    if (body.persist === true) {
      const id = `lt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const name = String(body.name || `${letterTypeMeta(type)?.label || type} (AI)`);
      await db.$executeRawUnsafe(
        `INSERT INTO "LetterTemplate" ("id","companyId","name","type","subject","body","mergeFields","moduleMappings","aiGenerated","sourceType","useLetterhead","status","createdById") VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,'ai',$10,'active',$11)`,
        id, scope.companyId || null, name, type, result.subject, result.body,
        JSON.stringify(result.mergeFields.map((k) => ({ key: k, label: k.replace(/_/g, ' ') }))),
        JSON.stringify(letterTypeMeta(type)?.module ? [{ module: letterTypeMeta(type)!.module }] : []),
        true, true, scope.userId || null,
      );
      const rows = await db.$queryRawUnsafe(`SELECT * FROM "LetterTemplate" WHERE "id" = $1`, id) as any[];
      template = rows[0];
    }
    return NextResponse.json({ ...result, template }, { headers });
  } catch (e) {
    console.error('POST /api/hr-letters/templates/generate error:', e);
    return NextResponse.json({ error: 'Failed to generate template' }, { status: 500, headers });
  }
}

/* ══════════════════════ LETTERHEAD ══════════════════════ */

/**
 * GET /api/hr-letters/letterhead — the company's letterhead config.
 * R80: resolves the company when the switcher never picked one.
 */
async function letterheadGET(request: Request) {
  const db = await getDb(request);
  try {
    const scope = await resolveCompanyScope(request);
    if (!scope) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers });
    await ensureLetterSchema(db);
    const companyId = await resolveLetterCompanyId(db, scope);
    if (!companyId) return NextResponse.json({ letterhead: null, companyName: null, resolvedCompanyId: null }, { headers });
    const rows = await db.$queryRawUnsafe(`SELECT * FROM "CompanyLetterhead" WHERE "companyId" = $1 ORDER BY "updatedAt" DESC LIMIT 1`, companyId) as any[];
    const company = await db.$queryRawUnsafe(`SELECT "name" FROM "Company" WHERE "id" = $1 LIMIT 1`, companyId) as any[];
    return NextResponse.json({ letterhead: rows?.[0] || null, companyName: company?.[0]?.name || null, resolvedCompanyId: companyId }, { headers });
  } catch (e) {
    console.error('GET /api/hr-letters/letterhead error:', e);
    return NextResponse.json({ error: 'Failed to fetch letterhead' }, { status: 500, headers });
  }
}

/** PUT /api/hr-letters/letterhead — upsert the company letterhead. */
async function letterheadPUT(request: Request) {
  const db = await getDb(request);
  try {
    const scope = await resolveCompanyScope(request);
    if (!scope) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers });
    if (scope.scope === 'self') return NextResponse.json({ error: 'Only administrators can configure the letterhead' }, { status: 403, headers });
    await ensureLetterSchema(db);
    const body = await request.json().catch(() => ({}));
    // R80 — resolve the company if the switcher didn't send one, so the
    // letterhead can be configured (and letters print on it) with no
    // explicit company selection.
    const companyId = await resolveLetterCompanyId(db, scope, body.companyId, body.employeeId);
    if (!companyId) return NextResponse.json({ error: 'Select a company first' }, { status: 400, headers });
    const clampDataUrl = (v: unknown, maxBytes: number) => {
      const s = typeof v === 'string' ? v.trim() : '';
      if (!s) return null;
      if (!/^data:image\/(png|jpe?g|webp|svg\+xml);base64,/.test(s)) return null;
      return s.length <= maxBytes ? s : null;
    };
    const clampColor = (v: unknown) => {
      const s = typeof v === 'string' ? v.trim() : '';
      return /^#[0-9a-fA-F]{6}$/.test(s) ? s : null;
    };
    const values = {
      companyName: body.companyName !== undefined ? String(body.companyName).slice(0, 200) : null,
      logoUrl: clampDataUrl(body.logoUrl, 1_500_000),
      headerImageUrl: clampDataUrl(body.headerImageUrl, 3_000_000),
      addressLines: body.addressLines !== undefined ? String(body.addressLines).slice(0, 600) : null,
      contactLines: body.contactLines !== undefined ? String(body.contactLines).slice(0, 300) : null,
      footerHtml: body.footerHtml !== undefined ? String(body.footerHtml).slice(0, 2000) : null,
      signatureName: body.signatureName !== undefined ? String(body.signatureName).slice(0, 120) : null,
      signatureTitle: body.signatureTitle !== undefined ? String(body.signatureTitle).slice(0, 120) : null,
      signatureImageUrl: clampDataUrl(body.signatureImageUrl, 1_500_000),
      accentColor: body.accentColor !== undefined ? clampColor(body.accentColor) : null,
    };
    const existing = await db.$queryRawUnsafe(`SELECT "id" FROM "CompanyLetterhead" WHERE "companyId" = $1 ORDER BY "updatedAt" DESC LIMIT 1`, companyId) as any[];
    if (existing?.[0]) {
      await db.$executeRawUnsafe(
        `UPDATE "CompanyLetterhead" SET "companyName" = COALESCE($1, "companyName"), "logoUrl" = COALESCE($2, "logoUrl"), "headerImageUrl" = COALESCE($3, "headerImageUrl"), "addressLines" = COALESCE($4, "addressLines"), "contactLines" = COALESCE($5, "contactLines"), "footerHtml" = COALESCE($6, "footerHtml"), "signatureName" = COALESCE($7, "signatureName"), "signatureTitle" = COALESCE($8, "signatureTitle"), "signatureImageUrl" = COALESCE($9, "signatureImageUrl"), "accentColor" = COALESCE($10, "accentColor"), "updatedAt" = NOW() WHERE "id" = $11`,
        values.companyName, values.logoUrl, values.headerImageUrl, values.addressLines, values.contactLines, values.footerHtml, values.signatureName, values.signatureTitle, values.signatureImageUrl, values.accentColor, existing[0].id,
      );
    } else {
      const id = `clh-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      await db.$executeRawUnsafe(
        `INSERT INTO "CompanyLetterhead" ("id","companyId","companyName","logoUrl","headerImageUrl","addressLines","contactLines","footerHtml","signatureName","signatureTitle","signatureImageUrl","accentColor") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        id, companyId, values.companyName, values.logoUrl, values.headerImageUrl, values.addressLines, values.contactLines, values.footerHtml, values.signatureName, values.signatureTitle, values.signatureImageUrl, values.accentColor,
      );
    }
    const rows = await db.$queryRawUnsafe(`SELECT * FROM "CompanyLetterhead" WHERE "companyId" = $1 ORDER BY "updatedAt" DESC LIMIT 1`, companyId) as any[];
    return NextResponse.json({ letterhead: rows[0], resolvedCompanyId: companyId }, { headers });
  } catch (e) {
    console.error('PUT /api/hr-letters/letterhead error:', e);
    return NextResponse.json({ error: 'Failed to save letterhead' }, { status: 500, headers });
  }
}

/* ══════════════════════ LETTERHEAD AI ANALYZE ══════════════════════ */

export interface ExtractedLetterhead {
  companyName?: string;
  addressLines?: string;
  contactLines?: string;
  signatureName?: string;
  signatureTitle?: string;
  accentColor?: string;
}

export interface TemplateDraft {
  name?: string;
  type?: string;
  subject?: string;
  body?: string;
}

/* ── deterministic regex extractor (AI fallback / cross-check) ─────────── */

const TITLE_WORD_RE = /\b(FOUNDER\s*&?\s*CEO|CEO|CHIEF EXECUTIVE OFFICER|MANAGING DIRECTOR|DIRECTOR|HR\s*MANAGER|HEAD\s*[- ]\s*HR|AUTHORIZED\s*SIGNATORY|AUTHORISED\s*SIGNATORY|PRESIDENT|GENERAL\s*MANAGER)\b/i;

/**
 * Text-order-agnostic extraction: letterhead text can appear at the START or
 * the END of the extracted stream (it depends on the PDF content-stream
 * z-order), so nothing may assume "header comes first". Lines near the
 * website/e-mail line carry the address; the signature pair sits after the
 * "For <COMPANY>" line near the document tail.
 */
function extractWithRegex(text: string): ExtractedLetterhead {
  const out: ExtractedLetterhead = {};
  const clean = String(text || '').replace(/\r/g, '');
  const lines = clean.split('\n').map((s) => s.trim()).filter(Boolean);
  if (!lines.length) return out;

  const email = clean.match(/[\w.+-]+@[\w-]+\.[\w.]{2,}/)?.[0];
  const website = clean.match(/(?:https?:\/\/)?www\.[\w-]+(?:\.[\w-]+)+/i)?.[0];
  const phone = clean.match(/\+?\d[\d\s\-/()]{8,}\d/)?.[0]?.trim();

  // ── contact line ──
  const parts: string[] = [];
  if (website) parts.push(website);
  if (email) parts.push(email);
  if (parts.length) out.contactLines = parts.join('  ·  ');

  // ── company name: standalone line carrying a company suffix; prefer the
  //    mixed-case printing over an ALL-CAPS body mention or a 'For …' line
  const isCompanyish = (l: string) =>
    /\b(pvt\.?|ltd\.?|limited|llp|llc|inc\.?)\b/i.test(l)
    && l.length < 70
    && !/^for\s/i.test(l)
    && !l.includes('@')
    && !(website && l.includes(website.replace(/^https?:\/\//, '')))
    && !/letter|certificate|certificate|concern|confirmation|effective|group company/i.test(l);
  const candidates = lines.filter(isCompanyish);
  const company = candidates.find((l) => l !== l.toUpperCase()) || candidates[0];
  if (company) out.companyName = company.replace(/\s{2,}/g, ' ');

  // ── address: address-looking lines close to the website / e-mail lines ──
  const anchor = lines.findIndex((l) => (email && l.includes(email)) || (website && l.includes(website.replace(/^https?:\/\//, ''))));
  const looksAddress = (l: string) =>
    /\d/.test(l) && /[,.]/.test(l)
    && !l.includes('@')
    && !(website && l.includes(website.replace(/^https?:\/\//, '')))
    && !/^date/i.test(l)
    && !/^for\s/i.test(l)
    && !TITLE_WORD_RE.test(l)
    && !/^\+?[\d\s\-/()]+$/.test(l);
  if (anchor !== -1) {
    const windowLines = lines.slice(Math.max(0, anchor - 4), anchor + 8);
    const addr = windowLines.filter(looksAddress).slice(0, 3)
      .map((l) => l.replace(/[,/]?\s*\d{1,2}\s+[A-Za-z]+\.?,?\s+\d{4}\s*$/, '').trim()) // strip trailing dates
      .filter(Boolean)
      .join('\n');
    if (addr) out.addressLines = addr;
  }
  if (out.addressLines && phone && !/\bph\b|phone|mobile/i.test(out.addressLines)) {
    out.addressLines = `${out.addressLines}\nPh: ${phone}`;
  }

  // ── signature: the "For <COMPANY>" line, then name, then title ──
  const forIdx = lines.findLastIndex((l) => /^for\s+[A-Za-z]/.test(l) && l.length < 80);
  if (forIdx !== -1) {
    const after = lines.slice(forIdx + 1, forIdx + 4);
    const nameLine = after.find((l) => /^[A-Z][A-Za-z .&'-]{5,60}$/.test(l) && !TITLE_WORD_RE.test(l) && !/\b(pvt|ltd|limited|llp)\b/i.test(l) && !l.includes('@') && /\s/.test(l.trim()));
    if (nameLine) out.signatureName = nameLine.trim();
    const titleLine = after.find((l) => TITLE_WORD_RE.test(l));
    if (titleLine) out.signatureTitle = (titleLine.match(TITLE_WORD_RE)![0]).toUpperCase();
  } else {
    // fallback: CAPS name directly above a title keyword near the tail
    const tail = lines.slice(-20);
    const tIdx = tail.findIndex((l) => TITLE_WORD_RE.test(l) && l.length < 60);
    if (tIdx > 0 && /^[A-Z][A-Z .&'-]{5,60}$/.test(tail[tIdx - 1])) {
      out.signatureName = tail[tIdx - 1].trim();
      out.signatureTitle = (tail[tIdx].match(TITLE_WORD_RE)![0]).toUpperCase();
    }
  }
  return out;
}

/* ── AI structuring of the sample text ─────────────────────────────────── */

const SYSTEM = `You are a letterhead parser for an HRMS letter engine. You receive the raw text of a company letter or letterhead (extracted from an uploaded sample) and MUST return ONLY valid JSON — no markdown fences, no commentary — with this exact shape:
{"companyName":"exact printed company name","addressLines":"registered office address as one block (keep any phone as 'Ph: ...' on its own line inside addressLines)","contactLines":"website  ·  e-mail on a single line separated by ' · '; omit missing pieces","signatureName":"full name of the signing authority in CAPS if visible","signatureTitle":"their title in CAPS if visible (e.g. FOUNDER & CEO, HR MANAGER)","notes":"one short sentence about anything unclear"}
Rules: copy the values EXACTLY as printed (spelling, punctuation); use "" for anything not present; never invent data.`;

function parseJsonLoose<T>(raw: string): T | null {
  const jsonText = String(raw || '').replace(/```json|```/g, '').trim();
  const start = jsonText.indexOf('{');
  const end = jsonText.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try { return JSON.parse(jsonText.slice(start, end + 1)) as T; } catch { return null; }
}

async function aiStructure(sampleText: string, hint?: string): Promise<{ extracted: ExtractedLetterhead; source: 'ai' } | null> {
  try {
    const zai = await getZAI();
    if (!zai) return null;
    const res = await zai.chat.completions.create({
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: [hint ? `Context from the uploader: ${hint}` : '', 'Sample letter text:', sampleText.slice(0, 6000)].filter(Boolean).join('\n') },
      ],
      stream: false,
      temperature: 0.1,
      max_tokens: 700,
      thinking: { type: 'disabled' },
    });
    const parsed = parseJsonLoose<ExtractedLetterhead>(res?.choices?.[0]?.message?.content || '');
    if (!parsed) return null;
    return { extracted: parsed, source: 'ai' };
  } catch {
    return null;
  }
}

async function aiTemplateDraft(sampleText: string, companyName: string): Promise<TemplateDraft | null> {
  const codes = LETTER_TYPES.map((t) => t.code).join(', ');
  try {
    const zai = await getZAI();
    if (!zai) return null;
    const res = await zai.chat.completions.create({
      messages: [
        { role: 'system', content: `You are an HR document drafter. From the supplied sample letter text, produce a reusable letter TEMPLATE. Return ONLY valid JSON: {"name":"short template name","type":"one of [${codes}]","subject":"subject line with {{mergeFields}}","body":"HTML body using only <p>, <strong>, <br/> tags; replace company-specific values with {{snake_case}} merge fields (e.g. {{candidateName}}, {{designation}}, {{ctc}}); keep the letter's structure, clauses and tone; do NOT include the signatory name/title block at the end — the company letterhead prints it automatically"}.` },
        { role: 'user', content: `Company: ${companyName || '(unknown)'}.\nSample letter text:\n${sampleText.slice(0, 6000)}` },
      ],
      stream: false,
      temperature: 0.3,
      max_tokens: 1600,
      thinking: { type: 'disabled' },
    });
    const draft = parseJsonLoose<TemplateDraft>(res?.choices?.[0]?.message?.content || '');
    if (draft && draft.body && LETTER_TYPES.some((t) => t.code === draft.type)) return draft;
    return null;
  } catch {
    return null;
  }
}

/* ── PDF text extraction ───────────────────────────────────────────────── */

async function pdfToText(pdfBase64: string): Promise<string> {
  const buf = Buffer.from(String(pdfBase64).replace(/^data:application\/pdf;base64,/, ''), 'base64');
  if (!buf.length) throw new Error('empty pdf');
  // R81d — unpdf: the serverless-friendly pdfjs bundle (ships its own worker,
  // no node_modules tracing pitfalls on Vercel).
  const { extractText, getDocumentProxy } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const { text } = await extractText(pdf, { mergePages: true });
  return String(text || '');
}

/**
 * POST /api/hr-letters/letterhead/analyze — R81 AI letterhead builder.
 * Upload a sample letter (PDF, base64) or paste its text; the AI structures
 * it into letterhead fields (company name, address, website/e-mail line,
 * signatory) and can also draft a reusable letter template from the sample.
 * Body: { pdfBase64?, text?, hint?, draftTemplate?, companyId? }
 */
async function letterheadAnalyzePOST(request: Request) {
  const db = await getDb(request);
  try {
    const scope = await resolveCompanyScope(request);
    if (!scope) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers });
    if (scope.scope === 'self') return NextResponse.json({ error: 'Only administrators can configure the letterhead' }, { status: 403, headers });
    await ensureLetterSchema(db);
    const body = await request.json().catch(() => ({}));

    let sampleText = String(body.text || '').trim();
    let pdfNote = '';
    if (!sampleText && body.pdfBase64) {
      try {
        sampleText = (await pdfToText(String(body.pdfBase64))).trim();
      } catch (e) {
        pdfNote = `PDF text extraction failed (${(e as Error)?.message || 'error'}) — paste the letter text instead.`;
      }
    }
    if (!sampleText) {
      return NextResponse.json({ error: pdfNote || 'Nothing to analyse — upload a PDF or paste the sample letter text.' }, { status: 400, headers });
    }
    if (sampleText.length < 30) {
      return NextResponse.json({ error: 'The sample text is too short to structure — upload the full sample letter.' }, { status: 400, headers });
    }

    // 1) AI structuring (text-only chat), 2) deterministic regex fallback.
    // Merge: the AI answer is authoritative — a key it returned EMPTY stays
    // empty (e.g. it correctly ignores "HR MANAGER" appearing as a job
    // designation inside an offer letter); regex only fills keys the AI
    // omitted entirely, and is used alone when the AI call failed.
    const ai = await aiStructure(sampleText, typeof body.hint === 'string' ? body.hint : undefined);
    const regex = extractWithRegex(sampleText);
    const extracted: ExtractedLetterhead = {};
    if (ai) {
      for (const key of ['companyName', 'addressLines', 'contactLines', 'signatureName', 'signatureTitle', 'accentColor'] as const) {
        const aiVal = (ai.extracted as Record<string, unknown>)[key];
        const val = String(aiVal ?? '').trim();
        if (val) (extracted as Record<string, string>)[key] = val;
        else if (!(key in ai.extracted) && regex[key]) (extracted as Record<string, string>)[key] = regex[key]!;
      }
    } else {
      Object.assign(extracted, regex);
    }
    if (!Object.keys(extracted).length) {
      return NextResponse.json({ error: 'Could not structure the sample — fill the letterhead manually.' }, { status: 422, headers });
    }
    delete (extracted as Record<string, unknown>).notes;

    // Optional: draft a reusable letter template from the same sample.
    let templateDraft: TemplateDraft | null = null;
    if (body.draftTemplate !== false && sampleText.length > 300) {
      templateDraft = await aiTemplateDraft(sampleText, extracted.companyName || '');
    }

    return NextResponse.json({
      extracted,
      source: ai ? 'ai' : 'regex',
      templateDraft,
      charactersAnalysed: sampleText.length,
      note: pdfNote || undefined,
    }, { headers });
  } catch (e) {
    console.error('POST /api/hr-letters/letterhead/analyze error:', e);
    return NextResponse.json({ error: 'Letterhead analysis failed' }, { status: 500, headers });
  }
}

/* ══════════════════════ DISPATCHER ══════════════════════ */

async function dispatch(request: Request, method: string, path: string[]): Promise<Response> {
  const [head, second, third] = path;

  if (head === 'letters') {
    if (!second) {
      if (method === 'GET') return lettersGET(request);
      if (method === 'POST') return lettersPOST(request);
    } else if (third === 'send') {
      if (method === 'POST') return letterSendPOST(request, second);
    } else if (!third) {
      if (method === 'GET') return letterGET(request, second);
      if (method === 'PATCH') return letterPATCH(request, second);
      if (method === 'DELETE') return letterDELETE(request, second);
    }
  }

  if (head === 'templates') {
    if (!second) {
      if (method === 'GET') return templatesGET(request);
      if (method === 'POST') return templatesPOST(request);
    } else if (second === 'generate') {
      if (method === 'POST') return templatesGeneratePOST(request);
    } else if (!third) {
      if (method === 'GET') return templateGET(request, second);
      if (method === 'PATCH') return templatePATCH(request, second);
      if (method === 'DELETE') return templateDELETE(request, second);
    }
  }

  if (head === 'letterhead') {
    if (second === 'analyze') {
      if (method === 'POST') return letterheadAnalyzePOST(request);
    } else if (!second) {
      if (method === 'GET') return letterheadGET(request);
      if (method === 'PUT') return letterheadPUT(request);
    }
  }

  return NextResponse.json({ error: `Not found: ${method} /api/hr-letters/${path.join('/')}` }, { status: 404, headers });
}

type Ctx = { params: Promise<{ path: string[] }> };

export async function GET(request: Request, ctx: Ctx) { const { path } = await ctx.params; return dispatch(request, 'GET', path || []); }
export async function POST(request: Request, ctx: Ctx) { const { path } = await ctx.params; return dispatch(request, 'POST', path || []); }
export async function PATCH(request: Request, ctx: Ctx) { const { path } = await ctx.params; return dispatch(request, 'PATCH', path || []); }
export async function PUT(request: Request, ctx: Ctx) { const { path } = await ctx.params; return dispatch(request, 'PUT', path || []); }
export async function DELETE(request: Request, ctx: Ctx) { const { path } = await ctx.params; return dispatch(request, 'DELETE', path || []); }
