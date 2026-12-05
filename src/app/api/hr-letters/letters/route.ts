import { NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { resolveCompanyScope } from '@/lib/companyScope';
import { ensureLetterSchema, renderTemplate, wrapWithLetterhead, letterTypeMeta, DEFAULT_TEMPLATES, extractMergeFields, resolveLetterCompanyId, applyCtcAnnexure } from '@/lib/hr-letters';

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization' };
export async function OPTIONS() { return NextResponse.json({}, { headers }); }

/** GET /api/hr-letters/letters — generated letters (optionally filtered). */
export async function GET(request: Request) {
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
export async function POST(request: Request) {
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
