/**
 * /api/onboarding/settings — Onboarding module settings (BRD 4.16).
 *
 * GET  → read Setting rows (category='onboarding') with defaults applied.
 * PUT  → HR roles only. Upserts each provided key (find by category+key with
 *        tenantId match or companyId IS NULL → update value, else insert),
 *        writes an AuditLog 'ONBOARDING_SETTINGS_UPDATED' diff summary and
 *        returns the saved settings.
 *
 * Persistence mirrors the preboarding-settings pattern: Setting rows live in
 * the existing "Setting" table, values stored serialized with dataType
 * ('boolean' | 'number' | 'string' | 'json').
 */
import { NextRequest, NextResponse } from 'next/server';
import { getDb, getPlatformDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

export async function OPTIONS() {
  return NextResponse.json({}, { headers: corsHeaders() });
}

const CATEGORY = 'onboarding';

const HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin', 'hrhead'];

/** key → dataType mapping (drives serialization + type coercion on read). */
const SETTING_KEYS: Record<string, 'boolean' | 'number' | 'string' | 'json'> = {
  autoAssignBuddy: 'boolean',
  itProvisioning: 'boolean',
  welcomeEmail: 'boolean',
  defaultDeadlineDays: 'number',
  escalationOwner: 'string',
  documentReminders: 'boolean',
  bgvMode: 'string',
  accessTierPolicy: 'string',
  retentionMonths: 'number',
  requireEvidenceForCompletion: 'boolean',
  // ─── BRD §10.2 onboarding settings rework (2025-12) ───
  autoGenerateFromTemplates: 'boolean',
  waiverRequiresAdmin: 'boolean',
  autoAllocateLaptop: 'boolean',
  defaultAssetCategory: 'string',
  emailPattern: 'string',
  autoAssignBasicTrainings: 'boolean',
  buddyDurationDays: 'number',
  followUpDays: 'json',
  taskReminders: 'boolean',
  escalationReminders: 'boolean',
};

// Defaults when no Setting row exists for a key.
const DEFAULTS: Record<string, unknown> = {
  autoAssignBuddy: true,
  itProvisioning: true,
  welcomeEmail: true,
  defaultDeadlineDays: 7,
  escalationOwner: 'hr_admin',
  documentReminders: true,
  bgvMode: 'parallel', // parallel | strict — mirrors preboarding bgvTiming semantics
  accessTierPolicy: 'bgv_and_joining_gate',
  retentionMonths: 36,
  requireEvidenceForCompletion: false,
  autoGenerateFromTemplates: true,
  waiverRequiresAdmin: true,
  autoAllocateLaptop: false,
  defaultAssetCategory: 'laptop',
  emailPattern: '',
  autoAssignBasicTrainings: true,
  buddyDurationDays: 30,
  followUpDays: [1, 7, 15, 30, 60, 90],
  taskReminders: true,
  escalationReminders: true,
};

function coerce(dataType: string, raw: string): unknown {
  try {
    if (dataType === 'boolean') return raw === 'true';
    if (dataType === 'number') { const n = Number(raw); return Number.isFinite(n) ? n : raw; }
    if (dataType === 'json') { try { return JSON.parse(raw); } catch { return raw; } }
    return raw;
  } catch { return raw; }
}

/** Read all onboarding settings for the tenant, defaults applied. */
async function readSettings(db: any, tenantId: string | null) {
  const rows = (await db.$queryRawUnsafe(
    `SELECT "key", "value", "dataType" FROM "Setting"
       WHERE "category" = $1 AND "companyId" IS NULL
         AND ($2::text IS NULL OR "tenantId" = $2)`,
    CATEGORY, tenantId,
  ).catch(() => [])) as any[];

  const stored: Record<string, unknown> = {};
  for (const row of rows) {
    const key = String(row.key || '');
    if (!SETTING_KEYS[key]) continue; // unknown keys ignored (forward-compat)
    stored[key] = coerce(String(row.dataType || 'string'), String(row.value ?? ''));
  }

  const settings: Record<string, unknown> = {};
  for (const [key, dataType] of Object.entries(SETTING_KEYS)) {
    const value = stored[key] !== undefined ? stored[key] : DEFAULTS[key];
    // Sanitize enum-ish strings against known good values.
    if (key === 'bgvMode') settings[key] = value === 'strict' ? 'strict' : 'parallel';
    else if (key === 'escalationOwner') settings[key] = String(value || 'hr_admin');
    else if (key === 'accessTierPolicy') settings[key] = String(value || 'bgv_and_joining_gate');
    else if (dataType === 'number') settings[key] = Math.max(0, Math.round(Number(value) || 0));
    else if (dataType === 'boolean') settings[key] = value === true || value === 'true';
    else settings[key] = value;
  }
  return settings;
}

/**
 * Resolve tenantId the same way preboarding-settings does:
 * x-tenant-slug header → JWT tenantId → platform User row fallback.
 */
async function resolveTenantId(request: NextRequest, decoded: any): Promise<string | null> {
  const platformDb = getPlatformDb();
  const tenantSlug = request.headers.get('x-tenant-slug');
  if (tenantSlug) {
    const tenant = await platformDb.tenant.findUnique({ where: { slug: tenantSlug } }).catch(() => null);
    if (tenant?.id) return tenant.id;
  }
  if (decoded?.tenantId) return String(decoded.tenantId);
  const user = await platformDb.user.findUnique({ where: { id: decoded?.userId as string } }).catch(() => null);
  if (user?.tenantId) return user.tenantId;
  return null;
}

export async function GET(request: NextRequest) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token).catch(() => null);
    if (!decoded) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });

    const tenantId = await resolveTenantId(request, decoded);
    if (!tenantId) {
      // No tenant context — return pure defaults rather than leaking other tenants' rows.
      return NextResponse.json({ settings: { ...DEFAULTS } }, { headers: corsHeaders() });
    }
    const settings = await readSettings(db, tenantId);
    return NextResponse.json({ settings }, { headers: corsHeaders() });
  } catch (error) {
    console.error('[onboarding/settings] GET failed:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}

export async function PUT(request: NextRequest) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token).catch(() => null);
    if (!decoded) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });
    if (!HR_ROLES.includes(String((decoded as any).role || ''))) {
      return NextResponse.json({ error: 'Forbidden — HR/Admin access only' }, { status: 403, headers: corsHeaders() });
    }

    const tenantId = await resolveTenantId(request, decoded);
    if (!tenantId) return NextResponse.json({ error: 'Tenant not found' }, { status: 404, headers: corsHeaders() });

    const body = await request.json().catch(() => ({}));
    const who = String((decoded as any).name || (decoded as any).email || 'HR');

    // Snapshot the previous values for the audit diff.
    const before = await readSettings(db, tenantId);

    let saved = 0;
    for (const [key, dataType] of Object.entries(SETTING_KEYS)) {
      if (body[key] === undefined) continue;
      const raw = body[key];

      // Validate/normalize per key before persisting.
      let value: unknown;
      if (dataType === 'boolean') value = raw === true || raw === 'true';
      else if (dataType === 'number') {
        const n = Number(raw);
        if (!Number.isFinite(n) || n < 0) {
          return NextResponse.json({ error: `'${key}' must be a non-negative number` }, { status: 400, headers: corsHeaders() });
        }
        value = Math.round(n);
      } else if (dataType === 'json') {
        // followUpDays etc. — persist as JSON text.
        value = Array.isArray(raw) ? raw : (typeof raw === 'string' ? (() => { try { return JSON.parse(raw); } catch { return DEFAULTS[key]; } })() : raw);
      } else {
        value = String(raw || '').trim();
        if (key === 'bgvMode' && !['parallel', 'strict'].includes(value as string)) {
          return NextResponse.json({ error: `'bgvMode' must be 'parallel' or 'strict'` }, { status: 400, headers: corsHeaders() });
        }
        if (key === 'escalationOwner' && !(value as string)) value = 'hr_admin';
        if (key === 'accessTierPolicy' && !(value as string)) value = 'bgv_and_joining_gate';
      }

      const serialized = dataType === 'json' ? JSON.stringify(value) : String(value);
      try {
        // Find-then-update/create (Prisma 7 chokes on NULL inside compound
        // unique wheres — same workaround as preboarding-settings).
        const existing = (await db.$queryRawUnsafe(
          `SELECT "id" FROM "Setting"
             WHERE "category" = $1 AND "key" = $2
               AND ("tenantId" = $3 OR ("companyId" IS NULL AND "tenantId" IS NULL))
             ORDER BY ("tenantId" = $3) DESC NULLS LAST
             LIMIT 1`,
          CATEGORY, key, tenantId,
        ).catch(() => [])) as any[];

        if (existing.length > 0) {
          await db.$executeRawUnsafe(
            `UPDATE "Setting" SET "value" = $2, "dataType" = $3, "updatedAt" = NOW() WHERE "id" = $1`,
            existing[0].id, serialized, dataType,
          );
        } else {
          await db.$executeRawUnsafe(
            `INSERT INTO "Setting" ("id","tenantId","companyId","category","key","value","dataType","createdAt","updatedAt")
             VALUES ($1, $2, NULL, $3, $4, $5, $6, NOW(), NOW())`,
            `set-onb-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            tenantId, CATEGORY, key, serialized, dataType,
          );
        }
        saved += 1;
      } catch (e) {
        console.error(`[onboarding/settings] upsert failed for key '${key}':`, e instanceof Error ? e.message : e);
        return NextResponse.json({ error: `Failed to save setting '${key}'` }, { status: 500, headers: corsHeaders() });
      }
    }

    const settings = await readSettings(db, tenantId);

    // Audit with a compact old → new diff (only changed keys).
    try {
      const diffs = Object.keys(SETTING_KEYS)
        .filter((k) => body[k] !== undefined && String(before[k]) !== String(settings[k]))
        .map((k) => `${k}: ${JSON.stringify(before[k])} → ${JSON.stringify(settings[k])}`);
      await db.auditLog.create({
        data: {
          userId: (decoded as any).userId as string,
          action: 'ONBOARDING_SETTINGS_UPDATED',
          module: 'onboarding',
          details: `${who} updated ${saved} onboarding setting(s)${diffs.length ? ` — ${diffs.join('; ')}` : ' (no value changes)'}`,
        },
      }).catch(() => null);
    } catch { /* audit is best-effort */ }

    return NextResponse.json({ settings, saved }, { headers: corsHeaders() });
  } catch (error) {
    console.error('[onboarding/settings] PUT failed:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}
