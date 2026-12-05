import { NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { resolveCompanyScope } from '@/lib/companyScope';
import { ensureLetterSchema, generateTemplateWithAI, letterTypeMeta, companyContext } from '@/lib/hr-letters';

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization' };
export async function OPTIONS() { return NextResponse.json({}, { headers }); }

/**
 * POST /api/hr-letters/templates/generate — AI-draft (or re-draft) a letter
 * template for the given type. Falls back to the built-in standard template
 * when the AI service is not configured or fails, so the module always works.
 * Body: { type, prompt?, templateId? (regenerate existing), persist?, name? }
 * If persist=true, saves the result as a new LetterTemplate row.
 */
export async function POST(request: Request) {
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
