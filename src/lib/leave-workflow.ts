/**
 * Leave Approval Workflow Engine
 *
 * Handles dynamic multi-tier leave approval:
 *   1. Resolves the approver chain from LeaveWorkflowConfig
 *   2. Resolves concrete user IDs for each tier (reporting_manager → userId, etc.)
 *   3. Creates LeaveApprovalStep rows for each tier
 *   4. Advances the workflow on each approve/reject
 *   5. Sends notifications at each stage
 *
 * Approver types:
 *   - 'reporting_manager' → Employee.reportingManagerId → User.id
 *   - 'department_head'   → Department.headId → User.id
 *   - 'hr_admin'          → any user with role 'admin' in the tenant
 *   - 'tenant_admin'      → any user with role 'tenant_admin' in the tenant
 *   - 'specific_user'     → the exact user ID specified in approverId
 *   - 'specific_employee' → the employee ID specified → resolve to their userId
 */

import type { PrismaClient } from '@/generated/prisma/client';
import { computeWorkingDays, getHolidaysInRange, getWeekendDays, leaveDaysConsumed } from '@/lib/working-days';
import { syncAttendanceForLeave } from '@/lib/attendance-leave-sync';

export interface WorkflowTier {
  tier: number;
  // approverType is now a free-form role label (any role that exists in the
  // tenant's User table). The canonical resolver is approverId below.
  approverType: string;
  // Employee ID (preferred) — the frontend "Approver (by role)" dropdown
  // always stores an Employee.id here. Resolved to User.id at runtime.
  // For 'specific_user' (legacy) it may already be a User.id — handled below.
  approverId?: string | null;
  label?: string;
}

export interface WorkflowConfig {
  tiers: WorkflowTier[];
  requireAllTiers: boolean;
  autoApproveShortLeave?: boolean;
  shortLeaveMaxDays?: number;

  // ─── Unified policy rules (absorbed from legacy LeavePolicyRule) ───
  // These were previously configured in the separate "Policy Rules &
  // Leave Type Configuration" tab. They are now part of the single
  // workflow config so leave has ONE source of truth for both policy
  // and approval chain.
  // ─── Post-approval employee/approver actions (Hold · Propose dates · Cancel) ───
  // After APPROVAL the employee may raise a cancellation request that flows to
  // the approver for sign-off (balance restored on approval).
  allowCancelAfterApproval?: boolean;
  // The approver (manager/HR/admin) can HOLD a leave — pending (pause the
  // approval) or approved (even on its last working day) — with a mandatory
  // reason. Hold reserves the balance and pauses attendance for the range.
  allowApproverHold?: boolean;
  // With a hold, the approver can PROPOSE different dates; the employee can
  // ACCEPT them or COUNTER-PROPOSE other dates for the approver to apply.
  allowDateProposal?: boolean;
  // BUG_264 fix: policy for cancelling a leave whose period has ALREADY
  // ended. allowCancelAfterLeaveEnd=false blocks cancelling past leaves
  // entirely; cancelWithinDaysAfterLeaveEnd=N restricts cancellation to N
  // days after the leave end date (null/0 = no time limit).
  allowCancelAfterLeaveEnd?: boolean;
  cancelWithinDaysAfterLeaveEnd?: number | null;

  sandwichRuleEnabled?: boolean;        // leave sandwiched between holidays/weekends counts as leave
  proRataEnabled?: boolean;             // pro-rata leave for mid-year joiners
  probationRestriction?: boolean;       // restrict leave during probation
  probationMonths?: number;             // months of probation before full leave access
  encashmentAllowed?: boolean;          // can encash unused leave
  carryForwardGlobal?: boolean;         // global carry-forward toggle
  maxCarryForwardDays?: number;         // max days that can be carried forward
  // Leave-type allocations are kept in the LeaveType table itself (per-type
  // defaultDays / carryForward), so they are NOT duplicated here. The
  // LeavePolicyRule.leaveTypeAllocations JSON is deprecated.
}

export const DEFAULT_WORKFLOW_CONFIG: WorkflowConfig = {
  tiers: [
    { tier: 1, approverType: 'reporting_manager', label: 'Reporting Manager' },
    { tier: 2, approverType: 'hr_admin', label: 'HR Admin' },
  ],
  requireAllTiers: true,
  autoApproveShortLeave: false,
  shortLeaveMaxDays: 1,
  // Post-approval action defaults (all enabled — the flows ship on)
  allowCancelAfterApproval: true,
  allowApproverHold: true,
  allowDateProposal: true,
  // BUG_264: past-leave cancellation policy defaults (allowed, no time window)
  allowCancelAfterLeaveEnd: true,
  cancelWithinDaysAfterLeaveEnd: null,
  // Unified policy defaults (mirror legacy LeavePolicyRule defaults)
  sandwichRuleEnabled: true,
  proRataEnabled: false,
  probationRestriction: true,
  probationMonths: 6,
  encashmentAllowed: false,
  carryForwardGlobal: true,
  maxCarryForwardDays: 5,
};

/**
 * Load the active workflow config for a tenant + leave type.
 * Falls back to a leave-type-specific config, then a tenant-wide config,
 * then inherits policy-rule fields from the legacy LeavePolicyRule table,
 * then the DEFAULT_WORKFLOW_CONFIG.
 */
export async function loadWorkflowConfig(
  db: PrismaClient,
  tenantId: string,
  leaveTypeId?: string | null,
): Promise<{ config: WorkflowConfig; configId: string | null }> {
  try {
    // 1. Try leave-type-specific config
    if (leaveTypeId) {
      const typeConfig = await (db as any).leaveWorkflowConfig?.findFirst({
        where: { tenantId, leaveTypeId, isActive: true },
        orderBy: { updatedAt: 'desc' },
      });
      if (typeConfig) {
        const parsed = JSON.parse(typeConfig.config) as WorkflowConfig;
        return { config: { ...DEFAULT_WORKFLOW_CONFIG, ...parsed }, configId: typeConfig.id };
      }
    }
    // 2. Try tenant-wide config (leaveTypeId IS NULL)
    const tenantConfig = await (db as any).leaveWorkflowConfig?.findFirst({
      where: { tenantId, leaveTypeId: null, isActive: true },
      orderBy: { updatedAt: 'desc' },
    });
    if (tenantConfig) {
      const parsed = JSON.parse(tenantConfig.config) as WorkflowConfig;
      return { config: { ...DEFAULT_WORKFLOW_CONFIG, ...parsed }, configId: tenantConfig.id };
    }
  } catch {
    // Table might not exist yet — fall through to legacy fallback
  }

  // 3. Legacy fallback — inherit policy-rule fields from LeavePolicyRule
  // table so admins who configured the old "Policy Rules" tab don't lose
  // their sandwich / pro-rata / probation / encashment / carry-forward
  // settings until they save a unified workflow config.
  try {
    const legacyRule = await (db as any).leavePolicyRule?.findFirst({
      where: { status: 'active', employmentType: 'all' },
      orderBy: [{ priority: 'desc' }, { updatedAt: 'desc' }],
    });
    if (legacyRule) {
      return {
        config: {
          ...DEFAULT_WORKFLOW_CONFIG,
          sandwichRuleEnabled: legacyRule.sandwichRuleEnabled ?? DEFAULT_WORKFLOW_CONFIG.sandwichRuleEnabled,
          proRataEnabled: legacyRule.proRataEnabled ?? DEFAULT_WORKFLOW_CONFIG.proRataEnabled,
          probationRestriction: legacyRule.probationRestriction ?? DEFAULT_WORKFLOW_CONFIG.probationRestriction,
          probationMonths: Number(legacyRule.probationMonths ?? DEFAULT_WORKFLOW_CONFIG.probationMonths),
          encashmentAllowed: legacyRule.encashmentAllowed ?? DEFAULT_WORKFLOW_CONFIG.encashmentAllowed,
          carryForwardGlobal: legacyRule.carryForwardGlobal ?? DEFAULT_WORKFLOW_CONFIG.carryForwardGlobal,
          maxCarryForwardDays: Number(legacyRule.maxCarryForwardDays ?? DEFAULT_WORKFLOW_CONFIG.maxCarryForwardDays),
        },
        configId: null,
      };
    }
  } catch {
    /* legacy table may not exist — ignore */
  }

  // 4. Default config
  return { config: DEFAULT_WORKFLOW_CONFIG, configId: null };
}

/**
 * BUG FIX (Proxy Management): Resolve an active proxy for a given approver.
 * Queries the LeaveProxyDelegation table for active delegations where:
 *   - approverId matches the original approver's Employee ID
 *   - isEnabled = true
 *   - startDate <= today <= endDate (or no dates set)
 *   - activationCondition is 'always' or 'on_leave' (with approver actually on leave)
 * Returns the proxy's userId, or null if no active proxy.
 */
/**
 * Resolved proxy info — includes the proxy's userId plus all scope/limit
 * fields needed by canUserApproveCurrentTier() to enforce:
 *   - PM020: block self-approval (proxy is the leave requester)
 *   - PM021: enforce scope (leaveTypeIds, branchIds, departmentIds, maxLeaveDays)
 *   - PM025/PM028: enforce SLA + date-range expiry
 *   - PM030: check proxy account is still active
 */
interface ResolvedProxy {
  userId: string;
  proxyEmployeeId: string;
  maxLeaveDays: number;       // 0 = unlimited
  leaveTypeIds: string[];     // empty = all leave types
  branchIds: string[];        // empty = all branches
  departmentIds: string[];    // empty = all departments
  slaHours: number;           // 0 = no SLA limit
  delegationId: string;
}

/**
 * Resolve the active proxy for a given approver (by userId).
 * Returns the proxy's userId + full scope info, or null if no active proxy.
 *
 * Enforces:
 *   - PM015/PM030: proxy Employee.status must be 'active' (skip inactive proxies)
 *   - PM016: tenantId filter (if provided)
 *   - PM018/PM028: date-range enforcement (start ≤ today ≤ end)
 *   - PM022: isEnabled must be true
 *
 * Returns the FIRST matching active proxy (there should typically be only one
 * per approver at a time; if multiple exist, the first by startDate wins).
 */
async function resolveProxyForApproverDetailed(
  db: PrismaClient,
  approverUserId: string,
  tenantId?: string,
): Promise<ResolvedProxy | null> {
  try {
    // Resolve the approver's Employee ID from their User ID
    const approverEmp = await db.employee.findFirst({
      where: { userId: approverUserId },
      select: { id: true },
    }).catch(() => null);
    if (!approverEmp) return null;

    const today = new Date().toISOString().slice(0, 10);

    // Query LeaveProxyDelegation for active proxy assignments — fetch ALL
    // scope fields so the caller can enforce PM021 (scope) and maxLeaveDays.
    // Include tenantId in the WHERE clause for PM016 (cross-tenant block).
    const proxyRows: any[] = await db.$queryRawUnsafe(
      `SELECT id, "proxyId", "activationCondition", "isEnabled", "startDate", "endDate",
              "maxLeaveDays", "leaveTypeIds", "branchIds", "departmentIds", "slaHours"
       FROM "LeaveProxyDelegation"
       WHERE "approverId" = $1 AND "isEnabled" = true
       ${tenantId ? `AND "tenantId" = $2` : ''}
       ORDER BY "startDate" ASC
       LIMIT 1`,
      ...(tenantId ? [approverEmp.id, tenantId] : [approverEmp.id]),
    ).catch(() => []);

    if (!proxyRows || proxyRows.length === 0) return null;

    const row = proxyRows[0];

    // Check date range (PM018/PM028)
    const start = row.startDate ? String(row.startDate).slice(0, 10) : null;
    const end = row.endDate ? String(row.endDate).slice(0, 10) : null;
    if (start && today < start) return null; // Before activation — not active yet
    if (end && today > end) return null;     // After expiry — inactive

    // Check activation condition
    const cond = (row.activationCondition || 'always').toLowerCase();
    if (cond === 'on_leave') {
      // Only active if the original approver is currently on approved leave
      const onLeaveRows: any[] = await db.$queryRawUnsafe(
        `SELECT 1 FROM "LeaveRequest" lr
         JOIN "Employee" e ON e.id = lr."employeeId"
         WHERE e.id = $1 AND lr.status = 'approved'
           AND lr."startDate" <= CURRENT_DATE AND lr."endDate" >= CURRENT_DATE
         LIMIT 1`,
        approverEmp.id,
      ).catch(() => []);
      if (onLeaveRows.length === 0) return null; // Approver not on leave
    }
    // 'sla_timeout' and 'always' → proxy is active immediately

    // Resolve proxy's userId from their Employee ID
    // PM015/PM030: check the proxy employee is still active
    const proxyEmp = await db.employee.findUnique({
      where: { id: row.proxyId },
      select: { userId: true, status: true },
    }).catch(() => null);
    if (!proxyEmp?.userId) return null;
    // PM015/PM030: skip if the proxy's employee record is inactive/deleted
    if (proxyEmp.status && proxyEmp.status !== 'active' && proxyEmp.status !== 'on_leave') {
      return null;
    }

    // Parse JSON array fields safely
    const parseJsonArr = (v: any): string[] => {
      try { const a = typeof v === 'string' ? JSON.parse(v) : v; return Array.isArray(a) ? a.map(String) : []; } catch { return []; }
    };

    return {
      userId: proxyEmp.userId,
      proxyEmployeeId: row.proxyId,
      maxLeaveDays: Number(row.maxLeaveDays) || 0,
      leaveTypeIds: parseJsonArr(row.leaveTypeIds),
      branchIds: parseJsonArr(row.branchIds),
      departmentIds: parseJsonArr(row.departmentIds),
      slaHours: Number(row.slaHours) || 0,
      delegationId: String(row.id),
    };
  } catch {
    return null;
  }
}

/**
 * Backward-compatible wrapper: returns just the proxy's userId (or null).
 * Kept for callers that only need the userId (resolveApproverForTier).
 */
async function resolveProxyForApprover(
  db: PrismaClient,
  approverUserId: string,
  tenantId?: string,
): Promise<string | null> {
  const proxy = await resolveProxyForApproverDetailed(db, approverUserId, tenantId);
  return proxy?.userId ?? null;
}

/**
 * Resolve a concrete user ID for a single tier's approver type.
 * Returns the user ID or null if no approver could be resolved.
 */
export async function resolveApproverForTier(
  db: PrismaClient,
  employeeId: string,
  tenantId: string,
  tier: WorkflowTier,
): Promise<string | null> {
  try {
    // Fetch the employee with department + reporting manager
    const emp = await db.employee.findUnique({
      where: { id: employeeId },
      select: {
        id: true,
        userId: true,
        reportingManagerId: true,
        departmentId: true,
        department: { select: { id: true, headId: true } },
      },
    });
    if (!emp) return null;

    // ─── Primary resolver: approverId ───
    // The approval-workflows UI always stores the picked employee's ID in
    // approverId (regardless of the role label). Resolve it to a User.id
    // so the workflow actually routes to the person the admin selected.
    // This makes 'tenant_admin', 'hr_admin', 'manager', 'employee', etc.
    // all work — the role is just a category label.
    if (tier.approverId) {
      // 1. Try as Employee.id (the common case from the UI dropdown)
      try {
        const targetEmp = await db.employee.findUnique({
          where: { id: tier.approverId },
          select: { userId: true, status: true },
        });
        if (targetEmp?.userId) {
          // BUG FIX (Proxy Management): Check if this approver has an active
          // proxy delegation. If so, route to the proxy instead.
          const proxyUserId = await resolveProxyForApprover(db, targetEmp.userId, tenantId);
          if (proxyUserId) {
            return proxyUserId;
          }
          return targetEmp.userId;
        }
      } catch { /* fall through */ }

      // 2. Try as User.id directly (legacy 'specific_user' configs)
      try {
        const targetUser = await db.user.findUnique({
          where: { id: tier.approverId },
          select: { id: true },
        });
        if (targetUser) return tier.approverId;
      } catch { /* fall through to role-based resolution */ }
    }

    // ─── Fallback: role-based resolution ───
    // Used when approverId is null (e.g. older configs, or 'reporting_manager'
    // which is inherently relative to the requesting employee).
    // DEF-04 (High): The switch collects its result into `resolved` instead
    // of returning directly. When `resolved` is still null after the switch
    // (all primary resolution paths failed), we apply last-resort fallbacks
    // below to guarantee there's always an approver — previously a null
    // result caused the request to broadcast to all admins and stall.
    let resolved: string | null = null;
    switch (tier.approverType) {
      case 'reporting_manager': {
        if (!emp.reportingManagerId) { resolved = null; break; }
        const mgr = await db.employee.findUnique({
          where: { id: emp.reportingManagerId },
          select: { userId: true },
        });
        if (mgr?.userId) {
          // BUG FIX (Proxy): Check for proxy delegation on the reporting manager
          const proxyUserId = await resolveProxyForApprover(db, mgr.userId, tenantId);
          resolved = proxyUserId || mgr.userId;
        }
        break;
      }
      case 'department_head': {
        const headId = emp.department?.headId;
        if (!headId) { resolved = null; break; }
        const head = await db.employee.findUnique({
          where: { id: headId },
          select: { userId: true },
        });
        if (head?.userId) {
          // BUG FIX (Proxy): Check for proxy delegation on the department head
          const proxyUserId = await resolveProxyForApprover(db, head.userId, tenantId);
          resolved = proxyUserId || head.userId;
        }
        break;
      }
      case 'hr_admin': {
        // Find any active admin user in the tenant
        const admin = await db.user.findFirst({
          where: { tenantId, role: 'admin', status: 'active' },
          select: { id: true },
        });
        if (admin?.id) {
          // BUG FIX (Proxy): Check for proxy delegation on the admin
          const proxyUserId = await resolveProxyForApprover(db, admin.id, tenantId);
          resolved = proxyUserId || admin.id;
        }
        break;
      }
      case 'tenant_admin': case 'ceo': {
        const admin = await db.user.findFirst({
          where: { tenantId, role: 'tenant_admin', status: 'active' },
          select: { id: true },
        });
        if (admin?.id) {
          // BUG FIX (Proxy): Check for proxy delegation on the tenant admin
          const proxyUserId = await resolveProxyForApprover(db, admin.id, tenantId);
          resolved = proxyUserId || admin.id;
        }
        break;
      }
      case 'admin': {
        // 'admin' role (separate from 'hr_admin' label) — same lookup
        const admin = await db.user.findFirst({
          where: { tenantId, role: 'admin', status: 'active' },
          select: { id: true },
        });
        resolved = admin?.id || null;
        break;
      }
      case 'manager': case 'employee': {
        // Generic role fallback — find any active user with this role.
        // This is rarely hit because the UI always sets approverId, but
        // it keeps the engine functional for legacy configs.
        const user = await db.user.findFirst({
          where: { tenantId, role: tier.approverType, status: 'active' },
          select: { id: true },
        });
        resolved = user?.id || null;
        break;
      }
      case 'specific_user': {
        resolved = tier.approverId || null;
        break;
      }
      case 'specific_employee': {
        if (!tier.approverId) { resolved = null; break; }
        const target = await db.employee.findUnique({
          where: { id: tier.approverId },
          select: { userId: true },
        });
        resolved = target?.userId || null;
        break;
      }
      default: {
        // Unknown role label — last-ditch attempt: find any active user
        // in the tenant whose role matches the label. Returns null if no
        // such user exists, which the caller handles gracefully.
        try {
          const user = await db.user.findFirst({
            where: { tenantId, role: tier.approverType, status: 'active' },
            select: { id: true },
          });
          resolved = user?.id || null;
        } catch {
          resolved = null;
        }
        break;
      }
    }

    if (resolved) return resolved;

    // ─── DEF-04 (High): Last-resort fallbacks when ALL resolution paths fail ───
    // approverId was null/invalid AND the role-based switch above couldn't
    // resolve a user. Previously this function returned null and the caller
    // broadcast the request to all admins in the tenant — the request then
    // sat with no concrete approver and the leave stalled. Now we fall back,
    // in order, to:
    //   1. The employee's reporting manager (sensible default approver)
    //   2. The first active admin in the tenant (final safety net)
    // This guarantees there's always a concrete approver assigned so the
    // workflow can actually progress.

    // 1. Reporting manager fallback
    if (emp.reportingManagerId) {
      try {
        const mgr = await db.employee.findUnique({
          where: { id: emp.reportingManagerId },
          select: { userId: true, status: true },
        });
        if (mgr?.userId) {
          const proxyUserId = await resolveProxyForApprover(db, mgr.userId, tenantId);
          const finalId = proxyUserId || mgr.userId;
          if (finalId) {
            console.warn(
              `[LeaveWorkflow] DEF-04 fallback: tier ${tier.tier} (${tier.approverType}) ` +
              `resolved to reporting manager ${finalId} for employee ${employeeId}`,
            );
            return finalId;
          }
        }
      } catch { /* non-fatal — try next fallback */ }
    }

    // 2. First active admin in the tenant fallback
    try {
      const admin = await db.user.findFirst({
        where: {
          tenantId,
          role: { in: ['admin', 'tenant_admin', 'super_admin', 'ceo', 'hr_admin'] },
          status: 'active',
        },
        select: { id: true },
      });
      if (admin?.id) {
        console.warn(
          `[LeaveWorkflow] DEF-04 fallback: tier ${tier.tier} (${tier.approverType}) ` +
          `resolved to first active admin ${admin.id} for employee ${employeeId}`,
        );
        return admin.id;
      }
    } catch { /* non-fatal */ }

    return null;
  } catch (err) {
    console.error('[LeaveWorkflow] resolveApproverForTier failed:', err);
    return null;
  }
}

/**
 * Initialize the workflow for a newly-submitted leave request.
 * Creates LeaveApprovalStep rows for each tier, sets the workflowStage
 * to the first tier, and notifies the first approver.
 *
 * Returns the resolved currentApproverId (or null if no workflow was set up).
 */
export async function initializeLeaveWorkflow(
  db: PrismaClient,
  leaveRequestId: string,
  employeeId: string,
  tenantId: string,
  config: WorkflowConfig,
  configId: string | null,
  leaveTypeName?: string,
): Promise<{ currentApproverId: string | null; firstTier: number }> {
  // Snapshot the config so historical requests retain their original chain
  const configSnapshot = JSON.stringify({ config, configId, initializedAt: new Date().toISOString() });

  // If no tiers, fall back to legacy single-step behavior
  if (!config.tiers || config.tiers.length === 0) {
    await db.$executeRawUnsafe(
      `UPDATE "LeaveRequest" SET "workflowStage" = NULL, "workflowConfigSnapshot" = $1, "updatedAt" = NOW() WHERE "id" = $2`,
      configSnapshot,
      leaveRequestId,
    ).catch(() => null);
    return { currentApproverId: null, firstTier: 0 };
  }

  const firstTier = config.tiers[0];
  const firstApproverId = await resolveApproverForTier(db, employeeId, tenantId, firstTier);

  // Set the workflow stage to tier 1
  const stage = `tier_${firstTier.tier}_review`;
  await db.$executeRawUnsafe(
    `UPDATE "LeaveRequest" SET "workflowStage" = $1, "currentApproverId" = $2, "workflowConfigSnapshot" = $3, "updatedAt" = NOW() WHERE "id" = $4`,
    stage,
    firstApproverId,
    configSnapshot,
    leaveRequestId,
  ).catch(async (err: Error) => {
    // If the columns don't exist (tenant DB not synced), try ALTER + retry
    console.warn('[LeaveWorkflow] workflowStage update failed, trying schema sync:', err.message);
    try {
      await db.$executeRawUnsafe(`ALTER TABLE "LeaveRequest" ADD COLUMN IF NOT EXISTS "workflowStage" TEXT`);
      await db.$executeRawUnsafe(`ALTER TABLE "LeaveRequest" ADD COLUMN IF NOT EXISTS "currentApproverId" TEXT`);
      await db.$executeRawUnsafe(`ALTER TABLE "LeaveRequest" ADD COLUMN IF NOT EXISTS "workflowConfigSnapshot" TEXT`);
      await db.$executeRawUnsafe(
        `UPDATE "LeaveRequest" SET "workflowStage" = $1, "currentApproverId" = $2, "workflowConfigSnapshot" = $3, "updatedAt" = NOW() WHERE "id" = $4`,
        stage,
        firstApproverId,
        configSnapshot,
        leaveRequestId,
      );
    } catch (e2) {
      console.error('[LeaveWorkflow] schema sync + retry failed:', e2);
    }
  });

  // Create LeaveApprovalStep rows for ALL tiers (with action=NULL)
  // This gives us a complete approval chain preview upfront
  for (const tier of config.tiers) {
    const approverUserId = tier.tier === firstTier.tier
      ? firstApproverId
      : null; // Will be resolved when this tier becomes active

    try {
      // Check if the LeaveApprovalStep table exists; if not, create it
      await db.$executeRawUnsafe(
        `INSERT INTO "LeaveApprovalStep" ("id", "leaveRequestId", "tier", "approverType", "approverUserId", "createdAt")
         VALUES ($1, $2, $3, $4, $5, NOW())
         ON CONFLICT DO NOTHING`,
        `las-${leaveRequestId}-${tier.tier}-${Date.now().toString(36)}`,
        leaveRequestId,
        tier.tier,
        tier.approverType,
        approverUserId,
      ).catch(async (err: Error) => {
        // Table might not exist — create it and retry
        if (err.message.includes('relation') || err.message.includes('does not exist')) {
          await db.$executeRawUnsafe(
            `CREATE TABLE IF NOT EXISTS "LeaveApprovalStep" (
              "id" TEXT NOT NULL,
              "leaveRequestId" TEXT NOT NULL,
              "tier" INTEGER NOT NULL,
              "approverType" TEXT NOT NULL,
              "approverUserId" TEXT,
              "actionByUserId" TEXT,
              "action" TEXT,
              "comments" TEXT,
              "actionAt" TIMESTAMP(3),
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT NOW(),
              CONSTRAINT "LeaveApprovalStep_pkey" PRIMARY KEY ("id")
            )`,
          ).catch(() => null);
          await db.$executeRawUnsafe(
            `CREATE INDEX IF NOT EXISTS "LeaveApprovalStep_leaveRequestId_idx" ON "LeaveApprovalStep"("leaveRequestId")`,
          ).catch(() => null);
          // Retry insert
          await db.$executeRawUnsafe(
            `INSERT INTO "LeaveApprovalStep" ("id", "leaveRequestId", "tier", "approverType", "approverUserId", "createdAt")
             VALUES ($1, $2, $3, $4, $5, NOW())
             ON CONFLICT DO NOTHING`,
            `las-${leaveRequestId}-${tier.tier}-${Date.now().toString(36)}`,
            leaveRequestId,
            tier.tier,
            tier.approverType,
            approverUserId,
          ).catch(() => null);
        }
      });
    } catch (e) {
      console.error('[LeaveWorkflow] Failed to create approval step for tier', tier.tier, e);
    }
  }

  return { currentApproverId: firstApproverId, firstTier: firstTier.tier };
}

/**
 * Advance the workflow to the next tier after the current tier approves.
 * If this was the last tier, finalize the leave request (status='approved').
 *
 * Returns:
 *   - { finalized: true } if the request is now fully approved
 *   - { finalized: false, nextApproverId, nextTier } if advanced to next tier
 */
export async function advanceLeaveWorkflow(
  db: PrismaClient,
  leaveRequestId: string,
  employeeId: string,
  tenantId: string,
  approvedByUserId: string,
  comments: string,
  leaveTypeName?: string,
): Promise<{ finalized: boolean; nextApproverId: string | null; nextTier: number | null }> {
  // Load the workflow config snapshot from the leave request
  let config: WorkflowConfig | null = null;
  try {
    const rows = await db.$queryRawUnsafe(
      `SELECT "workflowConfigSnapshot" FROM "LeaveRequest" WHERE "id" = $1 LIMIT 1`,
      leaveRequestId,
    ) as any[];
    if (rows?.[0]?.workflowconfigsnapshot || rows?.[0]?.workflowConfigSnapshot) {
      const snapshot = JSON.parse(rows[0].workflowconfigsnapshot || rows[0].workflowConfigSnapshot);
      config = snapshot.config;
    }
  } catch (err) {
    console.error('[LeaveWorkflow] Failed to load config snapshot:', err);
  }

  if (!config || !config.tiers || config.tiers.length === 0) {
    // No workflow — legacy single-step. Finalize immediately.
    return { finalized: true, nextApproverId: null, nextTier: null };
  }

  // Find the current tier from the workflowStage
  let currentTierNum = 1;
  try {
    const rows = await db.$queryRawUnsafe(
      `SELECT "workflowStage" FROM "LeaveRequest" WHERE "id" = $1 LIMIT 1`,
      leaveRequestId,
    ) as any[];
    const stage = rows?.[0]?.workflowstage || rows?.[0]?.workflowStage;
    if (stage) {
      const match = stage.match(/^tier_(\d+)_review$/);
      if (match) currentTierNum = parseInt(match[1]);
    }
  } catch { /* ignore */ }

  // Mark the current tier's approval step as 'approve'
  try {
    await db.$executeRawUnsafe(
      `UPDATE "LeaveApprovalStep"
         SET "action" = 'approve', "actionByUserId" = $1, "comments" = $2, "actionAt" = NOW()
       WHERE "leaveRequestId" = $3 AND "tier" = $4 AND "action" IS NULL`,
      approvedByUserId,
      comments || null,
      leaveRequestId,
      currentTierNum,
    );
  } catch (e) {
    console.error('[LeaveWorkflow] Failed to update approval step:', e);
  }

  // Find the next tier
  const sortedTiers = [...config.tiers].sort((a, b) => a.tier - b.tier);
  const currentTierIndex = sortedTiers.findIndex(t => t.tier === currentTierNum);
  const nextTier = sortedTiers[currentTierIndex + 1];

  if (!nextTier) {
    // No more tiers — finalize
    await db.$executeRawUnsafe(
      `UPDATE "LeaveRequest"
         SET "status" = 'approved',
             "workflowStage" = 'final_approval',
             "currentApproverId" = NULL,
             "approvedBy" = $1,
             "approvedAt" = NOW(),
             "comments" = $2,
             "updatedAt" = NOW()
       WHERE "id" = $3`,
      approvedByUserId,
      comments || null,
      leaveRequestId,
    ).catch(() => null);

    // ─── Deduct leave balance on final approval ───
    // Bug fix: the workflow engine previously finalized without deducting
    // the leave balance. The PATCH /api/leave/[id] route had its own
    // deduction as a rescue, but centralizing it here ensures every caller
    // gets the deduction for free (and prevents double-deduction since the
    // PATCH route checks result.finalized before deducting).
    //
    // 2026-09 bug fixes:
    //   - Deduction now uses VALIDATED WORKING DAYS (weekends + configured
    //     holidays excluded) instead of raw calendar days.
    //   - The approved leave is now reflected in Attendance (on_leave /
    //     half_day rows) for the affected dates.
    try {
      const lr = await db.leaveRequest.findUnique({
        where: { id: leaveRequestId },
        select: { employeeId: true, leaveTypeId: true, startDate: true, endDate: true, halfDay: true },
      });
      if (lr) {
        const startDay = new Date(lr.startDate);
        const endDay = new Date(lr.endDate);
        let days = lr.halfDay ? 0.5 : Math.ceil(
          (endDay.getTime() - startDay.getTime()) / (1000 * 60 * 60 * 24),
        ) + 1;
        let weekendDow: number[] | undefined;
        try {
          weekendDow = await getWeekendDays(db, tenantId);
          const holidays = await getHolidaysInRange(db, startDay, endDay);
          const walk = computeWorkingDays(startDay, endDay, weekendDow, new Set(holidays.map(h => h.date)));
          days = leaveDaysConsumed(walk, lr.halfDay);
        } catch (wdErr) {
          console.warn(`[leave-workflow] Working-day computation failed (fallback to calendar days) for ${leaveRequestId}:`, wdErr);
        }
        const year = startDay.getFullYear();
        await db.leaveBalance.updateMany({
          where: { employeeId: lr.employeeId, leaveTypeId: lr.leaveTypeId, year },
          data: { used: { increment: days }, remaining: { decrement: days } },
        });

        // Reflect the approved leave in Attendance (non-fatal)
        await syncAttendanceForLeave(db, {
          employeeId: lr.employeeId,
          startDate: lr.startDate,
          endDate: lr.endDate,
          halfDay: lr.halfDay,
          leaveRequestId,
          weekendDow,
        });
      }
    } catch (e) {
      console.warn(`[leave-workflow] Balance deduction on finalize failed (non-fatal) for ${leaveRequestId}:`, e);
    }

    return { finalized: true, nextApproverId: null, nextTier: null };
  }

  // Resolve the next approver
  const nextApproverId = await resolveApproverForTier(db, employeeId, tenantId, nextTier);
  const nextStage = `tier_${nextTier.tier}_review`;

  // ─── PM029: Alert HR when no next approver can be resolved ───
  // The DEF-04 fallback in resolveApproverForTier already tries the reporting
  // manager and first active admin, so nextApproverId should rarely be null.
  // But if it IS null (e.g. no manager + no active admins), we must not
  // silently lose the request. Alert all HR/admin users in the tenant.
  if (!nextApproverId) {
    try {
      const hrUsers: any[] = await db.user.findMany({
        where: {
          tenantId,
          role: { in: ['admin', 'tenant_admin', 'super_admin', 'ceo', 'hr_admin'] },
          status: 'active',
        },
        select: { id: true },
      });
      for (const hr of hrUsers) {
        try {
          await db.notification.create({
            data: {
              userId: hr.id,
              type: 'leave_escalation_alert' as any,
              title: 'No approver resolved — action required',
              message: `Leave request ${leaveRequestId} could not be escalated to tier ${nextTier.tier} (${nextTier.approverType}). No eligible approver was found. Please assign an approver manually.`,
              actionUrl: `/leave`,
            },
          }).catch(() => {});
        } catch {}
      }
      console.warn(`[LeaveWorkflow] PM029: No approver resolved for leave ${leaveRequestId} tier ${nextTier.tier}. Alerted ${hrUsers.length} HR user(s).`);
    } catch (e) {
      console.warn('[LeaveWorkflow] PM029 HR alert failed (non-fatal):', e);
    }
  }

  await db.$executeRawUnsafe(
    `UPDATE "LeaveRequest"
       SET "workflowStage" = $1,
           "currentApproverId" = $2,
           "updatedAt" = NOW()
     WHERE "id" = $3`,
    nextStage,
    nextApproverId,
    leaveRequestId,
  ).catch(() => null);

  // Update the approval step for the next tier with the resolved approver
  try {
    await db.$executeRawUnsafe(
      `UPDATE "LeaveApprovalStep"
         SET "approverUserId" = $1
       WHERE "leaveRequestId" = $2 AND "tier" = $3`,
      nextApproverId,
      leaveRequestId,
      nextTier.tier,
    );
  } catch { /* non-critical */ }

  return { finalized: false, nextApproverId, nextTier: nextTier.tier };
}

/**
 * Reject the leave request at the current tier.
 * Sets status='rejected', marks the current approval step as 'reject',
 * and stops the workflow.
 */
export async function rejectLeaveWorkflow(
  db: PrismaClient,
  leaveRequestId: string,
  rejectedByUserId: string,
  comments: string,
): Promise<void> {
  // Find the current tier
  let currentTierNum = 1;
  try {
    const rows = await db.$queryRawUnsafe(
      `SELECT "workflowStage" FROM "LeaveRequest" WHERE "id" = $1 LIMIT 1`,
      leaveRequestId,
    ) as any[];
    const stage = rows?.[0]?.workflowstage || rows?.[0]?.workflowStage;
    if (stage) {
      const match = stage.match(/^tier_(\d+)_review$/);
      if (match) currentTierNum = parseInt(match[1]);
    }
  } catch { /* ignore */ }

  // Mark the current tier's step as 'reject'
  try {
    await db.$executeRawUnsafe(
      `UPDATE "LeaveApprovalStep"
         SET "action" = 'reject', "actionByUserId" = $1, "comments" = $2, "actionAt" = NOW()
       WHERE "leaveRequestId" = $3 AND "tier" = $4 AND "action" IS NULL`,
      rejectedByUserId,
      comments || null,
      leaveRequestId,
      currentTierNum,
    );
  } catch (e) {
    console.error('[LeaveWorkflow] Failed to update rejection step:', e);
  }

  // Set the leave request status to 'rejected'
  await db.$executeRawUnsafe(
    `UPDATE "LeaveRequest"
       SET "status" = 'rejected',
           "workflowStage" = 'rejected',
           "currentApproverId" = NULL,
           "approvedBy" = $1,
           "approvedAt" = NOW(),
           "comments" = $2,
           "updatedAt" = NOW()
     WHERE "id" = $3`,
    rejectedByUserId,
    comments || null,
    leaveRequestId,
  ).catch(() => null);
}

/**
 * Check if a user is authorized to approve the current tier of a leave request.
 * - The resolved currentApproverId must match
 * - OR the user is a super_admin / tenant_admin (can override any tier)
 * - OR the user is an admin in the same tenant
 */
export async function canUserApproveCurrentTier(
  db: PrismaClient,
  leaveRequestId: string,
  userId: string,
  userRole: string,
  tenantId: string,
): Promise<boolean> {
  // Super admins and tenant admins can always approve (override capability)
  if (userRole === 'super_admin' || (userRole === 'tenant_admin' || userRole === 'ceo')) return true;

  // Get the currentApproverId + workflowStage + employeeId from the leave request
  try {
    const rows = await db.$queryRawUnsafe(
      `SELECT "currentApproverId", "status", "workflowStage", "employeeId", "workflowConfigSnapshot"
       FROM "LeaveRequest" WHERE "id" = $1 LIMIT 1`,
      leaveRequestId,
    ) as any[];
    if (!rows?.[0]) return false;
    if (rows[0].status !== 'pending') return false; // Can't approve non-pending

    const currentApproverId = rows[0].currentapproverid || rows[0].currentApproverId;
    // Primary check: is this user the assigned approver for the current tier?
    if (currentApproverId === userId) return true;

    // BUG FIX (Proxy Management): Check if this user is an active proxy for
    // the current approver. If a proxy delegation exists where this user is
    // the proxy and the current approver is the original, allow approval —
    // BUT enforce all proxy QA requirements:
    //   PM020: Block if the proxy IS the leave requester (self-approval)
    //   PM021: Enforce scope (leaveTypeIds, branchIds, departmentIds)
    //   PM021: Enforce maxLeaveDays (0=unlimited, positive=limit)
    //   PM025: Block after SLA expiry (if slaHours > 0 and time exceeded)
    //   PM030: Proxy account must still be active (checked in resolver)
    if (currentApproverId) {
      const proxyInfo = await resolveProxyForApproverDetailed(db, currentApproverId, tenantId);
      if (proxyInfo && proxyInfo.userId === userId) {
        // PM020: Block self-approval — proxy cannot approve their own leave
        const employeeId = rows[0].employeeid || rows[0].employeeId;
        if (employeeId) {
          const leaveOwnerRows: any[] = await db.$queryRawUnsafe(
            `SELECT "userId" FROM "Employee" WHERE "id" = $1 LIMIT 1`,
            employeeId,
          ).catch(() => []);
          const leaveOwnerUserId = leaveOwnerRows[0]?.userid || leaveOwnerRows[0]?.userId;
          if (leaveOwnerUserId && leaveOwnerUserId === userId) {
            return false; // PM020: proxy is the leave requester — block self-approval
          }
        }

        // PM021: Enforce leaveTypeIds scope (if the delegation restricts types)
        if (proxyInfo.leaveTypeIds.length > 0) {
          const lrRows: any[] = await db.$queryRawUnsafe(
            `SELECT "leaveTypeId" FROM "LeaveRequest" WHERE "id" = $1 LIMIT 1`,
            leaveRequestId,
          ).catch(() => []);
          const reqLeaveTypeId = lrRows[0]?.leavetypeid || lrRows[0]?.leaveTypeId;
          if (reqLeaveTypeId && !proxyInfo.leaveTypeIds.includes(reqLeaveTypeId)) {
            return false; // PM021: this leave type is outside the proxy's scope
          }
        }

        // PM021: Enforce branchIds / departmentIds scope (if set)
        if ((proxyInfo.branchIds.length > 0 || proxyInfo.departmentIds.length > 0) && employeeId) {
          const empScopeRows: any[] = await db.$queryRawUnsafe(
            `SELECT "branchId", "departmentId" FROM "Employee" WHERE "id" = $1 LIMIT 1`,
            employeeId,
          ).catch(() => []);
          const empBranchId = empScopeRows[0]?.branchid || empScopeRows[0]?.branchId;
          const empDeptId = empScopeRows[0]?.departmentid || empScopeRows[0]?.departmentId;
          if (proxyInfo.branchIds.length > 0 && empBranchId && !proxyInfo.branchIds.includes(empBranchId)) {
            return false; // PM021: employee's branch outside proxy scope
          }
          if (proxyInfo.departmentIds.length > 0 && empDeptId && !proxyInfo.departmentIds.includes(empDeptId)) {
            return false; // PM021: employee's department outside proxy scope
          }
        }

        // PM021: Enforce maxLeaveDays (0 = unlimited, positive = max)
        if (proxyInfo.maxLeaveDays > 0) {
          const daysRows: any[] = await db.$queryRawUnsafe(
            `SELECT "chargeableDays" FROM "LeaveRequest" WHERE "id" = $1 LIMIT 1`,
            leaveRequestId,
          ).catch(() => []);
          const chargeableDays = Number(daysRows[0]?.chargeabledays || daysRows[0]?.chargeableDays || 0);
          if (chargeableDays > proxyInfo.maxLeaveDays) {
            return false; // PM021/PM008: over-limit — proxy cannot approve, must escalate
          }
        }

        // PM025: Enforce SLA expiry (if slaHours > 0)
        if (proxyInfo.slaHours > 0) {
          const slaRows: any[] = await db.$queryRawUnsafe(
            `SELECT "createdAt", "currentApproverAssignedAt" FROM "LeaveRequest" WHERE "id" = $1 LIMIT 1`,
            leaveRequestId,
          ).catch(() => []);
          const assignedAt = slaRows[0]?.currentapproverassignedat || slaRows[0]?.currentApproverAssignedAt || slaRows[0]?.createdat || slaRows[0]?.createdAt;
          if (assignedAt) {
            const assignedTime = new Date(assignedAt).getTime();
            const elapsedHours = (Date.now() - assignedTime) / (1000 * 60 * 60);
            if (elapsedHours > proxyInfo.slaHours) {
              return false; // PM025: SLA expired — proxy can no longer approve
            }
          }
        }

        return true; // All proxy checks passed — allow approval
      }
    }

    // BUG FIX (HRMS_BUG_251 — Critical): Previously, HR/admin could approve
    // ANY tier (not just their own) via a blanket bypass. This defeated the
    // entire multi-tier workflow — HR could approve a tier-1 (reporting
    // manager) request directly, skipping the manager entirely.
    //
    // Now: HR/admin can only approve if the CURRENT tier's approverType
    // resolves to them. We load the workflow config snapshot to find the
    // current tier, resolve its approver, and check if it matches this user.
    if (userRole === 'admin' || userRole === 'hr_admin') {
      const employeeId = rows[0].employeeid || rows[0].employeeId;
      const workflowStage = rows[0].workflowstage || rows[0].workflowStage;

      // Parse the config snapshot to find the current tier
      let configSnapshot: any = null;
      try {
        const raw = rows[0].workflowconfigsnapshot || rows[0].workflowConfigSnapshot;
        configSnapshot = typeof raw === 'string' ? JSON.parse(raw) : raw;
      } catch {}

      if (configSnapshot?.config?.tiers && workflowStage) {
        // Extract current tier number from workflowStage (e.g. "tier_1_review" → 1)
        const tierMatch = workflowStage.match(/tier_(\d+)_/);
        const currentTierNum = tierMatch ? parseInt(tierMatch[1], 10) : null;
        if (currentTierNum) {
          const currentTier = configSnapshot.config.tiers.find(
            (t: any) => t.tier === currentTierNum
          );
          if (currentTier) {
            // Check if this HR/admin user matches the current tier's approverType
            const tierApproverType = (currentTier.approverType || '').toLowerCase();
            const hrApproverTypes = ['hr_admin', 'admin', 'tenant_admin'];
            if (hrApproverTypes.includes(tierApproverType)) {
              // Verify this user actually has the HR/admin role in this tenant
              const admin = await db.user.findFirst({
                where: { id: userId, tenantId, role: { in: ['admin', 'hr_admin'] }, status: 'active' },
                select: { id: true },
              });
              if (admin) return true;
            }
            // If the tier has a specific approverId, check if it resolves to this user
            if (currentTier.approverId) {
              try {
                const empRow: any[] = await db.$queryRawUnsafe(
                  `SELECT "userId" FROM "Employee" WHERE "id" = $1 LIMIT 1`,
                  currentTier.approverId,
                );
                if (empRow?.[0]?.userId === userId) return true;
              } catch {}
            }
          }
        }
      }
    }

    return false;
  } catch {
    return false;
  }
}

/**
 * Get the full approval history for a leave request.
 * Returns the LeaveApprovalStep rows ordered by tier.
 */
export async function getApprovalHistory(
  db: PrismaClient,
  leaveRequestId: string,
): Promise<any[]> {
  try {
    const rows = await db.$queryRawUnsafe(
      `SELECT las.*, u."name" AS "actionByName", u."email" AS "actionByEmail"
       FROM "LeaveApprovalStep" las
       LEFT JOIN "User" u ON u."id" = las."actionByUserId"
       WHERE las."leaveRequestId" = $1
       ORDER BY las."tier" ASC`,
      leaveRequestId,
    ) as any[];
    return rows || [];
  } catch {
    return [];
  }
}
