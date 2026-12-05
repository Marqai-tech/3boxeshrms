/**
 * HR Letters — SERVER-ONLY library (R74).
 *
 * Pure catalog/rendering live in src/lib/hr-letters-catalog.ts (client-safe);
 * everything here touches the AI service or the tenant DB and must never be
 * imported from a client component.
 *
 * INTEGRATION MAP (template type → source module):
 *   offer_letter              → recruitment (candidate in an offer stage)
 *   appointment_letter        → onboarding (new-hire onboarding record)
 *   termination_letter        → employees (Termination record)
 *   full_and_final_settlement → exit/F&F (FNFCalculation record)
 *
 * TENANT-DB NOTE: models use plain String FKs (no Prisma relations) so they
 * can be added to legacy tenant DBs via inline CREATE TABLE without touching
 * the Company model's back-relation list (same approach as LeaveRule).
 */
import { getZAI } from '@/lib/zai';
// R82 — NOTE: `export *` below only RE-EXPORTS the catalog bindings; names used
// inside this module's own functions must be imported explicitly (re-exported
// bindings are not in local scope — Turbopack ReferenceError otherwise).
import {
  letterTypeMeta, extractMergeFields, DEFAULT_TEMPLATES,
  renderTemplate, wrapWithLetterhead, formatIndianNumber, buildCtcAnnexureHtml,
} from '@/lib/hr-letters-catalog';

export * from '@/lib/hr-letters-catalog';

/* ── Tenant-DB schema (inline DDL, same pattern as Termination) ──────── */

export async function ensureLetterSchema(db: any): Promise<void> {
  const statements = [
    `CREATE TABLE IF NOT EXISTS "LetterTemplate" ("id" TEXT NOT NULL, "companyId" TEXT, "name" TEXT NOT NULL, "type" TEXT NOT NULL DEFAULT 'custom', "subject" TEXT NOT NULL DEFAULT '', "body" TEXT NOT NULL, "mergeFields" JSONB NOT NULL DEFAULT '[]', "moduleMappings" JSONB NOT NULL DEFAULT '[]', "aiGenerated" BOOLEAN NOT NULL DEFAULT false, "sourceType" TEXT NOT NULL DEFAULT 'manual', "useLetterhead" BOOLEAN NOT NULL DEFAULT true, "status" TEXT NOT NULL DEFAULT 'active', "createdById" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT NOW(), "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT NOW(), CONSTRAINT "LetterTemplate_pkey" PRIMARY KEY ("id"))`,
    `CREATE TABLE IF NOT EXISTS "Letter" ("id" TEXT NOT NULL, "companyId" TEXT, "templateId" TEXT, "type" TEXT NOT NULL DEFAULT 'custom', "title" TEXT NOT NULL, "content" TEXT NOT NULL, "employeeId" TEXT, "recipientName" TEXT, "recipientEmail" TEXT, "sourceModule" TEXT, "sourceId" TEXT, "dataSnapshot" JSONB NOT NULL DEFAULT '{}', "status" TEXT NOT NULL DEFAULT 'generated', "generatedById" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT NOW(), "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT NOW(), CONSTRAINT "Letter_pkey" PRIMARY KEY ("id"))`,
    `CREATE TABLE IF NOT EXISTS "CompanyLetterhead" ("id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "companyName" TEXT, "logoUrl" TEXT, "headerImageUrl" TEXT, "addressLines" TEXT, "footerHtml" TEXT, "signatureName" TEXT, "signatureTitle" TEXT, "isActive" BOOLEAN NOT NULL DEFAULT true, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT NOW(), "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT NOW(), CONSTRAINT "CompanyLetterhead_pkey" PRIMARY KEY ("id"))`,
    `CREATE INDEX IF NOT EXISTS "LetterTemplate_companyId_idx" ON "LetterTemplate"("companyId")`,
    `CREATE INDEX IF NOT EXISTS "LetterTemplate_type_idx" ON "LetterTemplate"("type")`,
    `CREATE INDEX IF NOT EXISTS "Letter_companyId_idx" ON "Letter"("companyId")`,
    `CREATE INDEX IF NOT EXISTS "CompanyLetterhead_companyId_idx" ON "CompanyLetterhead"("companyId")`,
    // R80 — letterhead extensions: contact line (website/e-mail) shown in the
    // header under the company name, a round-seal signature image, and the
    // brand accent colour (null keeps the classic navy look).
    `ALTER TABLE "CompanyLetterhead" ADD COLUMN IF NOT EXISTS "contactLines" TEXT`,
    `ALTER TABLE "CompanyLetterhead" ADD COLUMN IF NOT EXISTS "signatureImageUrl" TEXT`,
    `ALTER TABLE "CompanyLetterhead" ADD COLUMN IF NOT EXISTS "accentColor" TEXT`,
    // 2026-12 offer-management hotfix — databases provisioned via `prisma db
    // push` (build-time schema-sync) create these tables WITHOUT a NOW()
    // default on createdAt/updatedAt (Prisma manages @updatedAt client-side
    // only), while this module's raw-SQL INSERTs omit both columns. On those
    // databases EVERY template create / letter generate failed with
    // "null value in column \"updatedAt\" violates not-null constraint".
    // Re-assert the defaults idempotently so writes always succeed.
    `ALTER TABLE "LetterTemplate" ALTER COLUMN "createdAt" SET DEFAULT NOW()`,
    `ALTER TABLE "LetterTemplate" ALTER COLUMN "updatedAt" SET DEFAULT NOW()`,
    `ALTER TABLE "Letter" ALTER COLUMN "createdAt" SET DEFAULT NOW()`,
    `ALTER TABLE "Letter" ALTER COLUMN "updatedAt" SET DEFAULT NOW()`,
    `ALTER TABLE "CompanyLetterhead" ALTER COLUMN "createdAt" SET DEFAULT NOW()`,
    `ALTER TABLE "CompanyLetterhead" ALTER COLUMN "updatedAt" SET DEFAULT NOW()`,
  ];
  for (const s of statements) {
    try { await db.$executeRawUnsafe(s); } catch { /* already exists */ }
  }
}

/* ── R80 — deterministic company resolution ──────────────────────────── */

/**
 * Resolve which company a letter/letterhead/template operation belongs to.
 *
 * WHY: resolveCompanyScope returns companyId = null for admin-tier roles
 * (super_admin / tenant_admin / hr_admin) unless the CompanySwitcher sent
 * ?companyId=. The letters APIs are called from module pages that never pass
 * the switcher param, so letters were generated with data.companyName
 * 'the Company' and WITHOUT the company letterhead — the exact
 * "offer letter has no Marq AI letterhead" bug.
 *
 * Resolution chain (first hit wins):
 *   1. scope.companyId                          (CompanySwitcher query param)
 *   2. explicit body.companyId                  (client may send it)
 *   3. body.employeeId → Employee.companyId     (same mechanism as payslips)
 *   4. the signed-in user's own Employee.companyId
 *   5. the tenant's primary operating company   (most active employees,
 *      oldest first — a stable, data-driven fallback)
 */
export async function resolveLetterCompanyId(
  db: any,
  scope: { companyId?: string | null; userId?: string | null },
  explicitCompanyId?: unknown,
  employeeId?: unknown,
): Promise<string | null> {
  if (scope.companyId) return scope.companyId;
  if (typeof explicitCompanyId === 'string' && explicitCompanyId.trim()) return explicitCompanyId.trim();
  if (typeof employeeId === 'string' && employeeId.trim()) {
    try {
      const rows = await db.$queryRawUnsafe(`SELECT "companyId" FROM "Employee" WHERE "id" = $1 LIMIT 1`, employeeId.trim()) as any[];
      if (rows?.[0]?.companyId) return String(rows[0].companyId);
    } catch { /* best-effort */ }
  }
  if (scope.userId) {
    try {
      const rows = await db.$queryRawUnsafe(
        `SELECT "companyId" FROM "Employee" WHERE "userId" = $1 AND "companyId" IS NOT NULL AND "status" = 'active' LIMIT 1`,
        scope.userId) as any[];
      if (rows?.[0]?.companyId) return String(rows[0].companyId);
    } catch { /* best-effort */ }
  }
  try {
    const rows = await db.$queryRawUnsafe(
      `SELECT c."id" FROM "Company" c
       LEFT JOIN "Employee" e ON e."companyId" = c."id" AND e."status" = 'active'
       WHERE c."status" = 'active'
       GROUP BY c."id"
       ORDER BY COUNT(e."id") DESC, c."createdAt" ASC
       LIMIT 1`) as any[];
    if (rows?.[0]?.id) return String(rows[0].id);
  } catch { /* best-effort */ }
  return null;
}

/* ── AI template generation (with deterministic fallback) ───────────── */

export interface GeneratedTemplate {
  subject: string;
  body: string;
  mergeFields: string[];
  aiGenerated: boolean;
  note?: string;
}

const AI_SYSTEM_PROMPT = `You are an expert HR document drafter for an HRMS letter engine.
Return ONLY valid JSON (no markdown fences, no commentary) with this shape:
{"subject": "...", "body": "...", "mergeFields": ["key1", "key2"]}
Rules:
- "body" is professional HTML using only <p>, <strong>, <br/> tags; start with a salutation paragraph and end with a sign-off paragraph containing {{signatoryName}} and {{signatoryTitle}}.
- Interpolate company-specific values with {{mergeField}} placeholders (snake_case keys). Placeholders must be used consistently in "mergeFields".
- Never invent dates, names or amounts as literal text — everything variable must be a placeholder.
- Tone: formal, warm, concise; 150-300 words.`;

export async function generateTemplateWithAI(opts: {
  type: string;
  companyName?: string | null;
  userPrompt?: string | null;
  existingBody?: string | null;
}): Promise<GeneratedTemplate> {
  const meta = letterTypeMeta(opts.type);
  const fallback = DEFAULT_TEMPLATES[opts.type] || DEFAULT_TEMPLATES.custom;
  const base: GeneratedTemplate = {
    subject: fallback.subject,
    body: fallback.body,
    mergeFields: extractMergeFields(fallback.body),
    aiGenerated: false,
  };
  try {
    const zai = await getZAI();
    if (!zai) return { ...base, note: 'AI service not configured — seeded standard template returned.' };
    const userMsg = [
      `Letter type: ${meta ? `${meta.label} (${meta.code})` : opts.type}. ${meta?.description || ''}`,
      opts.companyName ? `Company: ${opts.companyName}.` : '',
      opts.existingBody ? `Improve/rewrite this existing template, keeping the same merge-field keys where sensible:\n${opts.existingBody.slice(0, 4000)}` : '',
      opts.userPrompt ? `Special instructions from the user: ${opts.userPrompt}` : '',
      `Available standard fields for this type: ${(meta?.fields || []).map((f) => `{{${f.key}}}`).join(', ')}; plus {{companyName}}, {{date}}, {{signatoryName}}, {{signatoryTitle}}.`,
    ].filter(Boolean).join('\n');
    const res = await zai.chat.completions.create({
      messages: [
        { role: 'system', content: AI_SYSTEM_PROMPT },
        { role: 'user', content: userMsg },
      ],
      stream: false,
      temperature: 0.4,
      max_tokens: 1200,
    });
    const raw = res?.choices?.[0]?.message?.content || '';
    const jsonText = raw.replace(/```json|```/g, '').trim();
    const start = jsonText.indexOf('{');
    const end = jsonText.lastIndexOf('}');
    if (start === -1 || end <= start) throw new Error('AI returned no JSON object');
    const parsed = JSON.parse(jsonText.slice(start, end + 1)) as { subject?: string; body?: string; mergeFields?: string[] };
    const body = String(parsed.body || '').trim();
    if (!body) throw new Error('AI returned empty body');
    return {
      subject: String(parsed.subject || fallback.subject).trim(),
      body,
      mergeFields: Array.isArray(parsed.mergeFields) && parsed.mergeFields.length
        ? parsed.mergeFields.map(String)
        : extractMergeFields(body),
      aiGenerated: true,
    };
  } catch (e) {
    return {
      ...base,
      note: `AI generation failed (${(e as Error)?.message || 'unknown'}) — seeded standard template returned. You can edit it manually.`,
    };
  }
}

/** Fetch the tenant's company context (name) for AI prompts / fallbacks. */
export async function companyContext(db: any, companyId: string | null | undefined): Promise<string> {
  if (!companyId) return '';
  try {
    const rows = await db.$queryRawUnsafe(`SELECT "name" FROM "Company" WHERE "id" = $1 LIMIT 1`, companyId) as Array<{ name: string }>;
    return rows?.[0]?.name || '';
  } catch {
    return '';
  }
}

/* ── R82 — CTC annexure injection (payroll CTC-calculator output) ─────
 * Offer letters can carry data.ctcBreakdown (the /api/payroll/ctc-calculator
 * result). applyCtcAnnexure() (1) normalises {{ctc}} to the Indian-formatted
 * annual figure when the calculator produced one, (2) renders the styled
 * annexure, and (3) either replaces a {{ctcBreakupTable}} token in the
 * template body inline or returns the annexure to be appended after the body.
 * Used by both the generate route and the view-time re-render so the printed
 * letter always shows the exact structure the calculator produced.        */
export function applyCtcAnnexure(
  templateBody: string,
  data: Record<string, unknown>,
): { bodyHtml: string; annexHtml: string; tokenInline: boolean } {
  const breakdown = data.ctcBreakdown && typeof data.ctcBreakdown === 'object' ? data.ctcBreakdown : null;
  if (breakdown) {
    const annual = Number((breakdown as Record<string, unknown>).ctcAnnual || 0);
    if (annual > 0) {
      const currency = String((breakdown as Record<string, unknown>).currency || 'INR');
      const formatted = currency === 'INR'
        ? formatIndianNumber(annual)
        : new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(Math.round(annual));
      const existing = String(data.ctc || '').trim();
      if (!existing || /^\d+(\.\d+)?$/.test(existing)) data.ctc = formatted;
    }
  }
  const annex = breakdown ? buildCtcAnnexureHtml(breakdown) : '';
  const tokenInline = String(templateBody || '').includes('{{ctcBreakupTable}}');
  const bodyHtml = tokenInline ? String(templateBody).replace('{{ctcBreakupTable}}', annex) : String(templateBody || '');
  return { bodyHtml, annexHtml: tokenInline ? '' : annex, tokenInline };
}

/* ── R82 — shared view/send-time re-render ─────────────────────────────
 * Re-renders a stored Letter row from its dataSnapshot with the CURRENT
 * letterhead + template (+ CTC annexure when the snapshot carries one).
 * Used by GET /api/hr-letters/letters/[id] (View) and the send route so
 * what the candidate receives is always the company's current format.     */
export async function reRenderLetterHtml(
  db: any,
  scope: { companyId?: string | null },
  row: Record<string, any>,
): Promise<{ content: string; reRendered: boolean }> {
  const data = (typeof row.dataSnapshot === 'object' && row.dataSnapshot && !Array.isArray(row.dataSnapshot))
    ? { ...row.dataSnapshot } : {};
  let companyId: string | null = row.companyId || null;
  if (!companyId) {
    try { companyId = await resolveLetterCompanyId(db, scope, undefined, row.employeeId); } catch { companyId = null; }
  }
  let lh: any = null;
  if (companyId) {
    const lhRows = await db.$queryRawUnsafe(
      `SELECT * FROM "CompanyLetterhead" WHERE "companyId" = $1 AND "isActive" = true ORDER BY "updatedAt" DESC LIMIT 1`, companyId,
    ) as any[];
    lh = lhRows?.[0] || null;
  }
  let tpl: { body?: string; useLetterhead?: boolean } | null = null;
  if (row.templateId) {
    const t = await db.$queryRawUnsafe(`SELECT * FROM "LetterTemplate" WHERE "id" = $1 LIMIT 1`, row.templateId) as any[];
    tpl = t?.[0] || null;
  }
  if (!tpl && row.type) {
    const t = companyId
      ? await db.$queryRawUnsafe(`SELECT * FROM "LetterTemplate" WHERE "type" = $1 AND "status" = 'active' AND ("companyId" = $2 OR "companyId" IS NULL) ORDER BY ("companyId" = $2) DESC, "updatedAt" DESC LIMIT 1`, row.type, companyId) as any[]
      : await db.$queryRawUnsafe(`SELECT * FROM "LetterTemplate" WHERE "type" = $1 AND "status" = 'active' ORDER BY "updatedAt" DESC LIMIT 1`, row.type) as any[];
    tpl = t?.[0] || null;
  }
  const builtin = DEFAULT_TEMPLATES[row.type] || DEFAULT_TEMPLATES.custom;
  const tplBody = tpl?.body || builtin.body;
  const useLh = tpl?.useLetterhead !== false;
  const printCompany = String(lh?.companyName || data.companyName || '');
  const merged: Record<string, unknown> = {
    ...data,
    companyName: data.companyName || printCompany || 'the Company',
    signatoryName: data.signatoryName || lh?.signatureName || '',
    signatoryTitle: data.signatoryTitle || lh?.signatureTitle || '',
  };
  const { bodyHtml: ctcBodyHtml, annexHtml: ctcAnnexHtml } = applyCtcAnnexure(tplBody, merged);
  const rendered = renderTemplate(ctcBodyHtml, merged);
  const content = useLh
    ? wrapWithLetterhead(rendered + ctcAnnexHtml, lh, merged.companyName as string)
    : rendered + ctcAnnexHtml;
  return { content, reRendered: Boolean(lh || data.companyName) };
}
