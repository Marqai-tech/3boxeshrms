import { NextResponse } from 'next/server';
import { getDb, getPlatformDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';
import { createNotification, sendNotificationEmail } from '@/lib/notifications';
import { isSuperAdminWithoutScope } from '@/lib/superAdminGuard';
import { resolveRequisitionConfig } from '@/lib/recruitment-workflow';
import type { PrismaClient } from '@/generated/prisma/client';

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

// Task 164 fix: pass db as parameter (was referencing out-of-scope db variable)
async function generateRequisitionId(db: PrismaClient): Promise<string> {
  try {
    const lastReq = await db.requisition.findFirst({
      orderBy: { createdAt: 'desc' },
      select: { requisitionId: true },
    });
    let nextNum = 1;
    if (lastReq && lastReq.requisitionId) {
      const match = lastReq.requisitionId.match(/REQ-(\d+)/);
      if (match) nextNum = parseInt(match[1]) + 1;
    }
    return `REQ-${nextNum.toString().padStart(4, '0')}`;
  } catch {
    return `REQ-${Date.now().toString().slice(-6)}`;
  }
}

// Task 164: roles that can approve at each tier
const HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin'];
const FINANCE_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'finance_admin'];

export async function GET(request: Request) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });

    const { searchParams } = new URL(request.url);
    const page = parseInt(searchParams.get('page') || '1');
    const limit = parseInt(searchParams.get('limit') || '50');
    const companyId = searchParams.get('companyId');
    const tenantId = searchParams.get('tenantId');
    const departmentId = searchParams.get('departmentId');
    const approvalStatus = searchParams.get('approvalStatus');
    const status = searchParams.get('status');
    const priority = searchParams.get('priority');
    const scope = searchParams.get('scope'); // 'mine' = my requests only

    if (isSuperAdminWithoutScope(decoded, companyId, tenantId, request)) {
      return NextResponse.json({ requisitions: [], pagination: { page, limit, total: 0, totalPages: 0 } }, { headers: corsHeaders() });
    }

    const where: Record<string, unknown> = {};
    if (companyId) where.companyId = companyId;
    if (departmentId) where.departmentId = departmentId;
    if (approvalStatus) where.approvalStatus = approvalStatus;
    if (status) where.status = status;
    if (priority) where.priority = priority;
    // Task 164: 'mine' filter — Manager can track their own requests
    if (scope === 'mine' && decoded.userId) {
      where.hiringManagerId = decoded.userId;
    }
    // ─── 2026-12: recruiters only see requisitions assigned to them ───
    // The assigned recruiter owns everything downstream (posting, candidates,
    // interviews, offer) — the requisition list is scoped accordingly.
    if ((decoded.role as string) === 'recruiter' && decoded.userId) {
      where.assignedRecruiterId = decoded.userId;
    }

    // 2026-12: runtime column guards for the recruiter-assignment fields
    // (build-time schema sync covers tenant DBs; guards keep un-synced DBs alive)
    try {
      await db.$executeRawUnsafe(`ALTER TABLE "Requisition" ADD COLUMN IF NOT EXISTS "assignedRecruiterId" TEXT`);
      await db.$executeRawUnsafe(`ALTER TABLE "Requisition" ADD COLUMN IF NOT EXISTS "assignedAt" TIMESTAMP(3)`);
      await db.$executeRawUnsafe(`ALTER TABLE "Requisition" ADD COLUMN IF NOT EXISTS "assignedBy" TEXT`);
      await db.$executeRawUnsafe(`ALTER TABLE "Requisition" ADD COLUMN IF NOT EXISTS "returnFields" TEXT`);
    } catch { /* already exist */ }

    const [requisitions, total] = await Promise.all([
      db.requisition.findMany({
        where,
        include: {
          department: { select: { id: true, name: true, code: true } },
          designation: { select: { id: true, title: true, level: true } },
          company: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      db.requisition.count({ where }),
    ]);

    // NEW-8/NEW-9: annotate each requisition with its next pending approval
    // tier + whether the current user can act on it — the UI renders
    // approve/return buttons from this (works for any tier count, not just
    // the legacy 2-tier statuses). Exact enforcement stays in the PATCH
    // handler of [id]/route.ts; this annotation is display-only.
    // ─── Task 167 follow-up: annotate positionTitle ───
    // positionTitle is a runtime-added column (ALTER TABLE … ADD COLUMN IF NOT
    // EXISTS) that is NOT part of the Prisma schema, so findMany() never
    // returns it. The Requisitions page and the Create Jobs "From Requisition"
    // conversion both need the typed position name — annotate it back onto
    // each row with one raw query.
    try {
      // Runtime columns (positionTitle / grade / shiftTimings / reason / shiftId)
      // are NOT part of the Prisma schema — ensure they exist, then annotate them
      // back onto each row with one raw query so the UI can display them, and
      // resolve the Branch/Shift master objects behind branchId / shiftId so the
      // list and detail views show Location + Shift Timings (and the edit form
      // prefills them).
      await db.$executeRawUnsafe(`ALTER TABLE "Requisition" ADD COLUMN IF NOT EXISTS "positionTitle" TEXT`);
      await db.$executeRawUnsafe(`ALTER TABLE "Requisition" ADD COLUMN IF NOT EXISTS "grade" TEXT`);
      await db.$executeRawUnsafe(`ALTER TABLE "Requisition" ADD COLUMN IF NOT EXISTS "shiftTimings" TEXT`);
      await db.$executeRawUnsafe(`ALTER TABLE "Requisition" ADD COLUMN IF NOT EXISTS "reason" TEXT`);
      await db.$executeRawUnsafe(`ALTER TABLE "Requisition" ADD COLUMN IF NOT EXISTS "shiftId" TEXT`);
      const reqIds = (requisitions as any[]).map((r) => r.id).filter(Boolean);
      if (reqIds.length > 0) {
        const ptRows = await db.$queryRawUnsafe(
          `SELECT "id", "positionTitle", "grade", "shiftTimings", "reason", "shiftId" FROM "Requisition" WHERE "id" IN (${reqIds.map((_, i) => `$${i + 1}`).join(',')})`,
          ...reqIds,
        ) as any[];
        const ptMap = new Map<string, { positionTitle: string | null; grade: string | null; shiftTimings: string | null; reason: string | null; shiftId: string | null }>(ptRows.map((row: any) => [row.id, { positionTitle: row.positionTitle ?? null, grade: row.grade ?? null, shiftTimings: row.shiftTimings ?? null, reason: row.reason ?? null, shiftId: row.shiftId ?? null }]));
        for (const r of requisitions as any[]) {
          const extra = ptMap.get(r.id);
          if (extra) {
            r.positionTitle = extra.positionTitle;
            r.grade = extra.grade;
            r.shiftTimings = extra.shiftTimings;
            r.reason = extra.reason;
            r.shiftId = extra.shiftId;
          }
        }
        // Location → Branch master object (id / name / city) for the rows that have one.
        const brIds = Array.from(new Set((requisitions as any[]).map((r) => r.branchId).filter(Boolean)));
        if (brIds.length > 0) {
          const brRows = await db.$queryRawUnsafe(
            `SELECT "id", "name", "city" FROM "Branch" WHERE "id" IN (${brIds.map((_, i) => `$${i + 1}`).join(',')})`,
            ...brIds,
          ) as any[];
          const brMap = new Map<string, { id: string; name: string; city: string | null }>(brRows.map((row: any) => [row.id, { id: row.id, name: row.name ?? null, city: row.city ?? null }]));
          for (const r of requisitions as any[]) {
            if (r.branchId && brMap.has(r.branchId)) r.branch = brMap.get(r.branchId);
          }
        }
        // Shift Timings → Shift master object (id / name / start / end) for the rows that have one.
        const shIds = Array.from(new Set((requisitions as any[]).map((r) => r.shiftId).filter(Boolean)));
        if (shIds.length > 0) {
          const shRows = await db.$queryRawUnsafe(
            `SELECT "id", "name", "startTime", "endTime" FROM "Shift" WHERE "id" IN (${shIds.map((_, i) => `$${i + 1}`).join(',')})`,
            ...shIds,
          ) as any[];
          const shMap = new Map<string, { id: string; name: string; startTime: string; endTime: string }>(shRows.map((row: any) => [row.id, { id: row.id, name: row.name ?? null, startTime: row.startTime ?? null, endTime: row.endTime ?? null }]));
          for (const r of requisitions as any[]) {
            if (r.shiftId && shMap.has(r.shiftId)) r.shift = shMap.get(r.shiftId);
          }
        }
        // Requested By: resolve the hiring manager's display name for the list rows.
        const mgrIds = Array.from(new Set((requisitions as any[]).map((r) => r.hiringManagerId).filter(Boolean)));
        if (mgrIds.length > 0) {
          const mgrRows = await db.$queryRawUnsafe(
            `SELECT "id", "name" FROM "User" WHERE "id" IN (${mgrIds.map((_, i) => `$${i + 1}`).join(',')})`,
            ...mgrIds,
          ) as any[];
          const mgrMap = new Map<string, string>(mgrRows.map((row: any) => [row.id, row.name ?? null]));
          for (const r of requisitions as any[]) {
            if (r.hiringManagerId && mgrMap.has(r.hiringManagerId)) r.managerName = mgrMap.get(r.hiringManagerId) ?? null;
          }
        }
      }
    } catch { /* very old tenant without the column — leave undefined */ }
    const STATUS_TO_TIER: Record<string, number> = { pending: 0, hr_approved: 1, tier_2_approved: 2, tier_3_approved: 3, tier_4_approved: 4, tier_5_approved: 5, tier_6_approved: 6, tier_7_approved: 7, tier_8_approved: 8, tier_9_approved: 9 };
    const LEGACY_TIERS = [
      { tier: 1, approverType: 'hr_admin', label: 'HR Approval' },
      { tier: 2, approverType: 'finance', label: 'Finance Approval' },
    ];
    let wfTiers: Array<{ tier: number; approverType: string; label?: string; approverUserId?: string | null }> = LEGACY_TIERS;
    const hasActiveRows = (requisitions as any[]).some((r) => {
      const s = r.approvalStatus || 'pending';
      return !['draft', 'rejected', 'returned', 'budget_approved'].includes(s);
    });
    // 2026-12: resolve the configured chain even without active rows so the
    // journey stepper renders the real tier labels for new requisitions too.
    try {
      const wfConfig: any = await resolveRequisitionConfig(db, decoded.tenantId as string | undefined, undefined).catch(() => null);
      if (wfConfig?.tiers?.length > 0) wfTiers = wfConfig.tiers;
      else if (hasActiveRows) wfTiers = LEGACY_TIERS;
    } catch { wfTiers = LEGACY_TIERS; }
    if (wfTiers) {
      // Resolve department heads once for department_head tiers
      const deptIds = Array.from(new Set((requisitions as any[]).filter((r) => r.departmentId).map((r) => r.departmentId)));
      const headUserByDept = new Map<string, string | null>();
      if (deptIds.length > 0) {
        try {
          const headRows = await db.$queryRawUnsafe(
            `SELECT d."id" AS "deptId", u."id" AS "userId" FROM "Department" d
               JOIN "Employee" e ON e."id" = d."headId"
               LEFT JOIN "User" u ON u."id" = e."userId"
              WHERE d."id" IN (${deptIds.map((_, i) => `$${i + 1}`).join(',')})`,
            ...deptIds,
          ) as any[];
          headRows.forEach((row: any) => headUserByDept.set(row.deptId, row.userId || null));
        } catch {}
      }
      const userRoleL = (decoded.role as string) || '';
      // Req-fix (issue 2): approval attribution shows the approving ROLE
      // ("HR" / "Finance" / "Manager" / "CEO") — never a person's name.
      const ROLE_DISPLAY: Record<string, string> = {
        hr_admin: 'HR', company_hr_admin: 'HR', finance: 'Finance', finance_admin: 'Finance',
        department_head: 'Manager', reporting_manager: 'Manager', ceo: 'CEO',
        tenant_admin: 'Admin', super_admin: 'Admin', admin: 'Admin',
      };
      // Resolve the real role of any specific_user tier approver (one batched
      // query) so even named approvers display as their ROLE, not their name.
      const approverUserIds = Array.from(new Set((wfTiers as Array<{ approverType: string; approverUserId?: string | null }>)
        .filter((t) => t.approverType === 'specific_user' && t.approverUserId)
        .map((t) => t.approverUserId as string)));
      const roleByUser = new Map<string, string>();
      if (approverUserIds.length > 0) {
        try {
          const uRows = await db.$queryRawUnsafe(
            `SELECT "id", "role" FROM "User" WHERE "id" IN (${approverUserIds.map((_, i) => `$${i + 1}`).join(',')})`,
            ...approverUserIds,
          ) as Array<{ id: string; role: string }>;
          uRows.forEach((row) => roleByUser.set(row.id, ROLE_DISPLAY[row.role] || (row.role ? String(row.role).replace(/_/g, ' ') : 'Approver')));
        } catch { /* non-fatal — falls back to 'Approver' */ }
      }
      const tierUserName: Record<string, string> = {};
      try {
        const roleTypeRows = await db.$queryRawUnsafe(
          `SELECT "role", "name", "email" FROM "User"
            WHERE "role" IN ('admin','hr_admin','company_hr_admin','finance_admin','tenant_admin','ceo','super_admin') AND "status" = 'active'
            LIMIT 200`,
        ) as any[];
        for (const row of roleTypeRows) {
          const label = row.role === 'finance_admin' ? 'finance'
            : ['admin', 'hr_admin', 'company_hr_admin'].includes(row.role) ? 'hr_admin'
            : row.role === 'tenant_admin' ? 'tenant_admin'
            : row.role === 'ceo' ? 'ceo'
            : row.role === 'super_admin' ? 'super_admin' : '';
          if (label && !tierUserName[label]) tierUserName[label] = row.name || row.email;
        }
      } catch { /* names stay empty — chips fall back to the tier label */ }
      for (const r of requisitions as any[]) {
        const s = r.approvalStatus || 'pending';
        if (['draft', 'rejected', 'returned', 'budget_approved'].includes(s)) { r.nextTier = null; continue; }
        const idx = STATUS_TO_TIER[s] ?? 0;
        if (idx >= (wfTiers?.length || 0)) { r.nextTier = null; continue; }
        const tier = wfTiers![idx];
        let eligible = false;
        if (tier.approverType === 'reporting_manager') eligible = !!r.hiringManagerId && r.hiringManagerId === decoded.userId;
        else if (tier.approverType === 'department_head') {
          const headUserId = headUserByDept.get(r.departmentId) || null;
          // Real head approves; if the department has no head, HR roles may
          // (matches the PATCH fallback so buttons never deadlock).
          eligible = headUserId ? headUserId === decoded.userId : HR_ROLES.includes(userRoleL);
        }
        else if (tier.approverType === 'specific_user') eligible = !!tier.approverUserId && tier.approverUserId === decoded.userId;
        else if (tier.approverType === 'finance') eligible = FINANCE_ROLES.includes(userRoleL);
        else if (tier.approverType === 'hr_admin') eligible = HR_ROLES.includes(userRoleL);
        else if (tier.approverType === 'tenant_admin') eligible = ['super_admin', 'tenant_admin'].includes(userRoleL);
        else if (tier.approverType === 'ceo') eligible = ['super_admin', 'ceo'].includes(userRoleL);
        const approverRole = tier.approverType === 'specific_user'
          ? (roleByUser.get(tier.approverUserId || '') || 'Approver')
          : (ROLE_DISPLAY[tier.approverType] || tier.label || 'Approver');
        r.nextTier = { approverType: tier.approverType, label: tier.label || tier.approverType, eligible, withName: tierUserName[tier.approverType] || null, approverRole };
      }
    }

    // ─── 2026-12: enrich rows with recruiter assignment + finance return fields ───
    try {
      const recruiterIds = Array.from(new Set((requisitions as any[]).map((r: any) => r.assignedRecruiterId).filter(Boolean)));
      const recruiterMap = new Map<string, { id: string; name: string; email: string }>();
      if (recruiterIds.length > 0) {
        const rows = await db.$queryRawUnsafe(
          `SELECT u."id", u."name", u."email", e."firstName", e."lastName"
             FROM "User" u LEFT JOIN "Employee" e ON e."userId" = u."id"
            WHERE u."id" IN (${recruiterIds.map((_, i) => `$${i + 1}`).join(',')})`,
          ...recruiterIds,
        ) as any[];
        for (const row of rows) {
          recruiterMap.set(row.id, { id: row.id, name: row.name || [row.firstName, row.lastName].filter(Boolean).join(' ') || row.email, email: row.email });
        }
      }
      for (const r of requisitions as any[]) {
        r.assignedRecruiter = r.assignedRecruiterId ? (recruiterMap.get(r.assignedRecruiterId) || null) : null;
        if (typeof r.returnFields === 'string' && r.returnFields) {
          try { r.returnFields = JSON.parse(r.returnFields); } catch { /* keep raw */ }
        }
      }
    } catch { /* non-fatal */ }

    return NextResponse.json({ requisitions, workflowTiers: wfTiers, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } }, { headers: corsHeaders() });
  } catch (error) {
    console.error('Get requisitions error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}

export async function POST(request: Request) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });

    const body = await request.json();
    const {
      companyId, branchId, departmentId, designationId,
      positionType, replacementEmployeeId, numberOfOpenings, employmentType,
      skillsRequired, experienceRequired, qualification, salaryBudget: salaryBudgetRaw,
      projectId, clientId, priority, expectedJoiningDate,
      interviewPlan,
      reason, // Task 164: reason/justification for hiring
      action, // Task 164: 'draft' | 'submit' (default: 'submit')
      positionTitle, // Task 167: raw position name (e.g. "Data Engineer 2")
      grade, // company-module linked: designation level grade (e.g. "Grade 2")
      shiftTimings, // company-module linked: shift name + timings from Company → Shifts
      shiftId, // 2026-11 redesign: Shift master id from Company → Shifts
      hiringManagerId, // 2026-12: raised ON BEHALF of this manager (Hiring-manager dropdown)
    } = body;
    // E2E fix: salaryBudget column is TEXT — clients sending a JS number caused
    // a Prisma "Invalid value" 500. Coerce numbers to string; empty → null.
    const salaryBudget = salaryBudgetRaw === undefined || salaryBudgetRaw === null || salaryBudgetRaw === ''
      ? null
      : String(salaryBudgetRaw);

    if (!departmentId) {
      return NextResponse.json({ error: 'Missing required field: departmentId' }, { status: 400, headers: corsHeaders() });
    }

    // Task 167 fix: resolve companyId + departmentId from names to IDs if needed.
    // The frontend sends user.tenantId as companyId (which is the tenant ID, not
    // a company ID) and the user types department/designation names (not IDs).
    // We need to resolve these to valid FK IDs before creating the Requisition.
    let resolvedCompanyId = companyId;
    let resolvedDepartmentId = departmentId;
    let resolvedDesignationId = designationId;

    // Resolve companyId: if it looks like a tenant ID (not a company ID),
    // find the first company for this tenant.
    if (resolvedCompanyId) {
      const isCompanyId = await db.$queryRawUnsafe(
        `SELECT "id" FROM "Company" WHERE "id" = $1 LIMIT 1`, resolvedCompanyId,
      ).catch(() => []) as any[];
      if (isCompanyId.length === 0) {
        // It's not a valid company ID — find the employee's company
        const empRows = await db.$queryRawUnsafe(
          `SELECT "companyId" FROM "Employee" WHERE "userId" = $1 LIMIT 1`, decoded.userId,
        ).catch(() => []) as any[];
        if (empRows[0]?.companyId) {
          resolvedCompanyId = empRows[0].companyId;
        } else {
          // Fall back to first company in the tenant DB
          const firstCompany = await db.$queryRawUnsafe(
            `SELECT "id" FROM "Company" LIMIT 1`,
          ).catch(() => []) as any[];
          if (firstCompany[0]?.id) resolvedCompanyId = firstCompany[0].id;
        }
      }
    } else {
      // No companyId provided — find from employee record
      const empRows = await db.$queryRawUnsafe(
        `SELECT "companyId" FROM "Employee" WHERE "userId" = $1 LIMIT 1`, decoded.userId,
      ).catch(() => []) as any[];
      if (empRows[0]?.companyId) {
        resolvedCompanyId = empRows[0].companyId;
      } else {
        const firstCompany = await db.$queryRawUnsafe(
          `SELECT "id" FROM "Company" LIMIT 1`,
        ).catch(() => []) as any[];
        if (firstCompany[0]?.id) resolvedCompanyId = firstCompany[0].id;
      }
    }

    if (!resolvedCompanyId) {
      return NextResponse.json({ error: 'Could not resolve company. Please contact admin.' }, { status: 400, headers: corsHeaders() });
    }

    // ─── NEW-8: Department Manager enforcement (server-side, cannot be bypassed) ───
    // If the requester is the HEAD of a department (Department.headId → Employee),
    // the requisition department is FORCED to their own department and the
    // client-sent value cannot override it. The hiring manager stays the
    // requester (hiringManagerId = decoded.userId below).
    const managedDeptRows = await db.$queryRawUnsafe(
      `SELECT d."id", d."name" FROM "Department" d
         JOIN "Employee" e ON e."id" = d."headId"
        WHERE e."userId" = $1
        LIMIT 1`,
      decoded.userId,
    ).catch(() => []) as any[];
    const managedDepartment: { id: string; name: string } | null = managedDeptRows[0] || null;

    // 2026-12: role-based manager authorization. The department chain may
    // record the manager via the employee's own departmentId instead of
    // Department.headId (e.g. shaiksiraj@marqaitech.com — role 'manager',
    // Employee department 'Software Development', but the department's headId
    // is empty — he was blocked with 403 even though role and department
    // match). For requisition creation a 'manager' is authorized by
    // ROLE + DEPARTMENT match alone — designation is NOT checked.
    let managerDeptByRole: { id: string; name: string } | null = null;
    if (!managedDepartment && (decoded.role as string) === 'manager') {
      const empDeptRows = await db.$queryRawUnsafe(
        `SELECT d."id", d."name" FROM "Employee" e
           JOIN "Department" d ON d."id" = e."departmentId"
          WHERE e."userId" = $1 AND e."departmentId" IS NOT NULL
          LIMIT 1`,
        decoded.userId,
      ).catch(() => []) as any[];
      managerDeptByRole = empDeptRows[0] || null;
    }
    const effectiveManagedDept = managedDepartment || managerDeptByRole;
    if (effectiveManagedDept) {
      // Department managers are FORCED to their own department — the
      // client-sent value cannot override it.
      resolvedDepartmentId = effectiveManagedDept.id;
    }

    // ─── NEW-8 (strict): ONLY Department Heads / Managers (own department) and
    // HR/Admin can raise requisitions. A regular employee (or any other role)
    // is rejected even with a direct API call. Managers are locked to their
    // own department (above); HR/Admin keep the ability to raise on behalf of
    // any department.
    if (!effectiveManagedDept && !HR_ROLES.includes((decoded.role as string) || '')) {
      return NextResponse.json(
        { error: 'Only Department Heads (managers) or HR/Admin can raise requisitions.' },
        { status: 403, headers: corsHeaders() },
      );
    }

    let normalizedInterviewPlan: string | null = null;
    if (interviewPlan !== undefined && interviewPlan !== null && String(interviewPlan).trim()) {
      try {
        const parsed = typeof interviewPlan === 'string' ? JSON.parse(interviewPlan) : interviewPlan;
        if (!Array.isArray(parsed) || parsed.length === 0 || parsed.some((r: any) => !String(r?.name || '').trim() || !['technical', 'hr', 'ai', 'client'].includes(r?.type))) {
          return NextResponse.json({ error: 'Interview plan must contain at least one round with a name and valid type.' }, { status: 400, headers: corsHeaders() });
        }
        normalizedInterviewPlan = JSON.stringify(parsed.map((r: any, i: number) => ({ sequence: i + 1, name: String(r.name).trim(), type: r.type })));
      } catch {
        return NextResponse.json({ error: 'Interview plan must be valid JSON.' }, { status: 400, headers: corsHeaders() });
      }
    }

    // Resolve departmentId: if it's a name (not a CUID), look it up.
    // Departments come ONLY from company master data (Company → Departments) —
    // never auto-create one from typed text or fall back to a random
    // department; reject instead so requisitions always link to real
    // master-data departments.
    if (resolvedDepartmentId && !resolvedDepartmentId.startsWith('cm')) {
      const deptRows = await db.$queryRawUnsafe(
        `SELECT "id" FROM "Department" WHERE LOWER("name") = LOWER($1) LIMIT 1`,
        resolvedDepartmentId,
      ).catch(() => []) as any[];
      if (deptRows[0]?.id) {
        resolvedDepartmentId = deptRows[0].id;
      } else {
        return NextResponse.json(
          { error: 'Department not found in company master data. Create it under Company → Departments first, then retry.' },
          { status: 400, headers: corsHeaders() },
        );
      }
    }

    // Resolve designationId: if it's a name (not a CUID), look it up or create it
    if (resolvedDesignationId && !resolvedDesignationId.startsWith('cm')) {
      const desigRows = await db.$queryRawUnsafe(
        `SELECT "id" FROM "Designation" WHERE LOWER("title") = LOWER($1) LIMIT 1`,
        resolvedDesignationId,
      ).catch(() => []) as any[];
      if (desigRows[0]?.id) {
        resolvedDesignationId = desigRows[0].id;
      } else {
        // No matching designation — create a new one with the typed title
        const newDesigId = `cm${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
        try {
          await db.$executeRawUnsafe(
            `INSERT INTO "Designation" ("id", "title") VALUES ($1, $2)`,
            newDesigId, resolvedDesignationId,
          );
          resolvedDesignationId = newDesigId;
        } catch (createErr) {
          // If create fails, leave it null (designation is optional)
          resolvedDesignationId = null;
        }
      }
    }

    // ─── NEW-8: managed-department position guard ───
    // A department manager may only request positions (designations) that
    // belong to their own department.
    if (managedDepartment && resolvedDesignationId) {
      const desigDeptRows = await db.$queryRawUnsafe(
        `SELECT "departmentId" FROM "Designation" WHERE "id" = $1 LIMIT 1`,
        resolvedDesignationId,
      ).catch(() => []) as any[];
      if (desigDeptRows[0]?.departmentId && desigDeptRows[0].departmentId !== managedDepartment.id) {
        return NextResponse.json({ error: 'Position/Designation must belong to your own department.' }, { status: 403, headers: corsHeaders() });
      }
    }

    const requisitionId = await generateRequisitionId(db);

    // Task 167: ensure positionTitle column exists at runtime
    try {
      await db.$executeRawUnsafe(`ALTER TABLE "Requisition" ADD COLUMN IF NOT EXISTS "positionTitle" TEXT`);
      // Company-module linked fields (grade / shift timings) — same additive pattern
      await db.$executeRawUnsafe(`ALTER TABLE "Requisition" ADD COLUMN IF NOT EXISTS "grade" TEXT`);
      await db.$executeRawUnsafe(`ALTER TABLE "Requisition" ADD COLUMN IF NOT EXISTS "shiftTimings" TEXT`);
      // 2026-11 redesign: hiring reason + Shift master link
      await db.$executeRawUnsafe(`ALTER TABLE "Requisition" ADD COLUMN IF NOT EXISTS "reason" TEXT`);
      await db.$executeRawUnsafe(`ALTER TABLE "Requisition" ADD COLUMN IF NOT EXISTS "shiftId" TEXT`);
    } catch { /* already exists */ }

    // Task 164: draft vs submit
    const isDraft = action === 'draft';
    const approvalStatus = isDraft ? 'draft' : 'pending';

    // 2026-12 (user requirement): the requisition may be raised ON BEHALF of a
    // manager — the form's Hiring-manager dropdown lists every department
    // head. Validate the id (must be an existing user); fall back to the
    // requester when it is missing or invalid.
    let resolvedHiringManagerId = decoded.userId as string;
    if (hiringManagerId && String(hiringManagerId) !== decoded.userId) {
      const hm = await db.user.findUnique({ where: { id: String(hiringManagerId) }, select: { id: true } }).catch(() => null);
      if (hm) resolvedHiringManagerId = String(hiringManagerId);
    }

    // QA-EDGE-DATE (2026-12): a tentative joining date in the past is a data
    // entry mistake — the downstream job posting inherits it as its closing
    // date, and the public board auto-closed such jobs the moment they went
    // live. Reject past dates on submit (drafts may keep them while editing).
    if (!isDraft && expectedJoiningDate) {
      const jd = new Date(expectedJoiningDate);
      if (!isNaN(jd.getTime()) && jd.getTime() < Date.now()) {
        return NextResponse.json(
          { error: 'Tentative joining date must be in the future — it becomes the job posting\'s closing date' },
          { status: 400, headers: corsHeaders() },
        );
      }
    }

    const requisition = await db.requisition.create({
      data: {
        requisitionId,
        companyId: resolvedCompanyId,
        branchId,
        departmentId: resolvedDepartmentId,
        designationId: resolvedDesignationId,
        hiringManagerId: resolvedHiringManagerId,
        positionType: positionType || 'new',
        replacementEmployeeId,
        numberOfOpenings: numberOfOpenings ?? 1,
        employmentType: employmentType || 'full-time',
        skillsRequired,
        experienceRequired,
        qualification,
        salaryBudget,
        projectId,
        clientId,
        priority: priority || 'medium',
        expectedJoiningDate: expectedJoiningDate ? new Date(expectedJoiningDate) : null,
        approvalStatus,
        status: isDraft ? 'draft' : 'open',
        // Phase 3 fix: persist positionTitle and reason (were only in SQL fallback)
        positionTitle: positionTitle || null,
        grade: grade || null,
        shiftTimings: shiftTimings || null,
        reason: reason || null,
        shiftId: shiftId || null,
        interviewPlan: normalizedInterviewPlan,
      } as any, // cast to any to allow optional fields not in the Prisma schema yet
      include: {
        department: { select: { id: true, name: true } },
        designation: { select: { id: true, title: true } },
      },
    }).catch(async (err) => {
      // Fallback to RAW SQL if Prisma fails (schema drift)
      console.warn('[Requisitions POST] Prisma create failed, trying RAW SQL:', err instanceof Error ? err.message : err);
      const id = `req-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      await db.$executeRawUnsafe(
        `INSERT INTO "Requisition" ("id", "requisitionId", "companyId", "branchId", "departmentId", "designationId",
          "hiringManagerId", "positionType", "replacementEmployeeId", "numberOfOpenings", "employmentType",
          "skillsRequired", "experienceRequired", "qualification", "salaryBudget", "projectId", "clientId",
          "priority", "expectedJoiningDate", "approvalStatus", "status", "positionTitle", "grade", "shiftTimings", "reason", "shiftId", "interviewPlan", "createdAt", "updatedAt")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, NOW(), NOW())`,
        id, requisitionId, resolvedCompanyId, branchId || null, resolvedDepartmentId, resolvedDesignationId || null,
        resolvedHiringManagerId, positionType || 'new', replacementEmployeeId || null, numberOfOpenings ?? 1, employmentType || 'full-time',
        skillsRequired || null, experienceRequired || null, qualification || null, salaryBudget || null,
        projectId || null, clientId || null, priority || 'medium',
        expectedJoiningDate ? new Date(expectedJoiningDate) : null,
        approvalStatus, isDraft ? 'draft' : 'open', positionTitle || null, grade || null, shiftTimings || null, reason || null, shiftId || null, normalizedInterviewPlan
      );
      return { id, requisitionId, ...body, positionTitle, department: { name: departmentId }, designation: { title: positionTitle || designationId || '' } };
    });

    await db.auditLog.create({
      data: {
        userId: decoded.userId as string,
        action: isDraft ? 'CREATE_REQUISITION_DRAFT' : 'CREATE_REQUISITION',
        module: 'requisitions',
        details: `${isDraft ? 'Drafted' : 'Submitted'} requisition ${requisitionId}${reason ? ` — ${reason}` : ''}`,
      },
    }).catch(() => null);

    // Task 164: notify HR on submit (NOT on draft)
    if (!isDraft && decoded.tenantId) {
      try {
        const { dispatchNotification } = await import('@/lib/notification-center');
        // Find HR users to notify
        const hrUsers = await db.user.findMany({
          where: { role: { in: HR_ROLES }, status: 'active' },
          select: { id: true, email: true },
        }).catch(() => []);
        if (hrUsers.length > 0) {
          await dispatchNotification({
            tenantId: decoded.tenantId as string,
            module: 'recruitment',
            eventKey: 'recruitment.requisition.submitted',
            recipients: hrUsers.map((u: { id: string }) => ({ userId: u.id })),
            vars: {
              Requisition_Title: `${requisition.designation?.title || 'Position'} (${requisitionId})`,
              Department: requisition.department?.name || '—',
              Requested_By: decoded.name || decoded.email || 'Manager',
              Openings: String(numberOfOpenings ?? 1),
            },
            entity: { type: 'requisition', id: requisition.id, link: `/requisitions` },
            origin: request.headers.get('origin') || undefined,
          }).catch(() => null);
        }
      } catch (e) {
        console.warn('[requisitions] HR notification failed (non-fatal):', (e as Error).message);
      }
    }

    return NextResponse.json({ requisition }, { status: 201, headers: corsHeaders() });
  } catch (error) {
    console.error('Create requisition error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}
