/**
 * GET /api/leave/my-proxy-status
 *
 * Checks if the current user is an active proxy for another approver.
 * Returns the proxy delegation details if active, plus the count of
 * pending leave requests they can act on.
 *
 * The Team tab on the leave dashboard uses this to decide visibility:
 * - Managers/admins always see the Team tab
 * - Non-managers see the Team tab ONLY if this endpoint returns isActive: true
 *
 * Activation conditions:
 * - 'always': proxy is active whenever the delegation is enabled + within date range
 * - 'on_leave': proxy is active only if the original approver is on approved leave today
 * - 'sla_timeout': proxy is active only if there are pending requests assigned to the
 *   original approver that have exceeded the SLA hours
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { getAuthInfo } from '@/lib/companyScope';

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

export async function OPTIONS() {
  return NextResponse.json({}, { headers: corsHeaders() });
}

export async function GET(req: NextRequest) {
  const auth = await getAuthInfo(req);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });
  }

  try {
    const db = await getDb(req);

    // Resolve the current user's employee record
    const myEmp = await db.employee.findFirst({
      where: { userId: auth.userId, status: { in: ['active', 'on_leave'] } },
      select: { id: true, firstName: true, lastName: true, companyId: true },
    }).catch(() => null);

    if (!myEmp) {
      return NextResponse.json({
        isActive: false,
        reason: 'Employee record not found',
        delegations: [],
      }, { headers: corsHeaders() });
    }

    // ─── Feature flag: tenant-wide Proxy Management toggle ───
    // When disabled, ALL proxy delegations are considered inactive — even for
    // employees who were previously assigned. This makes the Team tab on the
    // leave dashboard disappear on the user's next fetch / page focus, so they
    // lose access immediately without needing to delete the delegation rows.
    try {
      const tenantId = auth.tenantId;
      if (tenantId) {
        const rows = await db.$queryRawUnsafe(
          `SELECT settings FROM "LeaveFormSettings" WHERE "tenantId" = $1 LIMIT 1`,
          tenantId,
        ) as any[];
        if (rows?.[0]?.settings) {
          const s = typeof rows[0].settings === 'string' ? JSON.parse(rows[0].settings) : rows[0].settings;
          if (s?.proxyManagementEnabled === false) {
            return NextResponse.json({
              isActive: false,
              reason: 'Proxy Management is disabled for this tenant',
              delegations: [],
            }, { headers: corsHeaders() });
          }
        }
      }
    } catch { /* LeaveFormSettings table missing → feature is ON by default */ }

    const today = new Date().toISOString().slice(0, 10);

    // Fetch all proxy delegations where this user is the proxy
    let delegations: any[] = [];
    try {
      delegations = await db.$queryRawUnsafe(
        `SELECT d.id, d."approverId", d."proxyId", d."startDate", d."endDate",
                d."activationCondition", d."isEnabled", d."slaHours", d."maxLeaveDays",
                d.status, d."leaveTypeIds", d."branchIds", d."departmentIds",
                e."firstName" AS "approverFirstName", e."lastName" AS "approverLastName",
                e."userId" AS "approverUserId", e.status AS "approverStatus"
         FROM "LeaveProxyDelegation" d
         JOIN "Employee" e ON e.id = d."approverId"
         WHERE d."proxyId" = $1 AND d."isEnabled" = true`,
        myEmp.id,
      );
    } catch {
      // Table might not exist
      return NextResponse.json({
        isActive: false,
        reason: 'No proxy delegations configured',
        delegations: [],
      }, { headers: corsHeaders() });
    }

    if (!delegations || delegations.length === 0) {
      return NextResponse.json({
        isActive: false,
        reason: 'You are not assigned as a proxy for anyone',
        delegations: [],
      }, { headers: corsHeaders() });
    }

    // Check each delegation to see if it's currently active
    const activeDelegations: any[] = [];

    for (const d of delegations) {
      // Check date range
      const start = d.startDate ? String(d.startDate).slice(0, 10) : null;
      const end = d.endDate ? String(d.endDate).slice(0, 10) : null;
      if (start && today < start) continue; // Before activation
      if (end && today > end) continue;     // After expiry

      // Check if the approver is still active
      if (d.approverStatus && d.approverStatus !== 'active' && d.approverStatus !== 'on_leave') {
        continue; // Approver is inactive/deleted
      }

      const cond = (d.activationCondition || 'always').toLowerCase();
      let isActive = false;
      let activationReason = '';

      if (cond === 'always') {
        isActive = true;
        activationReason = 'Always active (proxy delegation is enabled)';
      } else if (cond === 'on_leave') {
        // Check if the original approver is on approved leave today
        try {
          const onLeaveRows: any[] = await db.$queryRawUnsafe(
            `SELECT 1 FROM "LeaveRequest" lr
             JOIN "Employee" e ON e.id = lr."employeeId"
             WHERE e.id = $1 AND lr.status = 'approved'
               AND lr."startDate" <= CURRENT_DATE AND lr."endDate" >= CURRENT_DATE
             LIMIT 1`,
            d.approverId,
          );
          if (onLeaveRows.length > 0) {
            isActive = true;
            activationReason = 'Original approver is on approved leave today';
          }
        } catch {}
      } else if (cond === 'sla_timeout') {
        // Check if there are pending requests assigned to the approver
        // that have exceeded the SLA hours.
        // Bug fix: the workflow substitutes the proxy at submission time for
        // 'sla_timeout' (and 'always') delegations — so currentApproverId is
        // set to the PROXY's userId, not the approver's. The old query only
        // looked for currentApproverId = approverUserId, which never matched
        // for substituted requests. Now we look for EITHER:
        //   (a) currentApproverId = approverUserId (for leaves submitted
        //       BEFORE the delegation was created — stale routing)
        //   (b) currentApproverId = proxyUserId (= auth.userId, the current
        //       user — for leaves submitted after the delegation was created)
        const slaHours = Number(d.slaHours) || 24;
        try {
          const slaRows: any[] = await db.$queryRawUnsafe(
            `SELECT COUNT(*)::int AS cnt FROM "LeaveRequest"
             WHERE "status" = 'pending'
               AND ("currentApproverId" = $1 OR "currentApproverId" = $2)
               AND "createdAt" <= NOW() - INTERVAL '${slaHours} hours'`,
            d.approverUserId,
            auth.userId,
          );
          const overdueCount = slaRows[0]?.cnt || 0;
          if (overdueCount > 0) {
            isActive = true;
            activationReason = `${overdueCount} pending request(s) exceeded the ${slaHours}h SLA`;
          }
        } catch {}
      }

      if (isActive) {
        // Count pending requests this proxy can act on.
        // Bug fix: same as the sla_timeout query above — for 'sla_timeout'
        // and 'always' delegations, the workflow substitutes the proxy at
        // submission time (currentApproverId = proxyUserId). Count BOTH
        // the approver's and the proxy's userId so the pendingCount reflects
        // all requests the proxy can actually approve.
        let pendingCount = 0;
        try {
          const pendingRows: any[] = await db.$queryRawUnsafe(
            `SELECT COUNT(*)::int AS cnt FROM "LeaveRequest"
             WHERE "status" = 'pending'
               AND ("currentApproverId" = $1 OR "currentApproverId" = $2)`,
            d.approverUserId,
            auth.userId,
          );
          pendingCount = pendingRows[0]?.cnt || 0;
        } catch {}

        activeDelegations.push({
          delegationId: d.id,
          approverId: d.approverId,
          approverName: `${d.approverFirstName || ''} ${d.approverLastName || ''}`.trim(),
          approverUserId: d.approverUserId,
          activationCondition: d.activationCondition,
          activationReason,
          slaHours: Number(d.slaHours) || 0,
          maxLeaveDays: Number(d.maxLeaveDays) || 0,
          pendingRequests: pendingCount,
          startDate: d.startDate,
          endDate: d.endDate,
        });
      }
    }

    const isActive = activeDelegations.length > 0;
    return NextResponse.json({
      isActive,
      reason: isActive
        ? activeDelegations.map(d => d.activationReason).join('; ')
        : 'No active proxy delegations (approver not on leave / SLA not exceeded)',
      delegations: activeDelegations,
      proxyEmployeeId: myEmp.id,
    }, { headers: corsHeaders() });
  } catch (error: any) {
    console.error('[my-proxy-status] Error:', error);
    return NextResponse.json({
      error: 'Failed to check proxy status',
      detail: error?.message,
    }, { status: 500, headers: corsHeaders() });
  }
}
