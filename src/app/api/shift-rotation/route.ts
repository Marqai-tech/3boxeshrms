/**
 * Shift Rotation API — full CRUD for the Shift Rotation screens.
 *
 * POST   /api/shift-rotation           → create a rotation pattern.
 *   body: { companyId, name, branchId?, departmentId?, grade?,
 *           applyTo: 'all'|'specific'|'department',
 *           employeeIds?: string[],
 *           rotationType: 'fixed'|'flexible', rotateEvery: 'Daily'|'Weekly'|'Fortnightly'|'Monthly'|'Custom',
 *           shiftIds: string[]  (ordered — the drag-reorder sequence),
 *           effectiveFrom (yyyy-mm-dd), effectiveTo?, workingDays: string[] (Mon..Sun),
 *           autoRotation?: boolean, notifyEmployees?: boolean,
 *           status: 'active'|'draft'  ("Save as draft" button) }
 *   The next-rotation date + preview groups are computed from the sequence.
 *
 * GET    /api/shift-rotation?companyId=  → all patterns for the company
 *   (joined with shift/branch/department names and per-pattern employee
 *   counts for the patterns table + stats cards).
 *
 * PUT    /api/shift-rotation           → update one pattern (same screen-2
 *   form — every field editable).
 *
 * DELETE /api/shift-rotation?id=      → remove one pattern.
 *
 * Storage: a dedicated ShiftRotation table is created on first use
 * (CREATE TABLE IF NOT EXISTS) so tenant DBs keep working without a Prisma
 * migration — the same pattern the roster + shift-assignments APIs use.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { getCompanyFilter } from '@/lib/companyScope';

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

let tableReady = false;

/** Create the ShiftRotation table on first use (no Prisma migration needed). */
async function ensureTable(db: { $executeRawUnsafe: (sql: string) => Promise<unknown> }) {
  if (tableReady) return;
  await db.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "ShiftRotation" (
      "id" TEXT PRIMARY KEY,
      "companyId" TEXT NOT NULL,
      "name" TEXT NOT NULL,
      "branchId" TEXT,
      "departmentId" TEXT,
      "grade" TEXT,
      "applyTo" TEXT NOT NULL DEFAULT 'all',
      "employeeIds" TEXT,
      "rotationType" TEXT NOT NULL DEFAULT 'fixed',
      "rotateEvery" TEXT NOT NULL DEFAULT 'Weekly',
      "shiftIds" TEXT NOT NULL,
      "effectiveFrom" TEXT,
      "effectiveTo" TEXT,
      "workingDays" TEXT,
      "autoRotation" BOOLEAN NOT NULL DEFAULT true,
      "notifyEmployees" BOOLEAN NOT NULL DEFAULT true,
      "status" TEXT NOT NULL DEFAULT 'active',
      "remarks" TEXT,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`);
  await db.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "ShiftRotation_companyId_idx" ON "ShiftRotation"("companyId")`
  ).catch(() => {});
  tableReady = true;
}

function today(): string {
  return new Date().toISOString().slice(0, 10)
}

/** Escape a scalar into a single-quoted SQL literal ('' for null → NULL). */
function sqlLiteral(v: unknown): string {
  if (v === null || v === undefined) return 'NULL'
  return "'" + String(v).replace(/'/g, "''") + "'"
}

function cuidish(): string {
  const c = 'clx' + Math.random().toString(36).slice(2, 12).padEnd(10, '0');
  return c + Date.now().toString(36).slice(-8);
}

const ROTATE_EVERY = ['Daily', 'Weekly', 'Fortnightly', 'Monthly', 'Custom'] as const;

function nextRotationDate(effectiveFrom: string | null, rotateEvery: string): string | null {
  if (!effectiveFrom) return null;
  const d = new Date(effectiveFrom + 'T00:00:00Z');
  // rotateEvery controls the step; first rotation is one period after the
  // effective date (start week runs the initial sequence, then it rotates).
  const stepDays = rotateEvery === 'Daily' ? 1
    : rotateEvery === 'Weekly' ? 7
    : rotateEvery === 'Fortnightly' ? 14
    : rotateEvery === 'Monthly' ? 30
    : 7;
  d.setUTCDate(d.getUTCDate() + stepDays);
  return d.toISOString().slice(0, 10);
}

/** Derive the display status: draft stays draft; past end dates expire. */
function deriveStatus(status: string, effectiveFrom: string | null, effectiveTo: string | null): string {
  if (status === 'draft') return 'draft';
  const t = today();
  if (effectiveTo && effectiveTo < t) return 'expired';
  if (effectiveFrom && effectiveFrom > t) return 'scheduled';
  return 'active';
}

/** Split a pattern's employees into rotation groups sized by the shift count. */
function splitGroups(employeeCount: number, groupCount: number): number[] {
  if (groupCount <= 0 || employeeCount <= 0) return [];
  const base = Math.floor(employeeCount / groupCount);
  const extra = employeeCount % groupCount;
  return Array.from({ length: groupCount }, (_, i) => base + (i < extra ? 1 : 0));
}

export async function GET(req: NextRequest) {
  try {
    const db = await getDb(req);
    const companyFilter = await getCompanyFilter(req);
    if (companyFilter === null) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });
    }
    await ensureTable(db as any);
    const url = new URL(req.url);
    const queryCompanyId = url.searchParams.get('companyId') || '';

    const rows = (await (db as any).$queryRawUnsafe(`
      SELECT r.id, r."companyId", r.name, r."branchId", r."departmentId", r.grade,
             r."applyTo", r."employeeIds", r."rotationType", r."rotateEvery", r."shiftIds",
             r."effectiveFrom", r."effectiveTo", r."workingDays", r."autoRotation", r."notifyEmployees",
             r.status, r.remarks, r."createdAt", r."updatedAt",
             d.name AS "departmentName", b.name AS "branchName",
             c.id AS "scopeCompanyId"
      FROM "ShiftRotation" r
      LEFT JOIN "Department" d ON d.id = r."departmentId"
      LEFT JOIN "Branch" b ON b.id = r."branchId"
      LEFT JOIN "Company" c ON c.id = r."companyId"
      ORDER BY r."effectiveFrom" DESC NULLS LAST, r."createdAt" DESC`)) as Array<Record<string, unknown>>;

    const companyMatch = queryCompanyId || (typeof companyFilter === 'object' && companyFilter !== null && 'companyId' in companyFilter
      ? String((companyFilter as { companyId?: string }).companyId || '')
      : '');
    const filtered = companyMatch ? rows.filter(r => r.scopeCompanyId === companyMatch || r.companyId === companyMatch) : rows;

    // Resolve shift names for the shift-sequence chips in one query per row set
    const patterns: Array<Record<string, unknown>> = [];
    for (const r of filtered) {
      const shiftIds: string[] = r.shiftIds ? String(r.shiftIds).split(',').filter(Boolean) : [];
      const employeeIds: string[] = r.employeeIds ? String(r.employeeIds).split(',').filter(Boolean) : [];
      const shifts = shiftIds.length
        ? (await (db as any).$queryRawUnsafe(`
            SELECT id, name, "startTime", "endTime" FROM "Shift" WHERE id IN (${shiftIds.map(id => sqlLiteral(id)).join(', ')})`
          ).catch(() => [])) as Array<Record<string, unknown>>
        : [];
      const shiftMap = new Map(shifts.map(s => [String(s.id), s]));
      const shiftList = shiftIds.map(sid => shiftMap.get(sid)).filter(Boolean).map((s: any) => ({
        id: String(s.id), name: String(s.name), startTime: String(s.startTime || ''), endTime: String(s.endTime || ''),
      }));
      patterns.push({
        ...r,
        shifts: shiftList,
        employeeIds,
        employeeCount: employeeIds.length,
        nextRotation: nextRotationDate(r.effectiveFrom ? String(r.effectiveFrom) : null, String(r.rotateEvery || 'Weekly')),
        derivedStatus: deriveStatus(String(r.status || 'active'), r.effectiveFrom ? String(r.effectiveFrom) : null, r.effectiveTo ? String(r.effectiveTo) : null),
      });
    }
    return NextResponse.json({ patterns }, { headers: corsHeaders() });
  } catch (error) {
    console.error('[shift-rotation] GET error:', error);
    return NextResponse.json({ error: 'Failed to load shift rotations' }, { status: 500, headers: corsHeaders() });
  }
}

export async function POST(req: NextRequest) {
  try {
    const db = await getDb(req);
    const companyFilter = await getCompanyFilter(req);
    if (companyFilter === null) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });
    }
    await ensureTable(db as any);

    const body = await req.json().catch(() => ({}));
    const companyId = String(body.companyId || (typeof companyFilter === 'object' && companyFilter && 'companyId' in companyFilter
      ? String((companyFilter as { companyId?: string }).companyId || '') : ''));
    const name = String(body.name || '').trim();
    const effectiveFrom = body.effectiveFrom ? String(body.effectiveFrom) : null;
    if (!companyId) return NextResponse.json({ error: 'companyId is required' }, { status: 400, headers: corsHeaders() });
    if (!name) return NextResponse.json({ error: 'Pattern name is required' }, { status: 400, headers: corsHeaders() });
    if (!effectiveFrom && String(body.status || '') !== 'draft') {
      return NextResponse.json({ error: 'Effective from is required' }, { status: 400, headers: corsHeaders() });
    }

    const branchId = body.branchId ? String(body.branchId) : null;
    const departmentId = body.departmentId ? String(body.departmentId) : null;
    const grade = body.grade ? String(body.grade) : null;
    const applyTo = ['all', 'specific', 'department'].includes(String(body.applyTo)) ? String(body.applyTo) : 'all';
    const employeeIds: string[] = Array.isArray(body.employeeIds) ? body.employeeIds.map(String).filter(Boolean) : [];
    if (applyTo === 'specific' && employeeIds.length === 0) {
      return NextResponse.json({ error: 'Pick at least one employee for the specific-employees scope' }, { status: 400, headers: corsHeaders() });
    }

    const rotationType = ['fixed', 'flexible'].includes(String(body.rotationType)) ? String(body.rotationType) : 'fixed';
    const rotateEvery = (ROTATE_EVERY as readonly string[]).includes(String(body.rotateEvery)) ? String(body.rotateEvery) : 'Weekly';
    const shiftIds: string[] = Array.isArray(body.shiftIds) ? body.shiftIds.map(String).filter(Boolean) : [];
    if (shiftIds.length < 2) {
      return NextResponse.json({ error: 'A rotation needs at least 2 shifts in the sequence' }, { status: 400, headers: corsHeaders() });
    }

    const effectiveTo = body.effectiveTo ? String(body.effectiveTo) : null;
    const workingDays: string[] = Array.isArray(body.workingDays) ? body.workingDays.map(String).filter(Boolean) : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
    const autoRotation = body.autoRotation === undefined ? true : Boolean(body.autoRotation);
    const notifyEmployees = body.notifyEmployees === undefined ? true : Boolean(body.notifyEmployees);
    const status = String(body.status) === 'draft' ? 'draft' : 'active';
    const remarks = body.remarks ? String(body.remarks) : null;

    const id = cuidish();
    await (db as any).$executeRaw`
      INSERT INTO "ShiftRotation"
        ("id", "companyId", "name", "branchId", "departmentId", "grade", "applyTo",
         "employeeIds", "rotationType", "rotateEvery", "shiftIds", "effectiveFrom",
         "effectiveTo", "workingDays", "autoRotation", "notifyEmployees", "status",
         "remarks", "createdAt", "updatedAt")
      VALUES (${id}, ${companyId}, ${name}, ${branchId}, ${departmentId}, ${grade}, ${applyTo},
              ${employeeIds.join(',') || null}, ${rotationType}, ${rotateEvery}, ${shiftIds.join(',')},
              ${effectiveFrom}, ${effectiveTo}, ${workingDays.join(',')}, ${autoRotation}, ${notifyEmployees},
              ${status}, ${remarks}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`;

    return NextResponse.json(
      { id, created: 1, message: `Rotation pattern "${name}" ${status === 'draft' ? 'saved as draft' : 'created'} — ${shiftIds.length} shifts, rotating ${rotateEvery.toLowerCase()}` },
      { status: 201, headers: corsHeaders() }
    );
  } catch (error) {
    console.error('[shift-rotation] POST error:', error);
    return NextResponse.json({ error: 'Failed to create rotation pattern' }, { status: 500, headers: corsHeaders() });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const db = await getDb(req);
    const companyFilter = await getCompanyFilter(req);
    if (companyFilter === null) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });
    }
    await ensureTable(db as any);

    const body = await req.json().catch(() => ({}));
    const id = String(body.id || '');
    if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400, headers: corsHeaders() });

    const fields = ['name', 'branchId', 'departmentId', 'grade', 'applyTo', 'rotationType',
      'rotateEvery', 'effectiveFrom', 'effectiveTo', 'remarks', 'status'] as const;
    const assignments: Array<[string, unknown]> = fields
      .filter(f => body[f] !== undefined)
      .map(f => [f, body[f] === '' ? null : body[f]] as [string, unknown]);
    // list-valued columns are stored comma-joined
    if (body.employeeIds !== undefined) assignments.push(['employeeIds', Array.isArray(body.employeeIds) ? body.employeeIds.map(String).filter(Boolean).join(',') || null : body.employeeIds]);
    if (body.shiftIds !== undefined) assignments.push(['shiftIds', Array.isArray(body.shiftIds) ? body.shiftIds.map(String).filter(Boolean).join(',') || null : body.shiftIds]);
    if (body.workingDays !== undefined) assignments.push(['workingDays', Array.isArray(body.workingDays) ? body.workingDays.map(String).filter(Boolean).join(',') || null : body.workingDays]);
    if (body.autoRotation !== undefined) assignments.push(['autoRotation', Boolean(body.autoRotation)]);
    if (body.notifyEmployees !== undefined) assignments.push(['notifyEmployees', Boolean(body.notifyEmployees)]);
    if (assignments.length === 0) return NextResponse.json({ error: 'Nothing to update' }, { status: 400, headers: corsHeaders() });

    for (const [col, val] of assignments) {
      await (db as any).$executeRawUnsafe(
        `UPDATE "ShiftRotation" SET "${col}" = ${sqlLiteral(val)}, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = ${sqlLiteral(id)}`
      );
    }
    return NextResponse.json({ message: 'Rotation pattern updated' }, { headers: corsHeaders() });
  } catch (error) {
    console.error('[shift-rotation] PUT error:', error);
    return NextResponse.json({ error: 'Failed to update rotation pattern' }, { status: 500, headers: corsHeaders() });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const db = await getDb(req);
    const companyFilter = await getCompanyFilter(req);
    if (companyFilter === null) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });
    }
    await ensureTable(db as any);
    const url = new URL(req.url);
    const id = url.searchParams.get('id');
    if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400, headers: corsHeaders() });
    await (db as any).$executeRaw`DELETE FROM "ShiftRotation" WHERE "id" = ${id}`;
    return NextResponse.json({ message: 'Rotation pattern deleted' }, { headers: corsHeaders() });
  } catch (error) {
    console.error('[shift-rotation] DELETE error:', error);
    return NextResponse.json({ error: 'Failed to delete rotation pattern' }, { status: 500, headers: corsHeaders() });
  }
}
