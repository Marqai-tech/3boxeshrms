/**
 * 3Boxes HRMS — Role-based Recruitment TAB access (2026-12).
 *
 * Each Recruitment navigation tab is a Permission row on the 'recruitment'
 * module with action `tab:<key>` (e.g. `tab:requisitions`). Administrators
 * check/uncheck these tabs per role in the RBAC permission matrix
 * (RolePermission.granted true/false) — the same permission system every
 * other module uses.
 *
 * Two operating modes per user:
 *  - STRICT: at least one of the user's roles has explicit tab permission
 *    rows → ONLY the checked tabs are accessible (sidebar + direct URL).
 *  - LEGACY: no role has any tab rows → the pre-existing module-level access
 *    behavior is preserved (no silent access change for unconfigured roles).
 *
 * Admin-level roles (super_admin / tenant_admin / ceo / admin) always bypass:
 * they administer the RBAC system itself.
 *
 * Grandfathering: ensureRecruitmentTabPermissions() seeds the tab permission
 * rows and grants ALL of them to the admin/HR system roles that previously
 * had full Recruitment access — but ONLY while a role has NO tab rows yet
 * (never re-grants after an administrator deliberately unchecks tabs).
 */

export interface RecruitmentTabDef {
  key: string;
  label: string;
  description: string;
}

/** The Recruitment tabs, in navigation order. Keys are stable identifiers. */
export const RECRUITMENT_TABS: RecruitmentTabDef[] = [
  { key: 'requisitions', label: 'Requisitions', description: 'Requisition list, form and My Approvals (/requisitions)' },
  { key: 'create_jobs', label: 'Create Jobs', description: 'Job postings list + wizard, including From Requisition (/recruitment?tab=jobs)' },
  { key: 'find_candidates', label: 'Find Candidates', description: 'Candidate search and pipeline (/recruitment?tab=candidates)' },
  { key: 'interviews', label: 'Scheduled Interviews', description: 'Interview Management + scheduling (/interviews, /schedule-interview)' },
  { key: 'my_interviews', label: 'My Interviews', description: 'Interviews assigned to the logged-in panelist (/my-interviews)' },
  { key: 'referrals', label: 'Referrals', description: 'Referral dashboard, create and apply (/referrals)' },
  { key: 'talent_pool', label: 'Talent Pool', description: 'Talent pool candidates (/recruitment/talent-pool)' },
  { key: 'offers', label: 'Offer Dashboard', description: 'Offers dashboard, create, templates (/offers*)' },
  { key: 'recruitment_dashboard', label: 'Recruitment Dashboard', description: 'Recruitment hub + analytics (/recruitment, /dashboards/recruitment)' },
  { key: 'ai_interview', label: 'AI Interview', description: 'AI interview workspace (/ai-interview)' },
  { key: 'candidate_flow', label: 'Candidate Flow', description: 'Candidate flow analytics (/analytics/candidate-flow)' },
  { key: 'reports', label: 'Recruitment Reports', description: 'Recruitment reports (/recruitment/reports)' },
  { key: 'workflow_config', label: 'Workflow Configuration', description: 'Approval chain configuration (/recruitment/workflow-config)' },
  { key: 'requisition_approval', label: 'Requisition Approval Settings', description: 'Requisition approval chain settings (/settings/requisition-approval)' },
  { key: 'recruitment_settings', label: 'Recruitment Settings', description: 'Recruitment + PII settings (/recruitment/settings, /recruitment/pii-policy)' },
];

export const RECRUITMENT_TAB_ACTION_PREFIX = 'tab:';

export function recruitmentTabAction(tabKey: string): string {
  return `${RECRUITMENT_TAB_ACTION_PREFIX}${tabKey}`;
}

export function isRecruitmentTabAction(action: string): boolean {
  return String(action || '').startsWith(RECRUITMENT_TAB_ACTION_PREFIX);
}

export function recruitmentTabKeyFromAction(action: string): string | null {
  if (!isRecruitmentTabAction(action)) return null;
  return String(action).slice(RECRUITMENT_TAB_ACTION_PREFIX.length);
}

/** Roles that always see everything (they administer the system/RBAC). */
const TAB_ADMIN_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin'];

/** System roles whose full Recruitment access is preserved by grandfathering. */
const GRANDFATHER_ROLE_KEYS = ['hr_admin', 'super_admin', 'tenant_admin', 'ceo'];

export function isRecruitmentTabAdminRole(role: string | null | undefined): boolean {
  return TAB_ADMIN_ROLES.includes(String(role || ''));
}

/**
 * Map a dashboard URL (pathname + query string) to the Recruitment tab it
 * belongs to. Returns null for routes outside Recruitment. Shared by the
 * sidebar filter and the direct-URL guard, so both always agree.
 */
export function matchRecruitmentTab(pathname: string | null | undefined, search?: string | null): string | null {
  const p = String(pathname || '').replace(/\/+$/, '') || '/';
  let q: URLSearchParams;
  try {
    q = new URLSearchParams(search || '');
  } catch {
    q = new URLSearchParams();
  }
  if (p === '/requisitions') return 'requisitions';
  if (p === '/recruitment' || p.startsWith('/recruitment/')) {
    if (p === '/recruitment') {
      const single = q.get('single');
      const tab = q.get('tab');
      if (single === 'jobs' || tab === 'jobs') return 'create_jobs';
      if (single === 'candidates' || tab === 'candidates') return 'find_candidates';
      if (single === 'analytics' || tab === 'analytics') return 'recruitment_dashboard';
      // Plain /recruitment = the Recruitment hub (jobs/candidates/analytics tabs)
      return 'recruitment_dashboard';
    }
    const rest = p.slice('/recruitment/'.length).split('/')[0];
    if (rest === 'talent-pool') return 'talent_pool';
    if (rest === 'reports') return 'reports';
    if (rest === 'workflow-config') return 'workflow_config';
    if (rest === 'settings' || rest === 'pii-policy') return 'recruitment_settings';
    // /recruitment/[jobId] detail pages belong to Create Jobs
    return 'create_jobs';
  }
  if (p === '/interviews' || p.startsWith('/interviews/') || p === '/schedule-interview') return 'interviews';
  if (p === '/my-interviews' || p.startsWith('/my-interviews/')) return 'my_interviews';
  if (p === '/referrals') return 'referrals';
  if (p === '/offers' || p.startsWith('/offers/')) return 'offers';
  if (p === '/dashboards/recruitment') return 'recruitment_dashboard';
  if (p === '/ai-interview') return 'ai_interview';
  if (p === '/analytics/candidate-flow') return 'candidate_flow';
  if (p === '/settings/requisition-approval') return 'requisition_approval';
  return null;
}

export interface RecruitmentPageActionRequirement {
  pageKey: 'interviews' | 'my_interviews';
  action: 'create' | 'edit' | 'approve' | 'submit';
}

/** Pages that require a more specific grant than the containing tab's View. */
export function matchRecruitmentPageAction(pathname: string | null | undefined): RecruitmentPageActionRequirement | null {
  const p = String(pathname || '').replace(/\/+$/, '') || '/';
  if (p === '/schedule-interview') return { pageKey: 'interviews', action: 'create' };
  if (/^\/interviews\/[^/]+\/reschedule$/.test(p)) return { pageKey: 'interviews', action: 'edit' };
  if (/^\/interviews\/feedback\/[^/]+$/.test(p)) return { pageKey: 'interviews', action: 'submit' };
  if (/^\/interviews\/decision\/[^/]+$/.test(p)) return { pageKey: 'interviews', action: 'approve' };
  if (/^\/interviews\/[^/]+\/request-time$/.test(p)) return { pageKey: 'my_interviews', action: 'submit' };
  if (/^\/my-interviews\/feedback\/[^/]+$/.test(p)) return { pageKey: 'my_interviews', action: 'submit' };
  return null;
}

export function canAccessRecruitmentPageAction(
  requirement: RecruitmentPageActionRequirement,
  input: RecruitmentTabAccessInput,
  legacyModuleAllowed: boolean,
): boolean {
  const { permissions, user } = input;
  if (isRecruitmentTabAdminRole(user?.role)) return true;
  if (permissions?.recruitment?._moduleEnabled === false) return false;
  const recruitmentPermissions = permissions?.recruitment;
  if (recruitmentPermissions?._pageMatrixConfigured === true) {
    return recruitmentPermissions[`page:${requirement.pageKey}:${requirement.action}`] === true;
  }
  if (isRecruitmentTabsStrict(input)) {
    return recruitmentPermissions?.[recruitmentTabAction(requirement.pageKey)] === true;
  }
  return legacyModuleAllowed;
}

/**
 * Map a NAV ITEM href (may carry a query string, e.g.
 * '/recruitment?tab=jobs&single=jobs') to its Recruitment tab key.
 */
export function matchRecruitmentTabHref(href: string | null | undefined): string | null {
  const raw = String(href || '');
  if (!raw || raw.startsWith('#')) return null;
  const [path, query = ''] = raw.split('?');
  return matchRecruitmentTab(path, query);
}

/* ────────────────────────── client-side helpers ──────────────────────────
 * The auth store holds `permissions: Record<moduleKey, Record<action, bool>>`
 * loaded from /api/rbac/my-permissions. The server sets `_strictTabs` on the
 * recruitment module when the user's roles have explicit tab rows. */

export interface RecruitmentTabAccessInput {
  permissions: Record<string, Record<string, boolean>>;
  user?: { role?: string | null; isInterviewer?: boolean | null } | null;
  permissionsLoaded?: boolean;
}

/** STRICT mode for this user? (any of their roles has explicit tab rows) */
export function isRecruitmentTabsStrict({ permissions, user }: RecruitmentTabAccessInput): boolean {
  if (isRecruitmentTabAdminRole(user?.role)) return false;
  return permissions?.recruitment?._strictTabs === true;
}

/**
 * May this user access the given Recruitment TAB? STRICT mode → the tab
 * permission must be granted (admin roles bypass; the isInterviewer flag
 * keeps /my-interviews accessible as before). LEGACY mode → fall back to
 * the module-level result supplied by the caller (existing behavior).
 */
export function canAccessRecruitmentTab(
  tabKey: string,
  input: RecruitmentTabAccessInput,
  legacyModuleAllowed: boolean,
): boolean {
  const { permissions, user } = input;
  if (isRecruitmentTabAdminRole(user?.role)) return true;
  if (!isRecruitmentTabsStrict(input)) {
    if (user?.isInterviewer === true && tabKey === 'my_interviews') return true;
    return legacyModuleAllowed;
  }
  return permissions?.recruitment?.[recruitmentTabAction(tabKey)] === true;
}

/* ────────────────────────── server-side helpers ────────────────────────── */

/**
 * Seed the tab permission rows (module 'recruitment') and grandfather the
 * admin/HR system roles. Idempotent + cheap: upserts by unique keys, and the
 * grandfather pass only touches roles with NO tab rows yet, so an
 * administrator's deliberate unchecking is never overwritten.
 */
export async function ensureRecruitmentTabPermissions(db: Record<string, any>): Promise<void> {
  try {
    const moduleRow = await db.module.upsert({
      where: { key: 'recruitment' },
      update: {},
      create: { key: 'recruitment', name: 'Recruitment', category: 'Talent', icon: 'briefcase', sortOrder: 30 },
    }).catch(async () => {
      const rows = await db.$queryRawUnsafe(
        `SELECT * FROM "Module" WHERE "key" = 'recruitment' LIMIT 1`,
      ) as any[];
      if (rows[0]) return rows[0];
      const id = `cm${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
      await db.$executeRawUnsafe(
        `INSERT INTO "Module" ("id", "key", "name", "category", "icon", "sortOrder") VALUES ($1, 'recruitment', 'Recruitment', 'Talent', 'briefcase', 30)`,
        id,
      ).catch(() => null);
      return (await db.$queryRawUnsafe(`SELECT * FROM "Module" WHERE "key" = 'recruitment' LIMIT 1`) as any[])[0];
    });
    if (!moduleRow?.id) return;

    for (const tab of RECRUITMENT_TABS) {
      const action = recruitmentTabAction(tab.key);
      await db.permission.upsert({
        where: { moduleId_action: { moduleId: moduleRow.id, action } },
        update: {},
        create: { moduleId: moduleRow.id, action, description: `Recruitment tab: ${tab.label} — ${tab.description}` },
      }).catch(() => null);
    }

    // Grandfather: roles that (a) are the admin/HR system roles by key and
    // (b) have NO tab permission rows yet get every tab granted, preserving
    // their pre-tab permission behavior until an administrator edits them.
    try {
      const tabActions = RECRUITMENT_TABS.map((t) => recruitmentTabAction(t.key));
      const roles = await db.role.findMany({
        where: { key: { in: GRANDFATHER_ROLE_KEYS } },
        select: { id: true, key: true },
      }).catch(() => []);
      for (const role of roles) {
        const existing = await db.rolePermission.count({
          where: { roleId: role.id, permission: { action: { in: tabActions } } },
        }).catch(() => 0);
        if (existing > 0) continue; // already configured — never clobber
        const tabPerms = await db.permission.findMany({
          where: { moduleId: moduleRow.id, action: { in: tabActions } },
          select: { id: true },
        }).catch(() => []);
        if (tabPerms.length === 0) continue;
        await db.rolePermission.createMany({
          data: tabPerms.map((perm: { id: string }) => ({ roleId: role.id, permissionId: perm.id, granted: true })),
          skipDuplicates: true,
        }).catch(() => null);
      }
    } catch { /* grandfathering is best-effort */ }
  } catch {
    /* seeding is best-effort — the UI falls back to legacy behavior */
  }
}

/**
 * Resolve the user's tab access from their RBAC role assignments.
 * Used by /api/rbac/my-permissions. Returns the strict flag, the set of
 * granted tab actions, and whether any role has explicit tab rows.
 */
export async function resolveUserRecruitmentTabAccess(
  db: Record<string, any>,
  roleIds: string[],
): Promise<{ strict: boolean; grantedActions: Set<string> }> {
  const grantedActions = new Set<string>();
  if (!roleIds.length) return { strict: false, grantedActions };
  try {
    const rows = await db.rolePermission.findMany({
      where: {
        roleId: { in: roleIds },
        permission: { module: { key: 'recruitment' }, action: { startsWith: RECRUITMENT_TAB_ACTION_PREFIX } },
      },
      select: { granted: true, permission: { select: { action: true } } },
    }) as Array<{ granted: boolean; permission: { action: string } }>;
    if (rows.length === 0) return { strict: false, grantedActions };
    for (const row of rows) {
      if (row.granted) grantedActions.add(row.permission.action);
    }
    return { strict: true, grantedActions };
  } catch {
    return { strict: false, grantedActions };
  }
}
