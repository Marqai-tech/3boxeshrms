import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';
import { ensureChatSchema } from '@/lib/chat-schema';

/**
 * POST /api/collaboration/chat/reactions
 * Body: { messageId, roomId, emoji }
 * Toggles a reaction (add if not present, remove if present).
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
    const { messageId, roomId, emoji } = body as { messageId?: string; roomId?: string; emoji?: string };
    if (!messageId || !emoji) {
      return NextResponse.json({ error: 'messageId and emoji are required' }, { status: 400 });
    }

    const employee = await db.employee.findFirst({ where: { userId: decoded.userId } });
    if (!employee) return NextResponse.json({ error: 'Employee not found' }, { status: 404 });

    // Check if reaction already exists (toggle)
    const existing = await db.chatMessageReaction.findFirst({
      where: { messageId, userId: employee.id, emoji },
    });

    if (existing) {
      // Remove reaction
      await db.chatMessageReaction.delete({ where: { id: existing.id } });

      // Broadcast removal via real-time service
      try {
        const broadcastUrl = process.env.CHAT_REALTIME_URL || 'http://localhost:3003';
        const broadcastSecret = process.env.CHAT_BROADCAST_SECRET || 'chat-broadcast-secret-dev';
        await fetch(`${broadcastUrl}/broadcast`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-internal-secret': broadcastSecret },
          body: JSON.stringify({
            event: 'reaction:remove',
            roomId,
            payload: { roomId, messageId, emoji, userId: employee.id },
          }),
        }).catch(() => null);
      } catch { /* best-effort */ }

      return NextResponse.json({ ok: true, action: 'removed' });
    } else {
      // Add reaction
      await db.chatMessageReaction.create({
        data: { messageId, userId: employee.id, emoji },
      });

      // Broadcast addition via real-time service
      try {
        const broadcastUrl = process.env.CHAT_REALTIME_URL || 'http://localhost:3003';
        const broadcastSecret = process.env.CHAT_BROADCAST_SECRET || 'chat-broadcast-secret-dev';
        await fetch(`${broadcastUrl}/broadcast`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-internal-secret': broadcastSecret },
          body: JSON.stringify({
            event: 'reaction:add',
            roomId,
            payload: { roomId, messageId, emoji, userId: employee.id },
          }),
        }).catch(() => null);
      } catch { /* best-effort */ }

      return NextResponse.json({ ok: true, action: 'added' });
    }
  } catch (error) {
    console.error('POST reactions error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
