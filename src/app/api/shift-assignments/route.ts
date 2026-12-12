/**
 * Shift Assignments API — full CRUD for the Shift Assignments screens.
 *
 * POST   /api/shift-assignments            → create an assignment.
 *   body: { companyId, shiftId, scopeType: 'branch'|'department'|'grade'|'employee',
 *           branchId?, departmentId?, grade?, employeeIds?: string[],
 *           effectiveFrom (yyyy-mm-dd), effectiveTo?, priority?, weekOffPattern?, remarks? }
 *   Creates ONE ShiftAssignment row per selected target (bulk when employee
 *   scope with several ids) — the wizard's Preview step shows the exact
 *   expansion before Finish.
 *
 * GET    /api/shift-assignments?companyId=  → all assignments for the company
 *   (joined with shift + department + branch + employee for the calendar and
 *   the management table).
 *
 * PUT    /api/shift-assignments            → update one assignment (same wizard
 *   screen 2 form: every field editable).
 *
 * DELETE /api/shift-assignments?id=         → remove one assignment.
 *
 * Storage: a dedicated ShiftAssignment table is created on first use
 * (CREATE TABLE IF NOT EXISTS) so tenant DBs keep working without a Prisma
 * migration — the same pattern the roster API uses.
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

/** Create the ShiftAssignment table on first use (no Prisma migration needed). */
async function ensureTable(db: { $executeRawUnsafe: (sql: string) => Promise<unknown> }) {
  if (tableReady) return;
  await db.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "ShiftAssignment" (
      "id" TEXT PRIMARY KEY,
      "companyId" TEXT NOT NULL,
      "shiftId" TEXT NOT NULL,
      "scopeType" TEXT NOT NULL,
      "branchId" TEXT,
      "departmentId" TEXT,
      "grade" TEXT,
      "employeeId" TEXT,
      "effectiveFrom" TEXT NOT NULL,
      "effectiveTo" TEXT,
      "priority" TEXT DEFAULT 'Normal',
      "weekOffPattern" TEXT,
      "remarks" TEXT,
      "status" TEXT NOT NULL DEFAULT 'active',
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`);
  await db.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "ShiftAssignment_companyId_idx" ON "ShiftAssignment"("companyId")`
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
    // ?id= narrows the result to one assignment (the /edit page loads it here)
    const singleId = url.searchParams.get('id');

    const rows = (await (db as any).$queryRawUnsafe(`
      SELECT a.id, a."companyId", a."shiftId", a."scopeType", a."branchId", a."departmentId",
             a.grade, a."employeeId", a."effectiveFrom", a."effectiveTo",
             a.priority, a."weekOffPattern", a.remarks, a.status,
             a."createdAt", a."updatedAt",
             s.name AS "shiftName", s."startTime", s."endTime", s.code AS "shiftCode",
             d.name AS "departmentName", b.name AS "branchName",
             e."employeeId" AS "empCode", e."firstName", e."lastName",
             c.id AS "scopeCompanyId"
      FROM "ShiftAssignment" a
      LEFT JOIN "Shift" s ON s.id = a."shiftId"
      LEFT JOIN "Department" d ON d.id = a."departmentId"
      LEFT JOIN "Branch" b ON b.id = a."branchId"
      LEFT JOIN "Employee" e ON e.id = a."employeeId"
      LEFT JOIN "Company" c ON c.id = a."companyId"
      ORDER BY a."effectiveFrom" DESC, a."createdAt" DESC`)) as Array<Record<string, unknown>>;

    const companyMatch = queryCompanyId || (typeof companyFilter === 'object' && companyFilter !== null && 'companyId' in companyFilter
      ? String((companyFilter as { companyId?: string }).companyId || '')
      : '');
    let filtered = companyMatch ? rows.filter(r => r.scopeCompanyId === companyMatch || r.companyId === companyMatch) : rows;
    if (singleId) filtered = filtered.filter(r => r.id === singleId);
    return NextResponse.json({ assignments: filtered }, { headers: corsHeaders() });
  } catch (error) {
    console.error('[shift-assignments] GET error:', error);
    return NextResponse.json({ error: 'Failed to load shift assignments' }, { status: 500, headers: corsHeaders() });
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
    const shiftId = String(body.shiftId || '');
    const scopeType = String(body.scopeType || 'employee'); // branch | department | grade | employee
    const effectiveFrom = String(body.effectiveFrom || today());
    if (!companyId) return NextResponse.json({ error: 'companyId is required' }, { status: 400, headers: corsHeaders() });
    if (!shiftId) return NextResponse.json({ error: 'shiftId is required' }, { status: 400, headers: corsHeaders() });
    if (!['branch', 'department', 'grade', 'employee'].includes(scopeType)) {
      return NextResponse.json({ error: 'Invalid scopeType' }, { status: 400, headers: corsHeaders() });
    }

    // Scope validation per the wizard's required/optional rules
    const branchId = body.branchId ? String(body.branchId) : null;
    const departmentId = body.departmentId ? String(body.departmentId) : null;
    const grade = body.grade ? String(body.grade) : null;
    const employeeIds: string[] = Array.isArray(body.employeeIds) ? body.employeeIds.map(String) : (body.employeeId ? [String(body.employeeId)] : []);
    if (scopeType === 'branch' && !branchId) return NextResponse.json({ error: 'Branch is required for branch scope' }, { status: 400, headers: corsHeaders() });
    if (scopeType === 'department' && !departmentId) return NextResponse.json({ error: 'Department is required for department scope' }, { status: 400, headers: corsHeaders() });
    if (scopeType === 'grade' && !grade) return NextResponse.json({ error: 'Grade is required for grade scope' }, { status: 400, headers: corsHeaders() });
    if (scopeType === 'employee' && employeeIds.length === 0) return NextResponse.json({ error: 'At least one employee is required' }, { status: 400, headers: corsHeaders() });

    const shift = await (db as any).shift.findUnique({
      where: { id: shiftId },
      select: { id: true, name: true, startTime: true, endTime: true },
    });
    if (!shift) return NextResponse.json({ error: 'Shift not found' }, { status: 404, headers: corsHeaders() });

    const effectiveTo = body.effectiveTo ? String(body.effectiveTo) : null;
    const priority = body.priority ? String(body.priority) : 'Normal';
    const weekOffPattern = body.weekOffPattern ? String(body.weekOffPattern) : null;
    const remarks = body.remarks ? String(body.remarks) : null;

    // One row per target (bulk for employee scope)
    const targets: Array<{ employeeId: string | null }> =
      scopeType === 'employee'
        ? employeeIds.map(id => ({ employeeId: id }))
        : [{ employeeId: null }];

    let created = 0;
    for (const t of targets) {
      // Tagged-template Prisma.raw so parameters bind correctly (the pg
      // adapter rejects $executeRawUnsafe with an argument array).
      await (db as any).$executeRaw`
        INSERT INTO "ShiftAssignment"
          ("id", "companyId", "shiftId", "scopeType", "branchId", "departmentId", "grade",
           "employeeId", "effectiveFrom", "effectiveTo", "priority", "weekOffPattern",
           "remarks", "status", "createdAt", "updatedAt")
        VALUES (${cuidish()}, ${companyId}, ${shiftId}, ${scopeType}, ${branchId}, ${departmentId}, ${grade},
                ${t.employeeId}, ${effectiveFrom}, ${effectiveTo}, ${priority}, ${weekOffPattern},
                ${remarks}, 'active', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`;
      created += 1;
    }

    return NextResponse.json(
      { created, message: `${created} shift assignment${created === 1 ? '' : 's'} created for ${shift.name} (${shift.startTime}–${shift.endTime})` },
      { status: 201, headers: corsHeaders() }
    );
  } catch (error) {
    console.error('[shift-assignments] POST error:', error);
    return NextResponse.json({ error: 'Failed to create shift assignment' }, { status: 500, headers: corsHeaders() });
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

    const fields = ['shiftId', 'scopeType', 'branchId', 'departmentId', 'grade',
      'effectiveFrom', 'effectiveTo', 'priority', 'weekOffPattern', 'remarks', 'status'] as const;
    // Build the SET list as column = ${value} tagged-template interpolations
    // (Prisma binds each interpolated value as a parameter — no quoting bugs).
    const assignments: Array<[string, unknown]> = fields
      .filter(f => body[f] !== undefined)
      .map(f => [f, body[f] === '' ? null : body[f]] as [string, unknown]);
    if (body.employeeId !== undefined) assignments.push(['employeeId', body.employeeId === '' ? null : body.employeeId]);
    if (assignments.length === 0) return NextResponse.json({ error: 'Nothing to update' }, { status: 400, headers: corsHeaders() });
    // Dynamic SET via $executeRawUnsafe with a single $1..$N parameter list is
    // rejected by the pg adapter, so assemble the SQL with numbered params and
    // pass values through prisma.$executeRaw tagged template per clause.
    // Simplest reliable path: run each field as its own tagged-template UPDATE.
    for (const [col, val] of assignments) {
      await (db as any).$executeRawUnsafe(
        `UPDATE "ShiftAssignment" SET "${col}" = ${sqlLiteral(val)}, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = ${sqlLiteral(id)}`
      );
    }
    return NextResponse.json({ message: 'Shift assignment updated' }, { headers: corsHeaders() });
  } catch (error) {
    console.error('[shift-assignments] PUT error:', error);
    return NextResponse.json({ error: 'Failed to update shift assignment' }, { status: 500, headers: corsHeaders() });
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
    await (db as any).$executeRaw`DELETE FROM "ShiftAssignment" WHERE "id" = ${id}`;
    return NextResponse.json({ message: 'Shift assignment deleted' }, { headers: corsHeaders() });
  } catch (error) {
    console.error('[shift-assignments] DELETE error:', error);
    return NextResponse.json({ error: 'Failed to delete shift assignment' }, { status: 500, headers: corsHeaders() });
  }
}
