import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';
import { ensureChatSchema } from '@/lib/chat-schema';

/**
 * POST /api/collaboration/chat/forward
 * Body: { messageId, recipientIds: string[] }
 *
 * Forwards an existing message to one or more recipients. For each recipient:
 *  - If a direct chat already exists between the caller and the recipient,
 *    the forwarded message is posted into it.
 *  - If no direct chat exists, a new one is created, then the message is posted.
 *
 * The forwarded message body is prefixed with "Fwd: " and the original sender's
 * name is preserved in the body so attribution is clear. Attachments are copied.
 * The forwarded message's senderId is the FORWARDER (not the original sender).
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
    const { messageId, recipientIds } = body as { messageId?: string; recipientIds?: string[] };
    if (!messageId) return NextResponse.json({ error: 'messageId is required' }, { status: 400 });
    if (!Array.isArray(recipientIds) || recipientIds.length === 0) {
      return NextResponse.json({ error: 'recipientIds is required (at least one)' }, { status: 400 });
    }
    if (recipientIds.length > 50) {
      return NextResponse.json({ error: 'Too many recipients (max 50)' }, { status: 400 });
    }

    const forwarder = await db.employee.findFirst({ where: { userId: decoded.userId } });
    if (!forwarder) return NextResponse.json({ error: 'Employee not found' }, { status: 404 });

    // Fetch the original message
    const original = await db.chatMessage.findUnique({
      where: { id: messageId },
      include: {
        sender: { select: { id: true, firstName: true, lastName: true } },
      },
    });
    if (!original || original.isDeleted) {
      return NextResponse.json({ error: 'Original message not found' }, { status: 404 });
    }

    // Build the forwarded body with attribution
    const originalSenderName = original.sender
      ? `${original.sender.firstName} ${original.sender.lastName}`.trim()
      : 'Unknown';
    const forwardedBody = `Fwd: ${original.body}\n\n— Forwarded from ${originalSenderName}`;

    const results: Array<{ recipientId: string; roomId: string; messageId: string; created: boolean }> = [];
    const errors: Array<{ recipientId: string; error: string }> = [];

    for (const recipientId of recipientIds) {
      try {
        if (recipientId === forwarder.id) {
          errors.push({ recipientId, error: 'Cannot forward to yourself' });
          continue;
        }

        // Check if a direct chat already exists
        let room = await db.chatRoom.findFirst({
          where: {
            roomType: 'direct',
            isActive: true,
            AND: [
              { members: { some: { userId: forwarder.id } } },
              { members: { some: { userId: recipientId } } },
            ],
          },
          include: { members: true },
        });

        let created = false;
        if (!room || room.members.length !== 2) {
          // Create a new direct chat
          room = await db.chatRoom.create({
            data: {
              roomType: 'direct',
              createdBy: forwarder.id,
              isE2EE: true,
              members: {
                create: [
                  { userId: forwarder.id, role: 'admin' },
                  { userId: recipientId, role: 'member' },
                ],
              },
            },
            include: { members: true },
          });
          created = true;
        }

        // Post the forwarded message
        const newMsg = await db.chatMessage.create({
          data: {
            roomId: room.id,
            senderId: forwarder.id,
            body: forwardedBody,
            attachments: original.attachments, // copy attachments (JSON string with base64 data URLs)
          },
          include: {
            sender: { select: { id: true, firstName: true, lastName: true, avatar: true, email: true } },
          },
        });

        // Update room's lastMessageAt
        await db.chatRoom.update({
          where: { id: room.id },
          data: { lastMessageAt: new Date() },
        });

        // ─── Broadcast to the real-time service so the receiver sees it instantly ───
        try {
          const broadcastUrl = process.env.CHAT_REALTIME_URL;
          const broadcastSecret = process.env.CHAT_BROADCAST_SECRET || 'chat-broadcast-secret-dev';
          const senderName = `${forwarder.firstName} ${forwarder.lastName}`.trim();
          const messagePreview = forwardedBody.length > 80 ? forwardedBody.substring(0, 80) + '…' : forwardedBody;

          // Broadcast message:new to the room
          if (broadcastUrl) await fetch(`${broadcastUrl}/broadcast`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-internal-secret': broadcastSecret },
            body: JSON.stringify({
              event: 'message:new',
              roomId: room.id,
              payload: {
                id: newMsg.id,
                roomId: room.id,
                senderId: forwarder.id,
                body: newMsg.body,
                createdAt: newMsg.createdAt,
                sender: newMsg.sender,
                attachments: newMsg.attachments,
                isEdited: false,
                isDeleted: false,
              },
            }),
          }).catch(() => null);

          // Broadcast notification:new to the recipient
          if (broadcastUrl) await fetch(`${broadcastUrl}/broadcast`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-internal-secret': broadcastSecret },
            body: JSON.stringify({
              event: 'notification:new',
              recipientIds: [recipientId],
              payload: {
                roomId: room.id,
                senderId: forwarder.id,
                senderName,
                senderAvatar: forwarder.avatar || null,
                messagePreview,
              },
            }),
          }).catch(() => null);
        } catch {
          // Broadcast is best-effort
        }

        results.push({ recipientId, roomId: room.id, messageId: newMsg.id, created });
      } catch (err: unknown) {
        errors.push({ recipientId, error: err instanceof Error ? err.message : 'Unknown error' });
      }
    }

    return NextResponse.json({ results, errors, forwarded: results.length }, { status: 201 });
  } catch (error) {
    console.error('POST forward error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
