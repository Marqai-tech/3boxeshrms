import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';
import { ensureChatSchema } from '@/lib/chat-schema';

/**
 * GET /api/collaboration/chat/block
 * Returns the list of employees the caller has blocked.
 */
export async function GET(request: NextRequest) {
  const db = await getDb(request);
  try {
    await ensureChatSchema(db);
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid token' }, { status: 401 });

    const employee = await db.employee.findFirst({ where: { userId: decoded.userId } });
    if (!employee) return NextResponse.json({ blocked: [] });

    const blocks = await db.chatBlock.findMany({
      where: { blockerId: employee.id },
    });

    const blockedIds = blocks.map((b) => b.blockedId);
    const blockedEmployees = await db.employee.findMany({
      where: { id: { in: blockedIds } },
      select: { id: true, firstName: true, lastName: true, avatar: true, email: true },
    });

    return NextResponse.json({ blocked: blockedEmployees });
  } catch (error) {
    console.error('GET chat block error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

/**
 * POST /api/collaboration/chat/block
 * Body: { blockedId: string }
 * Blocks an employee from messaging the caller.
 */
export async function POST(request: NextRequest) {
  const db = await getDb(request);
  try {
    await ensureChatSchema(db);
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid token' }, { status: 401 });

    const body = await request.json().catch(() => ({}));
    const { blockedId } = body as { blockedId?: string };
    if (!blockedId) return NextResponse.json({ error: 'blockedId is required' }, { status: 400 });

    const employee = await db.employee.findFirst({ where: { userId: decoded.userId } });
    if (!employee) return NextResponse.json({ error: 'Employee not found' }, { status: 404 });

    if (blockedId === employee.id) {
      return NextResponse.json({ error: 'Cannot block yourself' }, { status: 400 });
    }

    // Upsert the block (idempotent)
    await db.chatBlock.upsert({
      where: { blockerId_blockedId: { blockerId: employee.id, blockedId } },
      update: {},
      create: { blockerId: employee.id, blockedId },
    });

    return NextResponse.json({ ok: true, blocked: true });
  } catch (error) {
    console.error('POST chat block error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

/**
 * DELETE /api/collaboration/chat/block?blockedId=xxx
 * Unblocks an employee.
 */
export async function DELETE(request: NextRequest) {
  const db = await getDb(request);
  try {
    await ensureChatSchema(db);
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid token' }, { status: 401 });

    const { searchParams } = new URL(request.url);
    const blockedId = searchParams.get('blockedId');
    if (!blockedId) return NextResponse.json({ error: 'blockedId is required' }, { status: 400 });

    const employee = await db.employee.findFirst({ where: { userId: decoded.userId } });
    if (!employee) return NextResponse.json({ error: 'Employee not found' }, { status: 404 });

    await db.chatBlock.deleteMany({
      where: { blockerId: employee.id, blockedId },
    });

    return NextResponse.json({ ok: true, blocked: false });
  } catch (error) {
    console.error('DELETE chat block error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
