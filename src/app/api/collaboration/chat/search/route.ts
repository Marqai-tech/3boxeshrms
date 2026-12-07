import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';
import { ensureChatSchema } from '@/lib/chat-schema';

/**
 * GET /api/collaboration/chat/search?q=<query>&limit=20
 *
 * Searches message content across all rooms the caller is a member of.
 * Returns matching messages with room + sender info.
 */
export async function GET(request: NextRequest) {
  const db = await getDb(request);
  try {
    await ensureChatSchema(db);
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid token' }, { status: 401 });

    const { searchParams } = new URL(request.url);
    const q = (searchParams.get('q') || '').trim();
    const limit = Math.min(parseInt(searchParams.get('limit') || '20', 10), 100);

    if (!q || q.length < 1) {
      return NextResponse.json({ results: [] });
    }

    const employee = await db.employee.findFirst({ where: { userId: decoded.userId } });
    if (!employee) return NextResponse.json({ results: [] });

    // Find all rooms the user is a member of
    const memberships = await db.chatRoomMember.findMany({
      where: { userId: employee.id, isHidden: false },
      select: { roomId: true },
    });
    const roomIds = memberships.map((m) => m.roomId);

    if (roomIds.length === 0) {
      return NextResponse.json({ results: [] });
    }

    // Search messages in those rooms
    const messages = await db.chatMessage.findMany({
      where: {
        roomId: { in: roomIds },
        isDeleted: false,
        body: { contains: q, mode: 'insensitive' },
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: {
        sender: { select: { id: true, firstName: true, lastName: true, avatar: true } },
        room: { select: { id: true, name: true, roomType: true } },
      },
    });

    const results = messages.map((m) => ({
      messageId: m.id,
      roomId: m.roomId,
      roomName: m.room?.name || null,
      roomType: m.room?.roomType || null,
      body: m.body,
      createdAt: m.createdAt,
      senderId: m.senderId,
      senderName: m.sender ? `${m.sender.firstName} ${m.sender.lastName}`.trim() : null,
      senderAvatar: m.sender?.avatar || null,
    }));

    return NextResponse.json({ results });
  } catch (error) {
    console.error('GET chat search error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
