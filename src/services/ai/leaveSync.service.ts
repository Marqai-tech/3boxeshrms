/**
 * Leave Sync Service — synchronizes leave configuration into the
 * vector store for semantic search.
 *
 * This service:
 * 1. Fetches all active leave types, policies, and rules from the DB
 * 2. Transforms them into structured text documents
 * 3. Generates embeddings via Cloudflare Workers AI
 * 4. Stores them in the vector store (vectorize.service.ts)
 *
 * The sync should be run:
 * - Manually by an admin via POST /api/ai/sync
 * - Automatically when leave configuration changes (future: webhook)
 *
 * Only ACTIVE policies and rules are synced — inactive/expired ones
 * are excluded so the AI never recommends them as currently applicable.
 */

import type { PrismaClient } from '@/generated/prisma/client';
import { upsertVector, deleteCompanyVectors, getVectorStoreStats } from './vectorize.service';

function parseJsonArr(v: any): string[] {
  try { const a = typeof v === 'string' ? JSON.parse(v) : v; return Array.isArray(a) ? a : []; } catch { return []; }
}

export interface SyncResult {
  success: boolean;
  synced: { leaveTypes: number; policies: number; rules: number; mappings: number };
  errors: string[];
  stats: { totalVectors: number; companyIds: string[] };
}

/**
 * Run a full sync for a given company (or all companies if companyId is empty).
 * Deletes existing vectors for the company first, then re-inserts fresh ones.
 */
export async function syncLeaveKnowledge(
  db: PrismaClient,
  companyId?: string,
): Promise<SyncResult> {
  const errors: string[] = [];
  let leaveTypeCount = 0, policyCount = 0, ruleCount = 0, mappingCount = 0;

  try {
    // 1. Fetch all active leave types
    const leaveTypes: any[] = await db.leaveType.findMany({
      where: { status: 'active', ...(companyId ? { companyId } : {}) },
      select: { id: true, name: true, code: true, defaultDays: true, isPaid: true, description: true, companyId: true },
    }).catch(() => []);

    // 2. Fetch all active leave-category policies
    let policies: any[] = [];
    try {
      policies = await db.$queryRawUnsafe(
        `SELECT id, title, description, status, "leaveTypeIds", "empStatus", "branchIds", "departmentIds"
         FROM "Policy"
         WHERE category = 'leave' AND status = 'active'
           AND "leaveTypeIds" IS NOT NULL AND "leaveTypeIds" != ''`
      );
    } catch { policies = []; }

    // 3. Fetch all active policy rules
    let rules: any[] = [];
    try {
      rules = await db.$queryRawUnsafe(
        `SELECT id, name, description, "leaveTypeId", "policyId", "ruleCode", "probationRestriction",
                "minDaysPerRequest", "maxDaysPerRequest", "carryForwardToNextYear", "maxCarryForwardDays",
                "creditFrequency", "creditDays", "monthlyLimit", "monthlyMaxDays", "requireAttachment", "requireReason"
         FROM "LeavePolicyRule" WHERE status = 'active'`
      );
    } catch { rules = []; }

    // 4. Fetch all active type-policy mappings
    let mappings: any[] = [];
    try {
      mappings = await db.$queryRawUnsafe(
        `SELECT m.id, m."leaveTypeId", m."policyRuleId", m."companyId", m."employmentType",
                m."branchId", m."departmentId", m."employeeIds"
         FROM "LeaveTypePolicyMapping" m WHERE m.status = 'active'`
      );
    } catch { mappings = []; }

    // Determine which companyIds to sync
    const companyIds = new Set<string>();
    if (companyId) companyIds.add(companyId);
    leaveTypes.forEach(lt => { if (lt.companyId) companyIds.add(lt.companyId); });
    mappings.forEach((m: any) => { if (m.companyId) companyIds.add(m.companyId); });
    if (companyIds.size === 0) companyIds.add('default');

    // Delete old vectors for the company(s)
    for (const cid of companyIds) {
      await deleteCompanyVectors(cid);
    }

    // Sync leave types
    for (const lt of leaveTypes) {
      const cid = lt.companyId || companyId || 'default';
      const paid = lt.isPaid === false ? 'Unpaid (LOP)' : 'Paid';
      const text = `Leave Type: ${lt.name} (Code: ${lt.code}). Annual quota: ${lt.defaultDays || 0} days. Type: ${paid}.${lt.description ? ` Description: ${lt.description}.` : ''}`;
      const ok = await upsertVector(`lt-${lt.id}`, text, {
        companyId: cid, leaveTypeId: lt.id, status: 'active', docType: 'leave_type',
      });
      if (ok) leaveTypeCount++;
    }

    // Sync policies
    for (const p of policies) {
      const ltIds = parseJsonArr(p.leaveTypeIds);
      const text = `Leave Policy: ${p.title}. Covers leave types: ${ltIds.join(', ')}. ${p.description || ''}`;
      const ok = await upsertVector(`pol-${p.id}`, text, {
        companyId: companyId || 'default', policyId: p.id, status: 'active', docType: 'policy',
      });
      if (ok) policyCount++;
    }

    // Sync rules
    for (const r of rules) {
      const parts: string[] = [`Policy Rule: ${r.name} (${r.ruleCode || 'no code'}).`];
      if (r.probationRestriction) parts.push('Restricted to confirmed employees only.');
      if (r.minDaysPerRequest) parts.push(`Minimum ${r.minDaysPerRequest} days per request.`);
      if (r.maxDaysPerRequest) parts.push(`Maximum ${r.maxDaysPerRequest} days per request.`);
      if (r.carryForwardToNextYear) parts.push(`Carry forward allowed (up to ${r.maxCarryForwardDays || 'unlimited'} days).`);
      if (r.creditFrequency === 'Monthly' && r.creditDays) parts.push(`Monthly credit: ${r.creditDays} days.`);
      if (r.monthlyLimit && r.monthlyMaxDays) parts.push(`Monthly limit: ${r.monthlyMaxDays} days max.`);
      const text = parts.join(' ');
      const ok = await upsertVector(`rule-${r.id}`, text, {
        companyId: companyId || 'default', ruleId: r.id, leaveTypeId: r.leaveTypeId, status: 'active', docType: 'rule',
      });
      if (ok) ruleCount++;
    }

    // Sync mappings
    for (const m of mappings) {
      const text = `Leave type ${m.leaveTypeId} mapped to policy rule ${m.policyRuleId}. Company: ${m.companyId}.`;
      const ok = await upsertVector(`map-${m.id}`, text, {
        companyId: m.companyId || companyId || 'default',
        leaveTypeId: m.leaveTypeId, ruleId: m.policyRuleId,
        branchId: m.branchId, departmentId: m.departmentId,
        status: 'active', docType: 'mapping',
      });
      if (ok) mappingCount++;
    }
  } catch (err: any) {
    errors.push(err?.message || 'Unknown sync error');
  }

  const stats = getVectorStoreStats();
  return {
    success: errors.length === 0,
    synced: { leaveTypes: leaveTypeCount, policies: policyCount, rules: ruleCount, mappings: mappingCount },
    errors,
    stats,
  };
}
