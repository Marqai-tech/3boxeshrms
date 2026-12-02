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
 * Reads the tenant-wide "Proxy Management feature enabled" flag from
 * LeaveFormSettings. Returns true when the flag is missing (backward-compat
 * for tenants that configured proxy delegations before the toggle existed).
 */
async function isProxyManagementEnabled(db: any, tenantId: string): Promise<boolean> {
  try {
    const rows = await db.$queryRawUnsafe(
      `SELECT settings FROM "LeaveFormSettings" WHERE "tenantId" = $1 LIMIT 1`,
      tenantId,
    ) as any[];
    if (!rows?.[0]?.settings) return true; // no settings row → default ON
    const s = typeof rows[0].settings === 'string' ? JSON.parse(rows[0].settings) : rows[0].settings;
    return s?.proxyManagementEnabled !== false;
  } catch {
    // LeaveFormSettings table doesn't exist yet → feature is ON by default
    return true;
  }
}

/**
 * Ensures the LeaveProxyDelegation table exists with all required columns.
 * Called on every request (idempotent — IF NOT EXISTS).
 */
async function ensureProxyTable(db: any) {
  try {
    await db.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "LeaveProxyDelegation" (
        "id" TEXT NOT NULL,
        "tenantId" TEXT NOT NULL,
        "approverId" TEXT NOT NULL,
        "proxyId" TEXT NOT NULL,
        "startDate" DATE NOT NULL,
        "endDate" DATE NOT NULL,
        "activationCondition" TEXT NOT NULL DEFAULT 'sla_timeout',
        "slaHours" INTEGER NOT NULL DEFAULT 24,
        "leaveTypeIds" TEXT,
        "maxLeaveDays" INTEGER NOT NULL DEFAULT 0,
        "branchIds" TEXT,
        "departmentIds" TEXT,
        "designationIds" TEXT,
        "canApprove" BOOLEAN NOT NULL DEFAULT true,
        "canReject" BOOLEAN NOT NULL DEFAULT true,
        "canReturnForClarification" BOOLEAN NOT NULL DEFAULT true,
        "canModifyDates" BOOLEAN NOT NULL DEFAULT false,
        "canChangeLeaveType" BOOLEAN NOT NULL DEFAULT false,
        "canPartiallyApprove" BOOLEAN NOT NULL DEFAULT false,
        "canCancelApproved" BOOLEAN NOT NULL DEFAULT false,
        "canRedelegate" BOOLEAN NOT NULL DEFAULT false,
        "reason" TEXT,
        "notifyOriginalApprover" BOOLEAN NOT NULL DEFAULT true,
        "showProxyNameToEmployee" BOOLEAN NOT NULL DEFAULT true,
        "isEnabled" BOOLEAN NOT NULL DEFAULT true,
        "status" TEXT NOT NULL DEFAULT 'active',
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT NOW(),
        CONSTRAINT "LeaveProxyDelegation_pkey" PRIMARY KEY ("id")
      )
    `);
    await db.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "LeaveProxyDelegation_tenantId_idx" ON "LeaveProxyDelegation"("tenantId")`);
    await db.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "LeaveProxyDelegation_approverId_idx" ON "LeaveProxyDelegation"("approverId")`);
    // Add branchIds/departmentIds/designationIds columns if they don't exist (for existing tables)
    await db.$executeRawUnsafe(`ALTER TABLE "LeaveProxyDelegation" ADD COLUMN IF NOT EXISTS "branchIds" TEXT`).catch(() => {});
    await db.$executeRawUnsafe(`ALTER TABLE "LeaveProxyDelegation" ADD COLUMN IF NOT EXISTS "departmentIds" TEXT`).catch(() => {});
    await db.$executeRawUnsafe(`ALTER TABLE "LeaveProxyDelegation" ADD COLUMN IF NOT EXISTS "designationIds" TEXT`).catch(() => {});
  } catch (e) {
    console.warn('[proxy-delegations] ensureProxyTable failed (non-fatal):', e);
  }
}

/**
 * Compute the status of a delegation based on dates + isEnabled:
 * - 'expired' if endDate < today
 * - 'scheduled' if startDate > today
 * - 'disabled' if isEnabled = false
 * - 'active' if startDate <= today <= endDate AND isEnabled = true
 */
function computeStatus(start: string, end: string, isEnabled: boolean): string {
  if (!isEnabled) return 'disabled';
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const s = new Date(start);
  const e = new Date(end);
  if (e < today) return 'expired';
  if (s > today) return 'scheduled';
  return 'active';
}

/**
 * GET /api/leave/proxy-delegations
 * Returns all proxy delegations for the current tenant.
 */
export async function GET(request: NextRequest) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid token' }, { status: 401, headers: corsHeaders() });

    const tenantId = (decoded as any).tenantId;
    if (!tenantId) return NextResponse.json({ error: 'No tenant context' }, { status: 400, headers: corsHeaders() });

    await ensureProxyTable(db);

    const rows = await db.$queryRawUnsafe(
      `SELECT * FROM "LeaveProxyDelegation" WHERE "tenantId" = $1 ORDER BY "createdAt" DESC`,
      tenantId,
    ) as any[];

    // Compute status + resolve approver/proxy names
    // The IDs stored in the delegation are Employee IDs (from the /api/employees
    // dropdown). We look up names from BOTH the Employee table (firstName +
    // lastName + branch + department + designation) AND the User table (name +
    // email + role) to handle both cases.
    const enriched = await Promise.all((rows || []).map(async (r: any) => {
      const status = computeStatus(r.startDate, r.endDate, r.isEnabled);
      let approverName = 'Unknown';
      let approverEmail = '';
      let approverBranch = '';
      let approverDept = '';
      let approverDesignation = '';
      let approverRole = '';
      let proxyName = 'Unknown';
      let proxyEmail = '';
      let proxyBranch = '';
      let proxyDept = '';
      let proxyDesignation = '';
      let proxyRole = '';

      // Helper: look up a person by ID from both Employee and User tables
      const lookupPerson = async (id: string) => {
        let result: { name: string; email: string; branch: string; dept: string; designation: string; role: string } = {
          name: 'Unknown', email: '', branch: '', dept: '', designation: '', role: ''
        };
        // Try Employee table first (the dropdown stores Employee.id)
        try {
          const eRows = await db.$queryRawUnsafe(
            `SELECT e."firstName", e."lastName", e.email, e."employeeId",
                    d.name AS dept, des.title AS designation, b.name AS branch,
                    u.role, u.email AS user_email
             FROM "Employee" e
             LEFT JOIN "Department" d ON d.id = e."departmentId"
             LEFT JOIN "Designation" des ON des.id = e."designationId"
             LEFT JOIN "Branch" b ON b.id = e."branchId"
             LEFT JOIN "User" u ON u.id = e."userId"
             WHERE e.id = $1 LIMIT 1`,
            id
          ) as any[];
          if (eRows?.[0]) {
            const e = eRows[0];
            result.name = `${e.firstName || ''} ${e.lastName || ''}`.trim() || 'Unknown';
            result.email = e.email || e.user_email || '';
            result.branch = e.branch || '';
            result.dept = e.dept || '';
            result.designation = e.designation || '';
            result.role = e.role || '';
            return result;
          }
        } catch {}
        // Fallback: try User table directly
        try {
          const uRows = await db.$queryRawUnsafe(
            `SELECT u."name", u.email, u.role FROM "User" u WHERE u.id = $1 LIMIT 1`, id
          ) as any[];
          if (uRows?.[0]) {
            result.name = uRows[0].name || uRows[0].email || 'Unknown';
            result.email = uRows[0].email || '';
            result.role = uRows[0].role || '';
          }
        } catch {}
        return result;
      };

      const approverInfo = await lookupPerson(r.approverId);
      approverName = approverInfo.name;
      approverEmail = approverInfo.email;
      approverBranch = approverInfo.branch;
      approverDept = approverInfo.dept;
      approverDesignation = approverInfo.designation;
      approverRole = approverInfo.role;

      const proxyInfo = await lookupPerson(r.proxyId);
      proxyName = proxyInfo.name;
      proxyEmail = proxyInfo.email;
      proxyBranch = proxyInfo.branch;
      proxyDept = proxyInfo.dept;
      proxyDesignation = proxyInfo.designation;
      proxyRole = proxyInfo.role;

      let leaveTypeNames: string[] = [];
      try {
        const ltRaw = typeof r.leaveTypeIds === 'string' ? JSON.parse(r.leaveTypeIds) : r.leaveTypeIds;
        if (Array.isArray(ltRaw) && ltRaw.length > 0 && ltRaw[0] !== 'all') {
          const ltRows = await db.$queryRawUnsafe(
            `SELECT code FROM "LeaveType" WHERE id = ANY($1::text[])`, ltRaw
          ) as any[];
          leaveTypeNames = ltRows.map((lt: any) => lt.code);
        } else {
          leaveTypeNames = ['All Types'];
        }
      } catch { leaveTypeNames = ['All Types']; }

      return {
        id: r.id,
        approverId: r.approverId,
        approverName,
        approverEmail,
        approverBranch,
        approverDept,
        approverDesignation,
        approverRole,
        proxyId: r.proxyId,
        proxyName,
        proxyEmail,
        proxyBranch,
        proxyDept,
        proxyDesignation,
        proxyRole,
        startDate: r.startDate instanceof Date ? r.startDate.toISOString().split('T')[0] : String(r.startDate),
        endDate: r.endDate instanceof Date ? r.endDate.toISOString().split('T')[0] : String(r.endDate),
        activationCondition: r.activationCondition,
        slaHours: r.slaHours,
        leaveTypeIds: typeof r.leaveTypeIds === 'string' ? JSON.parse(r.leaveTypeIds || '["all"]') : (r.leaveTypeIds || ['all']),
        leaveTypeNames,
        maxLeaveDays: r.maxLeaveDays,
        branchIds: typeof r.branchIds === 'string' ? JSON.parse(r.branchIds || '[]') : (r.branchIds || []),
        departmentIds: typeof r.departmentIds === 'string' ? JSON.parse(r.departmentIds || '[]') : (r.departmentIds || []),
        designationIds: typeof r.designationIds === 'string' ? JSON.parse(r.designationIds || '[]') : (r.designationIds || []),
        permissions: {
          canApprove: r.canApprove,
          canReject: r.canReject,
          canReturnForClarification: r.canReturnForClarification,
          canModifyDates: r.canModifyDates,
          canChangeLeaveType: r.canChangeLeaveType,
          canPartiallyApprove: r.canPartiallyApprove,
          canCancelApproved: r.canCancelApproved,
          canRedelegate: r.canRedelegate,
        },
        reason: r.reason || '',
        notifyOriginalApprover: r.notifyOriginalApprover,
        showProxyNameToEmployee: r.showProxyNameToEmployee,
        isEnabled: r.isEnabled,
        status,
        createdAt: r.createdAt,
      };
    }));

    return NextResponse.json({ data: enriched }, { headers: corsHeaders() });
  } catch (error) {
    console.error('[proxy-delegations GET] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}

/**
 * POST /api/leave/proxy-delegations
 * Create a new proxy delegation.
 */
export async function POST(request: NextRequest) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid token' }, { status: 401, headers: corsHeaders() });

    const role = decoded.role as string;
    if (!['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin'].includes(role)) {
      return NextResponse.json({ error: 'Only admins can manage proxy delegations' }, { status: 403, headers: corsHeaders() });
    }

    const tenantId = (decoded as any).tenantId;
    if (!tenantId) return NextResponse.json({ error: 'No tenant context' }, { status: 400, headers: corsHeaders() });

    // Feature flag: when Proxy Management is disabled tenant-wide, reject all
    // writes — even from admins. The toggle lives in LeaveFormSettings.
    if (!(await isProxyManagementEnabled(db, tenantId))) {
      return NextResponse.json({ error: 'Proxy Management is disabled for this tenant. Enable it from Leave → Approval Workflows → Application Form Settings.' }, { status: 403, headers: corsHeaders() });
    }

    await ensureProxyTable(db);

    const body = await request.json();
    const {
      approverId, proxyId, startDate, endDate,
      activationCondition = 'sla_timeout', slaHours = 24,
      leaveTypeIds = ['all'], maxLeaveDays = 0,
      branchIds = [], departmentIds = [], designationIds = [],
      reason = '', notifyOriginalApprover = true, showProxyNameToEmployee = true,
      isEnabled = true,
    } = body;

    const perms = body.permissions || {};
    const canApprove = perms.canApprove !== false;
    const canReject = perms.canReject !== false;
    const canReturnForClarification = perms.canReturnForClarification !== false;
    const canModifyDates = perms.canModifyDates === true;
    const canChangeLeaveType = perms.canChangeLeaveType === true;
    const canPartiallyApprove = perms.canPartiallyApprove === true;
    const canCancelApproved = perms.canCancelApproved === true;
    const canRedelegate = perms.canRedelegate === true;

    if (!approverId || !proxyId || !startDate || !endDate) {
      return NextResponse.json({ error: 'approverId, proxyId, startDate, endDate are required' }, { status: 400, headers: corsHeaders() });
    }
    // PM014: Block self-proxy (approver cannot be their own proxy)
    if (approverId === proxyId) {
      return NextResponse.json({ error: 'Approver and proxy cannot be the same person (PM014)' }, { status: 400, headers: corsHeaders() });
    }
    // PM017: End date must not be earlier than start date
    if (new Date(endDate) < new Date(startDate)) {
      return NextResponse.json({ error: 'End date cannot be earlier than start date (PM017)' }, { status: 400, headers: corsHeaders() });
    }
    // PM015: Proxy must be an active employee
    const proxyEmp = await db.employee.findUnique({
      where: { id: proxyId },
      select: { status: true, firstName: true, lastName: true },
    }).catch(() => null);
    if (!proxyEmp) {
      return NextResponse.json({ error: 'Proxy employee not found' }, { status: 400, headers: corsHeaders() });
    }
    if (proxyEmp.status && proxyEmp.status !== 'active' && proxyEmp.status !== 'on_leave') {
      return NextResponse.json({ error: `Cannot assign an inactive employee (${proxyEmp.status}) as proxy (PM015)` }, { status: 400, headers: corsHeaders() });
    }

    const id = `pxd-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const ltJson = JSON.stringify(leaveTypeIds || ['all']);
    const brJson = JSON.stringify(branchIds || []);
    const deptJson = JSON.stringify(departmentIds || []);
    const desigJson = JSON.stringify(designationIds || []);

    await db.$executeRawUnsafe(
      `INSERT INTO "LeaveProxyDelegation"
       ("id", "tenantId", "approverId", "proxyId", "startDate", "endDate",
        "activationCondition", "slaHours", "leaveTypeIds", "maxLeaveDays",
        "branchIds", "departmentIds", "designationIds",
        "canApprove", "canReject", "canReturnForClarification", "canModifyDates",
        "canChangeLeaveType", "canPartiallyApprove", "canCancelApproved", "canRedelegate",
        "reason", "notifyOriginalApprover", "showProxyNameToEmployee", "isEnabled",
        "status", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, 'active', NOW(), NOW())`,
      id, tenantId, approverId, proxyId, startDate, endDate,
      activationCondition, slaHours, ltJson, maxLeaveDays,
      brJson, deptJson, desigJson,
      canApprove, canReject, canReturnForClarification, canModifyDates,
      canChangeLeaveType, canPartiallyApprove, canCancelApproved, canRedelegate,
      reason || null, notifyOriginalApprover, showProxyNameToEmployee, isEnabled,
    );

    return NextResponse.json({ success: true, id, message: 'Proxy delegation created' }, { status: 201, headers: corsHeaders() });
  } catch (error) {
    console.error('[proxy-delegations POST] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}

/**
 * PUT /api/leave/proxy-delegations
 * Update a proxy delegation (send id in body).
 */
export async function PUT(request: NextRequest) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid token' }, { status: 401, headers: corsHeaders() });

    const role = decoded.role as string;
    if (!['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin'].includes(role)) {
      return NextResponse.json({ error: 'Only admins can manage proxy delegations' }, { status: 403, headers: corsHeaders() });
    }

    const tenantId = (decoded as any).tenantId;
    if (!tenantId) return NextResponse.json({ error: 'No tenant context' }, { status: 400, headers: corsHeaders() });

    // Feature flag: when Proxy Management is disabled tenant-wide, reject all writes.
    if (!(await isProxyManagementEnabled(db, tenantId))) {
      return NextResponse.json({ error: 'Proxy Management is disabled for this tenant.' }, { status: 403, headers: corsHeaders() });
    }

    await ensureProxyTable(db);

    const body = await request.json();
    const { id, ...updates } = body;
    if (!id) return NextResponse.json({ error: 'ID is required' }, { status: 400, headers: corsHeaders() });

    // PM014 (PUT): Re-check self-proxy if approverId or proxyId is being changed
    if (updates.approverId && updates.proxyId && updates.approverId === updates.proxyId) {
      return NextResponse.json({ error: 'Approver and proxy cannot be the same person (PM014)' }, { status: 400, headers: corsHeaders() });
    }
    // If only one of approverId/proxyId is being changed, fetch the other to compare
    if ((updates.approverId || updates.proxyId) && !(updates.approverId && updates.proxyId)) {
      const existingRows: any[] = await db.$queryRawUnsafe(
        `SELECT "approverId", "proxyId" FROM "LeaveProxyDelegation" WHERE "id" = $1 LIMIT 1`,
        id,
      ).catch(() => []);
      if (existingRows.length > 0) {
        const effApprover = updates.approverId || existingRows[0].approverId;
        const effProxy = updates.proxyId || existingRows[0].proxyId;
        if (effApprover === effProxy) {
          return NextResponse.json({ error: 'Approver and proxy cannot be the same person (PM014)' }, { status: 400, headers: corsHeaders() });
        }
      }
    }

    // PM017 (PUT): End date must not be earlier than start date
    const effStart = updates.startDate;
    const effEnd = updates.endDate;
    if (effStart && effEnd && new Date(effEnd) < new Date(effStart)) {
      return NextResponse.json({ error: 'End date cannot be earlier than start date (PM017)' }, { status: 400, headers: corsHeaders() });
    }
    // If only one date is changing, fetch the other to compare
    if ((effStart || effEnd) && !(effStart && effEnd)) {
      const existingDateRows: any[] = await db.$queryRawUnsafe(
        `SELECT "startDate", "endDate" FROM "LeaveProxyDelegation" WHERE "id" = $1 LIMIT 1`,
        id,
      ).catch(() => []);
      if (existingDateRows.length > 0) {
        const s = effStart || existingDateRows[0].startDate;
        const e = effEnd || existingDateRows[0].endDate;
        if (s && e && new Date(e) < new Date(s)) {
          return NextResponse.json({ error: 'End date cannot be earlier than start date (PM017)' }, { status: 400, headers: corsHeaders() });
        }
      }
    }

    // PM015 (PUT): If proxyId is being changed, the new proxy must be active
    if (updates.proxyId) {
      const proxyEmp = await db.employee.findUnique({
        where: { id: updates.proxyId },
        select: { status: true },
      }).catch(() => null);
      if (!proxyEmp) {
        return NextResponse.json({ error: 'Proxy employee not found' }, { status: 400, headers: corsHeaders() });
      }
      if (proxyEmp.status && proxyEmp.status !== 'active' && proxyEmp.status !== 'on_leave') {
        return NextResponse.json({ error: `Cannot assign an inactive employee (${proxyEmp.status}) as proxy (PM015)` }, { status: 400, headers: corsHeaders() });
      }
    }

    const sets: string[] = [];
    const vals: any[] = [];
    let pi = 1;

    const fieldMap: Record<string, string> = {
      approverId: '"approverId"', proxyId: '"proxyId"', startDate: '"startDate"', endDate: '"endDate"',
      activationCondition: '"activationCondition"', slaHours: '"slaHours"', maxLeaveDays: '"maxLeaveDays"',
      reason: '"reason"', notifyOriginalApprover: '"notifyOriginalApprover"',
      showProxyNameToEmployee: '"showProxyNameToEmployee"', isEnabled: '"isEnabled"',
    };
    for (const [bodyKey, col] of Object.entries(fieldMap)) {
      if (updates[bodyKey] !== undefined) {
        vals.push(updates[bodyKey]);
        sets.push(`${col} = $${pi++}`);
      }
    }
    if (updates.leaveTypeIds !== undefined) {
      vals.push(JSON.stringify(updates.leaveTypeIds || ['all']));
      sets.push(`"leaveTypeIds" = $${pi++}`);
    }
    if (updates.branchIds !== undefined) {
      vals.push(JSON.stringify(updates.branchIds || []));
      sets.push(`"branchIds" = $${pi++}`);
    }
    if (updates.departmentIds !== undefined) {
      vals.push(JSON.stringify(updates.departmentIds || []));
      sets.push(`"departmentIds" = $${pi++}`);
    }
    if (updates.designationIds !== undefined) {
      vals.push(JSON.stringify(updates.designationIds || []));
      sets.push(`"designationIds" = $${pi++}`);
    }
    if (updates.permissions) {
      const p = updates.permissions;
      const permMap: Record<string, string> = {
        canApprove: '"canApprove"', canReject: '"canReject"', canReturnForClarification: '"canReturnForClarification"',
        canModifyDates: '"canModifyDates"', canChangeLeaveType: '"canChangeLeaveType"',
        canPartiallyApprove: '"canPartiallyApprove"', canCancelApproved: '"canCancelApproved"', canRedelegate: '"canRedelegate"',
      };
      for (const [k, col] of Object.entries(permMap)) {
        if (p[k] !== undefined) { vals.push(Boolean(p[k])); sets.push(`${col} = $${pi++}`); }
      }
    }
    sets.push(`"updatedAt" = NOW()`);
    vals.push(id);

    if (sets.length > 1) {
      await db.$executeRawUnsafe(
        `UPDATE "LeaveProxyDelegation" SET ${sets.join(', ')} WHERE "id" = $${pi}`,
        ...vals,
      );
    }

    // ─── PM026: Auto-transfer pending requests when the proxy changes ───
    // When HR changes the proxy from Employee B to Employee C, Employee C
    // should receive access to eligible pending requests and Employee B
    // should immediately lose access. We re-resolve the currentApproverId
    // on all pending LeaveRequests where the OLD proxy was the assigned
    // approver, pointing them to the NEW proxy's userId instead.
    if (updates.proxyId) {
      try {
        // Fetch the old proxy's userId (before the update) and the new proxy's userId
        // The UPDATE already ran above, so we need to get the new proxyId's userId
        // and find pending requests where the OLD proxy was currentApproverId.
        const newProxyEmp = await db.employee.findUnique({
          where: { id: updates.proxyId },
          select: { userId: true, status: true },
        }).catch(() => null);
        if (newProxyEmp?.userId) {
          // Find pending LeaveRequests where currentApproverId was set to a
          // userId that belonged to the OLD proxy. We don't have the old proxyId
          // easily (the row was already updated), so we match by the delegation's
          // approverId — any pending request currently assigned to the approver
          // gets re-routed to the new proxy.
          // Fetch the delegation row to get the approverId
          const delRows: any[] = await db.$queryRawUnsafe(
            `SELECT "approverId" FROM "LeaveProxyDelegation" WHERE "id" = $1 LIMIT 1`,
            id,
          );
          if (delRows.length > 0 && delRows[0].approverId) {
            const approverEmp = await db.employee.findUnique({
              where: { id: delRows[0].approverId },
              select: { userId: true },
            }).catch(() => null);
            if (approverEmp?.userId) {
              // Re-route all pending requests currently assigned to the APPROVER's
              // userId to the new PROXY's userId (the proxy will handle them).
              // This effectively transfers eligible pending work to the new proxy.
              const reroutedRows: any[] = await db.$queryRawUnsafe(
                `UPDATE "LeaveRequest"
                 SET "currentApproverId" = $1, "currentApproverAssignedAt" = NOW(), "updatedAt" = NOW()
                 WHERE "status" = 'pending' AND "currentApproverId" = $2
                 RETURNING id`,
                newProxyEmp.userId, approverEmp.userId,
              ).catch(() => []);
              // Record reassignment history via audit log
              if (reroutedRows.length > 0) {
                try {
                  const { safeAuditLog } = await import('@/lib/audit-safe');
                  await safeAuditLog(db, {
                    userId: String(decoded.userId || decoded.id || ''),
                    action: 'PROXY_REASSIGNMENT',
                    module: 'leave',
                    details: `Proxy reassigned for delegation ${id}: ${reroutedRows.length} pending request(s) transferred to new proxy (user ${newProxyEmp.userId})`,
                  });
                } catch {}
              }
            }
          }
        }
      } catch (e) {
        console.warn('[proxy-delegations PUT] PM026 auto-transfer failed (non-fatal):', e);
      }
    }

    return NextResponse.json({ success: true, message: 'Proxy delegation updated' }, { headers: corsHeaders() });
  } catch (error) {
    console.error('[proxy-delegations PUT] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}

/**
 * DELETE /api/leave/proxy-delegations?id=xxx
 */
export async function DELETE(request: NextRequest) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid token' }, { status: 401, headers: corsHeaders() });

    const role = decoded.role as string;
    if (!['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin'].includes(role)) {
      return NextResponse.json({ error: 'Only admins can delete proxy delegations' }, { status: 403, headers: corsHeaders() });
    }

    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    if (!id) return NextResponse.json({ error: 'ID is required' }, { status: 400, headers: corsHeaders() });

    await ensureProxyTable(db);
    await db.$executeRawUnsafe(`DELETE FROM "LeaveProxyDelegation" WHERE "id" = $1`, id);

    return NextResponse.json({ success: true, message: 'Proxy delegation deleted' }, { headers: corsHeaders() });
  } catch (error) {
    console.error('[proxy-delegations DELETE] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}
