import { NextResponse } from 'next/server';
import { getDb, getPlatformDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';
import { createNotification, sendNotificationEmail } from '@/lib/notifications';
import { resolveRequisitionConfig, RequisitionWorkflowConfig, RequisitionApprovalTier } from '@/lib/recruitment-workflow';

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

// Task 164 (legacy): roles that could approve at each tier under the
// previous hardcoded flow. Kept as a fallback only — C-32 prefers the
// configured RequisitionWorkflowConfig from the tenant's workflow-config
// table. The DEFAULT_REQUISITION_CONFIG mirrors these exactly:
//   tier 1 = HR_ROLES, tier 2 = FINANCE_ROLES
const HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin'];
const FINANCE_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'finance_admin'];

// C-32: legacy approvalStatus values map to a "tier index" that the
// configured chain works against. The mapping is:
//   'draft'      → 0  (no tier — pre-submission)
//   'pending'    → 0  (waiting on Tier 1)
//   'hr_approved' → 1  (Tier 1 done, waiting on Tier 2) — LEGACY 2-tier only
//   'tier_2_approved' → 2  (Tier 2 done, waiting on Tier 3) — for >2 tiers
//   'tier_3_approved' → 3  (Tier 3 done, waiting on Tier 4) — for >3 tiers
//   'budget_approved' → final (all tiers done — ready for job posting)
//   'rejected' / 'returned' → terminal
//
// For backwards compat with existing rows in 'hr_approved' state under
// a still-2-tier config, we map 'hr_approved' to tier-index 1 (Tier 1
// done, Tier 2 next). If the config has only 1 tier (HR only), we
// promote 'hr_approved' to 'budget_approved' on first contact.
const STATUS_TO_TIER_INDEX: Record<string, number> = {
  pending: 0,
  hr_approved: 1,
  tier_2_approved: 2,
  tier_3_approved: 3,
  tier_4_approved: 4,
  tier_5_approved: 5,
  tier_6_approved: 6,
  tier_7_approved: 7,
  tier_8_approved: 8,
  tier_9_approved: 9,
};

function tierIndexToStatus(tierDone: number, totalTiers: number): string {
  // tierDone = how many tiers have approved (1-based count)
  // totalTiers = total tiers in chain
  if (tierDone >= totalTiers) return 'budget_approved';
  // Legacy 2-tier: Tier 1 done = 'hr_approved'
  if (totalTiers === 2 && tierDone === 1) return 'hr_approved';
  // Multi-tier (>=3): use 'tier_<n>_approved' for intermediate tiers
  if (tierDone === 1) return 'hr_approved'; // first intermediate always 'hr_approved' for legacy compat
  return `tier_${tierDone}_approved`;
}

// Resolve which roles can approve at a given tier in the configured chain.
// Returns a list of role strings; if the list includes 'specific_user',
// the caller must also check approverUserId match.
function rolesForTier(tier: RequisitionApprovalTier): { roles: string[]; specificUserId: string | null } {
  switch (tier.approverType) {
    case 'hr_admin':
      return { roles: HR_ROLES, specificUserId: null };
    case 'finance':
      return { roles: FINANCE_ROLES, specificUserId: null };
    case 'tenant_admin':
      return { roles: ['super_admin', 'tenant_admin'], specificUserId: null };
    case 'ceo':
      return { roles: ['super_admin', 'ceo'], specificUserId: null };
    case 'department_head':
      // Any role that can be a department head — for simplicity, treat
      // 'admin' and 'hr_admin' and 'tenant_admin' as eligible. In future,
      // we can resolve the actual department head from Department.headId.
      return { roles: ['super_admin', 'tenant_admin', 'admin', 'hr_admin'], specificUserId: null };
    case 'reporting_manager':
      // Handled by the caller — they must compare decoded.userId against
      // the requisition's hiringManagerId OR the requester's manager.
      // Returning an empty role list here forces the caller to check
      // identity instead of role.
      return { roles: [], specificUserId: null };
    case 'specific_user':
      return { roles: [], specificUserId: tier.approverUserId || null };
    default:
      return { roles: [], specificUserId: null };
  }
}

// NEW-8: resolve the requisition department's head login user.
// Department.headId stores an Employee id; the head acts through their
// linked User account. Returns null when the department has no head
// (or the head has no login) — callers then fall back to legacy behavior.
async function resolveDepartmentHeadUserId(db: Record<string, any>, departmentId: string | null | undefined): Promise<string | null> {
  if (!departmentId) return null;
  try {
    const rows = await db.$queryRawUnsafe(
      `SELECT u."id" AS "userId" FROM "Department" d
         JOIN "Employee" e ON e."id" = d."headId"
         LEFT JOIN "User" u ON u."id" = e."userId"
        WHERE d."id" = $1 LIMIT 1`,
      departmentId,
    ) as any[];
    return rows[0]?.userId || null;
  } catch {
    return null;
  }
}

// Check whether the current user can approve at the given tier.
function canApproveAtTier(
  tier: RequisitionApprovalTier,
  userRole: string,
  userId: string,
  requisitionHiringManagerId: string | null,
  departmentHeadUserId: string | null = null,
): boolean {
  // reporting_manager: the requisition's hiringManager is the "reporting
  // manager" of the requester — but the requester themselves can't approve
  // their own request. So the current user must be the hiringManager.
  if (tier.approverType === 'reporting_manager') {
    return !!requisitionHiringManagerId && requisitionHiringManagerId === userId;
  }
  // NEW-8: department_head is the REAL department head (Department.headId →
  // Employee → User). Only that user can approve the tier. If the department
  // has no head assigned, fall back to the legacy role list so approvals
  // don't deadlock.
  if (tier.approverType === 'department_head') {
    if (departmentHeadUserId) return departmentHeadUserId === userId;
    return ['super_admin', 'tenant_admin', 'admin', 'hr_admin'].includes(userRole);
  }
  const { roles, specificUserId } = rolesForTier(tier);
  if (tier.approverType === 'specific_user') {
    return !!specificUserId && specificUserId === userId;
  }
  return roles.includes(userRole);
}

// Parse a salary budget string like "500000-700000 INR/year" or "100000"
// into a numeric lower-bound value (the lower of the range, or the single
// number). Returns null if it can't parse a meaningful number.
function parseSalaryBudget(raw: unknown): number | null {
  if (raw == null) return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw !== 'string') return null;
  // Find the first number in the string (handles "500000-700000", "₹5,00,000", "100000 INR")
  const m = raw.match(/(\d[\d,]*\.?\d*)/);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

// ─── 2026-12 recruiter assignment + finance return fields ───
// Runtime column guards: these additive columns ship in schema.prisma and are
// created on tenant DBs by the build-time schema sync; the guards keep old
// tenant DBs working even if sync hasn't run for them yet.
async function ensureRecruiterColumns(db: Record<string, any>) {
  try {
    await db.$executeRawUnsafe(`ALTER TABLE "Requisition" ADD COLUMN IF NOT EXISTS "assignedRecruiterId" TEXT`);
    await db.$executeRawUnsafe(`ALTER TABLE "Requisition" ADD COLUMN IF NOT EXISTS "assignedAt" TIMESTAMP(3)`);
    await db.$executeRawUnsafe(`ALTER TABLE "Requisition" ADD COLUMN IF NOT EXISTS "assignedBy" TEXT`);
    await db.$executeRawUnsafe(`ALTER TABLE "Requisition" ADD COLUMN IF NOT EXISTS "returnFields" TEXT`);
  } catch { /* already exist */ }
}

// Resolve the recruiter's display info for a requisition (loose column — no
// Prisma relation on User, so enrich via one raw lookup).
async function resolveRecruiterInfo(db: Record<string, any>, recruiterUserId: string | null | undefined) {
  if (!recruiterUserId) return null;
  try {
    const rows = await db.$queryRawUnsafe(
      `SELECT u."id", u."name", u."email", e."firstName", e."lastName"
         FROM "User" u LEFT JOIN "Employee" e ON e."userId" = u."id"
        WHERE u."id" = $1 LIMIT 1`,
      recruiterUserId,
    ) as any[];
    const row = rows[0];
    if (!row) return null;
    const name = row.name || [row.firstName, row.lastName].filter(Boolean).join(' ') || row.email;
    return { id: row.id, name, email: row.email };
  } catch {
    return null;
  }
}

// ─── Per-requisition history (audit trail) ───
// The history is the generic AuditLog filtered to module 'requisitions' +
// rows whose details mention the requisition's business id (REQ-xxxx). Every
// workflow action writes a DISTINCT action name (POST create/draft, PATCH
// submit/resubmit/approve/reject/return/edit, DELETE, and the job-posting
// conversion from /api/recruitment) so the panel shows real events with the
// actor (resolved below) and the AuditLog createdAt timestamp. Nothing here
// is hardcoded or mocked — entries only exist if the server recorded them.
const REQUISITION_EVENT_LABELS: Record<string, string> = {
  CREATE_REQUISITION: 'Requisition created & submitted for review',
  CREATE_REQUISITION_DRAFT: 'Requisition saved as draft',
  REQUISITION_RECRUITER_ASSIGNED: 'Recruiter assigned — they now own this requisition',
  REQUISITION_SUBMITTED: 'Submitted for review',
  REQUISITION_RESUBMITTED: 'Resubmitted after changes',
  REQUISITION_TIER_APPROVED: 'Approved',
  REQUISITION_APPROVED: 'Fully approved',
  REQUISITION_REJECTED: 'Rejected',
  REQUISITION_RETURNED: 'Returned for changes',
  REQUISITION_EDITED: 'Requisition edited',
  REQUISITION_JOB_POSTING_CREATED: 'Job posting created from requisition',
  UPDATE_REQUISITION: 'Requisition edited',
  DELETE_REQUISITION: 'Requisition deleted',
  REQUISITION_APPROVAL: 'Approval action',
};

function humanizeAuditAction(action: string): string {
  return String(action || '').toLowerCase().replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

// Details are free text ("SUBMIT requisition REQ-0001 — submit: reason") —
// extract the human note (reason/comments) for the history panel. Legacy
// formats and plain text both degrade gracefully.
function parseRequisitionHistoryNote(details: unknown): string {
  const raw = typeof details === 'string' ? details : '';
  if (!raw) return '';
  if (raw.trim().startsWith('{')) {
    try {
      const obj = JSON.parse(raw) as Record<string, unknown>;
      return String(obj?.note || obj?.reason || obj?.comments || '');
    } catch { /* fall through to text parsing */ }
  }
  // BUG-REQ-HISTORY-NOTE (QA 2026-12): the PATCH-route entries are written as
  // "LABEL — requisition REQ-XXXX — note" (em-dash after the label), but the
  // regex only matched "LABEL requisition REQ-XXXX — note" — so approval,
  // rejection and return reasons silently disappeared from the requisition
  // timeline. Allow the optional dash/colon separator after the label too.
  const m = raw.match(/^([A-Za-z_ ]+?)\s*(?:—|-|:)?\s+requisition\s+\S+\s*(?:—|-|:)?\s*(.*)$/);
  if (m && m[2]) {
    const tail = m[2].trim();
    // The tail often just repeats the action name (e.g. "submit") — drop it.
    if (tail && !/^[a-z_]+$/i.test(tail)) return tail;
  }
  return '';
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });

    const { id } = await params;

    const requisition = await db.requisition.findUnique({
      where: { id },
      include: {
        department: { select: { id: true, name: true, code: true } },
        designation: { select: { id: true, title: true, level: true } },
        company: { select: { id: true, name: true } },
      },
    }).catch(async () => {
      // RAW SQL fallback
      const rows = await db.$queryRawUnsafe(
        `SELECT r.*, d."name" AS "deptName", des."title" AS "desgTitle"
         FROM "Requisition" r
         LEFT JOIN "Department" d ON d."id" = r."departmentId"
         LEFT JOIN "Designation" des ON des."id" = r."designationId"
         WHERE r."id" = $1 LIMIT 1`,
        id,
      ) as any[];
      return rows[0] || null;
    });

    if (!requisition) {
      return NextResponse.json({ error: 'Requisition not found' }, { status: 404, headers: corsHeaders() });
    }

    // 2026-11 redesign: annotate runtime columns + Branch/Shift lookups (same
    // as the list GET in ../route.ts). positionTitle / grade / shiftTimings /
    // reason / shiftId are runtime-added columns not in the Prisma schema, so
    // findUnique() never returns them — without this the edit form cannot
    // prefill Location/Shift/Grade and the detail view shows "Not specified".
    try {
      await db.$executeRawUnsafe(`ALTER TABLE "Requisition" ADD COLUMN IF NOT EXISTS "reason" TEXT`);
      await db.$executeRawUnsafe(`ALTER TABLE "Requisition" ADD COLUMN IF NOT EXISTS "shiftId" TEXT`);
      const extraRows = await db.$queryRawUnsafe(
        `SELECT "positionTitle", "grade", "shiftTimings", "reason", "shiftId" FROM "Requisition" WHERE "id" = $1 LIMIT 1`,
        id,
      ) as any[];
      if (extraRows[0]) Object.assign(requisition as any, extraRows[0]);
      const branchIdVal = (requisition as any).branchId;
      if (branchIdVal) {
        const br = (await db.$queryRawUnsafe(`SELECT "id", "name", "city" FROM "Branch" WHERE "id" = $1 LIMIT 1`, branchIdVal) as any[])[0];
        if (br) (requisition as any).branch = br;
      }
      const shiftIdVal = (requisition as any).shiftId;
      if (shiftIdVal) {
        const sh = (await db.$queryRawUnsafe(`SELECT "id", "name", "startTime", "endTime" FROM "Shift" WHERE "id" = $1 LIMIT 1`, shiftIdVal) as any[])[0];
        if (sh) (requisition as any).shift = sh;
      }
      // Requested By (Req-4): resolve the hiring manager's display name for
      // the detail header — same annotation the list GET performs.
      const mgrIdVal = (requisition as any).hiringManagerId;
      if (mgrIdVal) {
        const mgr = (await db.$queryRawUnsafe(`SELECT "name" FROM "User" WHERE "id" = $1 LIMIT 1`, mgrIdVal) as any[])[0];
        if (mgr) (requisition as any).managerName = mgr.name || null;
      }
    } catch { /* best-effort annotation */ }

    // Task 164 + Req-1: fetch the per-requisition history from AuditLog and
    // ENRICH it — stable event label, actor display name (User lookup) and
    // the reason/note where one was recorded. The UI history panel renders
    // exactly these entries; nothing is hardcoded.
    let approvalHistory: any[] = [];
    try {
      const rows = await db.auditLog.findMany({
        where: { module: 'requisitions', details: { contains: requisition.requisitionId || '' } },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }).catch(async () => {
        return await db.$queryRawUnsafe(
          `SELECT * FROM "AuditLog" WHERE "module" = 'requisitions' AND "details" LIKE $1 ORDER BY "createdAt" DESC LIMIT 50`,
          `%${requisition.requisitionId || ''}%`,
        ) as any[];
      }) as any[];
      const actorIds = Array.from(new Set(rows.map((r: any) => r.userId).filter(Boolean))) as string[];
      const actorRows = actorIds.length > 0
        ? await db.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true, email: true } }).catch(() => [])
        : [];
      const actorNameById = new Map<string, string>(actorRows.map((u: any) => [u.id, u.name || u.email || 'Unknown user']));
      approvalHistory = rows.map((r: any) => ({
        id: r.id,
        action: r.action,
        label: REQUISITION_EVENT_LABELS[r.action] || humanizeAuditAction(r.action),
        actorName: (r.userId && actorNameById.get(r.userId)) || 'System',
        createdAt: r.createdAt,
        note: parseRequisitionHistoryNote(r.details),
        details: r.details,
      }));
    } catch {}

    // NEW-8/NEW-9: expose the next pending approval tier + whether the current
    // user can act on it, so the UI renders correct buttons for every tier
    // state (not just the legacy 2-tier statuses).
    let nextTier: { tierIdx: number; approverType: string; label: string; eligible: boolean; withName?: string | null; approverRoleLabel?: string; approverRole?: string } | null = null;
    // Req-fix (issue 4): retry the tier resolution once — a transient DB hiccup
    // (serverless cold-start, pooled-connection blip) must NEVER silently null
    // the decision bar the UI pins to the top of the requisition detail.
    // Reads only + idempotent → safe to run twice.
    for (let ntAttempt = 0; ntAttempt < 2 && nextTier === null; ntAttempt++) {
      try {
      const status = (requisition as any).approvalStatus || 'pending';
      if (!['draft', 'rejected', 'returned', 'budget_approved'].includes(status)) {
        const wfConfig: RequisitionWorkflowConfig = await resolveRequisitionConfig(
          db,
          decoded.tenantId as string | undefined,
          (requisition as any).companyId || undefined,
        ).catch(() => ({
          tiers: [
            { tier: 1, approverType: 'hr_admin', label: 'HR Approval' },
            { tier: 2, approverType: 'finance', label: 'Finance Approval' },
          ],
          skipFinanceBelowBudget: null,
          allowManagerSubmit: false,
        }));
        const salaryBudgetNum = parseSalaryBudget((requisition as any).salaryBudget);
        const skipFinance = wfConfig.skipFinanceBelowBudget != null && salaryBudgetNum != null && salaryBudgetNum < wfConfig.skipFinanceBelowBudget;
        const tiers = skipFinance ? wfConfig.tiers.filter((t) => t.approverType !== 'finance') : wfConfig.tiers;
        const tierIdxDone = STATUS_TO_TIER_INDEX[status] ?? 0;
        if (tierIdxDone < tiers.length) {
          const tier = tiers[tierIdxDone];
          const headUserId = await resolveDepartmentHeadUserId(db, (requisition as any).departmentId);
          // 2026-12: resolve the pending approver's NAME so the UI can show
          // "approval by whom" right on the Approve / Return / Reject buttons.
          const ROLE_LABELS: Record<string, string> = { hr_admin: 'HR Admin', finance: 'Finance', department_head: 'Dept Head', reporting_manager: 'Hiring Manager', specific_user: 'Named Approver', tenant_admin: 'Tenant Admin', ceo: 'CEO' };
          const ROLE_USERS: Record<string, string[]> = { hr_admin: ['admin', 'hr_admin', 'company_hr_admin'], finance: ['admin', 'finance_admin'], tenant_admin: ['tenant_admin'], ceo: ['ceo', 'super_admin'] };
          // Req-fix (issue 2): the Approve / Return / Reject buttons show the
          // approving ROLE ("Approve (HR)") — never a person's name. Even when
          // a tier targets a specific user, we display that user's ROLE.
          const ROLE_DISPLAY: Record<string, string> = {
            hr_admin: 'HR', company_hr_admin: 'HR', finance: 'Finance', finance_admin: 'Finance',
            department_head: 'Manager', reporting_manager: 'Manager', ceo: 'CEO',
            tenant_admin: 'Admin', super_admin: 'Admin', admin: 'Admin',
          };
          let approverRole = ROLE_DISPLAY[tier.approverType] || tier.label || 'Approver';
          if (tier.approverType === 'specific_user' && tier.approverUserId) {
            try {
              const uRows = await db.$queryRawUnsafe(
                `SELECT "role" FROM "User" WHERE "id" = $1 LIMIT 1`, tier.approverUserId,
              ) as Array<{ role: string }>;
              approverRole = ROLE_DISPLAY[uRows[0]?.role] || (uRows[0]?.role ? String(uRows[0].role).replace(/_/g, ' ') : 'Approver');
            } catch { /* non-fatal */ }
          }
          let withName: string | null = null;
          try {
            if (tier.approverType === 'department_head' && headUserId) {
              const u = await db.user.findUnique({ where: { id: headUserId }, select: { name: true, email: true } }).catch(() => null);
              withName = u?.name || u?.email || null;
            } else if (tier.approverType === 'reporting_manager' && (requisition as any).hiringManagerId) {
              const u = await db.user.findUnique({ where: { id: (requisition as any).hiringManagerId }, select: { name: true, email: true } }).catch(() => null);
              withName = u?.name || u?.email || null;
            } else if (tier.approverType === 'specific_user' && tier.approverUserId) {
              const u = await db.user.findUnique({ where: { id: tier.approverUserId }, select: { name: true, email: true } }).catch(() => null);
              withName = u?.name || u?.email || null;
            } else if (ROLE_USERS[tier.approverType]) {
              const u = await db.user.findFirst({ where: { role: { in: ROLE_USERS[tier.approverType] }, status: 'active' }, select: { name: true, email: true }, orderBy: { createdAt: 'asc' } }).catch(() => null);
              withName = u?.name || u?.email || null;
            }
          } catch { /* name stays null — UI falls back to the tier label */ }
          nextTier = {
            tierIdx: tierIdxDone,
            approverType: tier.approverType,
            label: tier.label || tier.approverType,
            eligible: canApproveAtTier(tier, (decoded.role as string) || '', String(decoded.userId || ''), (requisition as any).hiringManagerId || null, headUserId),
            withName,
            approverRoleLabel: ROLE_LABELS[tier.approverType] || tier.approverType,
            approverRole,
          };
        }
      }
      } catch { /* attempt 2 runs if a transient error killed attempt 1 */ }
    }

    // ─── 2026-12 recruiter assignment + finance return fields for the UI ───
    await ensureRecruiterColumns(db);
    try {
      (requisition as any).assignedRecruiter = await resolveRecruiterInfo(db, (requisition as any).assignedRecruiterId);
      if (typeof (requisition as any).returnFields === 'string' && (requisition as any).returnFields) {
        try { (requisition as any).returnFields = JSON.parse((requisition as any).returnFields); } catch { /* keep raw */ }
      }
    } catch { /* non-fatal */ }

    // BUG-REQ-DETAIL-NEXTTIER (QA 2026-12): the requisition detail screen pins
    // its Approve / Return / Reject bar to requisition.nextTier — but this
    // route only returned nextTier at the TOP level of the payload, so
    // requisition.nextTier stayed null and approvers (HR / Finance / manager)
    // saw NO approval buttons at all even though the API said eligible: true.
    // Attach the resolved tier onto the requisition object too; the top-level
    // field is kept for backwards compatibility with older clients.
    (requisition as { nextTier?: unknown }).nextTier = nextTier;

    return NextResponse.json({ requisition, approvalHistory, nextTier }, { headers: corsHeaders() });
  } catch (error) {
    console.error('Get requisition error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });

    const { id } = await params;
    const body = await request.json();
    const { action, comments, departmentId, designationId, positionType, numberOfOpenings,
            employmentType, skillsRequired, experienceRequired, qualification,
            salaryBudget, priority, expectedJoiningDate, reason, interviewPlan,
            grade, shiftTimings, branchId, shiftId, hiringManagerId } = body;
    // 2026-12: Finance return-for-correction payload — the tier approver may
    // attach the budget fields they want changed along with the return.
    const returnFieldsInput = (body.returnFields && typeof body.returnFields === 'object') ? body.returnFields : null;

    // Task 164: fetch existing via RAW SQL fallback
    const existing = await db.requisition.findUnique({ where: { id } }).catch(async () => {
      const rows = await db.$queryRawUnsafe(`SELECT * FROM "Requisition" WHERE "id" = $1 LIMIT 1`, id) as any[];
      return rows[0] || null;
    });
    if (!existing) {
      return NextResponse.json({ error: 'Requisition not found' }, { status: 404, headers: corsHeaders() });
    }

    await ensureRecruiterColumns(db);

    const userRole = (decoded.role as string) || '';
    const isHr = HR_ROLES.includes(userRole);
    // C-32: isFinance was previously used to gate 'finance_approve' and
    // 'finance_reject' actions. With the new tier-driven flow, the
    // tier's approverType decides who can approve — so the global
    // isFinance flag is no longer needed. FINANCE_ROLES is still kept
    // (above) because rolesForTier() uses it internally.
    const isRequester = existing.hiringManagerId === decoded.userId;

    // C-32: resolve the tenant's configured requisition approval workflow.
    // Falls back to DEFAULT_REQUISITION_CONFIG (the original hardcoded
    // HR → Finance flow) if no config is saved for the tenant. The chain
    // drives who can approve at which tier, how many tiers there are, and
    // whether to skip the Finance tier for low-budget requisitions.
    const reqWfConfig: RequisitionWorkflowConfig = await resolveRequisitionConfig(
      db,
      decoded.tenantId as string | undefined,
      existing.companyId || undefined,
    ).catch(() => ({
      // Fallback to defaults if resolveRequisitionConfig throws (e.g. db
      // not yet wired for this tenant) — same as the previous hardcoded
      // behavior, so existing flows don't break.
      tiers: [
        { tier: 1, approverType: 'hr_admin', label: 'HR Approval' },
        { tier: 2, approverType: 'finance', label: 'Finance Approval' },
      ],
      skipFinanceBelowBudget: null,
      allowManagerSubmit: false,
    }));
    // Filter out any 'finance' tiers if the requisition's budget is below
    // the configured skip threshold. The remaining tiers form the
    // "effective chain" used for the rest of this request.
    const salaryBudgetNum = parseSalaryBudget(existing.salaryBudget);
    const skipFinance =
      reqWfConfig.skipFinanceBelowBudget != null &&
      salaryBudgetNum != null &&
      salaryBudgetNum < reqWfConfig.skipFinanceBelowBudget;
    const effectiveTiers = skipFinance
      ? reqWfConfig.tiers.filter((t) => t.approverType !== 'finance')
      : reqWfConfig.tiers;
    const effectiveTotalTiers = effectiveTiers.length;
    if (skipFinance) {
      console.log(`[requisitions] Skipping Finance tier(s) for req ${existing.requisitionId} — budget ${salaryBudgetNum} < threshold ${reqWfConfig.skipFinanceBelowBudget}`);
    }

    // NEW-8: resolve the department head's login user once — used by
    // department_head tiers (real head approval) across all tier actions.
    const departmentHeadUserId = await resolveDepartmentHeadUserId(db, (existing as any).departmentId || existing.departmentId || null);

    // ─── Task 164: field edits (only requester or admin, only if draft/returned) ───
    const updateData: Record<string, unknown> = {};
    if (departmentId !== undefined) updateData.departmentId = departmentId;
    if (designationId !== undefined) updateData.designationId = designationId || null;
    if (positionType !== undefined) updateData.positionType = positionType;
    if (numberOfOpenings !== undefined) updateData.numberOfOpenings = numberOfOpenings;
    if (employmentType !== undefined) updateData.employmentType = employmentType;
    if (skillsRequired !== undefined) updateData.skillsRequired = skillsRequired || null;
    if (experienceRequired !== undefined) updateData.experienceRequired = experienceRequired || null;
    if (qualification !== undefined) updateData.qualification = qualification || null;
    if (salaryBudget !== undefined) updateData.salaryBudget = salaryBudget || null;
    if (grade !== undefined) updateData.grade = grade || null;
    if (shiftTimings !== undefined) updateData.shiftTimings = shiftTimings || null;
    // 2026-11 redesign: company-module sourced Location (branch) and Shift.
    // shiftId is a runtime-added column (not in the Prisma schema) — the raw
    // SQL fallback below handles it; branchId IS in the schema.
    if (branchId !== undefined) updateData.branchId = branchId || null;
    if (shiftId !== undefined) updateData.shiftId = shiftId || null;
    // 2026-12: Location (Branch) and Shift Timings (Shift) are company-module
    // FKs collected by the form. branchId is in the Prisma schema; shiftId is a
    // runtime-added column, so an update touching it falls back to raw SQL
    // (the pre-flight ALTER below guarantees both columns exist).
    if (branchId !== undefined) updateData.branchId = branchId || null;
    if (shiftId !== undefined) updateData.shiftId = shiftId || null;
    if (priority !== undefined) updateData.priority = priority;
    if (expectedJoiningDate !== undefined) updateData.expectedJoiningDate = expectedJoiningDate ? new Date(expectedJoiningDate) : null;
    if (interviewPlan !== undefined) {
      try {
        const parsed = typeof interviewPlan === 'string' ? JSON.parse(interviewPlan) : interviewPlan;
        if (!Array.isArray(parsed) || parsed.length === 0 || parsed.some((round: any) => !String(round?.name || '').trim() || !['technical', 'hr', 'ai', 'client'].includes(round?.type))) {
          return NextResponse.json({ error: 'At least one named interview round with a valid type is required' }, { status: 400 });
        }
        updateData.interviewPlan = JSON.stringify(parsed.map((round: any, index: number) => ({ sequence: index + 1, name: String(round.name).trim(), type: round.type })));
      } catch {
        return NextResponse.json({ error: 'Interview plan must be valid JSON' }, { status: 400 });
      }
    }

    // Phase 3 fix: Persist positionTitle and reason in PATCH (were destructured but never stored)
    if (body.positionTitle !== undefined) (updateData as any).positionTitle = body.positionTitle || null;
    if (reason !== undefined) (updateData as any).reason = reason || null;

    // 2026-12 (user requirement): the Hiring-manager dropdown lets the requester
    // raise/edit the requisition on behalf of ANY department head. Validate the
    // id (must be an existing user) before storing.
    if (hiringManagerId !== undefined && hiringManagerId && String(hiringManagerId) !== existing.hiringManagerId) {
      const hm = await db.user.findUnique({ where: { id: String(hiringManagerId) }, select: { id: true } }).catch(() => null);
      if (hm) updateData.hiringManagerId = String(hiringManagerId);
    }

    // Phase 3 fix: Only allow field edits if requester or admin AND status is draft/returned
    if (Object.keys(updateData).length > 0 && !action) {
      if (!isRequester && !isHr) {
        return NextResponse.json({ error: 'Only the requester or HR can edit requisition fields' }, { status: 403, headers: corsHeaders() });
      }
      if (!['draft', 'returned'].includes(existing.approvalStatus)) {
        return NextResponse.json({ error: 'Cannot edit a requisition that is already ' + existing.approvalStatus + '. Return it first.' }, { status: 400, headers: corsHeaders() });
      }
    }

    // ─── Task 164 / C-32: approval actions ───
    // C-32 flow (configurable, driven by the tenant's
    // RequisitionWorkflowConfig):
    //   draft → pending (submit) → Tier 1 approve → Tier 2 approve → …
    //                            → final tier approve → 'budget_approved'
    //                            → rejected (at any tier) / returned (any tier)
    //
    // Legacy 2-tier status names ('hr_approved', 'budget_approved') are
    // preserved for backwards compatibility with existing rows + UI badges.
    //
    // Action vocabulary (the API still accepts the old action names so
    // existing UI buttons keep working):
    //   'submit'         → requester submits the draft
    //   'approve'         → approve at the CURRENT tier (generic; C-32)
    //   'hr_approve'      → approve at the CURRENT tier (legacy alias; only
    //                       allowed when the current tier is HR-like)
    //   'finance_approve' → approve at the CURRENT tier (legacy alias; only
    //                       allowed when the current tier is finance-like)
    //   'reject'          → reject at the CURRENT tier (generic; C-32)
    //   'hr_reject'       → reject at the CURRENT tier (legacy alias)
    //   'finance_reject'  → reject at the CURRENT tier (legacy alias)
    //   'return'          → return to requester for correction (any tier
    //                       whose approverType allows HR-like roles)
    if (action) {
      const currentStatus = existing.approvalStatus;

      // ─── Submit (draft → pending): only requester (or reporting manager if allowed) ───
      if (action === 'submit') {
        // C-32: allow reporting manager to submit on requester's behalf
        // if the config has allowManagerSubmit=true. In that case the
        // "reporting manager" of THIS requisition is its hiringManager.
        const allowMgr = reqWfConfig.allowManagerSubmit === true;
        if (!isRequester && !isHr && !allowMgr) {
          return NextResponse.json({ error: 'Only the requester can submit' }, { status: 403, headers: corsHeaders() });
        }
        if (allowMgr && !isRequester && !isHr && existing.hiringManagerId !== decoded.userId) {
          return NextResponse.json({ error: 'Only the requester or their reporting manager can submit' }, { status: 403, headers: corsHeaders() });
        }
        if (currentStatus !== 'draft' && currentStatus !== 'returned') {
          return NextResponse.json({ error: `Cannot submit: current status is ${currentStatus}` }, { status: 400, headers: corsHeaders() });
        }
        // QA-EDGE-DATE (2026-12): same future-date guard as POST — a past
        // tentative joining date becomes a job closing date that is already
        // expired on publish day.
        if (existing.expectedJoiningDate && new Date(existing.expectedJoiningDate).getTime() < Date.now()) {
          return NextResponse.json({ error: 'Tentative joining date must be in the future — edit the requisition before submitting' }, { status: 400, headers: corsHeaders() });
        }
        updateData.approvalStatus = 'pending';
        updateData.status = 'open';
        updateData.approvedBy = null;
        updateData.approvedAt = null;
        updateData.rejectionReason = null;
      }

      // ─── Approve (current tier) — generic + legacy aliases ───
      else if (action === 'approve' || action === 'hr_approve' || action === 'finance_approve') {
        if (currentStatus === 'draft' || currentStatus === 'returned' || currentStatus === 'rejected' || currentStatus === 'budget_approved') {
          return NextResponse.json({ error: `Cannot approve: current status is ${currentStatus}` }, { status: 400, headers: corsHeaders() });
        }
        // Figure out which tier is the "current" tier based on the status.
        // 'pending' = tier 0 = waiting on Tier 1 (effectiveTiers[0]).
        // 'hr_approved' / 'tier_<n>_approved' = tier n done = waiting on Tier n+1.
        const tierIdxDone = STATUS_TO_TIER_INDEX[currentStatus] ?? 0;
        const currentTierIdx = tierIdxDone; // 0-based, the tier we're waiting on
        if (currentTierIdx >= effectiveTotalTiers) {
          // Already past the last tier — shouldn't happen because
          // 'budget_approved' is caught above, but guard anyway.
          return NextResponse.json({ error: 'No more tiers to approve' }, { status: 400, headers: corsHeaders() });
        }
        const currentTier = effectiveTiers[currentTierIdx];
        // C-32: legacy alias validation — if the caller passed
        // 'hr_approve', ensure the current tier is HR-like; if
        // 'finance_approve', ensure it's finance-like. This keeps
        // existing UI buttons honest about what they're doing.
        if (action === 'hr_approve' && currentTier.approverType === 'finance') {
          return NextResponse.json({ error: 'Cannot use HR approval here — the current tier requires Finance approval' }, { status: 400, headers: corsHeaders() });
        }
        if (action === 'finance_approve' && currentTier.approverType === 'hr_admin') {
          return NextResponse.json({ error: 'Cannot use Finance approval here — the current tier requires HR approval' }, { status: 400, headers: corsHeaders() });
        }
        // C-32: enforce the approver role/identity against the configured tier.
        const canApprove = canApproveAtTier(currentTier, userRole, String(decoded.userId || ''), existing.hiringManagerId || null, departmentHeadUserId);
        if (!canApprove) {
          const tierLabel = currentTier.label || currentTier.approverType;
          return NextResponse.json({ error: `Only ${tierLabel} can approve at this tier` }, { status: 403, headers: corsHeaders() });
        }
        // Advance: tierIdxDone + 1 tiers are now complete.
        const newTierDone = tierIdxDone + 1;
        const newStatus = tierIndexToStatus(newTierDone, effectiveTotalTiers);
        updateData.approvalStatus = newStatus;
        if (newStatus === 'budget_approved') {
          updateData.status = 'approved';
        }
        updateData.approvedBy = decoded.userId;
        updateData.approvedAt = new Date();
        updateData.rejectionReason = null;
      }

      // ─── Reject (current tier) — generic + legacy aliases ───
      else if (action === 'reject' || action === 'hr_reject' || action === 'finance_reject') {
        if (currentStatus === 'draft' || currentStatus === 'returned' || currentStatus === 'rejected' || currentStatus === 'budget_approved') {
          return NextResponse.json({ error: `Cannot reject: current status is ${currentStatus}` }, { status: 400, headers: corsHeaders() });
        }
        const tierIdxDone = STATUS_TO_TIER_INDEX[currentStatus] ?? 0;
        const currentTierIdx = tierIdxDone;
        if (currentTierIdx >= effectiveTotalTiers) {
          return NextResponse.json({ error: 'No tier to reject' }, { status: 400, headers: corsHeaders() });
        }
        const currentTier = effectiveTiers[currentTierIdx];
        // Legacy alias validation (same as approve)
        if (action === 'hr_reject' && currentTier.approverType === 'finance') {
          return NextResponse.json({ error: 'Cannot use HR rejection here — the current tier requires Finance action' }, { status: 400, headers: corsHeaders() });
        }
        if (action === 'finance_reject' && currentTier.approverType === 'hr_admin') {
          return NextResponse.json({ error: 'Cannot use Finance rejection here — the current tier requires HR action' }, { status: 400, headers: corsHeaders() });
        }
        const canApprove = canApproveAtTier(currentTier, userRole, String(decoded.userId || ''), existing.hiringManagerId || null, departmentHeadUserId);
        if (!canApprove) {
          const tierLabel = currentTier.label || currentTier.approverType;
          return NextResponse.json({ error: `Only ${tierLabel} can reject at this tier` }, { status: 403, headers: corsHeaders() });
        }
        updateData.approvalStatus = 'rejected';
        updateData.status = 'cancelled';
        updateData.rejectionReason = comments || `Rejected at ${currentTier.label || currentTier.approverType}`;
        updateData.approvedBy = decoded.userId;
        updateData.approvedAt = new Date();
      }

      // ─── Return (current tier → returned): only current-tier approver ───
      else if (action === 'return') {
        if (currentStatus === 'draft' || currentStatus === 'returned' || currentStatus === 'rejected' || currentStatus === 'budget_approved') {
          return NextResponse.json({ error: `Cannot return: current status is ${currentStatus}` }, { status: 400, headers: corsHeaders() });
        }
        // The return reason is MANDATORY — the requester must be able to see
        // WHY the requisition was returned before they can fix and resubmit.
        if (!comments || !String(comments).trim()) {
          return NextResponse.json({ error: 'Return reason is required — tell the requester why it is being returned' }, { status: 400, headers: corsHeaders() });
        }
        // 2026-12: the return reason is MANDATORY — the requester gets a
        // notification with this text and a banner on the requisition, so a
        // bare "Returned for correction" default is not acceptable anymore.
        if (!comments || !String(comments).trim()) {
          return NextResponse.json({ error: 'A return reason is required — tell the requester why it is being returned' }, { status: 400, headers: corsHeaders() });
        }
        const tierIdxDone = STATUS_TO_TIER_INDEX[currentStatus] ?? 0;
        const currentTierIdx = tierIdxDone;
        if (currentTierIdx >= effectiveTotalTiers) {
          return NextResponse.json({ error: 'No tier to return from' }, { status: 400, headers: corsHeaders() });
        }
        const currentTier = effectiveTiers[currentTierIdx];
        // C-32: only the current tier's approver can return the requisition.
        // (Previously anyone with HR role could return at any tier —
        //  C-32 narrows this to the current tier's approver to respect
        //  the configured chain. The legacy behavior of "HR can return
        //  at any time" is preserved as long as Tier 1 is configured as
        //  'hr_admin', which is the default.)
        const canApprove = canApproveAtTier(currentTier, userRole, String(decoded.userId || ''), existing.hiringManagerId || null, departmentHeadUserId);
        if (!canApprove) {
          const tierLabel = currentTier.label || currentTier.approverType;
          return NextResponse.json({ error: `Only ${tierLabel} can return at this tier` }, { status: 403, headers: corsHeaders() });
        }
        updateData.approvalStatus = 'returned';
        updateData.rejectionReason = String(comments).trim();
        updateData.approvedBy = decoded.userId;
        updateData.approvedAt = new Date();
        // ─── 2026-12: store the tier approver's proposed field changes ───
        // (typically Finance returning with the budget they want). Persisted
        // as JSON so the requisition detail can HIGHLIGHT old → new values
        // until the requester edits and resubmits.
        if (returnFieldsInput) {
          const payload = {
            proposedBudget: String(returnFieldsInput.proposedBudget || '').trim() || null,
            proposedGrade: String(returnFieldsInput.proposedGrade || '').trim() || null,
            reason: String(returnFieldsInput.reason || comments || '').trim() || null,
            returnedBy: decoded.name || decoded.email || 'Approver',
            returnedById: decoded.userId,
            returnedByRole: currentTier.label || currentTier.approverType,
            returnedAt: new Date().toISOString(),
            originalBudget: existing.salaryBudget || null,
            originalGrade: (existing as any).grade || null,
          };
          updateData.returnFields = JSON.stringify(payload);
          if (payload.reason) updateData.rejectionReason = payload.reason;
        }
      }

      // ─── 2026-12: assign recruiter (HR/Admin only, after full approval) ───
      // Once the requisition is fully approved (budget_approved), HR/Admin
      // assign a recruiter to own the downstream flow: job posting, candidates,
      // interviews, offer — until hired. The recruiter is stored on the
      // requisition; candidate applications are stamped from it at apply time.
      else if (action === 'assign_recruiter') {
        const recruiterUserId = String(body.recruiterId || '').trim();
        if (!recruiterUserId) {
          return NextResponse.json({ error: 'recruiterId is required' }, { status: 400, headers: corsHeaders() });
        }
        // Only HR/Admin can assign (never the recruiter themselves, never finance)
        if (!HR_ROLES.includes(userRole)) {
          return NextResponse.json({ error: 'Only HR/Admin can assign a recruiter to a requisition' }, { status: 403, headers: corsHeaders() });
        }
        // The requisition must be fully approved before a recruiter can own it
        if (existing.approvalStatus !== 'budget_approved') {
          return NextResponse.json({ error: 'Requisition must be fully approved before assigning a recruiter' }, { status: 400, headers: corsHeaders() });
        }
        // Target must be an active recruiter
        const recruiterUser = await db.user.findUnique({ where: { id: recruiterUserId }, select: { id: true, name: true, email: true, role: true, status: true } }).catch(() => null);
        if (!recruiterUser || recruiterUser.role !== 'recruiter') {
          return NextResponse.json({ error: 'Selected user is not a recruiter' }, { status: 400, headers: corsHeaders() });
        }
        updateData.assignedRecruiterId = recruiterUserId;
        updateData.assignedAt = new Date();
        updateData.assignedBy = decoded.userId;
        // Keep approvedBy/approvedAt untouched — the approval record stays.
        // ─── Re-stamp EXISTING applications to the new recruiter ───
        // The posting may already hold candidates (HR posted before assigning,
        // or the requisition was re-assigned). Every application of this
        // requisition's postings must be stamped with the assigned recruiter's
        // userId so ONLY they (plus HR/Admin) see those candidates — other
        // recruiters never do. Covers postings linked via JobPosting.requisitionId
        // AND the legacy Requisition.jobPostingId back-link.
        try {
          await db.$executeRawUnsafe(`ALTER TABLE "JobApplication" ADD COLUMN IF NOT EXISTS "recruiterId" TEXT`);
          const postingRows = await db.$queryRawUnsafe(
            `SELECT DISTINCT jp."id" FROM "JobPosting" jp
              WHERE jp."requisitionId" = $1
                 OR jp."id" = (SELECT r2."jobPostingId" FROM "Requisition" r2 WHERE r2."id" = $1 AND r2."jobPostingId" IS NOT NULL)`,
            existing.id,
          ) as Array<{ id: string }>;
          const postingIds = postingRows.map((p) => String(p.id)).filter(Boolean);
          if (postingIds.length > 0) {
            const stamped = await db.jobApplication.updateMany({
              where: { jobPostingId: { in: postingIds } },
              data: { recruiterId: recruiterUserId },
            });
            if (stamped.count > 0) console.log(`[assign_recruiter] re-stamped ${stamped.count} application(s) to recruiter ${recruiterUserId} for requisition ${existing.id}`);
          }
        } catch (restampErr) {
          console.error('[assign_recruiter] application re-stamp failed (non-fatal):', restampErr);
        }
      }

      else {
        return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400, headers: corsHeaders() });
      }
    }

    // ─── Update the requisition ───
    // Ensure runtime-added columns (positionTitle / grade / shiftTimings / reason /
    // shiftId) exist before the update touches them — additive, idempotent.
    // NOTE: 'reason' MUST be here — updateData.reason (sent by the edit form)
    // made the Prisma update fail into the raw SQL fallback, and the missing
    // column made THAT fail with a 500 on every resubmission.
    try {
      await db.$executeRawUnsafe(`ALTER TABLE "Requisition" ADD COLUMN IF NOT EXISTS "positionTitle" TEXT`);
      await db.$executeRawUnsafe(`ALTER TABLE "Requisition" ADD COLUMN IF NOT EXISTS "grade" TEXT`);
      await db.$executeRawUnsafe(`ALTER TABLE "Requisition" ADD COLUMN IF NOT EXISTS "shiftTimings" TEXT`);
      await db.$executeRawUnsafe(`ALTER TABLE "Requisition" ADD COLUMN IF NOT EXISTS "reason" TEXT`);
      await db.$executeRawUnsafe(`ALTER TABLE "Requisition" ADD COLUMN IF NOT EXISTS "shiftId" TEXT`);
    } catch { /* already exists */ }
    const requisition = await db.requisition.update({
      where: { id },
      data: updateData,
      include: {
        department: { select: { id: true, name: true } },
        designation: { select: { id: true, title: true } },
      },
    }).catch(async (err) => {
      // RAW SQL fallback
      console.warn('[Requisitions PATCH] Prisma update failed, trying RAW SQL:', err instanceof Error ? err.message : err);
      const sets: string[] = [];
      const vals: any[] = [];
      let idx = 1;
      for (const [k, v] of Object.entries(updateData)) {
        if (v instanceof Date) {
          sets.push(`"${k}" = $${idx++}::timestamp`);
        } else {
          sets.push(`"${k}" = $${idx++}`);
        }
        vals.push(v);
      }
      if (sets.length > 0) {
        vals.push(id);
        await db.$executeRawUnsafe(`UPDATE "Requisition" SET ${sets.join(', ')}, "updatedAt" = NOW() WHERE "id" = $${idx}`, ...vals);
      }
      // Fetch back
      const rows = await db.$queryRawUnsafe(
        `SELECT r.*, d."name" AS "deptName", des."title" AS "desgTitle"
         FROM "Requisition" r LEFT JOIN "Department" d ON d."id" = r."departmentId"
         LEFT JOIN "Designation" des ON des."id" = r."designationId"
         WHERE r."id" = $1 LIMIT 1`, id
      ) as any[];
      return rows[0] || { id, ...updateData };
    });

    // ─── Audit log + approval history ───
    // One DISTINCT event per workflow action so the per-requisition history
    // shows exactly what happened (submitted / resubmitted / tier approved /
    // fully approved / rejected / returned / edited) with the actor
    // (AuditLog.userId → User) and timestamp (AuditLog.createdAt), plus the
    // mandatory reason where one was required.
    const prevApprovalStatus = existing.approvalStatus;
    let auditAction = 'UPDATE_REQUISITION';
    let auditNote = '';
    if (action === 'submit') {
      auditAction = prevApprovalStatus === 'returned' ? 'REQUISITION_RESUBMITTED' : 'REQUISITION_SUBMITTED';
    } else if (action === 'approve' || action === 'hr_approve' || action === 'finance_approve') {
      auditAction = updateData.approvalStatus === 'budget_approved' ? 'REQUISITION_APPROVED' : 'REQUISITION_TIER_APPROVED';
      // Fix-2 (2026-12): the history entry names WHO approved in the
      // user's wording — "HR Approved" / "Finance Approved", not the vague
      // "Approved (tier)". The tier that just signed is tierIdxDone (the
      // tier the approval was waiting on before this call advanced it).
      // BUG-REQ-AUDIT-REF (QA 2026-12): this used `currentStatus`, which is
      // scoped inside the action-dispatch block — ReferenceError → the PATCH
      // returned 500 AFTER the approval had already committed, so the UI
      // showed a stale step and the audit history lost the approval entry.
      // Use prevApprovalStatus (same pre-action status, outer scope).
      const tierIdxDone = STATUS_TO_TIER_INDEX[prevApprovalStatus] ?? 0;
      const approvingTier = effectiveTiers[tierIdxDone];
      const approvingLabel = approvingTier ? (approvingTier.label || approvingTier.approverType) : '';
      const doneForm = approvingLabel
        ? (/approval$/i.test(approvingLabel) ? approvingLabel.replace(/approval$/i, 'Approved') : `${approvingLabel} approved`)
        : `Tier ${tierIdxDone + 1}`;
      auditNote = updateData.approvalStatus === 'budget_approved'
        ? `${doneForm} — all ${effectiveTotalTiers} approval steps complete`
        : `${doneForm} — next: ${(effectiveTiers[tierIdxDone + 1]?.label || 'posting')}`;
    } else if (action === 'reject' || action === 'hr_reject' || action === 'finance_reject') {
      auditAction = 'REQUISITION_REJECTED';
      auditNote = String(updateData.rejectionReason || comments || '');
    } else if (action === 'return') {
      auditAction = 'REQUISITION_RETURNED';
      auditNote = String(updateData.rejectionReason || comments || '');
    } else if (action === 'assign_recruiter') {
      // 2026-12: recruiter assignment is a first-class workflow event
      auditAction = 'REQUISITION_RECRUITER_ASSIGNED';
      try {
        const rc = await db.user.findUnique({ where: { id: String(updateData.assignedRecruiterId || '') }, select: { name: true, email: true } }).catch(() => null);
        auditNote = rc ? `Recruiter: ${rc.name || rc.email}` : 'Recruiter assigned';
      } catch { auditNote = 'Recruiter assigned'; }
    } else if (Object.keys(updateData).length > 0) {
      auditAction = 'REQUISITION_EDITED';
    }
    await db.auditLog.create({
      data: {
        userId: decoded.userId as string,
        action: auditAction,
        module: 'requisitions',
        details: `${REQUISITION_EVENT_LABELS[auditAction] || humanizeAuditAction(auditAction)} — requisition ${existing.requisitionId}${auditNote ? ` — ${auditNote}` : ''}`,
      },
    }).catch(() => null);

    // ─── Notifications ───
    if (action && decoded.tenantId) {
      try {
        const { dispatchNotification } = await import('@/lib/notification-center');
        const empName = decoded.name || decoded.email || 'Approver';

        // ─── 2026-12: notify the assigned recruiter ───
        // BUG-REC-ASSIGN-NOTIF (QA 2026-12): this previously dispatched the
        // 'recruitment.requisition.submitted' template ("Please review and
        // approve, reject, or return it") to the recruiter — an instruction
        // the recruiter cannot act on and that pollutes their approval
        // filters. Use the dedicated recruiter-assignment event instead.
        if (action === 'assign_recruiter' && updateData.assignedRecruiterId) {
          await dispatchNotification({
            tenantId: decoded.tenantId as string,
            module: 'recruitment',
            eventKey: 'recruitment.requisition.recruiter_assigned',
            recipients: [{ userId: String(updateData.assignedRecruiterId) }],
            vars: {
              Requisition_Title: `${(requisition as any).designation?.title || existing.requisitionId} (${existing.requisitionId})`,
              Department: (requisition as any).department?.name || '—',
              Assigned_By: empName,
            },
            entity: { type: 'requisition', id, link: '/requisitions' },
            origin: request.headers.get('origin') || undefined,
          }).catch(() => null);
        }

        // Notify the requester (Manager) of any decision
        if (existing.hiringManagerId) {
          let notifTitle = '';
          let notifMsg = '';
          if (action === 'hr_approve') { notifTitle = 'Requisition Approved by HR'; notifMsg = `Your requisition ${existing.requisitionId} was approved by HR. Pending Finance approval.`; }
          else if (action === 'finance_approve') { notifTitle = 'Requisition Fully Approved'; notifMsg = `Your requisition ${existing.requisitionId} has been fully approved. You can now create a job posting.`; }
          else if (action === 'approve') {
            // Generic tier approval — previously this action was SILENT (no
            // notification at all), so requesters were never told their
            // requisition had been approved. Message reflects how far the
            // approval chain advanced.
            const newStatus = String(updateData.approvalStatus || '');
            if (newStatus === 'budget_approved') {
              notifTitle = 'Requisition Fully Approved';
              notifMsg = `Your requisition ${existing.requisitionId} has been fully approved. You can now create a job posting.`;
            } else {
              const doneTier = STATUS_TO_TIER_INDEX[newStatus] ?? 0;
              const nextTier = effectiveTiers[doneTier];
              notifTitle = 'Requisition Approved';
              notifMsg = `Your requisition ${existing.requisitionId} was approved by ${empName}${nextTier ? `. Pending: ${nextTier.label || nextTier.approverType}.` : '.'}`;
            }
          }
          else if (action === 'hr_reject' || action === 'finance_reject') { notifTitle = 'Requisition Rejected'; notifMsg = `Your requisition ${existing.requisitionId} was rejected. Reason: ${comments || 'N/A'}`; }
          else if (action === 'return') {
            notifTitle = 'Requisition Returned for Correction';
            // 2026-12 (user requirement): the returned notification leads with
            // the PROPOSED BUDGET (old → new) instead of a comment block.
            const rb = returnFieldsInput?.proposedBudget ? String(returnFieldsInput.proposedBudget) : '';
            notifMsg = rb
              ? `Your requisition ${existing.requisitionId} was returned. Proposed budget: ${existing.salaryBudget || 'not set'} → ${rb}. Please update the budget and resubmit.`
              : `Your requisition ${existing.requisitionId} was returned. Please update the proposed budget and resubmit.`;
          }
          else if (action === 'submit') { notifTitle = 'Requisition Submitted'; notifMsg = `Your requisition ${existing.requisitionId} has been submitted for HR approval.`; }

          if (notifTitle) {
            // GAP FIX #3: Use dispatchNotification for fully-approved requisitions so the
            // recruitment.requisition.approved event template is used (with proper email +
            // delivery log). For other actions, keep the existing raw createNotification
            // which already sends in-app + email.
            if ((action === 'finance_approve' || String(updateData.approvalStatus || '') === 'budget_approved') && decoded.tenantId) {
              try {
                const { dispatchNotification } = await import('@/lib/notification-center');
                await dispatchNotification({
                  tenantId: decoded.tenantId as string,
                  module: 'recruitment',
                  eventKey: 'recruitment.requisition.approved',
                  recipients: [{ userId: existing.hiringManagerId }],
                  vars: {
                    Requisition_Title: existing.requisitionId,
                    Department: existing.department?.name || '—',
                    Requested_By: empName,
                    Openings: String(existing.numberOfOpenings || 1),
                  },
                  entity: { type: 'requisition', id: existing.id, link: '/requisitions' },
                }).catch(() => null);
              } catch { /* non-fatal */ }
            } else {
              // Keep existing raw notification for non-fully-approved actions
              const notif = await createNotification({
                tenantId: decoded.tenantId as string,
                userId: existing.hiringManagerId,
                title: notifTitle,
                message: notifMsg,
                type: action.includes('reject') ? 'warning' : action === 'return' ? 'info' : 'success',
                category: 'recruitment',
                link: '/requisitions',
              }).catch(() => null);
              const mgrUser = await db.user.findUnique({ where: { id: existing.hiringManagerId }, select: { email: true } }).catch(() => null);
              if (notif?.id && mgrUser?.email) {
                await sendNotificationEmail(db, decoded.tenantId as string, notif, mgrUser.email, notifTitle, `<p>${notifMsg}</p>`).catch(() => null);
              }
            }
          }
        }

        // Notify Finance when HR approves
        // C-32: replaced the hardcoded "action === 'hr_approve'" check
        // with a tier-driven approach. After ANY approval advances the
        // requisition to the next tier, notify the next tier's
        // approvers that the requisition is now waiting on them. This
        // keeps the existing 'recruitment.requisition.finance_approval_required'
        // event firing for the legacy 2-tier flow, while ALSO supporting
        // multi-tier chains (HR → Finance → CEO etc.).
        if (action === 'approve' || action === 'hr_approve' || action === 'finance_approve') {
          // If the new status is 'budget_approved', no next tier — skip
          // notification here (the requester-side "Fully Approved"
          // notification below already fires).
          if (updateData.approvalStatus !== 'budget_approved') {
            // Find the next tier to notify
            const newTierIdxDone = STATUS_TO_TIER_INDEX[updateData.approvalStatus as string] ?? 0;
            const nextTierIdx = newTierIdxDone; // 0-based, waiting on this tier
            if (nextTierIdx < effectiveTotalTiers) {
              const nextTier = effectiveTiers[nextTierIdx];
              const rolesForNext = rolesForTier(nextTier);
              let nextApprovers: Array<{ id: string; email: string }> = [];
              if (nextTier.approverType === 'specific_user' && rolesForNext.specificUserId) {
                const u = await db.user.findUnique({ where: { id: rolesForNext.specificUserId }, select: { id: true, email: true } }).catch(() => null);
                if (u) nextApprovers = [u];
              } else if (nextTier.approverType === 'reporting_manager' && existing.hiringManagerId) {
                // The hiringManager IS the reporting manager of the
                // requester — but they shouldn't approve their own
                // request, so we don't notify them. Skip.
              } else if (rolesForNext.roles.length > 0) {
                nextApprovers = await db.user.findMany({
                  where: { role: { in: rolesForNext.roles }, status: 'active' },
                  select: { id: true, email: true },
                }).catch(() => []);
              }
              if (nextApprovers.length > 0) {
                await dispatchNotification({
                  tenantId: decoded.tenantId as string,
                  module: 'recruitment',
                  eventKey: 'recruitment.requisition.finance_approval_required',
                  recipients: nextApprovers.map((u: { id: string }) => ({ userId: u.id })),
                  vars: {
                    Requisition_Title: `${requisition.designation?.title || existing.requisitionId}`,
                    Department: requisition.department?.name || '—',
                  },
                  entity: { type: 'requisition', id, link: '/requisitions' },
                  origin: request.headers.get('origin') || undefined,
                }).catch(() => null);
              }
            }
          }
        }

        // Notify HR when Manager submits (or resubmits after return)
        // C-32: use the FIRST effective tier's approver roles (instead
        // of always HR_ROLES) so a tenant that reconfigures Tier 1 to
        // e.g. 'department_head' will notify those users on submit.
        if (action === 'submit') {
          let firstTierApprovers: Array<{ id: string; email: string }> = [];
          if (effectiveTiers.length > 0) {
            const firstTier = effectiveTiers[0];
            const rolesForFirst = rolesForTier(firstTier);
            if (firstTier.approverType === 'specific_user' && rolesForFirst.specificUserId) {
              const u = await db.user.findUnique({ where: { id: rolesForFirst.specificUserId }, select: { id: true, email: true } }).catch(() => null);
              if (u) firstTierApprovers = [u];
            } else if (firstTier.approverType === 'reporting_manager' && existing.hiringManagerId) {
              // Notify the hiringManager (who is the reporting manager
              // of the requester) — but only if they're not the
              // requester themselves.
              if (existing.hiringManagerId !== decoded.userId) {
                const u = await db.user.findUnique({ where: { id: existing.hiringManagerId }, select: { id: true, email: true } }).catch(() => null);
                if (u) firstTierApprovers = [u];
              }
            } else if (rolesForFirst.roles.length > 0) {
              firstTierApprovers = await db.user.findMany({
                where: { role: { in: rolesForFirst.roles }, status: 'active' },
                select: { id: true, email: true },
              }).catch(() => []);
            }
          }
          if (firstTierApprovers.length > 0) {
            await dispatchNotification({
              tenantId: decoded.tenantId as string,
              module: 'recruitment',
              eventKey: 'recruitment.requisition.submitted',
              recipients: firstTierApprovers.map((u: { id: string }) => ({ userId: u.id })),
              vars: {
                Requisition_Title: `${requisition.designation?.title || existing.requisitionId}`,
                Department: requisition.department?.name || '—',
                Requested_By: decoded.name || decoded.email || 'Manager',
              },
              entity: { type: 'requisition', id, link: '/requisitions' },
              origin: request.headers.get('origin') || undefined,
            }).catch(() => null);
          }
        }
      } catch (e) {
        console.warn('[requisitions] notification failed (non-fatal):', (e as Error).message);
      }
    }

    return NextResponse.json({ requisition }, { headers: corsHeaders() });
  } catch (error) {
    console.error('Patch requisition error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });

    const { id } = await params;
    const existing = await db.requisition.findUnique({ where: { id } }).catch(async () => {
      const rows = await db.$queryRawUnsafe(`SELECT * FROM "Requisition" WHERE "id" = $1 LIMIT 1`, id) as any[];
      return rows[0] || null;
    });
    if (!existing) return NextResponse.json({ error: 'Requisition not found' }, { status: 404, headers: corsHeaders() });

    // Phase 3 fix: Only requester or HR/Admin can delete, and only if draft/returned
    const userRole = (decoded.role as string) || '';
    const isHrOrAdmin = HR_ROLES.includes(userRole);
    const isRequester = existing.hiringManagerId === decoded.userId;
    if (!isRequester && !isHrOrAdmin) {
      return NextResponse.json({ error: 'Only the requester or HR/Admin can delete a requisition' }, { status: 403, headers: corsHeaders() });
    }
    if (!['draft', 'returned'].includes(existing.approvalStatus)) {
      return NextResponse.json({ error: 'Cannot delete a requisition that has been submitted or approved. Cancel it instead.' }, { status: 400, headers: corsHeaders() });
    }

    await db.requisition.delete({ where: { id } }).catch(async () => {
      await db.$executeRawUnsafe(`DELETE FROM "Requisition" WHERE "id" = $1`, id);
    });

    await db.auditLog.create({
      data: { userId: decoded.userId as string, action: 'DELETE_REQUISITION', module: 'requisitions', details: `Deleted requisition ${existing.requisitionId}` },
    }).catch(() => null);

    return NextResponse.json({ success: true }, { headers: corsHeaders() });
  } catch (error) {
    console.error('Delete requisition error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}
