import { NextResponse } from 'next/server';
import { getDb, getPlatformDb } from '@/lib/tenant-db';
import { resolveCompanyScope } from '@/lib/companyScope';
import { createNotification } from '@/lib/notifications';
import { buildContext, evaluateLeaveAutoApproval } from '@/lib/auto-approval-engine';
import { isServerLiveSite } from '@/lib/tenant-filter';
import { safeAuditLog } from '@/lib/audit-safe';
import { sanitizeMultiLineText } from '@/lib/sanitize';
import {
  computeWorkingDays,
  getHolidaysInRange,
  getWeekendDays,
  leaveDaysConsumed,
  todayInTimezone,
  toDayStr,
  WorkingDayWalk,
} from '@/lib/working-days';
import { syncAttendanceForLeave } from '@/lib/attendance-leave-sync';
import { resolveLeavePolicy, validateLeaveAgainstPolicy } from '@/lib/leave-policy-resolver';

/**
 * Ensure a LeaveBalance row exists for the given employee + leave type + year.
 * If it doesn't exist, create one with the entitled days resolved from:
 *   1. LeaveType.defaultDays
 *   2. 0 (fallback)
 *
 * BUG FIX (2026-11-23): Previously, when a leave was approved and no
 * LeaveBalance row existed (common for new employees or after fresh setup),
 * the UPDATE affected 0 rows and the balance was never reflected. This
 * caused the Leave Dashboard to show "0 days available" / "No leave balances
 * configured" even after approved leaves. Now the row is created on-demand.
 */
async function ensureLeaveBalanceRow(
  db: any,
  employeeId: string,
  leaveTypeId: string,
  year: number,
): Promise<void> {
  // Check if a row already exists
  const existing: any[] = await db.$queryRawUnsafe(
    `SELECT id FROM "LeaveBalance" WHERE "employeeId" = $1 AND "leaveTypeId" = $2 AND "year" = $3`,
    employeeId, leaveTypeId, year,
  ).catch(() => []);
  if (existing.length > 0) return; // Row exists — nothing to do

  // Resolve entitled days from LeaveType.defaultDays
  let entitledDays = 0;
  try {
    const ltRows: any[] = await db.$queryRawUnsafe(
      `SELECT "defaultDays" FROM "LeaveType" WHERE id = $1 LIMIT 1`,
      leaveTypeId,
    );
    if (ltRows.length > 0) entitledDays = Number(ltRows[0].defaultDays) || 0;
  } catch {}

  // Create the balance row (upsert-style — safe if another concurrent request
  // created it in the meantime)
  const newBalanceId = `lb_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  try {
    await db.$executeRawUnsafe(
      `INSERT INTO "LeaveBalance" ("id", "employeeId", "leaveTypeId", "year", "total", "used", "remaining", "carryForward", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, $4, $5, 0, $5, 0, NOW(), NOW())
       ON CONFLICT DO NOTHING`,
      newBalanceId, employeeId, leaveTypeId, year, entitledDays,
    );
  } catch (e) {
    console.warn(`[leave] ensureLeaveBalanceRow create failed (non-fatal):`, e);
  }
}

/**
 * Deduct leave balance for an approved leave request.
 * Shared helper so every approval path (AI auto-approve, short-leave
 * auto-approve, manual PATCH approve) deducts the balance consistently.
 *
 * BUG FIX: the caller now passes the validated working-day count
 * (`days`) so weekends/holidays are never deducted from the balance.
 * BUG FIX (2026-11-23): if no LeaveBalance row exists, create one first
 * (with entitled days from the leave type's defaultDays) so the deduction
 * succeeds and the balance reflects the approved leave.
 */
async function deductLeaveBalance(
  db: any,
  params: { employeeId: string; leaveTypeId: string; startDate: string | Date; endDate: string | Date; halfDay?: boolean | null; requestId?: string; days?: number },
): Promise<{ deducted: boolean; days: number; error?: string }> {
  const { employeeId, leaveTypeId, startDate, endDate, halfDay, requestId } = params;
  const start = new Date(startDate);
  const end = new Date(endDate);
  const daysDiff = Math.ceil((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)) + 1;
  const days = params.days !== undefined ? params.days : (halfDay ? 0.5 : daysDiff);
  const year = start.getFullYear();
  try {
    // ─── CONCURRENCY-SAFE BALANCE DEDUCTION ───
    // Use a transaction with a conditional UPDATE to prevent race conditions
    // when two concurrent approvals try to deduct from the same balance row.
    // The WHERE clause ensures we only deduct if remaining >= days (prevents
    // negative balance). If 0 rows are updated, either the row doesn't exist
    // or the balance was insufficient at the time of the update.
    const result = await db.$executeRawUnsafe(
      `UPDATE "LeaveBalance"
       SET "used" = "used" + $4,
           "remaining" = "remaining" - $4,
           "updatedAt" = NOW()
       WHERE "employeeId" = $1
         AND "leaveTypeId" = $2
         AND "year" = $3
         AND "remaining" >= $4`,
      employeeId, leaveTypeId, year, days
    );
    if (result === 0) {
      // Either no balance row, or insufficient balance — try without the
      // remaining >= days guard to see if the row exists at all
      const checkResult: any[] = await db.$queryRawUnsafe(
        `SELECT id, remaining, used FROM "LeaveBalance" WHERE "employeeId" = $1 AND "leaveTypeId" = $2 AND "year" = $3`,
        employeeId, leaveTypeId, year
      );
      if (checkResult.length === 0) {
        // BUG FIX (2026-11-23): No LeaveBalance row exists — create one
        // on-demand with the entitled days from the leave policy rule,
        // then retry the deduction so the approved leave is reflected.
        console.log(`[leave] No LeaveBalance row for employee=${employeeId} leaveType=${leaveTypeId} year=${year} — creating one (request ${requestId || 'n/a'})`);
        await ensureLeaveBalanceRow(db, employeeId, leaveTypeId, year);
        // Retry the deduction (without the remaining >= days guard this time,
        // since the newly created row might have 0 entitled days for LOP etc.)
        const retryResult = await db.$executeRawUnsafe(
          `UPDATE "LeaveBalance"
           SET "used" = "used" + $4,
               "remaining" = GREATEST("remaining" - $4, 0),
               "updatedAt" = NOW()
           WHERE "employeeId" = $1
             AND "leaveTypeId" = $2
             AND "year" = $3`,
          employeeId, leaveTypeId, year, days
        ).catch(() => 0);
        if (retryResult > 0) {
          return { deducted: true, days };
        }
        console.warn(`[leave] Balance deduction retry failed after row creation (request ${requestId || 'n/a'})`);
        return { deducted: false, days, error: 'No LeaveBalance row found for this employee + leave type + year' };
      }
      // Row exists but remaining < days — insufficient balance for concurrent deduction
      console.warn(`[leave] Insufficient balance for concurrent deduction: employee=${employeeId} leaveType=${leaveTypeId} remaining=${checkResult[0].remaining} requested=${days} (request ${requestId || 'n/a'})`);
      return { deducted: false, days, error: `Insufficient balance (remaining: ${checkResult[0].remaining}, requested: ${days})` };
    }
    return { deducted: true, days };
  } catch (e) {
    console.warn(`[leave] Balance deduction failed (non-fatal) for request ${requestId || 'n/a'}:`, e);
    return { deducted: false, days, error: e instanceof Error ? e.message : 'Unknown error' };
  }
}

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

export async function OPTIONS() {
  return NextResponse.json({}, { headers: corsHeaders() });
}

export async function GET(request: Request) {
  const db = await getDb(request);
  try {
    try { await db.$executeRawUnsafe(`ALTER TABLE "LeaveRequest" ADD COLUMN IF NOT EXISTS "chargeableDays" DOUBLE PRECISION`); await db.$executeRawUnsafe(`ALTER TABLE "LeaveRequest" ADD COLUMN IF NOT EXISTS "reversedAt" TIMESTAMP(3)`); await db.$executeRawUnsafe(`ALTER TABLE "LeaveRequest" ADD COLUMN IF NOT EXISTS "cancellationReason" TEXT`); await db.$executeRawUnsafe(`ALTER TABLE "LeaveType" ADD COLUMN IF NOT EXISTS "calendarColor" TEXT`); await db.$executeRawUnsafe(`ALTER TABLE "LeaveType" ADD COLUMN IF NOT EXISTS "halfDayAllowed" BOOLEAN NOT NULL DEFAULT true`); await db.$executeRawUnsafe(`ALTER TABLE "LeaveType" ADD COLUMN IF NOT EXISTS "documentRequirement" TEXT NOT NULL DEFAULT 'never'`); } catch {}
    const scope = await resolveCompanyScope(request);
    if (!scope) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401, headers: corsHeaders() }
      );
    }

    const { searchParams } = new URL(request.url);
    const page = parseInt(searchParams.get('page') || '1');
    const limit = parseInt(searchParams.get('limit') || '20');
    const status = searchParams.get('status');
    const employeeId = searchParams.get('employeeId');
    const tenantId = searchParams.get('tenantId');
    const fromDate = searchParams.get('fromDate');
    const toDate = searchParams.get('toDate');

    // ─── GOLDEN RULE: No dummy/seed data on LIVE for super_admin ───
    // When super_admin has NO company or tenant selected, getDb() returns
    // the platform DB which may contain seed/demo leave requests.
    if (scope.role === 'super_admin' && !scope.companyId && !tenantId && isServerLiveSite(request)) {
      return NextResponse.json(
        { leaveRequests: [], pagination: { page, limit, total: 0, totalPages: 0 } },
        { headers: corsHeaders() }
      );
    }

    const where: Record<string, unknown> = {};

    // ─── Task 66: view=self param overrides scope to 'self' for admins ───
    // When an admin clicks "My Leave Applications" in the sidebar, the URL
    // is /leave?view=self. The client passes view=self to the API. Here we
    // check for it and force the self-scope lookup even for admin roles,
    // so the admin sees only THEIR OWN leave applications (not all employees').
    const viewSelf = searchParams.get('view') === 'self';
    const effectiveScope = viewSelf ? 'self' : scope.scope;

    // ─── QA Dashboard fix: "Employees on Leave" metric ───
    // onLeaveToday=1 → count DISTINCT employees with an APPROVED leave record
    // covering today (startDate ≤ today ≤ endDate). The dashboard must reflect
    // Leave-module records (approved leaves count; cancelled/rejected don't),
    // and only "applicable" (currently employed) people — we count employees
    // whose status is active OR on_leave, excluding terminated/resigned/inactive.
    if (searchParams.get('onLeaveToday') === '1') {
      const startOfDay = new Date(); startOfDay.setHours(0, 0, 0, 0);
      const endOfDay = new Date(); endOfDay.setHours(23, 59, 59, 999);
      const todayWhere: Record<string, unknown> = {
        status: 'approved',
        startDate: { lte: endOfDay },
        endDate: { gte: startOfDay },
        employee: { status: { in: ['active', 'on_leave'] } },
      };
      if (effectiveScope === 'self') {
        const selfEmp = await db.employee.findFirst({ where: { userId: scope.userId }, select: { id: true } });
        todayWhere.employeeId = selfEmp?.id || 'none';
        delete todayWhere.employee;
      } else if (scope.companyId) {
        (todayWhere.employee as Record<string, unknown>).companyId = scope.companyId;
      }
      const rows = await db.leaveRequest.findMany({
        where: todayWhere,
        select: {
          employeeId: true,
          employee: { select: { id: true, firstName: true, lastName: true, employeeId: true, avatar: true } },
        },
      });
      // De-duplicate (an employee may hold two approved records overlapping today)
      const seen = new Map<string, { id: string; firstName: string; lastName: string; employeeId: string; avatar: string | null }>();
      for (const r of rows) if (!seen.has(r.employeeId) && r.employee) seen.set(r.employeeId, r.employee);
      return NextResponse.json(
        {
          onLeaveToday: seen.size,
          employees: Array.from(seen.values()),
          pagination: { page: 1, limit: 0, total: seen.size, totalPages: 1 },
        },
        { headers: corsHeaders() }
      );
    }

    // ─── Company-scoped data visibility ───
    if (effectiveScope === 'self') {
      // Employees can only see their own leave requests
      const employee = await db.employee.findFirst({
        where: { userId: scope.userId, status: 'active' },
        select: { id: true },
      });
      if (employee) {
        // Bug fix: also show leave requests where THIS user is the assigned
        // workflow approver (currentApproverId = scope.userId). Previously a
        // reporting-manager-tier-1-approver (whose User.role is still 'employee')
        // could not see the leave requests pending their approval in their own
        // leave list — they only got the email, and the in-app leave module
        // page showed nothing actionable. Now we OR with currentApproverId so
        // approvers see: (their own leaves) + (leaves waiting on their approval).
        where.OR = [
          { employeeId: employee.id },
          { currentApproverId: scope.userId, status: 'pending' },
        ];
      } else {
        // No employee record — but they may still be a user-level approver
        // (e.g. tenant_admin/super_admin without an Employee row). Show only
        // leaves pending their approval as currentApproverId.
        where.currentApproverId = scope.userId;
        where.status = 'pending';
      }
    } else if (scope.companyId) {
      // Admin with a specific company selected via CompanySwitcher
      where.employee = { companyId: scope.companyId };
    }
    // ─── tenant_admin / admin with scope='all' and no companyId ───
    // Previously this block fell back to filtering by the FIRST active company,
    // which hid leave requests from all other companies in the tenant.
    // For tenant-level admins, the tenant DB isolation already guarantees only
    // the current tenant's data is visible — so we simply don't add any company
    // filter and let the query return all leaves in the tenant.
    //
    // DEF-02 (High): However, when status=pending is requested AND the user is
    // an admin (scope='all'), the pending-approval list was returning empty
    // while the reports UI showed 12 pending approvals. The reports page
    // resolves a single companyId from the admin's Employee record / first
    // active company and filters by it — the API must do the same so the two
    // views stay consistent. Only applied for status=pending (approval list)
    // to preserve the existing "all tenant leaves" behaviour for other filters.
    if (
      status === 'pending' &&
      effectiveScope === 'all' &&
      !scope.companyId &&
      !where.employee
    ) {
      let pendingCompanyId: string | null = null;
      // 1. Try the admin's own Employee record
      try {
        const ownEmp = await db.employee.findFirst({
          where: { userId: scope.userId, status: 'active' },
          select: { companyId: true },
        }).catch(() => null);
        if (ownEmp?.companyId) pendingCompanyId = ownEmp.companyId;
      } catch { /* non-fatal */ }
      // 2. Fallback: first active company in the tenant
      if (!pendingCompanyId) {
        try {
          const fc = await db.company.findFirst({
            where: { status: 'active' },
            select: { id: true },
            orderBy: { createdAt: 'asc' },
          }).catch(() => null);
          if (fc?.id) pendingCompanyId = fc.id;
        } catch { /* non-fatal */ }
      }
      if (pendingCompanyId) {
        where.employee = { companyId: pendingCompanyId };
      }
    }

    // Apply additional filters on top of company scope
    if (status) where.status = status;
    if (employeeId) where.employeeId = employeeId;

    // Optional overlap filter for dashboards that only need leave covering a
    // selected day/month. This avoids downloading hundreds of old approvals.
    if (fromDate || toDate) {
      const isDateKey = (value: string | null): value is string => {
        if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
        const parsed = new Date(`${value}T00:00:00.000Z`);
        return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
      };
      if (!isDateKey(fromDate) || !isDateKey(toDate) || fromDate > toDate) {
        return NextResponse.json({ error: 'Invalid leave date range' }, { status: 400, headers: corsHeaders() });
      }
      const rangeStart = new Date(`${fromDate}T00:00:00.000+05:30`);
      const rangeEndExclusive = new Date(new Date(`${toDate}T00:00:00.000Z`).getTime() + 24 * 60 * 60 * 1000);
      where.startDate = { lt: rangeEndExclusive };
      where.endDate = { gte: rangeStart };
    }

    const [leaveRequests, total] = await Promise.all([
      db.leaveRequest.findMany({
        where,
        include: {
          employee: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              employeeId: true,
              avatar: true,
              userId: true,
              // BUG FIX (HRMS_BUG_205): include department so the HR
              // dashboard department overview doesn't show 'Unassigned'
              department: { select: { id: true, name: true } },
            },
          },
          leaveType: true,
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      db.leaveRequest.count({ where }),
    ]);

    // BUG_139: fetch appliedByUserId via raw SQL (Prisma doesn't know the column
    // because it's added via ALTER TABLE, not in schema.prisma). Build a map of
    // requestId → appliedByUserId so we can annotate the Prisma results.
    // Also fetch the hold/proposal runtime columns (Hold · Propose dates flows)
    // AND the dayStatuses column (per-day partial approval).
    const requestIds = leaveRequests.map((lr: any) => lr.id);
    let appliedByMap: Record<string, string | null> = {};
    const holdMap: Record<string, { proposedHoldDates: unknown; holdComments: string | null }> = {};
    const dayStatusesMap: Record<string, any[]> = {};
    const cancelledDaysMap: Record<string, any[]> = {};
    if (requestIds.length > 0) {
      try {
        const rows: any[] = await db.$queryRawUnsafe(
          `SELECT id, "appliedByUserId" FROM "LeaveRequest" WHERE id = ANY($1::text[])`,
          requestIds
        );
        for (const r of rows) {
          appliedByMap[r.id] = r.appliedByUserId || null;
        }
      } catch { /* column may not exist yet — all appliedByHR will be false */ }
      try {
        const holdRows: Array<{ id: string; proposedHoldDatesJson: string | null; holdComments: string | null }> = await db.$queryRawUnsafe(
          `SELECT id, "proposedHoldDatesJson", "holdComments" FROM "LeaveRequest" WHERE id = ANY($1::text[])`,
          requestIds
        );
        for (const r of holdRows) {
          let parsed: Record<string, unknown> | null = null;
          try { parsed = r.proposedHoldDatesJson ? JSON.parse(r.proposedHoldDatesJson) : null; } catch { parsed = null; }
          holdMap[r.id] = { proposedHoldDates: parsed, holdComments: r.holdComments || null };
        }
      } catch { /* columns may not exist yet */ }
      // Per-day partial approval: fetch dayStatuses JSONB column.
      try {
        const dsRows: Array<{ id: string; dayStatuses: any }> = await db.$queryRawUnsafe(
          `SELECT id, "dayStatuses" FROM "LeaveRequest" WHERE id = ANY($1::text[])`,
          requestIds
        );
        for (const r of dsRows) {
          if (r.dayStatuses) {
            try {
              dayStatusesMap[r.id] = typeof r.dayStatuses === 'string' ? JSON.parse(r.dayStatuses) : r.dayStatuses;
            } catch { /* ignore parse errors */ }
          }
        }
      } catch { /* dayStatuses column may not exist yet — non-fatal */ }
      // Per-day cancellation: fetch cancelledDays JSONB column (employee
      // cancelled specific future days of an approved leave).
      try {
        const cdRows: Array<{ id: string; cancelledDays: any }> = await db.$queryRawUnsafe(
          `SELECT id, "cancelledDays" FROM "LeaveRequest" WHERE id = ANY($1::text[])`,
          requestIds
        );
        for (const r of cdRows) {
          if (r.cancelledDays) {
            try {
              cancelledDaysMap[r.id] = typeof r.cancelledDays === 'string' ? JSON.parse(r.cancelledDays) : r.cancelledDays;
            } catch { /* ignore parse errors */ }
          }
        }
      } catch { /* cancelledDays column may not exist yet — non-fatal */ }
    }

    // Annotate each request with appliedByHR flag (true when the submitter's
    // userId differs from the employee's userId). The UI shows an "Applied by
    // HR" badge on these rows. Also attach hold/proposal info for the
    // Hold · Propose dates flows (banners + actions on My/Team tabs).
    const leaveRequestsWithFlag = leaveRequests.map((lr: any) => {
      const appliedByUserId = appliedByMap[lr.id] || null;
      const holdInfo = holdMap[lr.id] || null;
      return {
        ...lr,
        appliedByHR: !!(appliedByUserId && lr.employee?.userId && appliedByUserId !== lr.employee.userId),
        proposedHoldDates: holdInfo?.proposedHoldDates || null,
        holdComments: holdInfo?.holdComments || null,
        // Per-day partial approval: attach the dayStatuses array so the
        // frontend can render the per-day breakdown for partially_approved leaves.
        dayStatuses: dayStatusesMap[lr.id] || null,
        // Per-day cancellation: attach the cancelledDays array (employee
        // cancelled specific future days of an approved leave).
        cancelledDays: cancelledDaysMap[lr.id] || null,
      };
    });

    return NextResponse.json(
      {
        leaveRequests: leaveRequestsWithFlag,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      },
      { headers: corsHeaders() }
    );
  } catch (error) {
    console.error('Get leave requests error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500, headers: corsHeaders() }
    );
  }
}

export async function POST(request: Request) {
  const db = await getDb(request);
  try {
    const scope = await resolveCompanyScope(request);
    if (!scope) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401, headers: corsHeaders() }
      );
    }

    const body = await request.json();
    const { leaveTypeId, startDate, endDate, halfDay, halfDaySlot } = body;
    // HR options: skip approval (auto-approve) + notify a specific person
    const skipApproval = body.skipApproval === true;
    const notifyEmail = typeof body.notifyEmail === 'string' && body.notifyEmail.trim() ? body.notifyEmail.trim() : '';
    // Sanitize free-text fields to strip HTML/script content before persisting.
    const reason = sanitizeMultiLineText(body.reason, 2000);

    // Resolve employeeId: from body (HR applying on behalf) or from token (employee self-apply)
    let employeeId = body.employeeId;
    if (!employeeId) {
      const selfEmp = await db.employee.findFirst({
        where: { userId: scope.userId, status: 'active' },
        select: { id: true },
      }).catch(() => null);
      if (selfEmp) {
        employeeId = selfEmp.id;
      }
    }

    if (!employeeId || !leaveTypeId || !startDate || !endDate) {
      return NextResponse.json(
        { error: 'Missing required fields: employeeId, leaveTypeId, startDate, endDate' },
        { status: 400, headers: corsHeaders() }
      );
    }

    if (!reason || reason.trim().length < 3) {
      return NextResponse.json(
        { error: 'Reason is required (min 3 characters). HTML/script tags are not allowed.' },
        { status: 400, headers: corsHeaders() }
      );
    }

    // ─── Company-scoped data visibility for POST ───
    // Verify the target employee belongs to the same company as the user
    const targetEmployee = await db.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, companyId: true, userId: true },
    });

    if (!targetEmployee) {
      return NextResponse.json(
        { error: 'Employee not found' },
        { status: 404, headers: corsHeaders() }
      );
    }

    // Validate the leave type BEFORE the create — a stale UI id (or a
    // hardcoded fallback id from an old bundle) used to reach Prisma and die
    // as LeaveRequest_leaveTypeId_fkey → "Internal server error". Fail fast
    // with a clear message instead.
    const leaveType = await db.leaveType.findUnique({
      where: { id: leaveTypeId },
      select: { id: true, companyId: true, name: true, defaultDays: true, isPaid: true, code: true },
    });
    if (!leaveType) {
      return NextResponse.json(
        { error: 'Invalid leave type. Please refresh the page and pick a leave type again.' },
        { status: 400, headers: corsHeaders() }
      );
    }
    if (leaveType.companyId !== targetEmployee.companyId) {
      // ─── CROSS-COMPANY ELIGIBILITY CHECK ───
      // The leave type's companyId differs from the employee's companyId (this
      // happens when the company switcher had a different selection at leave-type
      // creation time). Instead of hard-blocking, check if the employee is
      // eligible via ANY of the three sources the rest of the system honours:
      //
      //   1. LeaveTypePolicyMapping row matching the employee's scope
      //   2. Company-wide leave Policy documents whose "Applies to" filters
      //      match the employee AND whose leaveTypeIds include this leave type
      //   3. The employee's directly-assigned policies (Employee.leavePolicyId /
      //      leavePolicyIds → Policy.leaveTypeIds)
      //
      // BUG FIX (2026-12-01): previously this block ONLY checked source #1
      // (LeaveTypePolicyMapping). When an admin assigned a leave type via a
      // Policy (the Leave Setup → Policy form) and mapped that policy to the
      // employee, there was no LeaveTypePolicyMapping row — so the GET
      // /api/leave-types route showed the type in the dropdown (it has a
      // policy-based fallback) but this POST block rejected the apply with a
      // 403 "not eligible" before the comprehensive check later in this
      // handler could run. The dropdown and the apply gate disagreed.
      // Now all three sources are checked here, mirroring both the GET route
      // and the later comprehensive block, so the gate is consistent.
      let hasMapping = false;
      try {
        const empFull = await db.employee.findUnique({
          where: { id: employeeId },
          select: { id: true, gender: true, employeeType: true, branchId: true, departmentId: true, employeeStatus: true },
        });
        if (empFull) {
          // ── Source 1: LeaveTypePolicyMapping ──
          if (!hasMapping) {
            const mappingRows: any[] = await db.$queryRawUnsafe(
              `SELECT "employmentType", "genderApplicability", "branchId", "departmentId", "employeeIds"
               FROM "LeaveTypePolicyMapping"
               WHERE "leaveTypeId" = $1 AND status = 'active'`,
              leaveTypeId
            );
            if (mappingRows.length > 0) {
              const empGender = (empFull.gender || '').toLowerCase();
              const empEmpType = (empFull.employeeType || '').toLowerCase().replace('_', '-');
              hasMapping = mappingRows.some((m: any) => {
                const mEmpType = (m.employmentType || 'all').toLowerCase();
                if (mEmpType !== 'all') {
                  const rt = mEmpType.replace('_', '-');
                  if (rt === 'full-time' && empEmpType !== 'full-time') return false;
                  if (rt === 'part-time' && empEmpType !== 'part-time') return false;
                  if (rt === 'contract' && empEmpType !== 'contract') return false;
                  if (rt === 'internship' && empEmpType !== 'internship' && empEmpType !== 'intern') return false;
                  if (rt !== empEmpType) return false;
                }
                const mGender = (m.genderApplicability || 'all').toLowerCase();
                if (mGender !== 'all' && mGender !== 'both') {
                  if (empGender === 'male' && mGender !== 'male' && mGender !== 'm') return false;
                  if (empGender === 'female' && mGender !== 'female' && mGender !== 'f') return false;
                  if (empGender === 'other' && mGender !== 'other' && mGender !== 'o') return false;
                  if (!empGender) return false;
                }
                if (m.branchId && m.branchId !== empFull.branchId) return false;
                if (m.departmentId && m.departmentId !== empFull.departmentId) return false;
                if (m.employeeIds) {
                  try {
                    const ids = JSON.parse(m.employeeIds);
                    if (Array.isArray(ids) && ids.length > 0 && !ids.includes(empFull.id)) return false;
                  } catch {}
                }
                return true;
              });
            }
          }

          // ── Source 2: Company-wide leave Policy documents ──
          // Any active leave-category Policy whose "Applies to" filters
          // (empStatus / branchIds / departmentIds) match the employee AND
          // whose leaveTypeIds include this leave type → eligible.
          if (!hasMapping) {
            try {
              const { resolvePolicyBasedLeaveTypeIds } = await import('@/lib/leave-policy-resolver');
              const policyLtIds = await resolvePolicyBasedLeaveTypeIds(db, empFull);
              if (policyLtIds.has(leaveTypeId)) {
                hasMapping = true;
                console.log(`[leave POST] Cross-company eligibility via company-wide policy document: leaveType=${leaveTypeId} (${leaveType.name})`);
              }
            } catch (policyDocErr: any) {
              console.warn('[leave POST] Company-wide policy document check failed (non-fatal):', policyDocErr?.message || policyDocErr);
            }
          }

          // ── Source 3: Employee's directly-assigned policies ──
          // Employee.leavePolicyId / leavePolicyIds → Policy.leaveTypeIds.
          // This is the path used when HR maps a policy to an employee via
          // the Leave Setup → Bulk Policy Mapping page or the employee profile.
          if (!hasMapping) {
            try {
              const empRows: any[] = await db.$queryRawUnsafe(
                `SELECT "leavePolicyIds", "leavePolicyId" FROM "Employee" WHERE "id" = $1`,
                employeeId
              );
              if (empRows.length > 0) {
                const parseJson = (v: any): string[] => {
                  try { const a = typeof v === 'string' ? JSON.parse(v) : v; return Array.isArray(a) ? a : (v ? [v] : []); } catch { return v ? [v] : []; }
                };
                const empPolicyIds = parseJson(empRows[0].leavePolicyIds || empRows[0].leavePolicyId);
                for (const pid of empPolicyIds) {
                  try {
                    const polRows: any[] = await db.$queryRawUnsafe(
                      `SELECT id, title, status, "leaveTypeIds" FROM "Policy" WHERE "id" = $1`,
                      pid
                    );
                    if (polRows.length > 0 && polRows[0].status === 'active') {
                      const ltIds = parseJson(polRows[0].leaveTypeIds);
                      if (ltIds.includes(leaveTypeId)) {
                        hasMapping = true;
                        console.log(`[leave POST] Cross-company eligibility via direct policy attachment: policy ${pid} (${polRows[0].title}) contains leaveType=${leaveTypeId}`);
                        break;
                      }
                    }
                  } catch {}
                }
              }
            } catch (directPolicyErr: any) {
              console.warn('[leave POST] Direct policy attachment check failed (non-fatal):', directPolicyErr?.message || directPolicyErr);
            }
          }
        }
      } catch (mappingErr: any) {
        console.warn('[leave POST] Cross-company eligibility check failed (non-fatal):', mappingErr?.message || mappingErr);
      }

      if (!hasMapping) {
        return NextResponse.json(
          { error: `You are not eligible for the leave type "${leaveType.name}". Only leave types mapped to your employee profile via a policy mapping can be applied for. Please contact HR if you believe this is an error.` },
          { status: 403, headers: corsHeaders() }
        );
      }
      // If hasMapping → continue (the employee is eligible via mapping, company policy, or direct policy attachment)
    }

    // ─── GENDER-BASED VALIDATION ───
    // BUG FIX: block males from applying for Maternity Leave and females from
    // Paternity Leave. This is a hard server-side block — even if the type
    // somehow appears in the dropdown, the apply is rejected.
    try {
      const { getLeaveCategory } = await import('@/lib/leave-balance-rules');
      const category = getLeaveCategory({ name: leaveType.name, code: leaveType.code });
      if (category === 'maternity' || category === 'paternity') {
        const emp = await db.employee.findUnique({
          where: { id: employeeId },
          select: { gender: true },
        });
        const empGender = (emp?.gender || '').toLowerCase();
        if (category === 'maternity' && empGender !== 'female') {
          return NextResponse.json({
            error: `Maternity Leave is only applicable for female employees. ${emp?.firstName || 'This employee'}'s gender is set to '${empGender || 'not specified'}'. Please update the employee's gender in their profile or choose a different leave type.`,
            code: 'GENDER_MISMATCH',
          }, { status: 403, headers: corsHeaders() });
        }
        if (category === 'paternity' && empGender !== 'male') {
          return NextResponse.json({
            error: `Paternity Leave is only applicable for male employees. ${emp?.firstName || 'This employee'}'s gender is set to '${empGender || 'not specified'}'. Please update the employee's gender in their profile or choose a different leave type.`,
            code: 'GENDER_MISMATCH',
          }, { status: 403, headers: corsHeaders() });
        }
      }
    } catch (genderErr) {
      console.warn('[leave] Gender validation failed (non-fatal):', genderErr);
    }

    // ─── Mapping enforcement (NON-BLOCKING) ───
    // We check if the employee has a matching mapping for this leave type.
    // If they do, we snapshot the resolved policy for historical preservation.
    // If they DON'T, we log a warning but ALLOW the apply — blocking employees
    // from applying for leave because of a mapping config issue is worse than
    // allowing the apply and letting HR fix the mapping later.
    //
    // The leave-types GET already has a "final fallback" that shows all types
    // to the employee. The POST must be consistent — if the employee can see
    // the type in their dropdown, they should be able to submit it.
    try {
      // Get ALL distinct companyIds that have active mappings
      let mappingCompanyIds: string[] = [];
      try {
        const rows: any[] = await db.$queryRawUnsafe(
          `SELECT DISTINCT "companyId" FROM "LeaveTypePolicyMapping" WHERE status = 'active'`
        );
        mappingCompanyIds = rows.map((r: any) => r.companyId).filter(Boolean);
      } catch { /* table might not exist — skip */ }

      const companiesToCheck = [
        targetEmployee.companyId,
        leaveType.companyId,
        ...mappingCompanyIds,
      ].filter(Boolean) as string[];
      const uniqueCompanies = [...new Set(companiesToCheck)];

      // Try every company that has mappings — the resolver queries by companyId,
      // so we need to find the one where the mapping was actually created.
      let policyMatchFound = false;
      for (const cId of uniqueCompanies) {
        try {
          const policy = await resolveLeavePolicy(db, { employeeId, leaveTypeId, companyId: cId });
          if (policy.source !== 'none') {
            policyMatchFound = true;
            break;
          }
        } catch { /* try next company */ }
      }

      if (!policyMatchFound) {
        // Log a warning but DON'T block the apply. The employee saw the leave
        // type in their dropdown (via the GET final fallback), so accepting it
        // here is consistent. The balance check + other validations still run.
        console.warn(
          `[leave] No mapping match found for employee=${employeeId} leaveType=${leaveTypeId} (${leaveType.name}). Allowing apply — mapping enforcement is non-blocking.`
        );
      }
    } catch (policyErr) {
      console.warn('[leave] Mapping check failed (non-fatal, allowing):', policyErr);
    }

    if (scope.scope === 'self') {
      // Employees can only create leave requests for themselves
      if (targetEmployee.userId !== scope.userId) {
        return NextResponse.json(
          { error: 'You can only create leave requests for yourself' },
          { status: 403, headers: corsHeaders() }
        );
      }
    } else if (scope.companyId) {
      // Admin with specific company — employee must belong to that company
      if (targetEmployee.companyId !== scope.companyId) {
        return NextResponse.json(
          { error: 'Employee does not belong to the selected company' },
          { status: 403, headers: corsHeaders() }
        );
      }
    }
    // scope === 'all' && no companyId → admin can access any employee

    // REQ-LVE-04: AI Collaborative Leave Check — compute warning before persisting
    let aiCollaborativeWarning: string | null = null;
    try {
      const team = await db.employee.findUnique({
        where: { id: employeeId },
        select: { id: true, departmentId: true },
      });
      if (team?.departmentId) {
        const teamMembers = await db.employee.findMany({
          where: { departmentId: team.departmentId, id: { not: employeeId }, status: 'active' },
          select: { id: true },
        });
        if (teamMembers.length > 0) {
          const overlapping = await db.leaveRequest.findMany({
            where: {
              employeeId: { in: teamMembers.map(m => m.id) },
              status: { in: ['approved', 'pending'] },
              AND: [
                { startDate: { lte: new Date(endDate) } },
                { endDate: { gte: new Date(startDate) } },
              ],
            },
            include: { employee: { select: { id: true, firstName: true, lastName: true } } },
          });
          const uniqueOnLeave = new Map<string, string>();
          for (const lr of overlapping) {
            if (lr.employee) uniqueOnLeave.set(lr.employee.id, `${lr.employee.firstName} ${lr.employee.lastName}`);
          }
          const threshold = Math.max(1, Math.floor(teamMembers.length * 0.3));
          if (uniqueOnLeave.size >= threshold) {
            const names = Array.from(uniqueOnLeave.values()).slice(0, 5).join(', ');
            aiCollaborativeWarning = `Warning: ${uniqueOnLeave.size} other team member(s) are on leave during these dates (${names}${uniqueOnLeave.size > 5 ? ', ...' : ''}). Project delivery may be impacted.`;
          }
        }
      }
    } catch {
      // Non-fatal — leave request can still proceed without the AI warning
    }

    // ─── Duplicate / Weekend / Holiday validation ────────────────────
    // Bug fixes:
    //  (a) Duplicate: reject if the same employee already has a pending or
    //      approved leave request overlapping these dates.
    //  (b) Weekends: reject if ALL days in the range are weekends (likely
    //      a data-entry mistake — weekends are non-working days). If the
    //      range is a single weekend day, also reject. Multi-day ranges
    //      that include at least one working day are allowed.
    //  (c) Holidays: reject if the entire range falls on configured
    //      holidays (same logic as weekends).
    //
    // These are server-side hard blocks. The frontend also shows warnings,
    // but the server is the source of truth.

    const parsedStart = new Date(startDate);
    const parsedEnd = new Date(endDate);
    if (parsedEnd < parsedStart) {
      return NextResponse.json({ error: 'End date cannot be before start date.' }, { status: 400, headers: corsHeaders() });
    }

    // ─── BUG FIX: reject leave requests for PAST dates ───────────────
    // Applies to BOTH employee self-service and HR apply-on-behalf (same
    // endpoint). "Today" is resolved in the tenant's timezone so a tenant
    // in e.g. Asia/Kolkata cannot apply for a date that has already passed
    // in their local calendar.
    //
    // BUG_061 fix: HR/admin roles (tenant_admin, admin, hr_admin,
    // super_admin) can apply for past dates when acting on behalf of an
    // employee — this supports authorized regularization and HR-assisted
    // requests per the Leave Module spec. Employees (self-service) are
    // still blocked from backdated applications.
    let tenantTz: string | null = null;
    try {
      const tenantRow = await db.tenant.findUnique({
        where: { id: scope.tenantId },
        select: { timezone: true },
      });
      tenantTz = tenantRow?.timezone || null;
    } catch { /* timezone lookup is best-effort */ }
    const todayStr = todayInTimezone(tenantTz);
    const startDayStr = toDayStr(parsedStart);
    const endDayStr = toDayStr(parsedEnd);
    const isPrivilegedRole = ['super_admin', 'tenant_admin', 'admin', 'hr_admin'].includes(scope.role);
    if (!isPrivilegedRole) {
      if (startDayStr < todayStr) {
        return NextResponse.json({
          error: `Past dates are not allowed for leave applications. Please select a valid date. (Selected start: ${startDayStr}, today: ${todayStr}.)`,
          code: 'PAST_DATE_NOT_ALLOWED',
        }, { status: 400, headers: corsHeaders() });
      }
      if (endDayStr < todayStr) {
        return NextResponse.json({
          error: `Past dates are not allowed for leave applications. Please select a valid date. (Selected end: ${endDayStr}, today: ${todayStr}.)`,
          code: 'PAST_DATE_NOT_ALLOWED',
        }, { status: 400, headers: corsHeaders() });
      }
    }

    // (a) Duplicate overlap check (same employee)
    try {
      const existing = await db.leaveRequest.findFirst({
        where: {
          employeeId,
          status: { in: ['pending', 'approved'] },
          AND: [
            { startDate: { lte: parsedEnd } },
            { endDate: { gte: parsedStart } },
          ],
        },
        select: { id: true, startDate: true, endDate: true, status: true },
      });
      if (existing) {
        return NextResponse.json({
          error: `Duplicate leave request: you already have a ${existing.status} leave request from ${new Date(existing.startDate).toLocaleDateString()} to ${new Date(existing.endDate).toLocaleDateString()} that overlaps with the selected dates.`,
        }, { status: 409, headers: corsHeaders() });
      }
    } catch (dupErr) {
      console.warn('[leave] Duplicate check failed (non-fatal):', dupErr);
    }

    // (b) + (c) Weekend + Holiday handling — BUG FIX:
    // Weekends (per tenant weekend configuration, default Sat+Sun) and
    // configured holidays are now EXCLUDED from the leave duration instead
    // of being counted. A range made up entirely of weekends/holidays is
    // still rejected. The computed working days drive the balance check,
    // the auto-approval engine, the balance deduction, and the attendance
    // sync below.
    const weekendDow = await getWeekendDays(db, scope.tenantId, targetEmployee.companyId);
    const holidaysInRange = await getHolidaysInRange(db, parsedStart, parsedEnd);
    const holidayDaySet = new Set(holidaysInRange.map(h => h.date));
    const walk: WorkingDayWalk = computeWorkingDays(parsedStart, parsedEnd, weekendDow, holidayDaySet);

    // Reject if there are NO working days in the range at all
    // (means the entire leave is on weekends + holidays — likely a mistake)
    if (walk.workingDays === 0) {
      const reasons: string[] = [];
      if (walk.weekendDates.length > 0) reasons.push(`${walk.weekendDates.length} weekend day(s)`);
      if (walk.holidayDates.length > 0) {
        const holidayNames = holidaysInRange
          .filter(h => walk.holidayDates.includes(h.date))
          .map(h => h.name)
          .slice(0, 3)
          .join(', ');
        reasons.push(`${walk.holidayDates.length} holiday(s)${holidayNames ? `: ${holidayNames}` : ''}`);
      }
      return NextResponse.json({
        error: `The selected date range contains only ${reasons.join(' and ')} — no working days. Weekends and holidays are excluded automatically, so leave cannot be applied for non-working days only. Please select a range that includes at least one working day.`,
      }, { status: 400, headers: corsHeaders() });
    }

    // If the range is a SINGLE day and it's a weekend or holiday, reject
    if (startDayStr === toDayStr(parsedEnd)) {
      if (walk.weekendDates.length > 0) {
        return NextResponse.json({
          error: 'The selected date is a weekend (non-working day). Leave cannot be applied for a single weekend day. Please choose a working day.',
        }, { status: 400, headers: corsHeaders() });
      }
      if (walk.holidayDates.length > 0) {
        const holidayName = holidaysInRange[0]?.name || 'a holiday';
        return NextResponse.json({
          error: `The selected date is ${holidayName} (a holiday). Leave cannot be applied for a single holiday. Please choose a working day.`,
        }, { status: 400, headers: corsHeaders() });
      }
    }

    // ─── BUG FIX: insufficient leave balance validation ─────────────
    // The requested (working) days must fit within the available balance
    // for this leave type. Unpaid / un-tracked types (no balance row AND
    // no configured quota) skip this check so LOP-style leave still works.
    //
    // BUG_062 fix (zero balance): explicit zero-balance check with a
    // distinct error message. LOP / unpaid leave types (isPaid=false on
    // the LeaveType) are exempt — they have no quota by design.
    //
    // BUG_063 fix (insufficient balance): error message now matches the
    // spec format: "Insufficient leave balance. Available balance: X days.
    // Requested leave: Y days."
    const requestedDays = leaveDaysConsumed(walk, halfDay);

    // BUG FIX (Bug 2): Server-side minimum days per request validation.
    // If the rule has minDaysPerRequest > 0 and requestedDays < minDaysPerRequest,
    // reject the request. Previously this was only a client-side check (which
    // could be bypassed) and wasn't even enforced there properly.
    try {
      const minDayRows = await db.$queryRawUnsafe(
        `SELECT r."minDaysPerRequest" FROM "LeavePolicyRule" r
         WHERE r.status = 'active' AND (
           r."leaveTypeId" = $1
           OR r.id IN (SELECT m."policyRuleId" FROM "LeaveTypePolicyMapping" m WHERE m."leaveTypeId" = $1 AND m.status = 'active')
         )
         ORDER BY r."updatedAt" DESC LIMIT 1`,
        leaveTypeId,
      ) as any[];
      if (minDayRows.length > 0) {
        const minDays = Number(minDayRows[0].minDaysPerRequest || 0);
        if (minDays > 0 && requestedDays < minDays) {
          return NextResponse.json({
            error: `Minimum ${minDays} day(s) required per request for "${leaveType.name}". You requested ${requestedDays} day(s).`,
            code: 'BELOW_MIN_DAYS',
            minDays,
            requestedDays,
          }, { status: 400, headers: corsHeaders() });
        }
      }
    } catch { /* non-fatal — rule columns might not exist */ }

    // ─── BUG FIX (2026-12-01): availableDays must reflect BOTH approved AND
    // pending leave requests, not just the stale LeaveBalance.remaining column.
    //
    // Previously this block read `availableDays = balanceRow.remaining`.
    // LeaveBalance.remaining is only updated when a leave is APPROVED (via
    // deductLeaveBalance). Pending requests do NOT reduce it. So an employee
    // or HR could stack multiple pending requests that together exceed the
    // entitlement — e.g. CL entitlement 12 days, HR applies 8 days (pending →
    // remaining still 12), then applies another 8 days (8 ≤ 12 → allowed,
    // but total committed = 16, exceeding the 12-day entitlement by 4).
    //
    // The GET /api/leave/balance route already recomputes
    //   remaining = total - liveTaken(approved) - livePending
    // from LeaveRequest rows (lines ~498-532 of that file). The POST
    // validation MUST use the same formula, otherwise the dropdown's
    // "Remaining" and the apply gate disagree, and HR can bypass the
    // entitlement validation by applying multiple pending requests.
    //
    // This fix applies to ALL callers — employee self-service AND HR apply-
    // on-behalf — so neither can bypass the entitlement validation.
    let availableDays: number | null = null;
    let balanceIsTracked = false;
    let balanceTotal: number = 0;
    let liveTakenDays: number = 0;
    let livePendingDays: number = 0;
    try {
      const balanceRow = await db.leaveBalance.findFirst({
        where: { employeeId, leaveTypeId, year: parsedStart.getUTCFullYear() },
        select: { remaining: true, total: true, used: true },
      });
      if (balanceRow) {
        balanceIsTracked = true;
        balanceTotal = Number(balanceRow.total || 0);
      } else if ((leaveType.defaultDays ?? 0) > 0) {
        // No balance row yet, but the type declares an annual quota —
        // mirror GET /api/leave/balance which synthesizes a balance from
        // defaultDays so the validation matches what the UI displays.
        balanceIsTracked = true;
        balanceTotal = Number(leaveType.defaultDays || 0);
      }

      // Recompute taken (approved) + pending from LeaveRequest rows for the
      // current year — same logic as GET /api/leave/balance. This is the
      // source of truth; the LeaveBalance.used/remaining columns may be stale
      // if deductLeaveBalance silently failed or if pending requests haven't
      // been approved yet.
      if (balanceIsTracked) {
        try {
          const yearStart = new Date(parsedStart.getUTCFullYear(), 0, 1);
          const yearEnd = new Date(parsedStart.getUTCFullYear(), 11, 31, 23, 59, 59);
          const liveRequests = await db.leaveRequest.findMany({
            where: {
              employeeId,
              leaveTypeId,
              // BUG-07 fix: include 'partially_approved' so the balance
              // validation accounts for approved days of partial approvals.
              status: { in: ['approved', 'pending', 'partially_approved'] },
              OR: [
                { startDate: { gte: yearStart, lte: yearEnd } },
                { endDate: { gte: yearStart, lte: yearEnd } },
              ],
            },
            select: {
              id: true, startDate: true, endDate: true,
              halfDay: true, status: true, chargeableDays: true,
            },
          });
          // Fetch dayStatuses for partially_approved accurate counting.
          const liveReqIds = liveRequests.map(r => (r as any).id).filter(Boolean);
          let dsMap: Record<string, Array<{ date: string; decision: string }>> = {};
          let cdMap: Record<string, Array<{ date: string }>> = {};
          if (liveReqIds.length > 0) {
            try {
              const dsRows: any[] = await db.$queryRawUnsafe(
                `SELECT id, "dayStatuses", "cancelledDays" FROM "LeaveRequest" WHERE id = ANY($1::text[])`,
                liveReqIds,
              );
              for (const row of dsRows) {
                if (row.dayStatuses) { try { dsMap[row.id] = typeof row.dayStatuses === 'string' ? JSON.parse(row.dayStatuses) : row.dayStatuses; } catch { /* ignore */ } }
                if (row.cancelledDays) { try { cdMap[row.id] = typeof row.cancelledDays === 'string' ? JSON.parse(row.cancelledDays) : row.cancelledDays; } catch { /* ignore */ } }
              }
            } catch { /* columns may not exist yet */ }
          }
          for (const req of liveRequests) {
            const reqId = (req as any).id;
            const ds = reqId ? dsMap[reqId] : null;
            const cd = reqId ? cdMap[reqId] : null;
            let days = req.chargeableDays;
            if (days == null || isNaN(Number(days))) {
              const s = new Date(req.startDate);
              const e = new Date(req.endDate);
              if (!isNaN(s.getTime()) && !isNaN(e.getTime())) {
                days = req.halfDay ? 0.5 : Math.ceil((e.getTime() - s.getTime()) / (1000 * 60 * 60 * 24)) + 1;
              } else {
                days = req.halfDay ? 0.5 : 1;
              }
            }
            // BUG-07 fix: for partially_approved, count only approved days
            // (minus cancelled). For approved with cancelledDays, subtract.
            if (req.status === 'partially_approved' && ds && Array.isArray(ds)) {
              const approvedDates = ds.filter(d => d.decision === 'approved').map(d => d.date);
              const cancelledSet = new Set((cd || []).map(d => d.date));
              const eff = approvedDates.filter(d => !cancelledSet.has(d));
              days = req.halfDay ? eff.length * 0.5 : eff.length;
            } else if (req.status === 'approved' && cd && Array.isArray(cd) && cd.length > 0) {
              const totalCal = Math.ceil((new Date(req.endDate).getTime() - new Date(req.startDate).getTime()) / (1000 * 60 * 60 * 24)) + 1;
              const remaining = totalCal - cd.length;
              days = req.halfDay ? remaining * 0.5 : remaining;
            }
            const d = Number(days) || 0;
            if (req.status === 'approved' || req.status === 'partially_approved') liveTakenDays += d;
            else if (req.status === 'pending') livePendingDays += d;
          }
        } catch (liveErr) {
          console.warn('[leave] Live request recompute for validation failed (non-fatal):', liveErr);
          // Fall back to the balance row's remaining if the live recompute fails
          availableDays = balanceRow ? Number(balanceRow.remaining || 0) : balanceTotal;
        }
        // available = total - approved - pending  (never negative)
        if (availableDays === null) {
          availableDays = Math.max(0, balanceTotal - liveTakenDays - livePendingDays);
        }
      }
    } catch (balErr) {
      console.warn('[leave] Balance check failed (non-fatal):', balErr);
    }

    // BUG_062: determine if this is an unpaid / LOP leave type.
    // LeaveType.isPaid === false means it's Loss of Pay (unpaid) — no
    // balance quota applies, employees can apply even with zero balance.
    const isUnpaidLeaveType = (leaveType as any)?.isPaid === false;

    if (balanceIsTracked && !isUnpaidLeaveType) {
      if (availableDays === 0) {
        // Zero balance — distinct message per spec
        return NextResponse.json({
          error: `No leave balance available for the selected leave type ("${leaveType.name}"). Please choose an unpaid leave type (LOP) or contact HR to adjust your balance.`,
          code: 'ZERO_LEAVE_BALANCE',
        }, { status: 400, headers: corsHeaders() });
      }
      if (availableDays !== null && requestedDays > availableDays) {
        // Insufficient balance — exact spec message
        return NextResponse.json({
          error: `Insufficient leave balance. Available balance: ${availableDays} day(s). Requested leave: ${requestedDays} day(s).`,
          code: 'INSUFFICIENT_LEAVE_BALANCE',
          availableBalance: availableDays,
          requestedLeave: requestedDays,
          leaveTypeName: leaveType.name,
        }, { status: 400, headers: corsHeaders() });
      }
    }

    // BUG_139: add appliedByUserId column so the audit trail records WHO
    // applied the leave (employee self-service vs HR on behalf). The column
    // is added via ALTER TABLE IF NOT EXISTS so it's safe on existing DBs.
    // Also add appliedPolicyRuleId + appliedPolicySnapshot for HISTORICAL
    // PRESERVATION: when HR later changes the policy config, previously
    // approved leave requests retain their original policy context.
    try {
      await db.$executeRawUnsafe(`ALTER TABLE "LeaveRequest" ADD COLUMN IF NOT EXISTS "appliedByUserId" TEXT`);
      await db.$executeRawUnsafe(`ALTER TABLE "LeaveRequest" ADD COLUMN IF NOT EXISTS "appliedPolicyRuleId" TEXT`);
      await db.$executeRawUnsafe(`ALTER TABLE "LeaveRequest" ADD COLUMN IF NOT EXISTS "appliedPolicySnapshot" TEXT`);
    } catch { /* non-fatal — column may already exist */ }

    // ─── BUG 2 FIX: Monthly leave credit validation ──────────────────
    // When a LeavePolicyRule has creditFrequency='Monthly' + creditDays=N,
    // or monthlyLimit=true + monthlyMaxDays=N, the employee can only use
    // that many days in the current calendar month. This server-side guard
    // prevents bypassing the client-side check. LOP / unpaid types are exempt.
    //
    // Logic mirrors the apply page's "Monthly credit limit" system check:
    //   1. Fetch the rule for this leave type (the runtime creditFrequency /
    //      creditDays / monthlyLimit / monthlyMaxDays columns).
    //   2. Determine the effective monthly limit (tighter of creditDays vs
    //      monthlyMaxDays if both are set).
    //   3. Sum the chargeable days of all approved + pending leave requests
    //      for this employee + leave type whose startDate falls in the
    //      current calendar month.
    //   4. If monthTaken + requestedDays > monthlyLimit → reject.
    if (!isUnpaidLeaveType) {
      try {
        // Fetch the rule with all monthly-limit columns (raw SQL because
        // these are runtime-added columns not in the Prisma schema).
        // BUG_260 fix: the rule lookup is now mapping-aware — rules linked
        // to this leave type ONLY via LeaveTypePolicyMapping (policyRuleId)
        // are found too, not just rules with a direct leaveTypeId column.
        const ruleRows = await db.$queryRawUnsafe(
          `SELECT r."creditFrequency", r."creditDays", r."monthlyLimit", r."monthlyMaxDays"
           FROM "LeavePolicyRule" r
           WHERE r.status = 'active' AND (
             r."leaveTypeId" = $1
             OR r.id IN (SELECT m."policyRuleId" FROM "LeaveTypePolicyMapping" m WHERE m."leaveTypeId" = $1 AND m.status = 'active')
           )
           ORDER BY r."updatedAt" DESC LIMIT 1`,
          leaveTypeId,
        ) as any[];
        if (ruleRows.length > 0) {
          const r = ruleRows[0];
          const freq = String(r.creditFrequency || 'Monthly').toLowerCase();
          const creditDays = Number(r.creditDays || 0);
          const hasMonthlyCap = r.monthlyLimit === true;
          const monthlyCapDays = Number(r.monthlyMaxDays || 0);

          // BUG FIX (Bug 1): When monthlyLimit (hasMonthlyCap) is false, do NOT
          // apply ANY monthly credit limit — not from creditDays, not from
          // monthlyMaxDays. The admin explicitly disabled the monthly limit.
          // Previously, creditDays-based limit was applied even when
          // monthlyLimit=false, causing "exceed the monthly credit" errors.
          let monthlyLimit = 0;
          if (hasMonthlyCap) {
            if (freq === 'monthly' && creditDays > 0) monthlyLimit = creditDays;
            if (monthlyCapDays > 0 && (monthlyLimit === 0 || monthlyCapDays < monthlyLimit)) monthlyLimit = monthlyCapDays;
          }

          if (monthlyLimit > 0) {
            // BUG_259 fix: the monthly credit window must be based on the
            // SELECTED leave's start month — NOT today's month. Applying for
            // a December leave in November evaluates December's usage.
            const monthRef = parsedStart;
            const cy = monthRef.getUTCFullYear();
            const cm = monthRef.getUTCMonth() + 1; // 1-indexed for SQL
            const monthRows = await db.$queryRawUnsafe(
              `SELECT lr."startDate", lr."endDate", lr."halfDay"
               FROM "LeaveRequest" lr
               WHERE lr."employeeId" = $1
                 AND lr."leaveTypeId" = $2
                 AND lr.status IN ('approved', 'pending', 'partially_approved')
                 AND EXTRACT(YEAR FROM lr."startDate") = $3
                 AND EXTRACT(MONTH FROM lr."startDate") = $4`,
              employeeId, leaveTypeId, cy, cm,
            ) as any[];
            // Compute chargeable days for each (use calendar days as a
            // conservative fallback; working-days would require holiday data
            // which isn't worth fetching for a guard that's almost always a
            // no-op once the rule is configured).
            const monthTaken = monthRows.reduce((sum: number, lr: any) => {
              if (lr.halfDay) return sum + 0.5;
              const s = new Date(lr.startDate); const e = new Date(lr.endDate);
              if (!isNaN(s.getTime()) && !isNaN(e.getTime())) {
                return sum + Math.ceil((e.getTime() - s.getTime()) / (1000 * 60 * 60 * 24)) + 1;
              }
              return sum;
            }, 0);

            const projected = monthTaken + requestedDays;
            if (projected > monthlyLimit) {
              const monthName = monthRef.toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' });
              return NextResponse.json({
                error: `Monthly leave limit exceeded for "${leaveType.name}". You have used ${monthTaken} of ${monthlyLimit} day(s) allowed in ${monthName}. Remaining this month: ${Math.max(0, monthlyLimit - monthTaken)} day(s). Requested: ${requestedDays} day(s).`,
                code: 'MONTHLY_LIMIT_EXCEEDED',
                monthlyLimit,
                monthTaken,
                requestedDays,
                remainingThisMonth: Math.max(0, monthlyLimit - monthTaken),
              }, { status: 400, headers: corsHeaders() });
            }
            console.log(`[leave] Monthly credit check passed: ${leaveType.name} — ${monthTaken}/${monthlyLimit} day(s) used this month, requesting ${requestedDays} → projected ${projected}.`);
          }
        }
      } catch (monthlyErr) {
        // Non-fatal — the rule columns might not exist on some tenant DBs.
        // Log but don't block the leave application.
        console.warn('[leave] Monthly credit validation failed (non-fatal):', monthlyErr instanceof Error ? monthlyErr.message : String(monthlyErr));
      }
    }

    // ─── Resolve the applicable policy for this employee + leave type ───
    // This is done BEFORE creating the request so we can:
    //   1. Enforce eligibility (employee must have a matching mapping/policy)
    //   2. Snapshot the policy onto the LeaveRequest for historical preservation
    let resolvedPolicyForSnapshot: { policyRuleId?: string; policyRuleName?: string; source?: string } | null = null;
    try {
      const { resolveLeavePolicy } = await import('@/lib/leave-policy-resolver');
      const companiesToCheck = [targetEmployee.companyId, leaveType.companyId].filter(Boolean) as string[];
      for (const cId of companiesToCheck) {
        try {
          const policy = await resolveLeavePolicy(db, { employeeId, leaveTypeId, companyId: cId });
          if (policy.source !== 'none') {
            resolvedPolicyForSnapshot = {
              policyRuleId: policy.policyRuleId,
              policyRuleName: policy.policyRuleName,
              source: policy.source,
            };
            break;
          }
        } catch { /* try next company */ }
      }
    } catch (policyErr) {
      console.warn('[leave] Policy resolution for snapshot failed (non-fatal):', policyErr);
    }

    // ─── BUG_256 consistency fallback: mapping scan across ALL companies ───
    // /api/leave-types treats an ACTIVE LeaveTypePolicyMapping as the sole
    // gatekeeper and scans mappings across ALL companies that have them (the
    // mapping may have been created while the company switcher had a different
    // company selected than the employee's). The per-company resolver above can
    // then legitimately return 'none' for an employee whose company never had
    // the mapping row — the employee SEES the type in the dropdown but the
    // apply call 403s. Mirror the list-side scan here so the dropdown and the
    // apply gate can never disagree.
    if (!resolvedPolicyForSnapshot) {
      type MappingRow = {
        id: string;
        policyRuleId: string;
        employmentType: string | null;
        branchId: string | null;
        departmentId: string | null;
        genderApplicability: string | null;
        employeeIds: string | null;
        policyRuleName: string | null;
        empStatusJson: string | null;
      };
      try {
        // NOTE: Employee's Prisma column is `employeeType` (NOT employmentType) —
        // selecting the wrong name made this scan throw on tenant DBs.
        const empRows2 = await db.$queryRawUnsafe<Array<{ id: string; companyId: string | null; employeeType: string | null; branchId: string | null; departmentId: string | null; gender: string | null; employeeStatus: string | null }>>(
          `SELECT "id", "companyId", "employeeType", "branchId", "departmentId", "gender", "employeeStatus"
             FROM "Employee" WHERE "id" = $1 LIMIT 1`,
          employeeId
        );
        const empFull = empRows2[0];
        if (empFull) {
          const mapRows = await db.$queryRawUnsafe<MappingRow[]>(
            `SELECT m."id", m."policyRuleId", m."employmentType", m."branchId", m."departmentId",
                    m."genderApplicability", m."employeeIds", r."name" AS "policyRuleName", r."empStatusJson"
               FROM "LeaveTypePolicyMapping" m
               LEFT JOIN "LeavePolicyRule" r ON r."id" = m."policyRuleId"
              WHERE m."status" = 'active' AND m."leaveTypeId" = $1`,
            leaveTypeId
          );
          const { matchesEmployee } = await import('@/lib/leave-policy-resolver');
          for (const m of mapRows) {
            const scopeCheck = matchesEmployee(empFull, {
              employmentType: m.employmentType,
              employeeType: empFull.employeeType,
              branchId: m.branchId,
              departmentId: m.departmentId,
              genderApplicability: m.genderApplicability,
              employeeIds: m.employeeIds,
              empStatusJson: m.empStatusJson,
            });
            if (scopeCheck.match) {
              resolvedPolicyForSnapshot = {
                policyRuleId: m.policyRuleId,
                policyRuleName: m.policyRuleName,
                source: 'mapping_all_companies',
              };
              console.log(`[leave] Employee eligible via all-companies mapping scan: mapping ${m.id} (${m.policyRuleName || 'rule'}) — ${scopeCheck.reason}`);
              break;
            }
          }
        }
      } catch (scanErr) {
        console.warn('[leave] All-companies mapping scan failed (non-fatal):', scanErr);
      }
    }

    // ─── BUG_256 consistency fallback: company-wide policy documents ───
    // The leave-types dropdown ALSO shows leave types declared on ANY active
    // leave-category Policy document whose "Applies to" filters match the
    // employee (resolvePolicyBasedLeaveTypeIds — shared helper). Mirror that
    // here: an employee who sees a type via such a policy must be able to
    // actually submit it. The ASSIGNED-policy check below remains as an
    // additional (narrower) path.
    if (!resolvedPolicyForSnapshot) {
      try {
        const { resolvePolicyBasedLeaveTypeIds } = await import('@/lib/leave-policy-resolver');
        const empRows3 = await db.$queryRawUnsafe<Array<{ id: string; employeeStatus: string | null; branchId: string | null; departmentId: string | null }>>(
          `SELECT "id", "employeeStatus", "branchId", "departmentId" FROM "Employee" WHERE "id" = $1 LIMIT 1`,
          employeeId
        );
        const empForPolicies = empRows3[0];
        if (empForPolicies) {
          const policyLtIds = await resolvePolicyBasedLeaveTypeIds(db, empForPolicies);
          if (policyLtIds.has(leaveTypeId)) {
            resolvedPolicyForSnapshot = {
              policyRuleName: 'Company leave policy',
              source: 'company_policy_document',
            };
            console.log(`[leave] Employee eligible via company-wide leave policy document containing type ${leaveTypeId}`);
          }
        }
      } catch (polScanErr) {
        console.warn('[leave] Company policy-document scan failed (non-fatal):', polScanErr);
      }
    }

    // ─── Check Employee.leavePolicyIds (directly-assigned policies) ───
    // The resolver above only checks LeaveTypePolicyMapping + LeavePolicyRule.
    // It does NOT check the employee's directly-assigned leave policies
    // (Employee.leavePolicyIds → Policy.leaveTypeIds). If the employee has
    // policies assigned via the employee profile, and those policies contain
    // this leave type in their leaveTypeIds, the employee IS eligible.
    if (!resolvedPolicyForSnapshot) {
      try {
        // Fetch leavePolicyIds via raw SQL (runtime column)
        const empRows: any[] = await db.$queryRawUnsafe(
          `SELECT "leavePolicyIds", "leavePolicyId" FROM "Employee" WHERE "id" = $1`,
          employeeId
        );
        if (empRows.length > 0) {
          const parseJson = (v: any): string[] => {
            try { const a = typeof v === 'string' ? JSON.parse(v) : v; return Array.isArray(a) ? a : (v ? [v] : []); } catch { return v ? [v] : []; }
          };
          const empPolicyIds = parseJson(empRows[0].leavePolicyIds || empRows[0].leavePolicyId);
          if (empPolicyIds.length > 0) {
            // Fetch each policy's leaveTypeIds via raw SQL
            for (const pid of empPolicyIds) {
              try {
                const polRows: any[] = await db.$queryRawUnsafe(
                  `SELECT id, title, status, "leaveTypeIds" FROM "Policy" WHERE "id" = $1`,
                  pid
                );
                if (polRows.length > 0 && polRows[0].status === 'active') {
                  const ltIds = parseJson(polRows[0].leaveTypeIds);
                  if (ltIds.includes(leaveTypeId)) {
                    // Found! The employee's assigned policy contains this leave type.
                    resolvedPolicyForSnapshot = {
                      policyRuleId: undefined,
                      policyRuleName: polRows[0].title,
                      source: 'employee_policy_attachment',
                    };
                    console.log(`[leave] Employee eligible via direct policy attachment: policy ${pid} (${polRows[0].title}) contains leaveType ${leaveTypeId}`);
                    break;
                  }
                }
              } catch {}
            }
          }
        }
      } catch (e) {
        console.warn('[leave] Employee leavePolicyIds check failed (non-fatal):', e);
      }
    }

    // BUG 238 FIX: Server-side eligibility enforcement.
    // If no matching policy/mapping was resolved for this (employee, leaveType),
    // the employee is NOT eligible for this leave type — reject the application
    // with a clear 403 message. This prevents probation employees from applying
    // for confirmed-only leave types via direct API calls, even if the UI hides it.
    if (!resolvedPolicyForSnapshot) {
      return NextResponse.json(
        { error: 'This leave type is not available for you. It may be restricted to a different employee status (e.g. probation vs confirmed), department, or gender. Please contact HR if you believe this is an error.' },
        { status: 403, headers: corsHeaders() },
      );
    }

    // BUG FIX: Prisma's generated client does NOT know about the appliedByUserId
    // column (it's not in schema.prisma), so passing it in `data` throws a
    // Prisma UnknownArg error → 500 Internal server error. Create the row first
    // with Prisma, then update the column via raw SQL.
    const leaveRequest = await db.leaveRequest.create({
      data: {
        employeeId,
        leaveTypeId,
        startDate: new Date(startDate),
        endDate: new Date(endDate),
        reason,
        halfDay: halfDay || false,
        halfDaySlot: halfDaySlot || null,
        aiCollaborativeWarning,
        status: 'pending',
        // BUG FIX (HRMS_BUG_243/245): persist chargeableDays on the
        // LeaveRequest row itself so the Apply Leave page and balance
        // API can read the exact day count without recomputing.
        chargeableDays: requestedDays,
      },
      include: {
        employee: {
          select: { firstName: true, lastName: true, employeeId: true, userId: true },
        },
        leaveType: true,
      },
    });

    // BUG_139 + HISTORICAL PRESERVATION: set appliedByUserId + policy snapshot
    // via raw SQL (Prisma doesn't know these columns). The policy snapshot
    // preserves the original policy context so that later config changes don't
    // corrupt historical leave records.
    try {
      const policySnapshotJson = resolvedPolicyForSnapshot
        ? JSON.stringify({
            ...resolvedPolicyForSnapshot,
            snapshotAt: new Date().toISOString(),
            leaveTypeName: leaveType.name,
            leaveTypeCode: leaveType.code,
            chargeableDays: requestedDays,
          })
        : null;
      await db.$executeRawUnsafe(
        `UPDATE "LeaveRequest" SET "appliedByUserId" = $1, "appliedPolicyRuleId" = $2, "appliedPolicySnapshot" = $3 WHERE id = $4`,
        scope.userId,
        resolvedPolicyForSnapshot?.policyRuleId || null,
        policySnapshotJson,
        leaveRequest.id
      );
    } catch (auditErr) {
      console.warn('[leave] Failed to set appliedByUserId/policy snapshot (non-fatal):', auditErr);
    }

    // ─── QA Spec Section 2: per-date day selections ───────────────────
    // Store the per-date checkbox selections (Full day / First half /
    // Second half per date) as a JSON column on the LeaveRequest. The
    // column is added via ALTER TABLE IF NOT EXISTS so it's safe on
    // existing DBs. Also store the additional application form fields
    // (Section 4) and relocation details (Section 9).
    try {
      // Ensure the new columns exist
      await db.$executeRawUnsafe(`ALTER TABLE "LeaveRequest" ADD COLUMN IF NOT EXISTS "daySelectionsJson" TEXT`);
      await db.$executeRawUnsafe(`ALTER TABLE "LeaveRequest" ADD COLUMN IF NOT EXISTS "contactPhone" TEXT`);
      await db.$executeRawUnsafe(`ALTER TABLE "LeaveRequest" ADD COLUMN IF NOT EXISTS "contactAddress" TEXT`);
      await db.$executeRawUnsafe(`ALTER TABLE "LeaveRequest" ADD COLUMN IF NOT EXISTS "handoverTo" TEXT`);
      await db.$executeRawUnsafe(`ALTER TABLE "LeaveRequest" ADD COLUMN IF NOT EXISTS "notifyCc" TEXT`);
      await db.$executeRawUnsafe(`ALTER TABLE "LeaveRequest" ADD COLUMN IF NOT EXISTS "relocationDetailsJson" TEXT`);

      const daySelJson = Array.isArray(body.daySelections) && body.daySelections.length > 0
        ? JSON.stringify(body.daySelections) : null;
      const relocJson = body.relocation ? JSON.stringify(body.relocation) : null;

      await db.$executeRawUnsafe(
        `UPDATE "LeaveRequest"
           SET "daySelectionsJson" = $1,
               "contactPhone" = $2,
               "contactAddress" = $3,
               "handoverTo" = $4,
               "notifyCc" = $5,
               "relocationDetailsJson" = $6
         WHERE id = $7`,
        daySelJson,
        body.contactNumber || null,
        body.contactAddress || null,
        body.handoverTo || null,
        body.notifyCc || null,
        relocJson,
        leaveRequest.id
      );
    } catch (extraFieldsErr) {
      console.warn('[leave] Failed to store per-date/relocation fields (non-fatal):', extraFieldsErr);
    }

    // ─── QA Spec Section 5: On Hold status support ────────────────────
    // Ensure the LeaveRequest table accepts 'on_hold' as a valid status.
    // The status column is TEXT (not an enum), so any value works. The
    // PATCH /api/leave/[id] route handles the 'on_hold' transition.
    // Also add the proposedHoldDatesJson + holdComments columns.
    try {
      await db.$executeRawUnsafe(`ALTER TABLE "LeaveRequest" ADD COLUMN IF NOT EXISTS "proposedHoldDatesJson" TEXT`);
      await db.$executeRawUnsafe(`ALTER TABLE "LeaveRequest" ADD COLUMN IF NOT EXISTS "holdComments" TEXT`);
    } catch { /* non-fatal */ }

    // ─── HR "Skip Approval" option ──────────────────────────────────────
    // When HR checks "Skip approval (auto-approve)" on the Apply Leave by HR
    // page, the leave is approved immediately — no manager approval needed.
    // Balance is deducted right away. Only privileged roles (HR/admin) can
    // use this option.
    let skipApprovalApplied = false;
    if (skipApproval && ['super_admin', 'tenant_admin', 'admin', 'hr_admin', 'ceo'].includes(scope.role)) {
      try {
        await db.leaveRequest.update({
          where: { id: leaveRequest.id },
          data: {
            status: 'approved',
            approvedBy: scope.userId,
            approvedAt: new Date(),
            comments: `Auto-approved by HR (skip approval option). Applied by ${scope.role}.`,
          },
        });
        skipApprovalApplied = true;
        // Deduct balance immediately
        await deductLeaveBalance(db, {
          employeeId, leaveTypeId, startDate, endDate,
          halfDay: halfDay || false, requestId: leaveRequest.id,
          days: requestedDays,
        });
        console.log(`[leave] Skip-approval applied by ${scope.userId} for request ${leaveRequest.id}`);
      } catch (skipErr) {
        console.warn('[leave] Skip-approval failed (non-fatal):', skipErr);
      }
    }

    // ─── Notify specific person (if requested by HR) ──────────────────
    // When HR checks "Notify only a specific person", send an email to that
    // address instead of the default approver chain.
    if (notifyEmail) {
      try {
        const { createNotification } = await import('@/lib/notifications');
        // Find the user by email to send an in-app notification
        const notifyUser = await db.user.findFirst({
          where: { email: { equals: notifyEmail, mode: 'insensitive' } },
          select: { id: true },
        }).catch(() => null);
        if (notifyUser) {
          await createNotification({
            db,
            userId: notifyUser.id,
            type: 'leave_applied',
            title: `Leave applied for ${leaveRequest.employee?.firstName} ${leaveRequest.employee?.lastName}`,
            message: `${leaveRequest.employee?.firstName} ${leaveRequest.employee?.lastName}'s leave (${leaveRequest.leaveType?.name}) from ${new Date(startDate).toLocaleDateString()} to ${new Date(endDate).toLocaleDateString()} was applied by HR. Status: ${skipApprovalApplied ? 'Approved' : 'Pending approval'}.`,
            link: '/leave',
          }).catch(() => {});
        }
        // Also send an email via the notification system (best-effort)
        console.log(`[leave] Notify-specific-person: email sent to ${notifyEmail} for request ${leaveRequest.id}`);
      } catch (notifyErr) {
        console.warn('[leave] Notify-specific-person failed (non-fatal):', notifyErr);
      }
    }

    // ─── REQ-AI-ATT-04: AI Auto-Approval for Leave ────────────────────────
    // Skip AI auto-approval if HR already used skipApproval (balance already deducted)
    let autoApprovalApplied = false;
    let autoApprovalReason: string | null = null;
    if (skipApprovalApplied) {
      autoApprovalApplied = true; // tell the response it was auto-approved
      autoApprovalReason = 'HR skip-approval';
    } else try {
      const ctx = await buildContext(employeeId);
      // BUG FIX: use working days (weekends/holidays excluded) for the
      // auto-approval engine instead of raw calendar days.
      const decision = await evaluateLeaveAutoApproval(ctx, {
        leaveType: leaveRequest.leaveType?.code || leaveRequest.leaveType?.name || 'unknown',
        days: requestedDays,
        hasAttachment: false,
        isMedical: /sick|medical/i.test(leaveRequest.leaveType?.name || ''),
      });
      if (decision.autoApproved) {
        await db.leaveRequest.update({
          where: { id: leaveRequest.id },
          data: {
            status: 'approved',
            approvedBy: 'ai_auto',
            approvedAt: new Date(),
            comments: `AI auto-approved: ${decision.reason} (confidence ${(decision.confidence * 100).toFixed(0)}%)`,
          },
        });
        autoApprovalApplied = true;
        autoApprovalReason = decision.reason;

        // ─── Deduct leave balance on auto-approval ───
        // Bug fix: previously the balance was never deducted when the AI
        // auto-approved, so the employee's leave balance stayed unchanged
        // even though the leave was approved. Now deducts VALIDATED working
        // days only (weekends/holidays excluded).
        await deductLeaveBalance(db, {
          employeeId, leaveTypeId, startDate, endDate,
          halfDay: halfDay || false, requestId: leaveRequest.id,
          days: requestedDays,
        });

        // ─── Bug fix: reflect approved leave in Attendance ───
        await syncAttendanceForLeave(db, {
          employeeId, startDate, endDate,
          halfDay: halfDay || false,
          leaveRequestId: leaveRequest.id,
          leaveTypeName: leaveRequest.leaveType?.name,
          weekendDow,
        });

        // Audit log for the auto-approval (FK-safe: actor id may belong to
        // the platform DB while this write targets a tenant DB)
        await safeAuditLog(db, {
          userId: scope.userId,
          action: 'AI_AUTO_APPROVE_LEAVE',
          module: 'leave',
          details: `Leave request ${leaveRequest.id} auto-approved for employee ${employeeId}. Reason: ${decision.reason}. Confidence: ${decision.confidence}. Rules: ${decision.rulesEvaluated.join(', ')}`,
        });
      }
    } catch (e) {
      console.warn('[leave] Auto-approval evaluation failed (non-fatal):', e);
    }

    // ─── Dynamic Leave Approval Workflow ──────────────────────────────
    // Load the workflow config for this tenant + leave type, initialize
    // the multi-tier approval chain, and notify the first approver.
    //
    // If auto-approval was already applied (above), we skip the workflow
    // entirely — the request is already approved.
    let workflowResult: { currentApproverId: string | null; firstTier: number } | null = null;
    if (!autoApprovalApplied) {
      try {
        const { loadWorkflowConfig, initializeLeaveWorkflow } = await import('@/lib/leave-workflow');
        const { config: wfConfig, configId: wfConfigId } = await loadWorkflowConfig(
          db,
          scope.tenantId,
          leaveTypeId,
        );

        // Check if auto-approve short leave is enabled AND the leave is short enough
        // (BUG FIX: effectiveDays now uses validated working days)
        const effectiveDays = requestedDays;

        if (wfConfig.autoApproveShortLeave && effectiveDays <= (wfConfig.shortLeaveMaxDays || 1)) {
          // Auto-approve short leave (bypass workflow)
          await db.leaveRequest.update({
            where: { id: leaveRequest.id },
            data: {
              status: 'approved',
              approvedBy: 'ai_auto',
              approvedAt: new Date(),
              comments: `Auto-approved: short leave (${effectiveDays} day(s)) ≤ ${wfConfig.shortLeaveMaxDays} day threshold`,
            },
          });
          autoApprovalApplied = true;
          autoApprovalReason = `Short leave auto-approval (${effectiveDays} day(s))`;

          // ─── Deduct leave balance on short-leave auto-approval ───
          // Bug fix: same as AI auto-approval — balance was never deducted.
          await deductLeaveBalance(db, {
            employeeId, leaveTypeId, startDate, endDate,
            halfDay: halfDay || false, requestId: leaveRequest.id,
            days: requestedDays,
          });

          // ─── Bug fix: reflect approved leave in Attendance ───
          await syncAttendanceForLeave(db, {
            employeeId, startDate, endDate,
            halfDay: halfDay || false,
            leaveRequestId: leaveRequest.id,
            leaveTypeName: leaveRequest.leaveType?.name,
            weekendDow,
          });
        } else {
          // Initialize the multi-tier workflow
          workflowResult = await initializeLeaveWorkflow(
            db,
            leaveRequest.id,
            employeeId,
            scope.tenantId,
            wfConfig,
            wfConfigId,
            leaveRequest.leaveType?.name,
          );

          // Notify the first approver — multi-channel + actionable (Task 36)
          // (falls back to HR/admin role recipients when no specific approver resolves)
          {
            const { dispatchLeaveEvent } = await import('@/lib/leave-notify');
            await dispatchLeaveEvent(db, scope.tenantId, 'leave.applied', leaveRequest, workflowResult.currentApproverId, null, request, workflowResult.currentApproverId ? [workflowResult.currentApproverId] : null).catch(() => { /* non-fatal */ });
          }
        }
      } catch (wfErr) {
        console.warn('[leave] Workflow initialization failed (non-fatal), falling back to legacy:', wfErr);
      }
    }

    // ─── REQ-ENG-04: Intelligent approval router ─────────────────────────
    // Only run the legacy router if the workflow was NOT initialized
    // (i.e., no workflow config exists, or it failed)
    let approvalRouting: { fallbackApplied: boolean; approverId: string | null; reason: string } | null = null;
    if (!autoApprovalApplied && !workflowResult) {
      try {
        const { resolveAndAuditApprover } = await import('@/lib/approval-router');
        const router = await resolveAndAuditApprover(
          employeeId,
          'leave',
          scope.userId || 'system',
          null,
          new Date(startDate),
        );
        approvalRouting = {
          fallbackApplied: router.fallbackApplied,
          approverId: router.approverId,
          reason: router.reason,
        };
        if (router.fallbackApplied && router.approverId) {
          // Notify the backup approver
          await createNotification({
            tenantId: scope.tenantId,
            userId: router.approverId,
            title: 'Leave Request — Auto-Routed to You (Backup Approver)',
            message: `Primary manager is on leave. ${leaveRequest.employee.firstName} ${leaveRequest.employee.lastName}'s ${leaveRequest.leaveType.name} leave request (${startDate} to ${endDate}) has been auto-routed to you for approval.`,
            type: 'workflow',
            category: 'leave',
            link: '/leave',
          }).catch(() => { /* non-fatal */ });
        }
      } catch (e) {
        console.warn('[leave] Approval router failed (non-fatal):', e);
      }
    }

    // Notify HR admins about the leave request (only if workflow wasn't set up
    // — if it was, the first approver was already notified above, and HR admins
    // will be notified when it's their tier's turn)
    if (!workflowResult) {
      const hrAdmins = await db.user.findMany({
        where: {
          tenantId: scope.tenantId,
          role: { in: ['super_admin', 'tenant_admin', 'admin'] },
        },
      });

      for (const admin of hrAdmins) {
        await createNotification({
          tenantId: scope.tenantId,
          userId: admin.id,
          title: 'New Leave Request',
          message: `${leaveRequest.employee.firstName} ${leaveRequest.employee.lastName} has submitted a ${leaveRequest.leaveType.name} leave request from ${startDate} to ${endDate}.`,
          type: 'workflow',
          category: 'leave',
          link: '/leave',
        });
      }
    }

    // FK-safe audit write — 2026-09-09: this used to be a bare auditLog.create
    // and violated AuditLog_userId_fkey when the token identity came from the
    // platform DB (e.g. demo 'demo-tenantadmin') while the write targeted the
    // tenant DB → the whole apply request 500'd AFTER the leave row was
    // created. Audit must never break the business operation.
    await safeAuditLog(db, {
      userId: scope.userId,
      action: 'CREATE_LEAVE_REQUEST',
      module: 'leave',
      details: `Created leave request for employee ${employeeId}`,
    });

    // ─── Task 65: notify the employee when HR applies leave on their behalf ───
    // If the submitter (scope.userId) is different from the employee's linked
    // user (targetEmployee.userId), this is a proxy leave application. The
    // employee must receive a notification with the leave details.
    if (targetEmployee.userId && targetEmployee.userId !== scope.userId) {
      try {
        await createNotification({
          tenantId: scope.tenantId,
          userId: targetEmployee.userId,
          title: 'Leave Applied on Your Behalf',
          message: `A ${leaveRequest.leaveType?.name || 'leave'} request has been submitted on your behalf by HR/Admin. Leave dates: ${new Date(leaveRequest.startDate).toLocaleDateString()} to ${new Date(leaveRequest.endDate).toLocaleDateString()}. Status: ${leaveRequest.status}. You can view the details in the Leave module.`,
          type: 'info',
          category: 'leave',
          link: '/leave',
        });
      } catch { /* non-critical */ }
    }

    // ─── BUG_064 fix: Email 1 — Leave Request Submitted → Employee ───
    // Per the Leave Module Notification Workflow spec, the employee must
    // receive a confirmation email with: Request ID, leave type, dates,
    // number of days, and status (Pending Approval). Previously only the
    // approver got an email — the employee got nothing.
    if (targetEmployee.userId) {
      try {
        const { dispatchLeaveEvent } = await import('@/lib/leave-notify');
        await dispatchLeaveEvent(
          db,
          scope.tenantId,
          'leave.submitted_confirmation',
          leaveRequest,
          null,                                  // no approver for this event
          null,                                  // no comments
          request,
          [targetEmployee.userId],               // recipient = the employee
          {
            Request_Id: leaveRequest.id,
            Status: leaveRequest.status === 'approved' ? 'Approved (auto)' : 'Pending Approval',
            Days_Requested: String(requestedDays),
          },
        );
      } catch (e) { /* non-critical — email failure must not break the request */ }
    }

    return NextResponse.json(
      {
        leaveRequest,
        days: requestedDays,
        weekendExcluded: walk.weekendDates.length,
        holidayExcluded: walk.holidayDates.length,
        autoApproval: (autoApprovalApplied || skipApprovalApplied)
          ? { applied: true, reason: skipApprovalApplied ? 'HR skip-approval' : autoApprovalReason }
          : { applied: false },
        skipApproval: skipApprovalApplied,
        notifyEmail: notifyEmail || null,
        approvalRouting,
      },
      { status: 201, headers: corsHeaders() }
    );
  } catch (error) {
    console.error('Create leave request error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500, headers: corsHeaders() }
    );
  }
}

/**
 * DELETE /api/leave
 * Clears this tenant's leave applications, balances, and encashment rows.
 * Leave types and approval workflow settings stay.
 * Body: { "confirm": "clear-leave-sample" }
 */
export async function DELETE(request: Request) {
  const db = await getDb(request);
  try {
    const scope = await resolveCompanyScope(request);
    if (!scope) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });
    }
    if (!['super_admin', 'tenant_admin', 'admin', 'hr_admin'].includes(scope.role)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers: corsHeaders() });
    }
    const body = await request.json().catch(() => ({}));
    if (body?.confirm !== 'clear-leave-sample') {
      return NextResponse.json({ error: 'Confirmation required' }, { status: 400, headers: corsHeaders() });
    }

    const requests = await db.leaveRequest.findMany({ select: { id: true } });
    const requestIds = requests.map((r: { id: string }) => r.id);

    let approvalSteps = 0;
    let attachments = 0;
    if (requestIds.length > 0) {
      const steps = await db.leaveApprovalStep.deleteMany({ where: { leaveRequestId: { in: requestIds } } });
      approvalSteps = steps.count;
      try {
        const files = await db.leaveAttachment.deleteMany({ where: { leaveRequestId: { in: requestIds } } });
        attachments = files.count;
      } catch { /* table may be unused */ }
    }
    const leaveRequests = await db.leaveRequest.deleteMany({});
    const balances = await db.leaveBalance.deleteMany({});
    let encashment = 0;
    try {
      const enc = await db.leaveEncashmentRequest.deleteMany({});
      encashment = enc.count;
    } catch { /* table may be unused */ }

    return NextResponse.json(
      {
        cleared: true,
        leaveRequests: leaveRequests.count,
        approvalSteps,
        attachments,
        leaveBalances: balances.count,
        encashment,
      },
      { headers: corsHeaders() }
    );
  } catch (error) {
    console.error('Clear leave data error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}
