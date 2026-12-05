import { NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { resolveCompanyScope } from '@/lib/companyScope';
import { ensureLetterSchema, resolveLetterCompanyId } from '@/lib/hr-letters';

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization' };
export async function OPTIONS() { return NextResponse.json({}, { headers }); }

/**
 * GET /api/hr-letters/letterhead — the company's letterhead config.
 * R80: resolves the company when the switcher never picked one (same chain
 * as letter generation), so the tenant admin sees their letterhead without
 * selecting a company first.
 */
export async function GET(request: Request) {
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
export async function PUT(request: Request) {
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
