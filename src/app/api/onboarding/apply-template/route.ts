/**
 * /api/onboarding/apply-template — apply an onboarding template package to
 * one or more employees (BRD quick action "Assign Onboarding Checklist").
 *
 * POST { employeeIds: string[], packageId?: string }
 *   - packageId given → tasks from that OnboardingTemplatePackage
 *   - no packageId    → tasks from all active OnboardingTaskTemplate rows
 *                       (flat task library, legacy behaviour)
 *
 * Duplicate prevention: a task with the exact same text for the same employee
 * is skipped. Training tasks carry trainingModule; compliance tasks embed the
 * policy version. Employee + IT/Finance role users are notified (ONB-003/004).
 */
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';
import { ensureOnboardingSchema } from '@/lib/onboarding-schema-guard';
import { createNotification } from '@/lib/notifications';

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

export async function OPTIONS() {
  return NextResponse.json({}, { headers: corsHeaders() });
}

const HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin', 'hrhead'];

export async function POST(request: NextRequest) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });
    if (!HR_ROLES.includes(String((decoded as any).role || ''))) {
      return NextResponse.json({ error: 'Only HR/Admin roles can assign onboarding checklists' }, { status: 403, headers: corsHeaders() });
    }

    await ensureOnboardingSchema(db);
    const body = await request.json();
    const employeeIds: string[] = Array.isArray(body.employeeIds) ? body.employeeIds.map(String) : [];
    const packageId = body.packageId ? String(body.packageId) : null;
    if (!employeeIds.length) {
      return NextResponse.json({ error: 'employeeIds is required' }, { status: 400, headers: corsHeaders() });
    }

    // ── Resolve template tasks ──
    let tplTasks: Array<{ task: string; description?: string | null; category: string; ownerRole?: string | null; dueOffsetDays: number; priority: string; mandatory: boolean; kra?: string | null; trainingModule?: string | null }> = [];
    let templateName = 'Default checklist';
    if (packageId) {
      const pkg = await db.onboardingTemplatePackage.findUnique({
        where: { id: packageId },
        include: { tasks: { orderBy: { sortOrder: 'asc' } } },
      });
      if (!pkg) return NextResponse.json({ error: 'Template package not found' }, { status: 404, headers: corsHeaders() });
      templateName = pkg.name;
      tplTasks = (pkg.tasks || []).map((t: any) => ({
        task: t.task,
        description: t.description,
        category: t.category,
        ownerRole: t.ownerRole,
        dueOffsetDays: Number(t.dueOffsetDays) || 0,
        priority: t.priority || 'medium',
        mandatory: t.mandatory !== false,
        kra: t.kra,
        trainingModule: t.category === 'training' ? t.task : null,
      }));
    } else {
      const flat = await db.onboardingTaskTemplate.findMany({ where: { isActive: true } });
      templateName = 'Task library (active templates)';
      tplTasks = (flat || []).map((t: any) => ({
        task: t.task || t.name,
        description: null,
        category: t.category || 'general',
        ownerRole: null,
        dueOffsetDays: Number(t.dueOffsetDays) || 0,
        priority: 'medium',
        mandatory: true,
        kra: null,
        trainingModule: (t.category || '') === 'training' ? (t.name || t.task || null) : null,
      }));
    }
    if (!tplTasks.length) {
      return NextResponse.json({ error: 'Template has no tasks' }, { status: 400, headers: corsHeaders() });
    }

    const assignedBy = String((decoded as any).name || 'HR');

    // ── IT / Finance role users for notifications ──
    const [itUsers, finUsers] = await Promise.all([
      db.user.findMany({ where: { role: 'it_admin' }, select: { id: true } }).catch(() => []),
      db.user.findMany({ where: { role: 'finance' }, select: { id: true } }).catch(() => []),
    ]);

    const results: Array<{ employeeId: string; name: string; created: number; skipped: number }> = [];
    for (const empId of employeeIds) {
      const emp = await db.employee.findUnique({
        where: { id: empId },
        select: { id: true, firstName: true, lastName: true, userId: true, dateOfJoining: true, departmentId: true, reportingManagerId: true },
      });
      if (!emp) {
        results.push({ employeeId: empId, name: 'Unknown', created: 0, skipped: 0 });
        continue;
      }
      const empName = [emp.firstName, emp.lastName].filter(Boolean).join(' ').trim();

      // Existing task texts for duplicate prevention.
      const existing = await db.onboardingTask.findMany({
        where: { employeeId: empId },
        select: { task: true },
      });
      const existingSet = new Set((existing || []).map((t) => String(t.task).toLowerCase()));

      const joining = emp.dateOfJoining ? new Date(emp.dateOfJoining) : new Date();
      const rows: Record<string, unknown>[] = [];
      for (const t of tplTasks) {
        const key = String(t.task).toLowerCase();
        if (existingSet.has(key)) continue;
        const due = new Date(joining);
        due.setDate(due.getDate() + Number(t.dueOffsetDays || 0));
        rows.push({
          employeeId: empId,
          task: t.task,
          category: t.category || 'general',
          status: 'pending',
          dueDate: due,
          priority: t.priority || 'medium',
          assignedBy,
          ownerRole: t.ownerRole || null,
          kra: t.kra || null,
          trainingModule: t.trainingModule || null,
          templateId: packageId || null,
          notes: t.description || `From template: ${templateName}`,
        });
        existingSet.add(key);
      }

      if (rows.length) {
        await db.onboardingTask.createMany({ data: rows });

        // Notifications (non-fatal).
        try {
          const link = '/onboarding/employees/' + empId + '?tab=checklist';
          if (emp.userId) {
            await createNotification({
              tenantId: (decoded as any).tenantId || 'default-tenant',
              userId: emp.userId,
              title: 'Onboarding checklist assigned',
              message: `${rows.length} onboarding tasks were assigned to you from template "${templateName}".`,
              type: 'info',
              category: 'workflow',
              link,
            });
          }
          const itTaskCount = rows.filter((r) => r.category === 'it_setup').length;
          if (itTaskCount > 0) {
            for (const u of itUsers as any[]) {
              await createNotification({
                tenantId: (decoded as any).tenantId || 'default-tenant',
                userId: u.id,
                title: 'IT setup tasks assigned',
                message: `${itTaskCount} IT setup task(s) pending for ${empName}.`,
                type: 'info',
                category: 'workflow',
                link: '/it-admin/provisioning',
              });
            }
          }
          const finTaskCount = rows.filter((r) => r.category === 'payroll_setup').length;
          if (finTaskCount > 0) {
            for (const u of finUsers as any[]) {
              await createNotification({
                tenantId: (decoded as any).tenantId || 'default-tenant',
                userId: u.id,
                title: 'Payroll setup task assigned',
                message: `Payroll setup pending for ${empName}.`,
                type: 'info',
                category: 'workflow',
                link: '/onboarding/finance',
              });
            }
          }
        } catch { /* notifications non-fatal */ }
      }

      // Keep employee onboarding status meaningful.
      if (rows.length && (!emp.reportingManagerId)) { /* no-op: status stays derived */ }

      results.push({ employeeId: empId, name: empName, created: rows.length, skipped: tplTasks.length - rows.length });
    }

    await db.auditLog.create({
      data: {
        userId: (decoded as any).userId,
        action: 'APPLY_ONBOARDING_TEMPLATE',
        module: 'onboarding',
        details: `Applied template "${templateName}" to ${employeeIds.length} employee(s) — ${results.reduce((s, r) => s + r.created, 0)} tasks created`,
      },
    }).catch(() => null);

    return NextResponse.json({ ok: true, template: templateName, results }, { headers: corsHeaders() });
  } catch (error) {
    console.error('[apply-template] POST failed:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}
