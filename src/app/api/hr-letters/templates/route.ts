import { NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { resolveCompanyScope } from '@/lib/companyScope';
import { ensureLetterSchema, letterTypeMeta, extractMergeFields, SIGNATORY_FIELDS, resolveLetterCompanyId } from '@/lib/hr-letters';

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization' };
export async function OPTIONS() { return NextResponse.json({}, { headers }); }

/** GET /api/hr-letters/templates — active templates for the company scope. */
export async function GET(request: Request) {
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
export async function POST(request: Request) {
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
