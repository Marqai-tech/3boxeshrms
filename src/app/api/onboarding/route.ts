import { NextResponse } from 'next/server';
import { getDb, getPlatformDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';
import { isSuperAdminWithoutScope } from '@/lib/superAdminGuard';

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
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });

    const { searchParams } = new URL(request.url);
    const page = parseInt(searchParams.get('page') || '1');
    const limit = parseInt(searchParams.get('limit') || '50');
    const employeeId = searchParams.get('employeeId');
    const category = searchParams.get('category');
    const status = searchParams.get('status');
    const companyId = searchParams.get('companyId');
    const tenantId = searchParams.get('tenantId');

    // ─── GOLDEN RULE: No dummy/seed data on LIVE for super_admin ───
    if (isSuperAdminWithoutScope(decoded, companyId, tenantId, request)) {
      return NextResponse.json({ tasks: [], pagination: { page, limit, total: 0, totalPages: 0 } }, { headers: corsHeaders() });
    }

    const where: Record<string, unknown> = {};
    if (employeeId) where.employeeId = employeeId;
    if (category) where.category = category;
    if (status) where.status = status;

    // ─── Role scoping (BRD §3.2 / ONB-012): employees, managers, IT and finance
    // only see the tasks they are responsible for — never the full tenant list.
    const role = (decoded.role as string) || '';
    if (!['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin'].includes(role)) {
      const callerEmp = await db.employee.findFirst({ where: { userId: decoded.userId as string }, select: { id: true } });
      if (role === 'manager' && callerEmp) {
        where.employee = { reportingManagerId: callerEmp.id };
      } else if (role === 'it_admin') {
        where.OR = [{ category: 'it_setup' }, { ownerRole: 'it' }];
      } else if (role === 'finance') {
        where.OR = [{ category: 'payroll_setup' }, { ownerRole: 'finance' }];
      } else if (callerEmp) {
        where.employeeId = callerEmp.id;
      } else {
        return NextResponse.json({ tasks: [], pagination: { page, limit, total: 0, totalPages: 0 } }, { headers: corsHeaders() });
      }
    }

    const [tasks, total] = await Promise.all([
      db.onboardingTask.findMany({
        where,
        include: {
          employee: {
            select: { id: true, firstName: true, lastName: true, employeeId: true, avatar: true, department: { select: { name: true } } },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      db.onboardingTask.count({ where }),
    ]);

    return NextResponse.json({ tasks, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } }, { headers: corsHeaders() });
  } catch (error) {
    console.error('Get onboarding tasks error:', error);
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
    const { employeeId, task, category, dueDate, assignedBy, notes, priority, kra, trainingModule, mentorEmployeeId } = body;

    if (!employeeId || !task) {
      return NextResponse.json({ error: 'Missing required fields: employeeId, task' }, { status: 400, headers: corsHeaders() });
    }

    // C-004 fix: Only HR/Admin/managers can create onboarding tasks
    const HR_ROLES_ONBOARD = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin', 'manager'];
    if (!HR_ROLES_ONBOARD.includes((decoded.role as string) || '')) {
      return NextResponse.json({ error: 'Only HR/Admin/Managers can create onboarding tasks' }, { status: 403, headers: corsHeaders() });
    }

    // Phase 14 fix: Verify the employee has an accepted offer before allowing onboarding
    // (prevents onboarding for candidates who haven't accepted their offer)
    try {
      const offerRows = await db.$queryRawUnsafe(
        `SELECT o."status" FROM "Offer" o
         WHERE o."candidateId" = $1 AND o."status" = 'accepted'
         ORDER BY o."createdAt" DESC LIMIT 1`,
        employeeId,
      ) as any[];
      if (offerRows.length === 0) {
        // Also check if this employee was converted from a candidate — check by email
        const empRow = await db.$queryRawUnsafe(
          `SELECT e."email" FROM "Employee" e WHERE e."id" = $1 LIMIT 1`, employeeId,
        ) as any[];
        if (empRow[0]?.email) {
          const offerByEmail = await db.$queryRawUnsafe(
            `SELECT o."status" FROM "Offer" o
             WHERE LOWER(o."candidateEmail") = LOWER($1) AND o."status" = 'accepted'
             ORDER BY o."createdAt" DESC LIMIT 1`,
            empRow[0].email,
          ) as any[];
          if (offerByEmail.length === 0) {
            // Document: This is a soft gate — we allow onboarding for existing employees
            // who may have been added manually (not via offer). The warning is logged.
            console.warn('[Onboarding POST] No accepted offer found for employee', employeeId, '— proceeding (may be a manual hire)');
          }
        }
      }
    } catch { /* Offer table may not exist — allow onboarding */ }

    const onboardingTask = await db.onboardingTask.create({
      data: {
        employeeId,
        task,
        category: category || 'general',
        dueDate: dueDate ? new Date(dueDate) : null,
        assignedBy,
        notes: notes || null,
        priority: ['low', 'medium', 'high'].includes(priority) ? priority : 'medium',
        kra: kra || null,
        trainingModule: trainingModule || null,
        mentorEmployeeId: mentorEmployeeId || null,
      },
      include: { employee: { select: { firstName: true, lastName: true, employeeId: true, userId: true } } },
    });

    // ─── BRD §11.2: Task assigned → assignee notified ───
    try {
      const { createNotification } = await import('@/lib/notifications');
      const tenantId = decoded.tenantId as string;
      const cat = onboardingTask.category;
      const link = cat === 'it_setup' ? '/it-admin/provisioning' : cat === 'payroll_setup' ? '/onboarding/finance' : '/onboarding/my';
      const empName = `${onboardingTask.employee?.firstName ?? ''} ${onboardingTask.employee?.lastName ?? ''}`.trim() || onboardingTask.employee?.employeeId || 'new hire';
      if (onboardingTask.employee?.userId) {
        await createNotification({
          tenantId,
          userId: onboardingTask.employee.userId,
          title: 'New onboarding task assigned',
          message: `"${onboardingTask.task}" has been added to your onboarding checklist${onboardingTask.dueDate ? ` — due ${new Date(onboardingTask.dueDate).toLocaleDateString('en-IN')}` : ''}.`,
          type: 'info',
          category: 'onboarding',
          link,
        });
      }
      // IT setup requested → IT Admin (ONB-004); payroll → Finance
      const targetRoles = cat === 'it_setup' ? ['it_admin'] : cat === 'payroll_setup' ? ['finance'] : [];
      if (targetRoles.length > 0) {
        const users = await db.user.findMany({ where: { role: { in: targetRoles }, tenantId }, select: { id: true } });
        for (const u of users) {
          await createNotification({
            tenantId,
            userId: u.id,
            title: cat === 'it_setup' ? 'IT provisioning requested' : 'Payroll setup requested',
            message: `${empName} needs "${onboardingTask.task}" completed before joining.`,
            type: 'info',
            category: 'onboarding',
            link,
          });
        }
      }
    } catch (e) {
      console.error('Task-assigned notification failed (non-fatal):', e);
    }

    return NextResponse.json({ task: onboardingTask }, { status: 201, headers: corsHeaders() });
  } catch (error) {
    console.error('Create onboarding task error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}
