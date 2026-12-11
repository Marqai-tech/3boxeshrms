import { NextRequest, NextResponse } from 'next/server';
import { getDb, getPlatformDb } from '@/lib/tenant-db';
import { getCompanyFilter, getAuthInfo } from '@/lib/companyScope';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';
import { isSuperAdminWithoutScope } from '@/lib/superAdminGuard';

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

// Older tenant databases have the original Shift columns only. Prisma still
// writes the newer fields (type, grace windows, overtime), so create fails
// with "column does not exist" until those columns are added.
let shiftColumnsReady = false;

async function ensureShiftColumns(db: { $executeRawUnsafe: (sql: string) => Promise<unknown> }) {
  if (shiftColumnsReady) return;
  const statements = [
    `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "breakDuration" INTEGER NOT NULL DEFAULT 60`,
    `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "graceTime" INTEGER NOT NULL DEFAULT 15`,
    `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "code" TEXT`,
    `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "type" TEXT NOT NULL DEFAULT 'fixed'`,
    `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "crossMidnight" BOOLEAN NOT NULL DEFAULT false`,
    `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "breakIntervals" JSONB`,
    `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "earlyInGrace" INTEGER NOT NULL DEFAULT 15`,
    `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "lateInGrace" INTEGER NOT NULL DEFAULT 15`,
    `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "earlyOutGrace" INTEGER NOT NULL DEFAULT 15`,
    `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "lateOutGrace" INTEGER NOT NULL DEFAULT 15`,
    `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "earliestCheckIn" TEXT`,
    `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "latestCheckOut" TEXT`,
    `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "otEnabled" BOOLEAN NOT NULL DEFAULT false`,
    `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "otThresholdMinutes" INTEGER NOT NULL DEFAULT 480`,
    `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "otMultiplier" DOUBLE PRECISION NOT NULL DEFAULT 1.5`,
    `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "otApprovalRequired" BOOLEAN NOT NULL DEFAULT true`,
    // Shift Master wizard (screen 4): OT buffer + night allowance — additive
    `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "otBufferAfterShiftEnd" DOUBLE PRECISION NOT NULL DEFAULT 0`,
    `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "nightAllowanceApplicable" BOOLEAN NOT NULL DEFAULT false`,
    `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "geofenceId" TEXT`,
    `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "allowedIpAddresses" TEXT`,
    // Standard Time Zone (wizard step 2) — IANA name; null falls back to
    // Asia/Kolkata in the UI (model DEFAULT_SHIFT_TIMEZONE).
    `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "timezone" TEXT DEFAULT 'Asia/Kolkata'`,
    // Shift Creation wizard full-payload columns (additive — see schema.prisma)
    `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "minimumDailyHours" TEXT DEFAULT '08:00'`,
    `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "lateMarkWindow" INTEGER NOT NULL DEFAULT 15`,
    `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "allowedLateCount" INTEGER NOT NULL DEFAULT 3`,
    `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "deductionAction" TEXT DEFAULT 'Half-day'`,
    `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "halfDayIfLateBeyond" INTEGER NOT NULL DEFAULT 30`,
    `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "earlyLoginAction" TEXT DEFAULT 'None — count from the start'`,
    `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "earlyLogoutAction" TEXT DEFAULT 'Half-day'`,
    `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "otPolicy" TEXT`,
    `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "overtimeCalculationMethod" TEXT DEFAULT 'Standard'`,
    `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "weeklyOtThreshold" DOUBLE PRECISION NOT NULL DEFAULT 40`,
  ];
  for (const sql of statements) {
    try { await db.$executeRawUnsafe(sql); } catch { /* column already exists or table is locked */ }
  }
  shiftColumnsReady = true;
}

export async function GET(req: NextRequest) {
  try {
    const db = await getDb(req);
    const companyFilter = await getCompanyFilter(req);
    if (companyFilter === null) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });
    }

    const url = new URL(req.url);
    const status = url.searchParams.get('status');
    const page = parseInt(url.searchParams.get('page') || '1');
    const limit = parseInt(url.searchParams.get('limit') || '20');
    const skip = (page - 1) * limit;

    // ─── GOLDEN RULE: No dummy/seed data on LIVE for super_admin ───
    // Super_admin with no company selected would see ALL shifts across all
    // tenants (appears as duplicates). Return empty instead.
    const token = getTokenFromHeaders(req);
    const decoded = token ? await verifyToken(token) : null;
    if (decoded && isSuperAdminWithoutScope(decoded, url.searchParams.get('companyId'), url.searchParams.get('tenantId'), req)) {
      return NextResponse.json({
        data: [],
        pagination: { page, limit, total: 0, totalPages: 0 },
      }, { headers: corsHeaders() });
    }

    // getCompanyFilter() already reads ?companyId= from the URL for admins
    // (via resolveCompanyScope), so no manual queryCompanyId handling needed.
    const where: Record<string, unknown> = { ...companyFilter };
    if (status) {
      where.status = status;
    }
    // ?id= narrows the list to that one shift (full-page Edit loads it here)
    const singleId = url.searchParams.get('id');
    if (singleId) {
      where.id = singleId;
    }

    const [shifts, total] = await Promise.all([
      db.shift.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          company: { select: { id: true, name: true } },
        },
      }),
      db.shift.count({ where }),
    ]);

    return NextResponse.json({
      data: shifts,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    }, { headers: corsHeaders() });
  } catch (error) {
    console.error('Shifts GET error:', error);
    return NextResponse.json({
      data: [],
      pagination: { page: 1, limit: 20, total: 0, totalPages: 0 },
    }, { headers: corsHeaders() });
  }
}

export async function POST(req: NextRequest) {
  try {
    const db = await getDb(req);
    await ensureShiftColumns(db);
    const auth = await getAuthInfo(req);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });
    }

    const body = await req.json();
    // Shift Master wizard (screens 2–6) sends the full field set; older/simple
    // callers still send only the legacy subset, so everything below except
    // name/startTime/endTime is optional and defaults to the old behavior.
    const {
      name, startTime, endTime, breakDuration, graceTime, status, companyId,
      code, type, crossMidnight, breakIntervals,
      minimumDailyHours, lateMarkWindow, allowedLateCount, deductionAction,
      halfDayIfLateBeyond, earlyLoginBuffer, earlyLoginAction,
      earlyLogoutBuffer, earlyLogoutAction,
      nightAllowanceApplicable, otEnabled, otBufferAfterShiftEnd, otPolicy,
      overtimeCalculationMethod, dailyOtThreshold, weeklyOtThreshold,
      timezone,
    } = body;

    if (!name || !startTime || !endTime) {
      return NextResponse.json(
        { error: 'Missing required fields: name, startTime, endTime' },
        { status: 400, headers: corsHeaders() },
      );
    }

    // ─── Type-safe conversion ───
    const parsedBreakDuration = breakDuration != null && breakDuration !== '' ? Number(breakDuration) : 60;
    const parsedGraceTime = graceTime != null && graceTime !== '' ? Number(graceTime) : 15;
    if (isNaN(parsedBreakDuration) || isNaN(parsedGraceTime)) {
      return NextResponse.json({ error: 'breakDuration and graceTime must be valid numbers' }, { status: 400, headers: corsHeaders() });
    }

    // Resolve companyId: from body, or from user's scope
    let resolvedCompanyId = companyId;
    if (!resolvedCompanyId) {
      const companyFilter = await getCompanyFilter(req);
      if (companyFilter && 'companyId' in companyFilter) {
        resolvedCompanyId = companyFilter.companyId as string;
      }
    }

    if (!resolvedCompanyId) {
      return NextResponse.json(
        { error: 'companyId is required — please select a company first' },
        { status: 400, headers: corsHeaders() },
      );
    }

    // Verify the company exists in the tenant DB before creating
    const companyExists = await db.company.findUnique({ where: { id: resolvedCompanyId }, select: { id: true } });
    if (!companyExists) {
      return NextResponse.json(
        { error: 'Company not found. Please select a valid company.' },
        { status: 400, headers: corsHeaders() },
      );
    }

    const shift = await db.shift.create({
      data: {
        name,
        startTime,
        endTime,
        breakDuration: parsedBreakDuration,
        graceTime: parsedGraceTime,
        status: status || 'active',
        companyId: resolvedCompanyId,
        // ─── Shift Master wizard fields (all optional, additive) ───
        ...(code != null && { code }),
        ...(type != null && { type }),
        ...(crossMidnight != null && { crossMidnight }),
        ...(breakIntervals != null && { breakIntervals }),
        ...(nightAllowanceApplicable != null && { nightAllowanceApplicable }),
        ...(otEnabled != null && { otEnabled }),
        ...(otBufferAfterShiftEnd != null && { otBufferAfterShiftEnd: Number(otBufferAfterShiftEnd) || 0 }),
        ...(dailyOtThreshold != null && { otThresholdMinutes: Math.round(Number(dailyOtThreshold) * 60) || 480 }),
        ...(weeklyOtThreshold != null && { weeklyOtThreshold: Number(weeklyOtThreshold) || 40 }),
        ...(otPolicy != null && { otPolicy }),
        ...(overtimeCalculationMethod != null && { overtimeCalculationMethod }),
        ...(lateMarkWindow != null && { lateMarkWindow: Number(lateMarkWindow) || 0 }),
        ...(lateMarkWindow != null && { lateInGrace: Number(lateMarkWindow) || 0 }),
        ...(allowedLateCount != null && { allowedLateCount: Number(allowedLateCount) || 0 }),
        ...(deductionAction != null && { deductionAction }),
        ...(halfDayIfLateBeyond != null && { halfDayIfLateBeyond: Number(halfDayIfLateBeyond) || 0 }),
        ...(earlyLoginBuffer != null && { earlyInGrace: Number(earlyLoginBuffer) || 0 }),
        ...(earlyLoginAction != null && { earlyLoginAction }),
        ...(earlyLogoutBuffer != null && { earlyOutGrace: Number(earlyLogoutBuffer) || 0 }),
        ...(earlyLogoutAction != null && { earlyLogoutAction }),
        ...(minimumDailyHours != null && { minimumDailyHours }),
        ...(timezone != null && { timezone }),
      },
      include: {
        company: { select: { id: true, name: true } },
      },
    });

    return NextResponse.json(shift, { status: 201, headers: corsHeaders() });
  } catch (error) {
    console.error('Shifts POST error:', error);
    const message = error instanceof Error ? error.message : 'Internal server error';
    return NextResponse.json({ error: 'Internal server error', detail: message }, { status: 500, headers: corsHeaders() });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const db = await getDb(req);
    await ensureShiftColumns(db);
    const auth = await getAuthInfo(req);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });
    }

    const body = await req.json();
    const { id, companyId: _ignoredCompanyId, dailyOtThreshold, earlyLoginBuffer, earlyLogoutBuffer, lateMarkWindow, ...rest } = body;

    if (!id) {
      return NextResponse.json({ error: 'Shift ID is required' }, { status: 400, headers: corsHeaders() });
    }

    const existing = await db.shift.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: 'Shift not found' }, { status: 404, headers: corsHeaders() });
    }

    // Non-admin users can only update shifts in their own company
    const companyFilter = await getCompanyFilter(req);
    if (companyFilter && 'companyId' in companyFilter && existing.companyId !== companyFilter.companyId) {
      return NextResponse.json({ error: 'Forbidden: cannot modify shift outside your company' }, { status: 403, headers: corsHeaders() });
    }

    // Map the wizard's derived field names onto the actual columns before the
    // passthrough update (Prisma rejects unknown keys):
    const updateData: Record<string, unknown> = { ...rest };
    if (dailyOtThreshold != null) {
      updateData.otThresholdMinutes = Math.round(Number(dailyOtThreshold) * 60) || 480;
      delete updateData.dailyOtThreshold;
    }
    if (earlyLoginBuffer != null) updateData.earlyInGrace = Number(earlyLoginBuffer) || 0;
    if (earlyLogoutBuffer != null) updateData.earlyOutGrace = Number(earlyLogoutBuffer) || 0;
    if (lateMarkWindow != null) {
      updateData.lateInGrace = Number(lateMarkWindow) || 0;
      updateData.lateMarkWindow = Number(lateMarkWindow) || 0;
    }
    if (updateData.breakDuration != null) updateData.breakDuration = Number(updateData.breakDuration) || 60;
    if (updateData.graceTime != null) updateData.graceTime = Number(updateData.graceTime) || 15;
    if (updateData.otBufferAfterShiftEnd != null) updateData.otBufferAfterShiftEnd = Number(updateData.otBufferAfterShiftEnd) || 0;
    if (updateData.weeklyOtThreshold != null) updateData.weeklyOtThreshold = Number(updateData.weeklyOtThreshold) || 40;
    for (const n of ['lateMarkWindow', 'allowedLateCount', 'halfDayIfLateBeyond'] as const) {
      if (updateData[n] != null) updateData[n] = Number(updateData[n]) || 0;
    }
    delete updateData.companyId; // company cannot be moved by an edit

    const shift = await db.shift.update({
      where: { id },
      data: updateData,
      include: {
        company: { select: { id: true, name: true } },
      },
    });

    return NextResponse.json(shift, { headers: corsHeaders() });
  } catch (error) {
    console.error('Shifts PUT error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const db = await getDb(req);
    await ensureShiftColumns(db);
    const auth = await getAuthInfo(req);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });
    }

    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ error: 'Shift ID is required' }, { status: 400, headers: corsHeaders() });
    }

    const existing = await db.shift.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: 'Shift not found' }, { status: 404, headers: corsHeaders() });
    }

    // Non-admin users can only delete shifts in their own company
    const companyFilter = await getCompanyFilter(req);
    if (companyFilter && 'companyId' in companyFilter && existing.companyId !== companyFilter.companyId) {
      return NextResponse.json({ error: 'Forbidden: cannot delete shift outside your company' }, { status: 403, headers: corsHeaders() });
    }

    await db.shift.delete({ where: { id } });
    return NextResponse.json({ message: 'Shift deleted' }, { headers: corsHeaders() });
  } catch (error) {
    console.error('Shifts DELETE error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}
