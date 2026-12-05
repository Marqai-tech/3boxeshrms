import { NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { resolveCompanyScope } from '@/lib/companyScope';
import { ensureLetterSchema } from '@/lib/hr-letters';

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization' };
export async function OPTIONS() { return NextResponse.json({}, { headers }); }

/** GET /api/hr-letters/templates/[id] */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = await getDb(request);
  try {
    const scope = await resolveCompanyScope(request);
    if (!scope) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers });
    await ensureLetterSchema(db);
    const { id } = await params;
    const rows = await db.$queryRawUnsafe(`SELECT * FROM "LetterTemplate" WHERE "id" = $1 LIMIT 1`, id) as any[];
    if (!rows?.[0]) return NextResponse.json({ error: 'Template not found' }, { status: 404, headers });
    return NextResponse.json({ template: rows[0] }, { headers });
  } catch (e) {
    console.error('GET /api/hr-letters/templates/[id] error:', e);
    return NextResponse.json({ error: 'Failed to fetch template' }, { status: 500, headers });
  }
}

/** PATCH /api/hr-letters/templates/[id] — update (incl. module mappings). */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = await getDb(request);
  try {
    const scope = await resolveCompanyScope(request);
    if (!scope) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers });
    if (scope.scope === 'self') return NextResponse.json({ error: 'Only administrators can manage letter templates' }, { status: 403, headers });
    await ensureLetterSchema(db);
    const { id } = await params;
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

/** DELETE /api/hr-letters/templates/[id] */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = await getDb(request);
  try {
    const scope = await resolveCompanyScope(request);
    if (!scope) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers });
    if (scope.scope === 'self') return NextResponse.json({ error: 'Only administrators can manage letter templates' }, { status: 403, headers });
    await ensureLetterSchema(db);
    const { id } = await params;
    await db.$executeRawUnsafe(`DELETE FROM "LetterTemplate" WHERE "id" = $1`, id);
    return NextResponse.json({ success: true }, { headers });
  } catch (e) {
    console.error('DELETE /api/hr-letters/templates/[id] error:', e);
    return NextResponse.json({ error: 'Failed to delete template' }, { status: 500, headers });
  }
}
