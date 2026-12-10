import { NextResponse } from 'next/server';
import { getDb, getPlatformDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';
import { ensureSchemaSynced, withSchemaSync } from '@/lib/schema-sync';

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

// GET /api/onboarding/templates?isActive=true&category=it_setup
export async function GET(request: Request) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) {
      return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    }
    const decoded = await verifyToken(token);
    if (!decoded) {
      return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });
    }

    const { searchParams } = new URL(request.url);
    const category = searchParams.get('category');
    const isActive = searchParams.get('isActive');

    await ensureSchemaSynced();

    const where: Record<string, unknown> = {};
    if (decoded.role !== 'super_admin') {
      where.tenantId = decoded.tenantId as string;
    } else if (searchParams.get('tenantId')) {
      where.tenantId = searchParams.get('tenantId') as string;
    }
    if (category) where.category = category;
    if (isActive !== null && isActive !== undefined) {
      where.isActive = isActive === 'true';
    }

    // BRD §10.3: seed the default template set (incl. basic induction &
    // training modules) the first time a tenant opens the templates screen.
    if (decoded.role !== 'super_admin' && Object.keys(where).length <= 2) {
      try {
        const { ensureDefaultOnboardingTemplates } = await import('@/lib/onboarding-default-templates');
        await ensureDefaultOnboardingTemplates(db, decoded.tenantId as string);
      } catch { /* non-fatal */ }
    }

    const templates = await withSchemaSync(() =>
      db.onboardingTaskTemplate.findMany({
        where,
        orderBy: [{ category: 'asc' }, { createdAt: 'desc' }],
      })
    );

    return NextResponse.json(
      { templates: templates || [] },
      { headers: corsHeaders() }
    );
  } catch (error) {
    console.error('Get onboarding templates error:', error);
    return NextResponse.json(
      { error: 'Internal server error', templates: [] },
      { status: 500, headers: corsHeaders() }
    );
  }
}

// POST /api/onboarding/templates
export async function POST(request: Request) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) {
      return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    }
    const decoded = await verifyToken(token);
    if (!decoded) {
      return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });
    }

    // BRD ONB-012: only HR/Admin roles manage onboarding templates
    const HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin'];
    if (!HR_ROLES.includes((decoded.role as string) || '')) {
      return NextResponse.json({ error: 'Only HR/Admin roles can manage onboarding templates' }, { status: 403, headers: corsHeaders() });
    }

    const body = await request.json();
    const { name, task, category, dueOffsetDays, appliesToRole, appliesToDepartment, isActive } = body;

    if (!name || !task) {
      return NextResponse.json(
        { error: 'Missing required fields: name, task' },
        { status: 400, headers: corsHeaders() }
      );
    }

    await ensureSchemaSynced();

    const tenantId = (decoded.tenantId as string) || 'default-tenant';

    const template = await withSchemaSync(() =>
      db.onboardingTaskTemplate.create({
        data: {
          tenantId,
          name,
          task,
          category: category || 'general',
          dueOffsetDays: dueOffsetDays !== undefined ? Number(dueOffsetDays) : 0,
          appliesToRole: appliesToRole || null,
          appliesToDepartment: appliesToDepartment || null,
          isActive: isActive !== undefined ? !!isActive : true,
        },
      })
    );

    await db.auditLog.create({
      data: {
        userId: decoded.userId as string,
        action: 'CREATE_ONBOARDING_TEMPLATE',
        module: 'onboarding',
        details: `Created onboarding task template "${name}" (${category || 'general'})`,
      },
    });

    return NextResponse.json(
      { template },
      { status: 201, headers: corsHeaders() }
    );
  } catch (error) {
    console.error('Create onboarding template error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}
