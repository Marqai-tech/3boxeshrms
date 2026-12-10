/**
 * Employee Workflow Configuration API — approver chain for:
 *   - update_profile           (employee profile-change requests)
 *   - probation_confirmation   (probation → confirmed workflow)
 *
 *   GET  /api/employees/workflow-config?type=update_profile|probation_confirmation
 *   POST /api/employees/workflow-config        — upsert the active config for a type
 *
 * POST body:
 *   { workflowType, name?, description?, tiers: [{ approverType, approverUserId?, approverName? }], fieldSensitivity? }
 */
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { getAuthInfo } from '@/lib/companyScope';
import { sanitizeMultiLineText } from '@/lib/sanitize';
import { APPROVER_TYPE_LABELS, WorkflowTier } from '@/lib/approverResolve';

const VALID_TYPES = ['update_profile', 'probation_confirmation', 'termination', 'resignation', 'transfer'];
const VALID_APPROVER_TYPES = ['reporting_manager', 'hr_admin', 'tenant_admin', 'ceo', 'specific_user', 'specific_employee', 'finance'];

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

export async function OPTIONS() {
  return NextResponse.json({}, { headers: corsHeaders() });
}

export async function GET(req: NextRequest) {
  const db = await getDb(req);
  try {
    const auth = await getAuthInfo(req);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });

    const isAdmin = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin'].includes(auth.role);
    if (!isAdmin) return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers: corsHeaders() });

    const url = new URL(req.url);
    const type = url.searchParams.get('type');

    const where: Record<string, unknown> = { tenantId: auth.tenantId };
    if (type && VALID_TYPES.includes(type)) where.workflowType = type;

    const configs = await (db as any).employeeWorkflowConfig?.findMany({
      where,
      orderBy: [{ workflowType: 'asc' }, { updatedAt: 'desc' }],
      take: 50,
    }) || [];

    const parsed = configs.map((c: Record<string, unknown>) => {
      let cfg: { tiers?: unknown[]; fieldSensitivity?: Record<string, string> } = {};
      try { cfg = JSON.parse(String(c.config || '{}')); } catch { /* ignore */ }
      return { ...c, config: undefined, parsedConfig: cfg };
    });

    return NextResponse.json({ configs: parsed }, { headers: corsHeaders() });
  } catch (error) {
    console.error('Employee workflow config GET error:', error);
    return NextResponse.json({ configs: [] }, { headers: corsHeaders() });
  }
}

export async function POST(req: NextRequest) {
  const db = await getDb(req);
  try {
    const auth = await getAuthInfo(req);
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });

    const isAdmin = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin'].includes(auth.role);
    if (!isAdmin) return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers: corsHeaders() });
    if (!auth.tenantId) return NextResponse.json({ error: 'Tenant context missing' }, { status: 400, headers: corsHeaders() });

    const body = await req.json();
    const { workflowType, name, description, tiers, fieldSensitivity } = body;

    if (!VALID_TYPES.includes(workflowType)) {
      return NextResponse.json({ error: `workflowType must be one of: ${VALID_TYPES.join(', ')}` }, { status: 400, headers: corsHeaders() });
    }
    if (!Array.isArray(tiers) || tiers.length === 0) {
      return NextResponse.json({ error: 'At least one approval tier is required' }, { status: 400, headers: corsHeaders() });
    }
    if (tiers.length > 6) {
      return NextResponse.json({ error: 'A maximum of 6 approval tiers is supported' }, { status: 400, headers: corsHeaders() });
    }

    // Validate + normalize tiers
    const cleanTiers: WorkflowTier[] = [];
    for (const [idx, t] of tiers.entries()) {
      const approverType = String(t?.approverType || '');
      if (!VALID_APPROVER_TYPES.includes(approverType)) {
        return NextResponse.json({ error: `Invalid approverType: ${approverType}. Valid: ${VALID_APPROVER_TYPES.join(', ')}` }, { status: 400, headers: corsHeaders() });
      }
      if (approverType === 'specific_user' && !t?.approverUserId) {
        return NextResponse.json({ error: `Tier ${idx + 1}: "Specific User" requires a selected approver` }, { status: 400, headers: corsHeaders() });
      }
      if (approverType === 'specific_employee' && !t?.employeeId) {
        return NextResponse.json({ error: `Tier ${idx + 1}: "Specific Employee" requires a selected employee` }, { status: 400, headers: corsHeaders() });
      }

      // ─── Alternate approver justification validation ───
      // When a specific_employee is assigned and their designationId doesn't match
      // the tier's default designationId, alternateApproverReason is mandatory.
      let empDesignationId: string | null = null;
      let empDesignationName: string | null = null;
      let empName: string | null = null;
      if (approverType === 'specific_employee' && t?.employeeId) {
        try {
          const emp = await db.employee.findUnique({
            where: { id: String(t.employeeId) },
            select: { id: true, firstName: true, lastName: true, designationId: true, designation: { select: { title: true } } },
          });
          if (emp) {
            empDesignationId = emp.designationId;
            empDesignationName = emp.designation?.title || null;
            empName = `${emp.firstName || ''} ${emp.lastName || ''}`.trim();
          }
        } catch { /* employee lookup failed — proceed without designation check */ }
      }

      const tierDesignationId = t?.designationId ? String(t.designationId) : null;
      const isAlternateApprover = approverType === 'specific_employee' &&
        tierDesignationId && empDesignationId &&
        tierDesignationId !== empDesignationId;

      if (isAlternateApprover && !t?.alternateApproverReason?.trim()) {
        return NextResponse.json({
          error: `Tier ${idx + 1}: The selected employee "${empName}" has designation "${empDesignationName}" which does not match the default designation for this tier. A "Reason for Selecting Alternate Approver" is mandatory.`,
        }, { status: 400, headers: corsHeaders() });
      }

      cleanTiers.push({
        approverType,
        approverUserId: approverType === 'specific_user' ? String(t.approverUserId) : null,
        approverName: t?.approverName ? sanitizeMultiLineText(String(t.approverName), 100) : (APPROVER_TYPE_LABELS as Record<string, string>)[approverType] || approverType,
        // Alternate approver fields
        designationId: tierDesignationId,
        designationName: t?.designationName ? sanitizeMultiLineText(String(t.designationName), 100) : null,
        employeeId: approverType === 'specific_employee' ? String(t.employeeId) : null,
        employeeName: empName,
        alternateApproverReason: isAlternateApprover ? sanitizeMultiLineText(String(t.alternateApproverReason), 2000) : (t?.alternateApproverReason ? sanitizeMultiLineText(String(t.alternateApproverReason), 2000) : null),
        alternateApproverAssignedBy: isAlternateApprover ? auth.userId : (t?.alternateApproverAssignedBy || null),
        alternateApproverAssignedAt: isAlternateApprover ? new Date().toISOString() : (t?.alternateApproverAssignedAt || null),
      });
    }

    // ─── Audit log: record alternate approver assignments ───
    for (const tier of cleanTiers) {
      if (tier.alternateApproverReason && tier.employeeId) {
        try {
          await db.auditLog.create({
            data: {
              userId: auth.userId,
              action: 'ALTERNATE_APPROVER_ASSIGNED',
              module: 'employees',
              details: `Workflow: ${workflowType}, Tier approver type: ${tier.approverType}, Employee: ${tier.employeeName} (${tier.employeeId}), Designation: ${tier.designationName}, Default Designation ID: ${tier.designationId}, Reason: ${tier.alternateApproverReason}`,
            },
          });
        } catch { /* audit log failure should not block the save */ }
      }
    }

    const configJson = JSON.stringify({
      tiers: cleanTiers,
      ...(workflowType === 'update_profile' && fieldSensitivity && typeof fieldSensitivity === 'object' ? { fieldSensitivity } : {}),
    });

    // Upsert: one active config per type per tenant
    const existing = await (db as any).employeeWorkflowConfig?.findFirst({
      where: { tenantId: auth.tenantId, workflowType, isActive: true },
      orderBy: { updatedAt: 'desc' },
    });

    let saved;
    if (existing) {
      saved = await (db as any).employeeWorkflowConfig?.update({
        where: { id: existing.id },
        data: {
          config: configJson,
          name: name ? sanitizeMultiLineText(String(name), 150) : existing.name,
          description: description !== undefined ? sanitizeMultiLineText(String(description || ''), 500) : existing.description,
        },
      });
    } else {
      saved = await (db as any).employeeWorkflowConfig?.create({
        data: {
          tenantId: auth.tenantId,
          workflowType,
          isActive: true,
          name: name ? sanitizeMultiLineText(String(name), 150) : (workflowType === 'update_profile' ? 'Profile Update Approval Workflow' : 'Probation Confirmation Approval Workflow'),
          description: description ? sanitizeMultiLineText(String(description), 500) : null,
          config: configJson,
        },
      });
    }

    return NextResponse.json({ config: { ...saved, config: undefined, parsedConfig: { tiers: cleanTiers } }, message: 'Approval workflow saved' }, { headers: corsHeaders() });
  } catch (error) {
    console.error('Employee workflow config POST error:', error);
    return NextResponse.json({ error: 'Failed to save workflow config' }, { status: 500, headers: corsHeaders() });
  }
}
