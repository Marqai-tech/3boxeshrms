/**
 * /api/onboarding/template-packages — BRD §10.3 named onboarding templates.
 *
 * GET   — list packages with their tasks; seeds default packages once
 *         ("Standard Employee Onboarding" + "Developer Onboarding").
 * POST  — create a package (HR/Admin only) with tasks array.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';
import { ensureOnboardingSchema } from '@/lib/onboarding-schema-guard';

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

const HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin', 'hrhead'];

// BRD §10.3 example — Developer onboarding template.
const DEFAULT_PACKAGES: Array<{
  name: string;
  description: string;
  targetDays: number;
  requiredPolicies: Array<{ title: string; version: string }>;
  requiredTrainings: Array<{ title: string }>;
  followUpSchedule: number[];
  tasks: Array<{ task: string; description?: string; category: string; ownerRole?: string; dueOffsetDays: number; priority?: string; mandatory?: boolean; kra?: string }>;
}> = [
  {
    name: 'Standard Employee Onboarding',
    description: 'Default checklist for all new hires — HR formalities, IT setup, payroll, policies and basic induction trainings.',
    targetDays: 14,
    requiredPolicies: [
      { title: 'Code of Conduct', version: 'v1.0' },
      { title: 'Information Security', version: 'v1.0' },
    ],
    requiredTrainings: [
      { title: 'Company Introduction & Induction' },
      { title: 'HR Policies & Attendance Overview' },
      { title: 'Information Security Basics' },
    ],
    followUpSchedule: [7, 15, 30, 60, 90],
    tasks: [
      { task: 'Verify employee profile & employment details', category: 'hr_docs', ownerRole: 'hr', dueOffsetDays: 0, priority: 'high' },
      { task: 'Employment agreement — send & collect signature', description: 'Generate from joining documents screen; collect signature and acknowledgement.', category: 'hr_docs', ownerRole: 'hr', dueOffsetDays: 0, priority: 'high' },
      { task: 'Create corporate email account', description: 'Provision corporate email and login username.', category: 'it_setup', ownerRole: 'it', dueOffsetDays: 0, priority: 'high' },
      { task: 'Allocate laptop / device to employee', description: 'Reserve, issue and record asset acknowledgement.', category: 'it_setup', ownerRole: 'it', dueOffsetDays: 0, priority: 'high' },
      { task: 'Provision VPN, software and system access', category: 'it_setup', ownerRole: 'it', dueOffsetDays: 1 },
      { task: 'Payroll setup — salary structure, bank & statutory verification', category: 'payroll_setup', ownerRole: 'finance', dueOffsetDays: 0, priority: 'high' },
      { task: 'Assign onboarding buddy & introduce', category: 'buddy_setup', ownerRole: 'manager', dueOffsetDays: 0 },
      { task: 'Team introduction meeting', category: 'introduction', ownerRole: 'manager', dueOffsetDays: 1 },
      { task: 'Assign initial work allocation and objectives', category: 'project_allocation', ownerRole: 'manager', dueOffsetDays: 2 },
      { task: 'Training: Company Introduction & Induction', category: 'training', ownerRole: 'employee', dueOffsetDays: 1, kra: 'Induction' },
      { task: 'Training: HR Policies & Attendance Overview', category: 'training', ownerRole: 'employee', dueOffsetDays: 2, kra: 'Induction' },
      { task: 'Training: Information Security Basics', category: 'training', ownerRole: 'employee', dueOffsetDays: 3, kra: 'Induction' },
      { task: 'Acknowledge Code of Conduct policy v1.0', category: 'compliance', ownerRole: 'employee', dueOffsetDays: 1 },
      { task: 'Acknowledge Information Security policy v1.0', category: 'compliance', ownerRole: 'employee', dueOffsetDays: 1 },
    ],
  },
  {
    name: 'Developer Onboarding',
    description: 'Engineering-focused checklist — adds codebase introduction, architecture walkthrough and role-specific tooling.',
    targetDays: 30,
    requiredPolicies: [{ title: 'Information Security', version: 'v1.0' }],
    requiredTrainings: [{ title: 'Role-specific Technical Training' }, { title: 'Information Security Basics' }],
    followUpSchedule: [7, 15, 30, 60, 90],
    tasks: [
      { task: 'Verify employee profile & employment details', category: 'hr_docs', ownerRole: 'hr', dueOffsetDays: 0, priority: 'high' },
      { task: 'Create corporate email account', category: 'it_setup', ownerRole: 'it', dueOffsetDays: 0, priority: 'high' },
      { task: 'Allocate laptop / device to employee', category: 'it_setup', ownerRole: 'it', dueOffsetDays: 0, priority: 'high' },
      { task: 'Development tool & repository access', category: 'it_setup', ownerRole: 'it', dueOffsetDays: 1, priority: 'high' },
      { task: 'Codebase introduction', category: 'introduction', ownerRole: 'manager', dueOffsetDays: 2 },
      { task: 'Architecture walkthrough', category: 'introduction', ownerRole: 'manager', dueOffsetDays: 3 },
      { task: 'Project assignment', category: 'project_allocation', ownerRole: 'manager', dueOffsetDays: 5 },
      { task: 'Training: Role-specific Technical Training', category: 'training', ownerRole: 'employee', dueOffsetDays: 5, kra: 'Technical' },
      { task: 'Security training', category: 'training', ownerRole: 'employee', dueOffsetDays: 7, kra: 'Technical' },
      { task: 'Initial progress review', category: 'follow_up', ownerRole: 'manager', dueOffsetDays: 15 },
      { task: 'Onboarding feedback', category: 'follow_up', ownerRole: 'employee', dueOffsetDays: 30 },
    ],
  },
];

/** Seeds default packages once per tenant. */
async function ensureDefaultPackages(db: any, tenantId: string | null | undefined): Promise<void> {
  try {
    const where = tenantId ? { tenantId } : {};
    const count = await db.onboardingTemplatePackage.count({ where });
    if (count > 0) return;
    for (const p of DEFAULT_PACKAGES) {
      await db.onboardingTemplatePackage.create({
        data: {
          tenantId: tenantId || undefined,
          name: p.name,
          description: p.description,
          targetDays: p.targetDays,
          requiredPolicies: p.requiredPolicies,
          requiredTrainings: p.requiredTrainings,
          followUpSchedule: p.followUpSchedule,
          status: 'active',
          createdByName: 'System (default)',
          tasks: {
            create: p.tasks.map((t, i) => ({
              task: t.task,
              description: t.description || null,
              category: t.category,
              ownerRole: t.ownerRole || null,
              dueOffsetDays: t.dueOffsetDays,
              priority: t.priority || 'medium',
              mandatory: t.mandatory !== false,
              kra: t.kra || null,
              sortOrder: i,
            })),
          },
        },
      });
    }
  } catch (e) {
    console.error('[template-packages] default seed failed (non-fatal):', e);
  }
}

// GET /api/onboarding/template-packages?status=active
export async function GET(request: Request) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });

    await ensureOnboardingSchema(db);
    await ensureDefaultPackages(db, (decoded as any).tenantId);

    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status');
    const where: Record<string, unknown> = {};
    if (decoded.role !== 'super_admin') where.tenantId = (decoded as any).tenantId;
    if (status) where.status = status;

    const packages = await db.onboardingTemplatePackage.findMany({
      where,
      include: { tasks: { orderBy: { sortOrder: 'asc' } } },
      orderBy: { createdAt: 'desc' },
    });
    return NextResponse.json({ packages: packages || [] }, { headers: corsHeaders() });
  } catch (error) {
    console.error('[template-packages] GET failed:', error);
    return NextResponse.json({ error: 'Internal server error', packages: [] }, { status: 500, headers: corsHeaders() });
  }
}

// POST /api/onboarding/template-packages
export async function POST(request: Request) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });
    if (!HR_ROLES.includes(String((decoded as any).role || ''))) {
      return NextResponse.json({ error: 'Only HR/Admin roles can manage onboarding templates' }, { status: 403, headers: corsHeaders() });
    }

    const body = await request.json();
    const { name, description, department, designation, employmentType, workMode, targetDays, requiredPolicies, requiredTrainings, followUpSchedule, tasks } = body;
    if (!name || !Array.isArray(tasks) || tasks.length === 0) {
      return NextResponse.json({ error: 'name and at least one task are required' }, { status: 400, headers: corsHeaders() });
    }

    await ensureOnboardingSchema(db);
    const tenantId = (decoded as any).tenantId || 'default-tenant';

    const pkg = await db.onboardingTemplatePackage.create({
      data: {
        tenantId,
        name,
        description: description || null,
        department: department || null,
        designation: designation || null,
        employmentType: employmentType || null,
        workMode: workMode || null,
        targetDays: Number(targetDays) || 14,
        requiredPolicies: Array.isArray(requiredPolicies) ? requiredPolicies : null,
        requiredTrainings: Array.isArray(requiredTrainings) ? requiredTrainings : null,
        followUpSchedule: Array.isArray(followUpSchedule) ? followUpSchedule : null,
        status: 'active',
        createdById: (decoded as any).userId,
        createdByName: (decoded as any).name || null,
        tasks: {
          create: tasks.map((t: any, i: number) => ({
            task: String(t.task || ''),
            description: t.description || null,
            category: t.category || 'general',
            ownerRole: t.ownerRole || null,
            dueOffsetDays: Number(t.dueOffsetDays) || 0,
            priority: t.priority || 'medium',
            mandatory: t.mandatory !== false,
            kra: t.kra || null,
            sortOrder: i,
          })).filter((t: any) => t.task),
        },
      },
      include: { tasks: true },
    });

    await db.auditLog.create({
      data: {
        userId: (decoded as any).userId,
        action: 'CREATE_ONBOARDING_TEMPLATE_PACKAGE',
        module: 'onboarding',
        details: `Created onboarding template package "${name}" with ${Array.isArray(tasks) ? tasks.length : 0} tasks`,
      },
    });

    return NextResponse.json({ package: pkg }, { status: 201, headers: corsHeaders() });
  } catch (error) {
    console.error('[template-packages] POST failed:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}
