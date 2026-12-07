import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';
import { ensureChatSchema } from '@/lib/chat-schema';
import { scanContentForPII } from '@/lib/dlp';

/**
 * PATCH /api/collaboration/chat/rooms/[id]/messages/[messageId]
 * Edits the body of the caller's own message. Sets isEdited=true + editedAt=now.
 * Only the sender may edit; admins may not edit others' messages (they can delete).
 * Soft-deleted messages cannot be edited.
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string; messageId: string }> }) {
  const db = await getDb(request);
  try {
    await ensureChatSchema(db);
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid token' }, { status: 401 });

    const { id, messageId } = await params;
    const body = await request.json().catch(() => ({}));
    const newBody = typeof body?.body === 'string' ? body.body.trim() : '';
    if (!newBody) {
      return NextResponse.json({ error: 'body is required and cannot be empty' }, { status: 400 });
    }

    const employee = await db.employee.findFirst({ where: { userId: decoded.userId } });
    if (!employee) return NextResponse.json({ error: 'Employee not found' }, { status: 404 });

    const message = await db.chatMessage.findUnique({ where: { id: messageId } });
    if (!message || message.roomId !== id) {
      return NextResponse.json({ error: 'Message not found' }, { status: 404 });
    }
    if (message.isDeleted) {
      return NextResponse.json({ error: 'Cannot edit a deleted message' }, { status: 400 });
    }
    if (message.senderId !== employee.id) {
      return NextResponse.json({ error: 'You can only edit your own messages' }, { status: 403 });
    }

    // DLP scan the edited content
    const dlpResult = scanContentForPII(newBody);
    if (dlpResult.action === 'block') {
      return NextResponse.json({
        error: 'Message blocked by DLP policy',
        reason: dlpResult.reason,
      }, { status: 422 });
    }

    const updated = await db.chatMessage.update({
      where: { id: messageId },
      data: {
        body: newBody,
        isEdited: true,
        editedAt: new Date(),
        dlpStatus: dlpResult.action === 'flag' ? 'flagged' : 'clean',
        dlpReason: dlpResult.action === 'flag' ? dlpResult.reason : null,
      },
      include: {
        sender: { select: { id: true, firstName: true, lastName: true, avatar: true, email: true } },
      },
    });

    return NextResponse.json({ message: updated });
  } catch (error) {
    console.error('PATCH chat message error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

/**
 * DELETE /api/collaboration/chat/rooms/[id]/messages/[messageId]
 * SOFT-deletes a chat message (isDeleted=true, deletedAt=now) so the history
 * stays in the database — member feeds filter isDeleted:false, and the
 * Super Admin retention viewer (/api/super-admin/chat-archive, Task 121)
 * can still surface it. Only the sender may delete their own message;
 * tenant admins / super admins may delete any message in their tenant.
 */
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string; messageId: string }> }) {
  const db = await getDb(request);
  try {
    await ensureChatSchema(db);
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid token' }, { status: 401 });

    const { id, messageId } = await params;

    const employee = await db.employee.findFirst({ where: { userId: decoded.userId } });
    if (!employee) return NextResponse.json({ error: 'Employee not found' }, { status: 404 });

    // Membership gate (admins may moderate any room in their tenant).
    const membership = await db.chatRoomMember.findUnique({
      where: { roomId_userId: { roomId: id, userId: employee.id } },
    });
    const isAdminRole = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin'].includes(decoded.role);
    if (!membership && !isAdminRole) {
      return NextResponse.json({ error: 'Not a member of this room' }, { status: 403 });
    }

    const message = await db.chatMessage.findUnique({ where: { id: messageId } });
    if (!message || message.roomId !== id) {
      return NextResponse.json({ error: 'Message not found' }, { status: 404 });
    }
    if (message.isDeleted) {
      return NextResponse.json({ ok: true, alreadyDeleted: true });
    }
    if (message.senderId !== employee.id && !isAdminRole) {
      return NextResponse.json({ error: 'You can only delete your own messages' }, { status: 403 });
    }

    await db.chatMessage.update({
      where: { id: messageId },
      data: { isDeleted: true, deletedAt: new Date() },
    });

    return NextResponse.json({ ok: true, id: messageId });
  } catch (error) {
    console.error('DELETE chat message error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

/**
 * GET /api/collaboration/chat/rooms/[id]/messages/[messageId]
 * Single-message fetch (used after a share/deep link). Soft-deleted messages
 * stay hidden from members.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string; messageId: string }> }) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid token' }, { status: 401 });

    const { id, messageId } = await params;

    const employee = await db.employee.findFirst({ where: { userId: decoded.userId } });
    if (!employee) return NextResponse.json({ error: 'Employee not found' }, { status: 404 });

    const membership = await db.chatRoomMember.findUnique({
      where: { roomId_userId: { roomId: id, userId: employee.id } },
    });
    if (!membership) return NextResponse.json({ error: 'Not a member of this room' }, { status: 403 });

    const message = await db.chatMessage.findFirst({
      where: { id: messageId, roomId: id, isDeleted: false },
      include: {
        sender: { select: { id: true, firstName: true, lastName: true, avatar: true, email: true } },
      },
    });
    if (!message) return NextResponse.json({ error: 'Message not found' }, { status: 404 });

    return NextResponse.json({ message });
  } catch (error) {
    console.error('GET chat message error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
