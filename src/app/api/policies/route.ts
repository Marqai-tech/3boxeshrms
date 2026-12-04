import { NextRequest, NextResponse } from 'next/server';
import { getDb, getPlatformDb } from '@/lib/tenant-db';
import { getCompanyFilter, getAuthInfo, resolveCompanyScope } from '@/lib/companyScope';
import { sanitizeMultiLineText } from '@/lib/sanitize';

// ─── Runtime columns for Policy scope + leave type selection ───
// These columns are NOT in schema.prisma — added at runtime via ALTER TABLE.
// Stores the "Applies to" filters (branch/department/designation/grade IDs)
// and the selected leave type IDs (one policy → multiple leave types).
const POLICY_SCOPE_COLS = [
  `ALTER TABLE "Policy" ADD COLUMN IF NOT EXISTS "code" TEXT`,
  `ALTER TABLE "Policy" ADD COLUMN IF NOT EXISTS "empStatus" TEXT`,
  `ALTER TABLE "Policy" ADD COLUMN IF NOT EXISTS "branchIds" TEXT`,
  `ALTER TABLE "Policy" ADD COLUMN IF NOT EXISTS "departmentIds" TEXT`,
  `ALTER TABLE "Policy" ADD COLUMN IF NOT EXISTS "designationIds" TEXT`,
  `ALTER TABLE "Policy" ADD COLUMN IF NOT EXISTS "gradeIds" TEXT`,
  `ALTER TABLE "Policy" ADD COLUMN IF NOT EXISTS "leaveTypeIds" TEXT`,
  `ALTER TABLE "Policy" ADD COLUMN IF NOT EXISTS "creditMode" TEXT`,
  `ALTER TABLE "Policy" ADD COLUMN IF NOT EXISTS "creditDay" TEXT`,
  `ALTER TABLE "Policy" ADD COLUMN IF NOT EXISTS "roundOff" TEXT`,
  `ALTER TABLE "Policy" ADD COLUMN IF NOT EXISTS "yearStart" TEXT`,
  `ALTER TABLE "Policy" ADD COLUMN IF NOT EXISTS "approvalFlow" TEXT`,
];
async function ensurePolicyScopeColumns(db: any) {
  // Add the runtime scope columns (leaveTypeIds, empStatus, branchIds, etc.)
  // to the Policy table if they don't exist. These are NOT in schema.prisma.
  // IMPORTANT: previously each ALTER was wrapped in `try {} catch {}` with
  // NO logging — so if the ALTER failed (permissions, RLS, wrong DB), the
  // column stayed missing and downstream code (leave apply page, policy
  // form) silently got undefined for leaveTypeIds → employees saw an empty
  // leave type dropdown even with a valid policy attached. We now log
  // failures so they show up in Vercel logs.
  for (const sql of POLICY_SCOPE_COLS) {
    try {
      await db.$executeRawUnsafe(sql);
    } catch (err) {
      console.warn('[policies] ensurePolicyScopeColumns ALTER failed:', err instanceof Error ? err.message : String(err), '| SQL:', sql);
    }
  }
}

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

/** Validate + normalize the attached policy document fields from a request body */
function extractPolicyFileFields(body: Record<string, unknown>) {
  const fileUrl = typeof body.fileUrl === 'string' ? body.fileUrl.trim() : '';
  const fileName = typeof body.fileName === 'string' ? body.fileName.trim().slice(0, 255) : '';
  const fileMimeType = typeof body.fileMimeType === 'string' ? body.fileMimeType.trim().slice(0, 100) : '';
  const rawSize = Number(body.fileSize);
  const fileSize = Number.isFinite(rawSize) && rawSize > 0 ? Math.round(rawSize) : null;

  if (fileUrl && !/^(https?:\/\/|data:)/i.test(fileUrl)) {
    return { error: 'fileUrl must be a valid http(s) or data URL' } as const;
  }
  // Guard: reject absurd data URLs (serverless request bodies are capped anyway)
  if (fileUrl.startsWith('data:') && fileUrl.length > 5 * 1024 * 1024) {
    return { error: 'Attached document is too large. Maximum file size is 3MB.' } as const;
  }
  return {
    fileUrl: fileUrl || null,
    fileName: fileName || null,
    fileSize,
    fileMimeType: fileMimeType || null,
  };
}

export async function OPTIONS() {
  return NextResponse.json({}, { headers: corsHeaders() });
}

export async function GET(req: NextRequest) {
  const db = await getDb(req); try { await ensurePolicyScopeColumns(db); } catch {}
  try {
    const companyFilter = await getCompanyFilter(req);
    if (companyFilter === null) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });
    }

    const url = new URL(req.url);
    const category = url.searchParams.get('category');
    const status = url.searchParams.get('status');
    const usable = url.searchParams.get('usable');
    const page = parseInt(url.searchParams.get('page') || '1');
    const limit = parseInt(url.searchParams.get('limit') || '100');

    const where: Record<string, unknown> = { ...companyFilter };
    if (category) where.category = category;
    if (status) where.status = status;

    // ─── BUG FIX: "usable" filter for assignment dropdowns ────
    // usable=1 returns only policies that may currently be assigned:
    //   - status must be active (inactive/draft excluded)
    //   - effectiveDate must have been reached (future-dated policies are
    //     excluded until their effective date)
    //   - not expired (expiryDate in the past excluded)
    if (usable === '1' || usable === 'true') {
      const now = new Date();
      where.status = 'active';
      where.OR = [{ effectiveDate: null }, { effectiveDate: { lte: now } }];
      where.AND = [{ OR: [{ expiryDate: null }, { expiryDate: { gte: now } }] }];
    }

    const includeFile = url.searchParams.get('includeFile') === '1';

    const policies = includeFile
      ? await db.policy.findMany({
          where,
          orderBy: { title: 'asc' },
          skip: (page - 1) * limit,
          take: limit,
        })
      : await db.policy.findMany({
          where,
          orderBy: { title: 'asc' },
          skip: (page - 1) * limit,
          take: limit,
          select: {
            id: true,
            title: true,
            category: true,
            description: true,
            version: true,
            status: true,
            effectiveDate: true,
            expiryDate: true,
            companyId: true,
            fileName: true,
            fileSize: true,
            fileMimeType: true,
            createdAt: true,
            updatedAt: true,
          },
        });

    const total = await db.policy.count({ where });

    // ─── Augment with scope fields (runtime columns not in Prisma schema) ───
    // Prisma's findMany doesn't return branchIds/departmentIds/designationIds/
    // leaveTypeIds/empStatus etc. because they're added at runtime via ALTER TABLE.
    // Fetch them via raw SQL and merge into the policy objects.
    let augmentedPolicies = policies;
    try {
      if (policies.length > 0) {
        const policyIds = policies.map((p: any) => `'${p.id.replace(/'/g, "''")}'`).join(',');
        const scopeRows: any[] = await db.$queryRawUnsafe(
          `SELECT id, "code", "empStatus", "branchIds", "departmentIds", "designationIds", "gradeIds", "leaveTypeIds", "creditMode", "creditDay", "roundOff", "yearStart", "approvalFlow" FROM "Policy" WHERE id IN (${policyIds})`
        );
        const scopeMap = new Map<string, any>();
        for (const row of scopeRows) scopeMap.set(row.id, row);
        augmentedPolicies = policies.map((p: any) => {
          const scope = scopeMap.get(p.id) || {};
          return {
            ...p,
            code: scope.code || null,
            empStatus: scope.empStatus || null,
            branchIds: scope.branchIds || null,
            departmentIds: scope.departmentIds || null,
            designationIds: scope.designationIds || null,
            gradeIds: scope.gradeIds || null,
            leaveTypeIds: scope.leaveTypeIds || null,
            creditMode: scope.creditMode || null,
            creditDay: scope.creditDay || null,
            roundOff: scope.roundOff || null,
            yearStart: scope.yearStart || null,
            approvalFlow: scope.approvalFlow || null,
          };
        });
      }
    } catch (scopeErr) {
      console.warn('[policies GET] scope field augmentation failed (non-fatal):', scopeErr);
    }

    return NextResponse.json({
      data: augmentedPolicies,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    }, { headers: corsHeaders() });
  } catch (error) {
    console.error('Policies GET error:', error);
    return NextResponse.json({
      data: [],
      pagination: { page: 1, limit: 100, total: 0, totalPages: 0 },
    }, { headers: corsHeaders() });
  }
}

export async function POST(req: NextRequest) {
  const db = await getDb(req); try { await ensurePolicyScopeColumns(db); } catch {}
  try {
    const auth = await getAuthInfo(req);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });
    }

    const body = await req.json();
    const { title, category, description, content, version, status, effectiveDate, expiryDate, companyId } = body;

    // BUG_202 + BUG_203 FIX: Description is optional (labeled "Description (Optional)"
    // on the form). Only Policy name (title) and category are required.
    // Category is hardcoded to 'leave' by the frontend, so only title needs validation.
    // Error message now uses the user-facing field name "Policy name" instead of
    // the internal field name "Title".
    if (!title) {
      return NextResponse.json({ error: 'Policy name is required' }, { status: 400, headers: corsHeaders() });
    }
    if (!category) {
      return NextResponse.json({ error: 'Category is required' }, { status: 400, headers: corsHeaders() });
    }

    const fileFields = extractPolicyFileFields(body);
    if ('error' in fileFields) {
      return NextResponse.json({ error: fileFields.error }, { status: 400, headers: corsHeaders() });
    }

    // Resolve companyId: from body, from user's scope, or from ownCompanyId
    let resolvedCompanyId = companyId;
    if (!resolvedCompanyId) {
      const companyFilter = await getCompanyFilter(req);
      if (companyFilter && 'companyId' in companyFilter) {
        resolvedCompanyId = companyFilter.companyId as string;
      }
    }
    // Fallback: use the caller's own company (for admins without a selection)
    if (!resolvedCompanyId) {
      const scope = await resolveCompanyScope(req);
      if (scope?.ownCompanyId) {
        resolvedCompanyId = scope.ownCompanyId;
      }
    }
    // BUG FIX: Final fallback — use the first active company in the tenant.
    // This prevents the "Company ID is required" error for admin/hr_admin
    // roles who don't have a company selected in the switcher.
    if (!resolvedCompanyId) {
      try {
        const fc = await db.company.findFirst({ where: { status: 'active' }, select: { id: true }, orderBy: { createdAt: 'asc' } });
        if (fc) resolvedCompanyId = fc.id;
      } catch {}
    }

    if (!resolvedCompanyId) {
      return NextResponse.json({ error: 'Company ID is required. Please select a company from the switcher.' }, { status: 400, headers: corsHeaders() });
    }

    // ─── BUG FIX: duplicate title + version validation ────
    // The system previously accepted duplicate policies with the same
    // title AND version without any warning. The client-side check only
    // covered the first 100 loaded records — the server is now the source
    // of truth.
    const normalizedVersion = String(version || '1.0').trim();
    const trimmedTitle = String(title).trim();
    const duplicatePolicy = await db.policy.findFirst({
      where: {
        companyId: resolvedCompanyId,
        title: { equals: trimmedTitle, mode: 'insensitive' },
        version: { equals: normalizedVersion, mode: 'insensitive' },
      },
      select: { id: true, title: true, version: true, status: true },
    });
    if (duplicatePolicy) {
      return NextResponse.json({
        error: `A policy titled "${duplicatePolicy.title}" with version ${duplicatePolicy.version} already exists. Please use a different version number (e.g. bump the version) or edit the existing policy.`,
      }, { status: 409, headers: corsHeaders() });
    }

    // ─── FUZZY LOOK-ALIKE CHECK (VAL-P01 / BUG-LM-009) ───
    // Block look-alike titles: case-insensitive, trimmed, ignoring extra
    // spaces and trailing digits/punctuation. This prevents 5 probation
    // policies like "probation", "Probation Policy1", "probation leavess".
    const normalize = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    const newNorm = normalize(trimmedTitle);
    const allCompanyPolicies = await db.policy.findMany({
      where: { companyId: resolvedCompanyId, category },
      select: { id: true, title: true, status: true },
    });
    const lookAlike = allCompanyPolicies.find(p => {
      const existingNorm = normalize(p.title);
      // Exact match after normalization
      if (existingNorm === newNorm) return true;
      // One is a prefix of the other (e.g. "probation" vs "probation policy")
      if (existingNorm.startsWith(newNorm) || newNorm.startsWith(existingNorm)) return true;
      // Levenshtein distance ≤ 2 for short strings (catches typos like "leavee" vs "leave")
      if (Math.abs(existingNorm.length - newNorm.length) <= 2 && existingNorm.length >= 5) {
        let dist = 0;
        const longer = existingNorm.length >= newNorm.length ? existingNorm : newNorm;
        const shorter = existingNorm.length >= newNorm.length ? newNorm : existingNorm;
        for (let i = 0, j = 0; i < longer.length && dist <= 2; i++) {
          if (j < shorter.length && longer[i] === shorter[j]) { j++; }
          else { dist++; }
        }
        if (dist <= 2) return true;
      }
      return false;
    });
    if (lookAlike) {
      return NextResponse.json({
        error: `A similar policy "${lookAlike.title}" already exists (status: ${lookAlike.status}). Please edit that policy instead of creating a new one, or use a significantly different title.`,
      }, { status: 409, headers: corsHeaders() });
    }

    const policy = await db.policy.create({
      data: {
        title: sanitizeMultiLineText(title, 200),
        category,
        description: sanitizeMultiLineText(description, 2000),
        content: content ? String(content) : null,
        version: normalizedVersion,
        status: status || 'active',
        effectiveDate: effectiveDate ? new Date(effectiveDate) : null,
        expiryDate: expiryDate ? new Date(expiryDate) : null,
        companyId: resolvedCompanyId,
        fileUrl: fileFields.fileUrl,
        fileName: fileFields.fileName,
        fileSize: fileFields.fileSize,
        fileMimeType: fileFields.fileMimeType,
      },
    });

    // ─── Store scope fields + leave type IDs via raw SQL (runtime columns) ───
    // These columns are added at runtime via ALTER TABLE in ensurePolicyScopeColumns().
    try {
      const scopeFields = ['code', 'empStatus', 'branchIds', 'departmentIds', 'designationIds', 'gradeIds', 'leaveTypeIds', 'creditMode', 'creditDay', 'roundOff', 'yearStart', 'approvalFlow'];
      const sets: string[] = [];
      const vals: any[] = [];
      for (const field of scopeFields) {
        if (body[field] !== undefined) {
          vals.push(Array.isArray(body[field]) ? JSON.stringify(body[field]) : String(body[field]));
          sets.push(`"${field}" = $${vals.length}`);
        }
      }
      if (sets.length > 0) {
        vals.push(policy.id);
        await db.$executeRawUnsafe(
          `UPDATE "Policy" SET ${sets.join(', ')} WHERE "id" = $${vals.length}`,
          ...vals
        );
      }
    } catch (e) {
      console.warn('[policies POST] scope field update failed (non-fatal):', e);
    }

    return NextResponse.json({ policy }, { status: 201, headers: corsHeaders() });
  } catch (error) {
    console.error('Policies POST error:', error);
    return NextResponse.json({ error: 'Failed to create policy' }, { status: 500, headers: corsHeaders() });
  }
}

export async function PUT(req: NextRequest) {
  const db = await getDb(req); try { await ensurePolicyScopeColumns(db); } catch {}
  try {
    const auth = await getAuthInfo(req);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });
    }

    const body = await req.json();
    const { id, ...rest } = body;

    if (!id) {
      return NextResponse.json({ error: 'Policy ID is required' }, { status: 400, headers: corsHeaders() });
    }

    // Whitelist updatable fields (prevents mass-assignment of company/auth fields)
    const updateData: Record<string, unknown> = {};
    for (const key of ['title', 'category', 'description', 'content', 'version', 'status', 'effectiveDate', 'expiryDate']) {
      if (rest[key] !== undefined) updateData[key] = rest[key];
    }
    // Attached policy document (only touched when the client sends file fields)
    if (rest.fileUrl !== undefined || rest.fileName !== undefined || rest.fileSize !== undefined || rest.fileMimeType !== undefined) {
      const fileFields = extractPolicyFileFields(rest);
      if ('error' in fileFields) {
        return NextResponse.json({ error: fileFields.error }, { status: 400, headers: corsHeaders() });
      }
      updateData.fileUrl = fileFields.fileUrl;
      updateData.fileName = fileFields.fileName;
      updateData.fileSize = fileFields.fileSize;
      updateData.fileMimeType = fileFields.fileMimeType;
    }

    if (updateData.effectiveDate) {
      updateData.effectiveDate = new Date(updateData.effectiveDate as string);
    }
    if (updateData.expiryDate) {
      updateData.expiryDate = new Date(updateData.expiryDate as string);
    }

    const existing = await db.policy.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: 'Policy not found' }, { status: 404, headers: corsHeaders() });
    }

    // ─── Store scope fields + leave type IDs via raw SQL (runtime columns) ───
    try {
      const scopeFields = ['code', 'empStatus', 'branchIds', 'departmentIds', 'designationIds', 'gradeIds', 'leaveTypeIds', 'creditMode', 'creditDay', 'roundOff', 'yearStart', 'approvalFlow'];
      const sets: string[] = [];
      const vals: any[] = [];
      for (const field of scopeFields) {
        if (rest[field] !== undefined) {
          vals.push(Array.isArray(rest[field]) ? JSON.stringify(rest[field]) : String(rest[field]));
          sets.push(`"${field}" = $${vals.length}`);
        }
      }
      if (sets.length > 0) {
        vals.push(id);
        await db.$executeRawUnsafe(
          `UPDATE "Policy" SET ${sets.join(', ')} WHERE "id" = $${vals.length}`,
          ...vals
        );
      }
    } catch (e) {
      console.warn('[policies PUT] scope field update failed (non-fatal):', e);
    }

    // Non-admin users can only update policies in their own company
    const companyFilter = await getCompanyFilter(req);
    if (companyFilter && 'companyId' in companyFilter && existing.companyId !== companyFilter.companyId) {
      return NextResponse.json({ error: 'Forbidden: cannot modify policy outside your company' }, { status: 403, headers: corsHeaders() });
    }

    // ─── BUG FIX: duplicate title + version validation on update ────
    // Prevent renaming/re-versioning a policy into an existing duplicate.
    const newTitle = updateData.title !== undefined ? String(updateData.title).trim() : existing.title;
    const newVersion = updateData.version !== undefined ? String(updateData.version).trim() : existing.version;
    if (
      (updateData.title !== undefined && String(updateData.title).trim().toLowerCase() !== existing.title.toLowerCase()) ||
      (updateData.version !== undefined && newVersion.toLowerCase() !== existing.version.toLowerCase())
    ) {
      const duplicatePolicy = await db.policy.findFirst({
        where: {
          companyId: existing.companyId,
          title: { equals: newTitle, mode: 'insensitive' },
          version: { equals: newVersion, mode: 'insensitive' },
          id: { not: id },
        },
        select: { id: true, title: true, version: true },
      });
      if (duplicatePolicy) {
        return NextResponse.json({
          error: `A policy titled "${duplicatePolicy.title}" with version ${duplicatePolicy.version} already exists. Please use a different version number or title.`,
        }, { status: 409, headers: corsHeaders() });
      }
    }

    // ─── Version history: archive the PREVIOUS snapshot before overwriting ───
    // Only archive when something material actually changed (title, description,
    // content, version label, or the attached document). This keeps the previous
    // PDF/DOCX downloadable even after the policy is updated.
    const materialKeys = ['title', 'description', 'content', 'version', 'fileUrl', 'fileName', 'fileSize', 'fileMimeType'] as const;
    const changed = materialKeys.some((k) =>
      updateData[k] !== undefined && String(updateData[k] ?? '') !== String((existing as Record<string, unknown>)[k] ?? '')
    );
    if (changed) {
      const prevCount = await (db as any).policyDocumentVersion?.count({ where: { policyId: id } }) ?? 0;
      await (db as any).policyDocumentVersion?.create({
        data: {
          policyId: id,
          versionNumber: prevCount + 1,
          version: existing.version || '1.0',
          title: existing.title,
          description: existing.description,
          fileName: existing.fileName,
          fileUrl: existing.fileUrl,
          fileSize: existing.fileSize,
          fileMimeType: existing.fileMimeType,
          changeNote: typeof rest.changeNote === 'string' ? sanitizeMultiLineText(rest.changeNote, 300) : null,
          archivedById: auth.userId,
        },
      }).catch(() => null);
    }

    const policy = await db.policy.update({
      where: { id },
      data: updateData,
    });

    return NextResponse.json({ policy }, { headers: corsHeaders() });
  } catch (error) {
    console.error('Policies PUT error:', error);
    return NextResponse.json({ error: 'Failed to update policy' }, { status: 500, headers: corsHeaders() });
  }
}

export async function DELETE(req: NextRequest) {
  const db = await getDb(req); try { await ensurePolicyScopeColumns(db); } catch {}
  try {
    const auth = await getAuthInfo(req);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });
    }

    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ error: 'Policy ID is required' }, { status: 400, headers: corsHeaders() });
    }

    const existing = await db.policy.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: 'Policy not found' }, { status: 404, headers: corsHeaders() });
    }

    // Non-admin users can only delete policies in their own company
    const companyFilter = await getCompanyFilter(req);
    if (companyFilter && 'companyId' in companyFilter && existing.companyId !== companyFilter.companyId) {
      return NextResponse.json({ error: 'Forbidden: cannot delete policy outside your company' }, { status: 403, headers: corsHeaders() });
    }

    // ─── BUG FIX: prevent deletion of policies that are currently in use ────
    // References to check: employee acknowledgments, per-employee policy
    // assignments (leave/attendance/travel policy selects), leave &
    // attendance policy rules, and approval workflow configs that link this
    // policy document. The client is told to deactivate instead.
    const safeCount = async (fn: () => Promise<number>): Promise<number> => {
      try { return await fn(); } catch { return 0; }
    };
    const [ackCount, leaveAssignCount, attendanceAssignCount, travelAssignCount, leaveRuleCount, attendanceRuleCount, leaveWfCount] = await Promise.all([
      safeCount(() => db.policyAcknowledgment.count({ where: { policyId: id } })),
      safeCount(() => db.employee.count({ where: { leavePolicyId: id } })),
      safeCount(() => db.employee.count({ where: { attendancePolicyId: id } })),
      safeCount(() => db.employee.count({ where: { travelPolicyId: id } })),
      safeCount(() => db.leavePolicyRule.count({ where: { policyId: id } })),
      safeCount(() => db.attendancePolicyRule?.count?.({ where: { policyId: id } }) ?? 0),
      safeCount(() => db.leaveWorkflowConfig?.count?.({ where: { policyDocumentId: id } }) ?? 0),
    ]);

    const usages: string[] = [];
    if (ackCount > 0) usages.push(`${ackCount} employee acknowledgment(s)`);
    if (leaveAssignCount > 0) usages.push(`assigned as Leave Policy to ${leaveAssignCount} employee(s)`);
    if (attendanceAssignCount > 0) usages.push(`assigned as Attendance Policy to ${attendanceAssignCount} employee(s)`);
    if (travelAssignCount > 0) usages.push(`assigned as Travel Policy to ${travelAssignCount} employee(s)`);
    if (leaveRuleCount > 0) usages.push(`${leaveRuleCount} leave policy rule(s)`);
    if (attendanceRuleCount > 0) usages.push(`${attendanceRuleCount} attendance policy rule(s)`);
    if (leaveWfCount > 0) usages.push(`${leaveWfCount} approval workflow config(s)`);

    if (usages.length > 0) {
      return NextResponse.json({
        error: `Cannot delete policy "${existing.title}": it is currently in use (${usages.join('; ')}). Please deactivate the policy instead of deleting it, or remove its assignments first.`,
        usages,
      }, { status: 409, headers: corsHeaders() });
    }

    await db.policy.delete({ where: { id } });
    return NextResponse.json({ message: 'Policy deleted' }, { headers: corsHeaders() });
  } catch (error) {
    console.error('Policies DELETE error:', error);
    return NextResponse.json({ error: 'Failed to delete policy' }, { status: 500, headers: corsHeaders() });
  }
}
