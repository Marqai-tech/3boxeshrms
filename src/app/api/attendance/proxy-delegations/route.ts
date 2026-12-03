import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

export async function OPTIONS() {
  return NextResponse.json({}, { headers: corsHeaders() });
}

/**
 * Attendance Proxy Delegations — the attendance module's own Proxy
 * Management store (wizard step 2, screens 5 + 6 of the reference:
 * "Date-based, auditable temporary hand-over of approvals").
 *
 * Mirrors the leave module's LeaveProxyDelegation semantics but stores
 * attendance-specific scope ('all' | 'regularization' | 'wfh' |
 * 'hourly_permission' | 'gate_pass') and reads/writes through raw SQL so
 * no Prisma migration is needed (same pattern as the leave route).
 */

const ADMIN_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin'];

/** Compute the delegation status from dates + enabled flag (screen 5). */
function computeStatus(start: string, end: string, isEnabled: boolean): string {
  if (!isEnabled) return 'disabled';
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const s = new Date(start + (start.length === 10 ? 'T00:00:00' : ''));
  const e = new Date(end + (end.length === 10 ? 'T00:00:00' : ''));
  if (!isNaN(e.getTime()) && e < today) return 'expired';
  if (!isNaN(s.getTime()) && s > today) return 'scheduled';
  return 'active';
}

/** Resolve an Employee id into a display name via raw SQL. */
async function personName(db: any, id: string): Promise<string> {
  try {
    const rows = await db.$queryRawUnsafe(
      `SELECT e."firstName", e."lastName" FROM "Employee" e WHERE e.id = $1 LIMIT 1`,
      id,
    ) as any[];
    if (rows?.[0]) {
      const name = `${rows[0].firstName || ''} ${rows[0].lastName || ''}`.trim();
      if (name) return name;
    }
    const users = await db.$queryRawUnsafe(
      `SELECT u.name, u.email FROM "User" u WHERE u.id = $1 LIMIT 1`,
      id,
    ) as any[];
    if (users?.[0]) return users[0].name || users[0].email || 'Unknown';
  } catch {}
  return 'Unknown';
}

async function ensureTable(db: any) {
  try {
    await db.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "AttendanceProxyDelegation" (
        "id" TEXT NOT NULL,
        "tenantId" TEXT NOT NULL,
        "approverId" TEXT NOT NULL,
        "proxyId" TEXT NOT NULL,
        "startDate" DATE NOT NULL,
        "endDate" DATE NOT NULL,
        "scope" TEXT NOT NULL DEFAULT 'all',
        "reason" TEXT,
        "isEnabled" BOOLEAN NOT NULL DEFAULT true,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT NOW(),
        CONSTRAINT "AttendanceProxyDelegation_pkey" PRIMARY KEY ("id")
      )
    `);
    await db.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS "AttendanceProxyDelegation_tenantId_idx" ON "AttendanceProxyDelegation"("tenantId")`,
    );
  } catch (e) {
    console.warn('[attendance-proxy] ensureTable failed (non-fatal):', e);
  }
}

const isoDate = (d: unknown): string =>
  d instanceof Date ? d.toISOString().slice(0, 10) : String(d ?? '').slice(0, 10);

/** GET — list delegations for the tenant (screen 5 table). */
export async function GET(request: NextRequest) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid token' }, { status: 401, headers: corsHeaders() });

    const tenantId = (decoded as any).tenantId;
    if (!tenantId) return NextResponse.json({ error: 'No tenant context' }, { status: 400, headers: corsHeaders() });

    await ensureTable(db);
    const rows = await db.$queryRawUnsafe(
      `SELECT * FROM "AttendanceProxyDelegation" WHERE "tenantId" = $1 ORDER BY "createdAt" DESC`,
      tenantId,
    ) as any[];

    const enriched = await Promise.all((rows || []).map(async (r: any) => ({
      id: r.id,
      approverId: r.approverId,
      approverName: await personName(db, r.approverId),
      proxyId: r.proxyId,
      proxyName: await personName(db, r.proxyId),
      startDate: isoDate(r.startDate),
      endDate: isoDate(r.endDate),
      scope: r.scope || 'all',
      reason: r.reason || '',
      isEnabled: r.isEnabled !== false,
      status: computeStatus(isoDate(r.startDate), isoDate(r.endDate), r.isEnabled !== false),
      createdAt: r.createdAt,
    })));

    return NextResponse.json({ data: enriched }, { headers: corsHeaders() });
  } catch (error) {
    console.error('[attendance-proxy GET] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}

/** POST — create a delegation (Add Proxy modal, screen 6). */
export async function POST(request: NextRequest) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid token' }, { status: 401, headers: corsHeaders() });

    const role = decoded.role as string;
    if (!ADMIN_ROLES.includes(role)) {
      return NextResponse.json({ error: 'Only admins can manage attendance proxies' }, { status: 403, headers: corsHeaders() });
    }
    const tenantId = (decoded as any).tenantId;
    if (!tenantId) return NextResponse.json({ error: 'No tenant context' }, { status: 400, headers: corsHeaders() });

    await ensureTable(db);
    const body = await request.json();
    const { approverId, proxyId, startDate, endDate, scope = 'all', reason = '' } = body;
    if (!approverId || !proxyId || !startDate || !endDate) {
      return NextResponse.json({ error: 'approverId, proxyId, startDate, endDate are required' }, { status: 400, headers: corsHeaders() });
    }
    if (approverId === proxyId) {
      return NextResponse.json({ error: 'Approver and proxy cannot be the same person' }, { status: 400, headers: corsHeaders() });
    }
    if (new Date(endDate) < new Date(startDate)) {
      return NextResponse.json({ error: 'End date cannot be earlier than start date' }, { status: 400, headers: corsHeaders() });
    }

    const id = `apx-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    await db.$executeRawUnsafe(
      `INSERT INTO "AttendanceProxyDelegation"
       ("id", "tenantId", "approverId", "proxyId", "startDate", "endDate", "scope", "reason", "isEnabled", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true, NOW(), NOW())`,
      id, tenantId, approverId, proxyId, startDate, endDate, scope, reason || null,
    );
    return NextResponse.json({ success: true, id, message: 'Attendance proxy delegation created' }, { status: 201, headers: corsHeaders() });
  } catch (error) {
    console.error('[attendance-proxy POST] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}

/** DELETE — remove a delegation (screen 5 dustbin action). */
export async function DELETE(request: NextRequest) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid token' }, { status: 401, headers: corsHeaders() });
    if (!ADMIN_ROLES.includes(decoded.role as string)) {
      return NextResponse.json({ error: 'Only admins can delete attendance proxies' }, { status: 403, headers: corsHeaders() });
    }
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    if (!id) return NextResponse.json({ error: 'ID is required' }, { status: 400, headers: corsHeaders() });

    await ensureTable(db);
    await db.$executeRawUnsafe(`DELETE FROM "AttendanceProxyDelegation" WHERE "id" = $1`, id);
    return NextResponse.json({ success: true, message: 'Attendance proxy delegation deleted' }, { headers: corsHeaders() });
  } catch (error) {
    console.error('[attendance-proxy DELETE] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}
