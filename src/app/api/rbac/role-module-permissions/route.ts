import { NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { resolveAuthenticatedUser } from '@/lib/auth-resolve';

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

/*
 * Role & Permission Settings — page-level permission matrix API.
 *
 * GET  /api/rbac/role-module-permissions?moduleId=<roleId>&moduleKey=<recruitment|preboarding|onboarding>
 *   → { role, moduleKey, pages: [{key,label,actions:[...]}], access: {recordScope,sensitiveData,downloadDocuments}, audit: [...] }
 *
 * PUT  /api/rbac/role-module-permissions
 *   body: { roleId, moduleKey, moduleEnabled, pages: [{key,label,actions:[...]}],
 *           access: {recordScope, scopeDepartmentId?, sensitiveData, downloadDocuments} }
 *   → persists page grants + module access settings + audit row. Returns saved state.
 */

const VALID_MODULES = ['recruitment', 'preboarding', 'onboarding'];
const VALID_ACTIONS = ['view', 'create', 'edit', 'delete', 'approve', 'submit', 'export', 'configure'];
const VALID_SCOPES = ['all_records', 'own_records', 'reporting_team', 'department', 'assigned'];

// Page catalogs — mirror the sidebar navigation definitions (recruitment uses
// the 15 current Recruitment tab definitions from src/lib/recruitment-tabs.ts;
// preboarding and onboarding use their module navigation entries).
const PAGE_CATALOGS: Record<string, { key: string; label: string }[]> = {
  recruitment: [
    { key: 'recruitment_dashboard', label: 'Recruitment Dashboard' },
    { key: 'requisitions', label: 'Requisitions' },
    { key: 'create_jobs', label: 'Create Jobs' },
    { key: 'find_candidates', label: 'Find Candidates' },
    { key: 'interviews', label: 'Scheduled Interviews' },
    { key: 'my_interviews', label: 'My Interviews' },
    { key: 'referrals', label: 'Referrals' },
    { key: 'talent_pool', label: 'Talent Pool' },
    { key: 'offers', label: 'Offer Dashboard' },
    { key: 'ai_interview', label: 'AI Interview' },
    { key: 'candidate_flow', label: 'Candidate Flow' },
    { key: 'reports', label: 'Recruitment Reports' },
    { key: 'workflow_config', label: 'Workflow Configuration' },
    { key: 'requisition_approval', label: 'Requisition Approval Settings' },
    { key: 'recruitment_settings', label: 'Recruitment Settings' },
  ],
  preboarding: [
    { key: 'dashboard', label: 'Dashboard' },
    { key: 'send_invitation', label: 'Send Invitation' },
    { key: 'review_documents', label: 'Review Documents' },
    { key: 'initiate_bgv', label: 'Initiate BGV' },
    { key: 'create_employee', label: 'Create Employee' },
    { key: 'settings', label: 'Preboarding Settings' },
    { key: 'reports', label: 'Preboarding Reports' },
  ],
  onboarding: [
    { key: 'onboarding_dashboard', label: 'Onboarding Dashboard' },
    { key: 'employee_onboarding_list', label: 'Employee Onboarding List' },
    { key: 'onboarding_review', label: 'Onboarding Review' },
    { key: 'bgv_dashboard', label: 'BGV Dashboard' },
    { key: 'joining_documents', label: 'Joining Documents' },
    { key: 'assets_it', label: 'Assets & IT' },
    { key: 'finance_payroll', label: 'Finance & Payroll' },
    { key: 'manager_buddy', label: 'Manager & Buddy' },
    { key: 'training', label: 'Training' },
    { key: 'policies', label: 'Policies' },
    { key: 'follow_ups', label: 'Follow-ups' },
    { key: 'completion_review', label: 'Completion Review' },
    { key: 'onboarding_tasks', label: 'Onboarding Tasks' },
    { key: 'onboarding_templates', label: 'Onboarding Templates' },
    { key: 'onboarding_settings', label: 'Onboarding Settings' },
    { key: 'onboarding_reports', label: 'Onboarding Reports' },
  ],
};

export async function GET(request: Request) {
  try {
    const { user, db } = await resolveAuthenticatedUser(request);
    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404, headers: corsHeaders() });
    }
    await db.$executeRawUnsafe(
      `ALTER TABLE "RoleModuleAccessSettings" ADD COLUMN IF NOT EXISTS "moduleEnabled" BOOLEAN NOT NULL DEFAULT true`,
    ).catch(() => null);

    const url = new URL(request.url);
    const roleId = url.searchParams.get('roleId') || '';
    const moduleKey = url.searchParams.get('moduleKey') || '';
    if (!roleId || !VALID_MODULES.includes(moduleKey)) {
      return NextResponse.json({ error: 'roleId and a valid moduleKey are required' }, { status: 400, headers: corsHeaders() });
    }

    const role = await db.role.findUnique({ where: { id: roleId } });
    if (!role) {
      return NextResponse.json({ error: 'Role not found' }, { status: 404, headers: corsHeaders() });
    }
    if (user.role !== 'super_admin' && role.tenantId && role.tenantId !== user.tenantId) {
      return NextResponse.json({ error: 'Access denied' }, { status: 403, headers: corsHeaders() });
    }

    // Saved page grants
    const savedPages = await db.roleModulePagePermission.findMany({
      where: { roleId, moduleKey },
      orderBy: { pageLabel: 'asc' },
    });
    const savedByPage = new Map(savedPages.map((p) => [p.pageKey, p]));

    // Module access settings (record scope + switches)
    const accessRow = await db.roleModuleAccessSettings.findUnique({
      where: { roleId_moduleKey: { roleId, moduleKey } },
    });

    // Audit history (latest 20)
    const audit = await db.rolePermissionAuditLog.findMany({
      where: { roleId, moduleKey },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { id: true, summary: true, actorEmail: true, createdAt: true },
    });

    const catalog = PAGE_CATALOGS[moduleKey];
    const pages = catalog.map((p) => {
      const saved = savedByPage.get(p.key);
      let actions: string[] = [];
      if (saved) {
        try { actions = JSON.parse(saved.actions) as string[]; } catch { actions = []; }
      }
      return { key: p.key, label: p.label, actions: actions.filter((a) => VALID_ACTIONS.includes(a)) };
    });

    return NextResponse.json(
      {
        role: {
          id: role.id, name: role.name, key: role.key,
          companyId: role.companyId, tenantId: role.tenantId,
        },
        moduleKey,
        moduleEnabled: accessRow?.moduleEnabled ?? true,
        pages,
        access: {
          recordScope: accessRow?.recordScope || 'all_records',
          scopeDepartmentId: accessRow?.scopeDepartmentId || null,
          sensitiveData: accessRow?.sensitiveData || false,
          downloadDocuments: accessRow?.downloadDocuments || false,
        },
        audit,
      },
      { headers: corsHeaders() }
    );
  } catch (error) {
    console.error('GET role-module-permissions error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}

export async function PUT(request: Request) {
  try {
    const { user, db } = await resolveAuthenticatedUser(request);
    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404, headers: corsHeaders() });
    }
    // Only super_admin / tenant_admin / ceo can modify permissions (same rule as
    // the existing PUT /api/rbac/roles/[id]/permissions).
    if (user.role !== 'super_admin' && user.role !== 'tenant_admin' && user.role !== 'ceo') {
      return NextResponse.json({ error: 'Insufficient permissions to modify role permissions' }, { status: 403, headers: corsHeaders() });
    }
    await db.$executeRawUnsafe(
      `ALTER TABLE "RoleModuleAccessSettings" ADD COLUMN IF NOT EXISTS "moduleEnabled" BOOLEAN NOT NULL DEFAULT true`,
    ).catch(() => null);

    const body = await request.json();
    const { roleId, moduleKey, pages, access, moduleEnabled } = body as {
      roleId?: string; moduleKey?: string;
      moduleEnabled?: boolean;
      pages?: { key: string; label: string; actions: string[] }[];
      access?: { recordScope?: string; scopeDepartmentId?: string | null; sensitiveData?: boolean; downloadDocuments?: boolean };
    };

    if (!roleId || typeof moduleKey !== 'string' || !VALID_MODULES.includes(moduleKey)) {
      return NextResponse.json({ error: 'roleId and a valid moduleKey are required' }, { status: 400, headers: corsHeaders() });
    }
    if (!Array.isArray(pages)) {
      return NextResponse.json({ error: 'pages must be an array' }, { status: 400, headers: corsHeaders() });
    }
    const permissionPages = pages as NonNullable<typeof pages>;

    const role = await db.role.findUnique({ where: { id: roleId } });
    if (!role) {
      return NextResponse.json({ error: 'Role not found' }, { status: 404, headers: corsHeaders() });
    }
    if ((user.role === 'tenant_admin' || user.role === 'ceo') && role.tenantId && role.tenantId !== user.tenantId) {
      return NextResponse.json({ error: 'Cannot modify permissions for roles outside your tenant' }, { status: 403, headers: corsHeaders() });
    }

    // Validate page keys + actions against the catalog
    const catalog = PAGE_CATALOGS[moduleKey];
    const validKeys = new Set(catalog.map((p) => p.key));
    const recordScope = access?.recordScope || 'all_records';
    if (!VALID_SCOPES.includes(recordScope)) {
      return NextResponse.json({ error: `Invalid recordScope. Must be one of: ${VALID_SCOPES.join(', ')}` }, { status: 400, headers: corsHeaders() });
    }
    for (const p of permissionPages) {
      if (!validKeys.has(p.key)) {
        return NextResponse.json({ error: `Invalid page key for ${moduleKey}: ${p.key}` }, { status: 400, headers: corsHeaders() });
      }
      if ((p.actions || []).some((a) => !VALID_ACTIONS.includes(a))) {
        return NextResponse.json({ error: `Invalid action on page ${p.key}. Allowed: ${VALID_ACTIONS.join(', ')}` }, { status: 400, headers: corsHeaders() });
      }
    }

    // Persist: replace-all per (role, module) in one transaction + audit row.
    const snapshot = {
      moduleKey,
      moduleEnabled: moduleEnabled !== false,
      pages: permissionPages.map((p) => ({ key: p.key, label: p.label, actions: p.actions })),
      access: { recordScope, scopeDepartmentId: access?.scopeDepartmentId || null, sensitiveData: !!access?.sensitiveData, downloadDocuments: !!access?.downloadDocuments },
    };
    const savedAt = new Date();

    await db.$transaction(async (tx) => {
      await tx.roleModulePagePermission.deleteMany({ where: { roleId, moduleKey } });
      const rows = permissionPages
        .map((p) => ({
          roleId,
          moduleKey,
          pageKey: p.key,
          pageLabel: p.label,
          actions: JSON.stringify((p.actions || []).filter((a) => VALID_ACTIONS.includes(a))),
        }))
        .filter((r) => (JSON.parse(r.actions) as string[]).length > 0);
      if (rows.length > 0) {
        await tx.roleModulePagePermission.createMany({ data: rows });
      }

      await tx.roleModuleAccessSettings.upsert({
        where: { roleId_moduleKey: { roleId, moduleKey } },
        create: {
          roleId, moduleKey,
          moduleEnabled: moduleEnabled !== false,
          recordScope,
          scopeDepartmentId: access?.scopeDepartmentId || null,
          sensitiveData: !!access?.sensitiveData,
          downloadDocuments: !!access?.downloadDocuments,
        },
        update: {
          moduleEnabled: moduleEnabled !== false,
          recordScope,
          scopeDepartmentId: access?.scopeDepartmentId || null,
          sensitiveData: !!access?.sensitiveData,
          downloadDocuments: !!access?.downloadDocuments,
        },
      });

      const grantedPages = rows.length;
      const totalActions = rows.reduce((acc, r) => acc + (JSON.parse(r.actions) as string[]).length, 0);
      await tx.rolePermissionAuditLog.create({
        data: {
          roleId,
          moduleKey,
          actorId: user.id,
          actorEmail: user.email,
          summary: `${grantedPages}/${catalog.length} pages granted · ${totalActions} actions · module=${moduleEnabled === false ? 'off' : 'on'} · scope=${recordScope}`,
          snapshot: JSON.stringify(snapshot),
        },
      });
    });

    return NextResponse.json(
      { success: true, message: 'Permissions saved', savedAt, ...snapshot },
      { headers: corsHeaders() }
    );
  } catch (error) {
    console.error('PUT role-module-permissions error:', error);
    return NextResponse.json({ error: 'Failed to save permissions', details: error instanceof Error ? error.message : 'Unknown' }, { status: 500, headers: corsHeaders() });
  }
}
