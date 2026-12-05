import { NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { resolveCompanyScope } from '@/lib/companyScope';
import { ensureLetterSchema, reRenderLetterHtml } from '@/lib/hr-letters';

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization' };
export async function OPTIONS() { return NextResponse.json({}, { headers }); }

/**
 * GET /api/hr-letters/letters/[id] — full letter incl. rendered content.
 * R81b — the content is RE-RENDERED from the letter's dataSnapshot with the
 * CURRENT letterhead + template, so every stored letter instantly reflects
 * letterhead improvements (the stored snapshot stays as the fallback when
 * re-rendering is impossible). The letters list carries only metadata; the
 * View dialog always goes through this route, so what you view is always
 * the company's current letterhead format.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = await getDb(request);
  try {
    const scope = await resolveCompanyScope(request);
    if (!scope) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers });
    await ensureLetterSchema(db);
    const { id } = await params;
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

/** PATCH /api/hr-letters/letters/[id] — status / title updates (sent/archived). */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = await getDb(request);
  try {
    const scope = await resolveCompanyScope(request);
    if (!scope) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers });
    await ensureLetterSchema(db);
    const { id } = await params;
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

/** DELETE /api/hr-letters/letters/[id] */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = await getDb(request);
  try {
    const scope = await resolveCompanyScope(request);
    if (!scope) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers });
    if (scope.scope === 'self') return NextResponse.json({ error: 'Only administrators can delete letters' }, { status: 403, headers });
    await ensureLetterSchema(db);
    const { id } = await params;
    await db.$executeRawUnsafe(`DELETE FROM "Letter" WHERE "id" = $1`, id);
    return NextResponse.json({ success: true }, { headers });
  } catch (e) {
    console.error('DELETE /api/hr-letters/letters/[id] error:', e);
    return NextResponse.json({ error: 'Failed to delete letter' }, { status: 500, headers });
  }
}
