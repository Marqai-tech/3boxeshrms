/**
 * Attendance Policy Versions API — the store behind the Attendance Policy Rules
 * wizard (8-step: Policy Information → Applicability → Grace/Late → Working
 * Hours → Overtime → Weekend → Auto-Present → Review).
 *
 * GET  — list policy versions for the company scope (newest first)
 * POST — save a NEW immutable version (validation via the tested wizard model;
 *        policy code auto-assigned when blank; version bumped when taken —
 *        earlier versions are never overwritten)
 */
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { getCompanyFilter, getAuthInfo } from '@/lib/companyScope';
import {
  validateAll,
  draftFromSaved,
  nextVersion,
  nextPolicyCode,
} from '@/lib/attendance-policy-wizard/model';

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

export async function OPTIONS() {
  return NextResponse.json({}, { headers: corsHeaders() });
}

const ADMIN_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin'];

function safeJson(raw: unknown): Record<string, unknown> {
  if (typeof raw === 'string') {
    try { return JSON.parse(raw) as Record<string, unknown>; } catch { return {}; }
  }
  return raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
}

const isoDate = (d: Date | null | undefined): string | null =>
  d ? new Date(d).toISOString().slice(0, 10) : null;

function presentRow(row: Record<string, unknown>) {
  return {
    id: row.id,
    companyId: row.companyId,
    policyCode: row.policyCode,
    version: row.version,
    name: row.name,
    policyStatus: row.policyStatus,
    versionStatus: row.versionStatus,
    effectiveFrom: isoDate(row.effectiveFrom as Date | null),
    effectiveTo: isoDate(row.effectiveTo as Date | null),
    description: row.description ?? '',
    documentName: row.documentName ?? null,
    documentSize: row.documentSize ?? null,
    scope: safeJson(row.scopeJson),
    graceLate: safeJson(row.graceLateJson),
    workingHours: safeJson(row.workingHoursJson),
    overtime: safeJson(row.overtimeJson),
    weekend: safeJson(row.weekendJson),
    autoPresent: safeJson(row.autoPresentJson),
    priority: row.priority ?? 0,
    status: row.status,
    createdBy: row.createdBy ?? null,
    createdAt: row.createdAt,
  };
}

// GET: list policy versions (company-scoped, newest first)
export async function GET(req: NextRequest) {
  const db = await getDb(req);
  try {
    const companyFilter = await getCompanyFilter(req);
    if (companyFilter === null) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });
    }
    const rows = await db.attendancePolicyVersion.findMany({
      where: { status: 'active', ...companyFilter },
      orderBy: [{ createdAt: 'desc' }],
      take: 50,
    });
    return NextResponse.json({ data: rows.map((r) => presentRow(r as unknown as Record<string, unknown>)) }, { headers: corsHeaders() });
  } catch (error) {
    console.error('Attendance policy versions GET error:', error);
    return NextResponse.json({ data: [] }, { headers: corsHeaders() });
  }
}

// POST: save a new immutable policy version
export async function POST(req: NextRequest) {
  const db = await getDb(req);
  try {
    const auth = await getAuthInfo(req);
    if (!auth || !ADMIN_ROLES.includes(auth.role)) {
      return NextResponse.json({ error: 'Admin only' }, { status: 403, headers: corsHeaders() });
    }

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400, headers: corsHeaders() });
    }

    // Server-side validation through the same tested wizard model
    const draft = draftFromSaved(body);
    const result = validateAll(draft);
    if (!result.ok) {
      return NextResponse.json(
        { error: 'Validation failed', details: result.errors },
        { status: 400, headers: corsHeaders() }
      );
    }

    // Resolve company scope. Change 2 removed the company field from the
    // wizard UI, so resolution order is: explicit payload → switcher filter
    // → the acting user's tenant's first company (single-company tenants and
    // the local demo preview both land there).
    let companyId = typeof body.companyId === 'string' && body.companyId.trim() ? body.companyId.trim() : '';
    if (!companyId) {
      const companyFilter = await getCompanyFilter(req);
      if (companyFilter && 'companyId' in companyFilter && companyFilter.companyId) {
        companyId = String(companyFilter.companyId);
      }
    }
    if (!companyId && auth.tenantId) {
      const company = await db.company.findFirst({
        where: { companyGroup: { tenantId: auth.tenantId } },
        orderBy: { createdAt: 'asc' },
        select: { id: true },
      });
      companyId = company?.id ?? '';
    }
    if (!companyId) {
      return NextResponse.json({ error: 'companyId is required' }, { status: 400, headers: corsHeaders() });
    }

    const existing = await db.attendancePolicyVersion.findMany({
      where: { companyId, status: 'active' },
      select: { policyCode: true, version: true, createdAt: true },
      orderBy: [{ createdAt: 'desc' }],
      take: 500,
    });

    // Policy code: keep the provided one, or auto-assign the next free APR-### code
    let policyCode = typeof body.policyCode === 'string' ? body.policyCode.trim() : '';
    if (!policyCode) {
      policyCode = nextPolicyCode(existing.map((r) => r.policyCode));
    }

    // Immutable versioning: use the client's version if free, otherwise bump to
    // the next free number for this policy code — never overwrite an existing row.
    const versionsForCode = existing.filter((r) => r.policyCode === policyCode).map((r) => r.version);
    let version = typeof body.version === 'string' ? body.version.trim() : '';
    if (!version || versionsForCode.includes(version)) {
      const latest = versionsForCode[0] ?? null;
      version = nextVersion(latest);
    }

    const toDate = (v: unknown): Date | null => {
      if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
      return new Date(v + 'T00:00:00.000Z');
    };

    const created = await db.attendancePolicyVersion.create({
      data: {
        companyId,
        policyCode,
        version,
        name: String(body.name ?? '').trim(),
        policyStatus: String(body.policyStatus ?? 'Active'),
        // change 1: versionStatus field removed from the wizard — the column
        // keeps its 'Active' default for schema compatibility.
        versionStatus: 'Active',
        effectiveFrom: toDate(body.effectiveFrom),
        effectiveTo: toDate(body.effectiveTo),
        description: typeof body.description === 'string' ? body.description : null,
        documentName: typeof body.documentName === 'string' ? body.documentName : null,
        documentSize: typeof body.documentSize === 'number' ? body.documentSize : null,
        scopeJson: JSON.stringify(body.scope ?? {}),
        // change 3: the early login/out section is stored inside graceLateJson
        // (no DB migration needed; draftFromSaved lifts it back out).
        graceLateJson: JSON.stringify({ ...(body.graceLate as object | undefined ?? {}), early: body.early ?? {} }),
        workingHoursJson: JSON.stringify(body.workingHours ?? {}),
        overtimeJson: JSON.stringify(body.overtime ?? {}),
        weekendJson: JSON.stringify(body.weekend ?? {}),
        autoPresentJson: JSON.stringify(body.autoPresent ?? {}),
        priority: typeof body.priority === 'number' ? body.priority : 0,
        status: 'active',
        createdBy: auth.userId ?? auth.email ?? null,
      },
    });

    return NextResponse.json(
      { message: `Saved ${policyCode} ${version} — a new immutable version`, data: presentRow(created as unknown as Record<string, unknown>) },
      { status: 201, headers: corsHeaders() }
    );
  } catch (error) {
    console.error('Attendance policy versions POST error:', error);
    return NextResponse.json({ error: 'Failed to save policy version' }, { status: 500, headers: corsHeaders() });
  }
}

// DELETE: remove a policy version row (list screen dustbin action)
export async function DELETE(req: NextRequest) {
  const db = await getDb(req);
  try {
    const auth = await getAuthInfo(req);
    if (!auth || !ADMIN_ROLES.includes(auth.role)) {
      return NextResponse.json({ error: 'Admin only' }, { status: 403, headers: corsHeaders() });
    }
    const id = req.nextUrl.searchParams.get('id');
    if (!id) {
      return NextResponse.json({ error: 'id query parameter is required' }, { status: 400, headers: corsHeaders() });
    }
    // keep the delete company-scoped
    const companyFilter = await getCompanyFilter(req);
    const where =
      companyFilter && 'companyId' in companyFilter && companyFilter.companyId
        ? { id, companyId: String(companyFilter.companyId) }
        : { id };
    const deleted = await db.attendancePolicyVersion.deleteMany({ where });
    if (deleted.count === 0) {
      return NextResponse.json({ error: 'Policy version not found' }, { status: 404, headers: corsHeaders() });
    }
    return NextResponse.json({ message: 'Deleted', id }, { headers: corsHeaders() });
  } catch (error) {
    console.error('Attendance policy versions DELETE error:', error);
    return NextResponse.json({ error: 'Failed to delete policy version' }, { status: 500, headers: corsHeaders() });
  }
}
