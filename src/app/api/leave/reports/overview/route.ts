/**
 * GET /api/leave/reports/overview
 *
 * Returns organization-wide leave overview: total days taken, type distribution,
 * monthly trend, top takers, pending/approved/rejected counts.
 *
 * Query params: companyId, departmentId, branchId, year
 */
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { resolveCompanyScope } from '@/lib/companyScope';

function cors() { return { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization' }; }
export async function OPTIONS() { return NextResponse.json({}, { headers: cors() }); }

export async function GET(req: NextRequest) {
  const db: any = await getDb(req);
  try {
    const scope = await resolveCompanyScope(req);
    if (!scope) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: cors() });
    const url = new URL(req.url);
    const departmentId = url.searchParams.get('departmentId');
    const branchId = url.searchParams.get('branchId');
    const year = parseInt(url.searchParams.get('year') || String(new Date().getFullYear()));
    const effectiveCompanyId = scope.companyId || scope.ownCompanyId;

    const yearStart = new Date(year, 0, 1);
    const yearEnd = new Date(year, 11, 31, 23, 59, 59);
    const empFilter: Record<string, unknown> = {};
    if (effectiveCompanyId) empFilter.companyId = effectiveCompanyId;
    if (departmentId) empFilter.departmentId = departmentId;
    if (branchId) empFilter.branchId = branchId;

    // Fetch all leave requests that OVERLAP the year (not just those fully
    // contained within it). A leave starting in Nov 2025 and ending in Jan
    // 2026 should appear in the 2026 chart for its January portion.
    // BUG FIX (2026-12-03): previously used startDate >= yearStart AND
    // endDate <= yearEnd, which excluded any leave crossing the year
    // boundary. Now uses overlap: startDate <= yearEnd AND endDate >= yearStart.
    const leaveRequests = await db.leaveRequest.findMany({
      where: {
        startDate: { lte: yearEnd },
        endDate: { gte: yearStart },
        employee: empFilter,
      },
      select: { id: true, employeeId: true, leaveTypeId: true, startDate: true, endDate: true, halfDay: true, status: true, reason: true, chargeableDays: true,
        employee: { select: { firstName: true, lastName: true, employeeId: true, department: { select: { name: true } }, branch: { select: { name: true } } } },
        leaveType: { select: { name: true, code: true, isPaid: true } },
      },
      orderBy: { startDate: 'desc' },
    }).catch(() => []);

    // Helper: number of leave days for a single request.
    // Uses chargeableDays (working-day count, holiday-aware) when available,
    // falling back to calendar-day computation.
    const daysOf = (l: any): number => {
      if (!l) return 0;
      if (l.chargeableDays != null && !isNaN(Number(l.chargeableDays))) return Number(l.chargeableDays);
      if (l.halfDay) return 0.5;
      const s = new Date(l.startDate);
      const e = new Date(l.endDate);
      if (isNaN(s.getTime()) || isNaN(e.getTime())) return 0;
      const diff = Math.ceil((e.getTime() - s.getTime()) / 86400000) + 1;
      return diff > 0 ? diff : 0;
    };

    // Compute KPIs
    const approved = leaveRequests.filter(l => l.status === 'approved');
    const pending = leaveRequests.filter(l => l.status === 'pending');
    const rejected = leaveRequests.filter(l => l.status === 'rejected');
    const totalDaysTaken = approved.reduce((sum: number, l: any) => sum + daysOf(l), 0);
    const lopDays = approved.filter((l: any) => l.leaveType?.isPaid === false).reduce((sum: number, l: any) => sum + daysOf(l), 0);

    // Type distribution
    const typeDist: Record<string, { days: number; count: number }> = {};
    for (const l of approved) {
      const name = l.leaveType?.name || 'Unknown';
      const days = daysOf(l);
      if (!typeDist[name]) typeDist[name] = { days: 0, count: 0 };
      typeDist[name].days += days;
      typeDist[name].count += 1;
    }

    // ─── DEF-07: Monthly Leave Trend — always 12 buckets, grouped by month ───
    // Previously the API only added keys for months that had approved leaves,
    // and used `toLocaleDateString` which is locale-dependent and returns the
    // string "Invalid Date" when startDate is null. As a result the response
    // either had sparse keys (e.g. only "Oct") or a single bogus
    // "Invalid Date" key — neither of which matched the chart's Jan–Dec
    // axis, so all 12 bars rendered at 0 / light grey ("empty chart").
    //
    // Fix: pre-initialise all 12 months (Jan–Dec) to 0, group every leave
    // request (approved + pending — pending still represents demand on the
    // calendar) by the numeric month index of its startDate, and skip
    // requests whose startDate is null/invalid instead of polluting the map.
    const MONTH_SHORT = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    const monthlyTrend: Record<string, number> = {};
    for (const m of MONTH_SHORT) monthlyTrend[m] = 0;
    for (const l of leaveRequests) {
      // Only count approved + pending leaves towards the trend — rejected
      // ones didn't actually take anyone off the calendar.
      if (l.status !== 'approved' && l.status !== 'pending') continue;
      const d = new Date(l.startDate);
      if (isNaN(d.getTime())) continue;            // skip null/invalid startDate
      const mIdx = d.getMonth();                   // 0-11
      if (mIdx < 0 || mIdx > 11) continue;
      monthlyTrend[MONTH_SHORT[mIdx]] = (monthlyTrend[MONTH_SHORT[mIdx]] || 0) + daysOf(l);
    }

    // Top takers — uses the shared daysOf helper (chargeableDays when available)
    const byEmp: Record<string, { name: string; days: number; dept: string }> = {};
    for (const l of approved) {
      const name = `${l.employee?.firstName || ''} ${l.employee?.lastName || ''}`.trim();
      const days = daysOf(l);
      if (!byEmp[name]) byEmp[name] = { name, days: 0, dept: l.employee?.department?.name || '—' };
      byEmp[name].days += days;
    }
    const topTakers = Object.values(byEmp).sort((a, b) => b.days - a.days).slice(0, 10);

    // Department distribution
    const deptDist: Record<string, number> = {};
    for (const l of approved) {
      const dept = l.employee?.department?.name || 'Unknown';
      deptDist[dept] = (deptDist[dept] || 0) + 1;
    }

    return NextResponse.json({
      summary: {
        totalRequests: leaveRequests.length,
        approved: approved.length,
        pending: pending.length,
        rejected: rejected.length,
        totalDaysTaken,
        lopDays,
        employeeCount: new Set(leaveRequests.map(l => l.employeeId)).size,
      },
      typeDist,
      monthlyTrend,
      topTakers,
      deptDist,
      recentLeaves: leaveRequests.slice(0, 20).map((l: any) => ({
        employeeName: `${l.employee?.firstName || ''} ${l.employee?.lastName || ''}`.trim(),
        leaveType: l.leaveType?.name || '—',
        startDate: l.startDate,
        endDate: l.endDate,
        days: daysOf(l),
        status: l.status,
        department: l.employee?.department?.name || '—',
      })),
    }, { headers: cors() });
  } catch (error: any) {
    console.error('Leave overview report error:', error);
    return NextResponse.json({ error: error?.message }, { status: 500, headers: cors() });
  }
}
