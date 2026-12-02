import { NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';
import { releaseLegacyPendingApprovals } from '@/lib/job-approval';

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

// ─── Job-posting approval flow REMOVED (2026-12) ───
// A posting created from an approved requisition uses the requisition's
// approval as its authorization; manual postings are published directly by
// HR. This endpoint is kept only so older clients keep working: the queue is
// permanently empty and any approve/reject/return attempt is rejected with a
// clear 410. Stranded 'pending_approval' rows are released to 'open' so the
// removal never leaves postings stuck in a queue that no longer exists.
export async function GET(request: Request) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'No token provided' }, { status: 401, headers: corsHeaders() });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401, headers: corsHeaders() });

    await releaseLegacyPendingApprovals(db);

    return NextResponse.json({
      enabled: false,
      tiers: [],
      pending: [],
      myPending: [],
      removed: true,
      message: 'Job-posting approval has been removed — postings publish directly once created.',
    }, { headers: corsHeaders() });
  } catch (error) {
    console.error('Job approval GET error:', error);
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

    await releaseLegacyPendingApprovals(db);

    return NextResponse.json(
      { error: 'Job-posting approval has been removed — job postings created from an approved requisition are authorized by that requisition and do not require a second approval.' },
      { status: 410, headers: corsHeaders() },
    );
  } catch (error) {
    console.error('Job approval POST error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders() });
  }
}
