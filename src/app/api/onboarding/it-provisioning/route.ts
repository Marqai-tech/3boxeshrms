/**
 * /api/onboarding/it-provisioning — BRD §8.6B IT account provisioning record.
 *
 * GET ?employeeId= → structured provisioning record for the employee
 *                    (HR/IT/manager-of-report/self).
 * PUT { employeeId, emailId?, loginUsername?, applicationAccess?, roleProfile?,
 *       vpnAccess?, softwareAccess?, accessStartDate?, status?, notes? }
 *                   → upsert the provisioning record (HR/IT only). Employee is
 *                     notified when the record is completed.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';
import { ensureOnboardingSchema } from '@/lib/onboarding-schema-guard';
import { createNotification } from '@/lib/notifications';

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

export async function OPTIONS() {
  return NextResponse.json({}, { headers: corsHeaders() });
}

const HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin', 'hrhead'];
const canManage = (role: string) => HR_ROLES.includes(role) || role === 'it_admin';

export async function GET(request: NextRequest) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token).catch(() => null);
    if (!decoded) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });

    await ensureOnboardingSchema(db);
    const { searchParams } = new URL(request.url);
    const employeeId = searchParams.get('employeeId');
    if (!employeeId) return NextResponse.json({ error: 'employeeId is required' }, { status: 400, headers: corsHeaders() });

    const role = String((decoded as any).role || '');
    if (!canManage(role) && role !== 'manager') {
      const own = await db.employee.findFirst({ where: { userId: (decoded as any).userId }, select: { id: true } });
      if (!own || own.id !== employeeId) return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers: corsHeaders() });
    }

    const record = await db.itProvisioning.findUnique({
      where: { employeeId },
    });
    const emp = await db.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, firstName: true, lastName: true, email: true, employeeId: true, designationId: true, departmentId: true },
    });
    return NextResponse.json({ record: record || null, employee: emp }, { headers: corsHeaders() });
  } catch (error) {
    console.error('[onboarding/it-provisioning] GET failed:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}

export async function PUT(request: NextRequest) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });
    if (!canManage(String((decoded as any).role || ''))) {
      return NextResponse.json({ error: 'Only HR/Admin/IT roles can manage IT provisioning' }, { status: 403, headers: corsHeaders() });
    }

    await ensureOnboardingSchema(db);
    const body = await request.json();
    const { employeeId } = body;
    if (!employeeId) return NextResponse.json({ error: 'employeeId is required' }, { status: 400, headers: corsHeaders() });

    const emp = await db.employee.findUnique({
      where: { id: String(employeeId) },
      select: { id: true, firstName: true, lastName: true, userId: true },
    });
    if (!emp) return NextResponse.json({ error: 'Employee not found' }, { status: 404, headers: corsHeaders() });

    const data: Record<string, unknown> = {};
    for (const k of ['emailId', 'loginUsername', 'applicationAccess', 'roleProfile', 'vpnAccess', 'softwareAccess', 'notes']) {
      if (body[k] !== undefined) data[k] = body[k] === '' ? null : body[k];
    }
    if (body.accessStartDate) data.accessStartDate = new Date(body.accessStartDate);
    if (body.status) data.status = String(body.status);
    data.provisionedByName = String((decoded as any).name || 'IT Admin');
    data.provisionedById = String((decoded as any).userId || '');

    const record = await db.itProvisioning.upsert({
      where: { employeeId: String(employeeId) },
      update: data,
      create: { employeeId: String(employeeId), ...data },
    });

    // When provisioning completed, evidence the corporate-email / access tasks.
    if (String(body.status) === 'completed') {
      const tasks = await db.onboardingTask.findMany({
        where: {
          employeeId: String(employeeId),
          category: 'it_setup',
          status: { notIn: ['completed', 'waived', 'skipped'] },
        },
        select: { id: true, task: true },
      });
      for (const t of tasks) {
        const txt = String(t.task || '').toLowerCase();
        if (/email|vpn|software|access/.test(txt)) {
          await db.onboardingTask.update({
            where: { id: t.id },
            data: {
              status: 'completed',
              completedDate: new Date(),
              evidenceNote: `IT provisioning completed — email: ${body.emailId || 'n/a'}, access: ${body.applicationAccess || 'n/a'}`,
            },
          });
        }
      }
    }

    // Notify employee with their account details.
    if (emp.userId && String(body.status) === 'completed') {
      await createNotification({
        tenantId: (decoded as any).tenantId || 'default-tenant',
        userId: emp.userId,
        title: 'IT access provisioned',
        message: `Your accounts are ready — Email: ${body.emailId || 'see HRMS'}, Login: ${body.loginUsername || 'see HRMS'}.`,
        type: 'success',
        category: 'workflow',
        link: '/onboarding/my',
      }).catch(() => null);
    }

    await db.auditLog.create({
      data: {
        userId: (decoded as any).userId,
        action: 'UPDATE_IT_PROVISIONING',
        module: 'onboarding',
        details: `IT provisioning updated for employee (status: ${body.status || 'pending'})`,
      },
    }).catch(() => null);

    return NextResponse.json({ ok: true, record }, { headers: corsHeaders() });
  } catch (error) {
    console.error('[onboarding/it-provisioning] PUT failed:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}
