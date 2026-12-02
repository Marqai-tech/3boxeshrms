/**
 * POST /api/ai/sync
 *
 * Manual synchronization endpoint for administrators.
 * Triggers a full re-sync of leave configuration into the vector store.
 *
 * Only admin roles can access this endpoint.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { getAuthInfo } from '@/lib/companyScope';
import { syncLeaveKnowledge } from '@/services/ai/leaveSync.service';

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

const ADMIN_ROLES = ['super_admin', 'tenant_admin', 'admin', 'hr_admin', 'ceo'];

export async function POST(req: NextRequest) {
  const auth = await getAuthInfo(req);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });
  }

  if (!ADMIN_ROLES.includes(auth.role)) {
    return NextResponse.json({ error: 'Only administrators can sync the AI knowledge base' }, { status: 403, headers: corsHeaders() });
  }

  try {
    const db = await getDb(req);
    const { companyId } = await req.json().catch(() => ({}));

    const result = await syncLeaveKnowledge(db, companyId);

    return NextResponse.json({
      success: result.success,
      message: result.success
        ? `Synced ${result.synced.leaveTypes} leave types, ${result.synced.policies} policies, ${result.synced.rules} rules, ${result.synced.mappings} mappings.`
        : 'Sync completed with errors.',
      details: result.synced,
      errors: result.errors,
      stats: result.stats,
    }, { headers: corsHeaders() });
  } catch (err: any) {
    console.error('[AI sync] Error:', err);
    return NextResponse.json({
      error: 'Failed to sync knowledge base',
      detail: err?.message,
    }, { status: 500, headers: corsHeaders() });
  }
}

/**
 * GET /api/ai/sync — returns the current vector store stats
 */
export async function GET(req: NextRequest) {
  const auth = await getAuthInfo(req);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });
  }

  if (!ADMIN_ROLES.includes(auth.role)) {
    return NextResponse.json({ error: 'Only administrators can view sync stats' }, { status: 403, headers: corsHeaders() });
  }

  try {
    const { getVectorStoreStats } = await import('@/services/ai/vectorize.service');
    const stats = getVectorStoreStats();
    return NextResponse.json({ stats }, { headers: corsHeaders() });
  } catch (err: any) {
    return NextResponse.json({ error: 'Failed to get stats' }, { status: 500, headers: corsHeaders() });
  }
}
