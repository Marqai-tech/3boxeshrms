/**
 * /api/onboarding/template-packages/[id] — update / delete a template package.
 * PATCH — update fields incl. status (active|inactive); replace tasks when
 *         `tasks` array is provided. HR/Admin only.
 * DELETE — remove package (cascades tasks). HR/Admin only.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';
import { ensureOnboardingSchema } from '@/lib/onboarding-schema-guard';

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

export async function OPTIONS() {
  return NextResponse.json({}, { headers: corsHeaders() });
}

const HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin', 'hrhead'];

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const db = await getDb(request);
  try {
    const { id } = await params;
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });
    if (!HR_ROLES.includes(String((decoded as any).role || ''))) {
      return NextResponse.json({ error: 'Only HR/Admin roles can manage onboarding templates' }, { status: 403, headers: corsHeaders() });
    }

    await ensureOnboardingSchema(db);
    const body = await request.json();
    const data: Record<string, unknown> = {};
    for (const k of ['name', 'description', 'department', 'designation', 'employmentType', 'workMode', 'status']) {
      if (body[k] !== undefined) data[k] = body[k] === '' ? null : body[k];
    }
    if (body.targetDays !== undefined) data.targetDays = Number(body.targetDays) || 14;
    if (body.requiredPolicies !== undefined) data.requiredPolicies = Array.isArray(body.requiredPolicies) ? body.requiredPolicies : null;
    if (body.requiredTrainings !== undefined) data.requiredTrainings = Array.isArray(body.requiredTrainings) ? body.requiredTrainings : null;
    if (body.followUpSchedule !== undefined) data.followUpSchedule = Array.isArray(body.followUpSchedule) ? body.followUpSchedule : null;

    if (Array.isArray(body.tasks)) {
      await db.onboardingTemplatePackageTask.deleteMany({ where: { packageId: id } });
      const rows = body.tasks.map((t: any, i: number) => ({
        packageId: id,
        task: String(t.task || ''),
        description: t.description || null,
        category: t.category || 'general',
        ownerRole: t.ownerRole || null,
        dueOffsetDays: Number(t.dueOffsetDays) || 0,
        priority: t.priority || 'medium',
        mandatory: t.mandatory !== false,
        kra: t.kra || null,
        sortOrder: i,
      })).filter((t: any) => t.task);
      if (rows.length) await db.onboardingTemplatePackageTask.createMany({ data: rows });
    }

    const pkg = await db.onboardingTemplatePackage.update({
      where: { id },
      data,
      include: { tasks: { orderBy: { sortOrder: 'asc' } } },
    });
    return NextResponse.json({ package: pkg }, { headers: corsHeaders() });
  } catch (error) {
    console.error('[template-packages/id] PATCH failed:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const db = await getDb(request);
  try {
    const { id } = await params;
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });
    if (!HR_ROLES.includes(String((decoded as any).role || ''))) {
      return NextResponse.json({ error: 'Only HR/Admin roles can manage onboarding templates' }, { status: 403, headers: corsHeaders() });
    }

    await ensureOnboardingSchema(db);
    await db.onboardingTemplatePackage.delete({ where: { id } });
    return NextResponse.json({ ok: true }, { headers: corsHeaders() });
  } catch (error) {
    console.error('[template-packages/id] DELETE failed:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}
