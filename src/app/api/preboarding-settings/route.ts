import { NextRequest, NextResponse } from 'next/server';
import { getDb, getPlatformDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';
import { withSchemaSync } from '@/lib/schema-sync';

async function safeQuery<T>(fn: () => Promise<T>): Promise<T | null> {
  try { return await fn(); } catch { return null; }
}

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

const CATEGORY = 'preboarding';

// Default settings when none exist in DB
const DEFAULTS = {
  communicationItems: [
    { label: 'Offer Letter Email', description: 'Automatically send offer letter and welcome email to new hires', enabled: true },
    { label: 'Document Collection Portal', description: 'Provide a secure portal for pre-joiners to upload required documents', enabled: true },
    { label: 'Welcome Kit', description: 'Send a digital welcome kit with company info and first-day instructions', enabled: false },
  ],
  documentChecklist: [
    { label: 'ID Proof', requirement: 'Required' },
    { label: 'Address Proof', requirement: 'Required' },
    { label: 'Education Certificates', requirement: 'Optional' },
  ],
  autoAssignBuddy: true,
  sendWelcomeEmail: true,
  autoCreateAccounts: false,
  bgvOnAccept: true,
  bgvTiming: 'parallel',
  joiningDateRequired: true,
  ctcRequired: true,
  fullAccessRequiresBgv: true,
};

/** Helper: read all preboarding settings for a tenant */
async function readSettings(db: any, tenantId: string) {
  const rows = (await safeQuery(() => db.setting.findMany({
    where: { tenantId, category: CATEGORY, companyId: null },
    select: { key: true, value: true, dataType: true },
  }))) ?? [];

  const map: Record<string, any> = {};
  for (const row of rows) {
    try {
      map[row.key] = row.dataType === 'json' || row.dataType === 'array' ? JSON.parse(row.value) : row.value;
      if (row.dataType === 'boolean') map[row.key] = row.value === 'true';
      if (row.dataType === 'number') map[row.key] = Number(row.value);
    } catch {
      map[row.key] = row.value;
    }
  }

  return {
    communicationItems: map.communicationItems || DEFAULTS.communicationItems,
    documentChecklist: map.documentChecklist || DEFAULTS.documentChecklist,
    autoAssignBuddy: map.autoAssignBuddy ?? DEFAULTS.autoAssignBuddy,
    sendWelcomeEmail: map.sendWelcomeEmail ?? DEFAULTS.sendWelcomeEmail,
    autoCreateAccounts: map.autoCreateAccounts ?? DEFAULTS.autoCreateAccounts,
    bgvOnAccept: map.bgvOnAccept ?? DEFAULTS.bgvOnAccept,
    bgvTiming: map.bgvTiming === 'strict' ? 'strict' : 'parallel',
    joiningDateRequired: map.joiningDateRequired !== false,
    ctcRequired: map.ctcRequired !== false,
    fullAccessRequiresBgv: map.fullAccessRequiresBgv !== false,
  };
}

/** GET /api/preboarding-settings */
export async function GET(request: NextRequest) {
  const db = await getDb(request);
  const platformDb = getPlatformDb();
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });

    await withSchemaSync(() => Promise.resolve());

    // Resolve tenant — x-tenant-slug header first, then the JWT's tenantId
    // (tenant users live in the tenant DB, so the platform user lookup is a
    // fallback only, never a hard requirement).
    let tenantId: string | null = null;
    const tenantSlug = request.headers.get('x-tenant-slug');
    if (tenantSlug) {
      const tenant = await platformDb.tenant.findUnique({ where: { slug: tenantSlug } });
      if (tenant) tenantId = tenant.id;
    }
    if (!tenantId && (decoded as any).tenantId) tenantId = String((decoded as any).tenantId);
    if (!tenantId) {
      const user = await platformDb.user.findUnique({ where: { id: decoded.userId as string } }).catch(() => null);
      if (user?.tenantId) tenantId = user.tenantId;
    }
    if (!tenantId) return NextResponse.json({ settings: DEFAULTS }, { headers: corsHeaders() });

    const settings = await readSettings(db, tenantId);
    return NextResponse.json({ settings }, { headers: corsHeaders() });
  } catch (error) {
    console.error('GET preboarding-settings error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}

/** PUT /api/preboarding-settings */
export async function PUT(request: NextRequest) {
  const db = await getDb(request);
  const platformDb = getPlatformDb();
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });

    await withSchemaSync(() => Promise.resolve());

    // HR/admin roles may administer preboarding settings — an Employee row is
    // NOT required (tenant admins / super admins often have none).
    const HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin', 'hrhead'];
    if (!HR_ROLES.includes(String((decoded as any).role || ''))) {
      return NextResponse.json({ error: 'Forbidden — HR/Admin access only' }, { status: 403, headers: corsHeaders() });
    }

    // Resolve tenant — header first, then the JWT's tenantId, then the
    // platform user row as a last resort.
    let tenantId: string | null = null;
    const tenantSlug = request.headers.get('x-tenant-slug');
    if (tenantSlug) {
      const tenant = await platformDb.tenant.findUnique({ where: { slug: tenantSlug } });
      if (tenant) tenantId = tenant.id;
    }
    if (!tenantId && (decoded as any).tenantId) tenantId = String((decoded as any).tenantId);
    if (!tenantId) {
      const user = await platformDb.user.findUnique({ where: { id: decoded.userId as string } }).catch(() => null);
      if (user?.tenantId) tenantId = user.tenantId;
    }
    if (!tenantId) return NextResponse.json({ error: 'Tenant not found' }, { status: 404, headers: corsHeaders() });

    const body = await request.json();
    const {
      communicationItems,
      documentChecklist,
      autoAssignBuddy,
      sendWelcomeEmail,
      autoCreateAccounts,
      bgvOnAccept,
      bgvTiming,
      joiningDateRequired,
      ctcRequired,
      fullAccessRequiresBgv,
    } = body as {
      communicationItems?: any[];
      documentChecklist?: any[];
      autoAssignBuddy?: boolean;
      sendWelcomeEmail?: boolean;
      autoCreateAccounts?: boolean;
      bgvOnAccept?: boolean;
      bgvTiming?: string;
      joiningDateRequired?: boolean;
      ctcRequired?: boolean;
      fullAccessRequiresBgv?: boolean;
    };

    // Upsert each setting key.
    // NOTE: Prisma 7 does not accept a NULL component inside a compound-unique
    // `where` (tenantId_companyId_category_key with companyId: null) — the old
    // upsert form therefore failed on every tenant DB. Find-then-update/create
    // is equivalent and works.
    let fail = false;
    const upsertSetting = async (key: string, value: any, dataType: string): Promise<boolean> => {
      const serialized = dataType === 'json' || dataType === 'array' ? JSON.stringify(value) : String(value);
      try {
        const existing = await db.setting.findFirst({ where: { tenantId, companyId: null, category: CATEGORY, key } });
        if (existing) {
          await db.setting.update({ where: { id: existing.id }, data: { value: serialized, dataType } });
        } else {
          await db.setting.create({ data: { tenantId, companyId: null, category: CATEGORY, key, value: serialized, dataType } });
        }
        return true;
      } catch (e) {
        console.error(`[preboarding-settings] upsert failed for key '${key}':`, e instanceof Error ? e.message : e);
        return false;
      }
    };

    if (communicationItems !== undefined && !(await upsertSetting('communicationItems', communicationItems, 'json'))) fail = true;
    if (documentChecklist !== undefined && !(await upsertSetting('documentChecklist', documentChecklist, 'json'))) fail = true;
    if (autoAssignBuddy !== undefined && !(await upsertSetting('autoAssignBuddy', autoAssignBuddy, 'boolean'))) fail = true;
    if (sendWelcomeEmail !== undefined && !(await upsertSetting('sendWelcomeEmail', sendWelcomeEmail, 'boolean'))) fail = true;
    if (autoCreateAccounts !== undefined && !(await upsertSetting('autoCreateAccounts', autoCreateAccounts, 'boolean'))) fail = true;
    if (bgvOnAccept !== undefined && !(await upsertSetting('bgvOnAccept', bgvOnAccept, 'boolean'))) fail = true;
    if (bgvTiming !== undefined && !(await upsertSetting('bgvTiming', bgvTiming === 'strict' ? 'strict' : 'parallel', 'string'))) fail = true;
    if (joiningDateRequired !== undefined && !(await upsertSetting('joiningDateRequired', joiningDateRequired, 'boolean'))) fail = true;
    if (ctcRequired !== undefined && !(await upsertSetting('ctcRequired', ctcRequired, 'boolean'))) fail = true;
    if (fullAccessRequiresBgv !== undefined && !(await upsertSetting('fullAccessRequiresBgv', fullAccessRequiresBgv, 'boolean'))) fail = true;

    if (fail) {
      return NextResponse.json({ error: 'Failed to upsert one or more settings' }, { status: 500, headers: corsHeaders() });
    }

    // Audit log
    await safeQuery(() => db.auditLog.create({
      data: {
        userId: decoded.userId as string,
        action: 'UPDATE_PREBOARDING_SETTINGS',
        module: 'preboarding',
        details: 'Updated preboarding settings',
      },
    }));

    const settings = await readSettings(db, tenantId);
    return NextResponse.json({ settings }, { headers: corsHeaders() });
  } catch (error) {
    console.error('PUT preboarding-settings error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}
