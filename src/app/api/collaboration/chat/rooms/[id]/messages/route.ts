import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';
import { scanContentForPII } from '@/lib/dlp';
import { ensureChatSchema } from '@/lib/chat-schema';

/**
 * GET /api/collaboration/chat/rooms/[id]/messages?cursor=<iso>&limit=50
 * Returns paginated messages for a room, newest first (cursor-based).
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const db = await getDb(request);
  try {
    await ensureChatSchema(db);
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid token' }, { status: 401 });

    const { id } = await params;
    const { searchParams } = new URL(request.url);
    const cursor = searchParams.get('cursor');
    const limit = Math.min(parseInt(searchParams.get('limit') || '50', 10), 200);

    const employee = await db.employee.findFirst({ where: { userId: decoded.userId } });
    if (!employee) return NextResponse.json({ error: 'Employee not found' }, { status: 404 });

    // Verify membership
    const membership = await db.chatRoomMember.findUnique({
      where: { roomId_userId: { roomId: id, userId: employee.id } },
    });
    if (!membership) return NextResponse.json({ error: 'Not a member of this room' }, { status: 403 });

    const messages = await db.chatMessage.findMany({
      where: { roomId: id, isDeleted: false },
      orderBy: { createdAt: 'desc' },
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      include: {
        sender: { select: { id: true, firstName: true, lastName: true, avatar: true, email: true } },
        replies: {
          take: 100,
          orderBy: { createdAt: 'asc' },
          include: { sender: { select: { id: true, firstName: true, lastName: true, avatar: true } } },
        },
      },
    });

    const hasMore = messages.length > limit;
    const items = hasMore ? messages.slice(0, limit) : messages;
    const nextCursor = hasMore ? items[items.length - 1].id : null;

    // Update lastReadAt
    await db.chatRoomMember.update({
      where: { roomId_userId: { roomId: id, userId: employee.id } },
      data: { lastReadAt: new Date() },
    });

    // ─── Create read receipts for all messages not yet read by this user ───
    // This enables Teams-style "Seen" indicators for the sender.
    try {
      const messageIds = items.map((m) => m.id);
      // Bulk upsert read receipts (skip duplicates)
      for (const msgId of messageIds) {
        await db.chatMessageRead.upsert({
          where: { messageId_userId: { messageId: msgId, userId: employee.id } },
          update: {},
          create: { messageId: msgId, userId: employee.id },
        }).catch(() => null);
      }

      // Broadcast message:read to the room so senders see "Seen" in real-time
      const broadcastUrl = process.env.CHAT_REALTIME_URL;
      const broadcastSecret = process.env.CHAT_BROADCAST_SECRET || 'chat-broadcast-secret-dev';
      if (broadcastUrl) await fetch(`${broadcastUrl}/broadcast`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-internal-secret': broadcastSecret },
        body: JSON.stringify({
          event: 'message:read',
          roomId: id,
          payload: { roomId: id, readerId: employee.id, messageIds },
        }),
      }).catch(() => null);
    } catch { /* best-effort */ }

    return NextResponse.json({
      messages: items.reverse(), // Return in chronological order
      nextCursor,
    });
  } catch (error) {
    console.error('GET chat messages error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

/**
 * POST /api/collaboration/chat/rooms/[id]/messages
 * Body: { body, parentMessageId?, attachments?, targetLanguage? }
 *
 * REQ-COL-02: Threading via parentMessageId
 * REQ-COL-03: Detect inline actions (dates, file refs) — auto-detected on server
 * REQ-COL-04: AI Translation — translates message to targetLanguage
 * REQ-SEC-EMP-01: DLP scan — blocks PII in announcement channels
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const db = await getDb(request);
  try {
    await ensureChatSchema(db);
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid token' }, { status: 401 });

    const { id } = await params;
    const body = await request.json();
    const { body: messageBody, parentMessageId, attachments, targetLanguage } = body;

    if (!messageBody || typeof messageBody !== 'string') {
      return NextResponse.json({ error: 'body is required' }, { status: 400 });
    }

    const employee = await db.employee.findFirst({ where: { userId: decoded.userId } });
    if (!employee) return NextResponse.json({ error: 'Employee not found' }, { status: 404 });

    // Verify membership
    const membership = await db.chatRoomMember.findUnique({
      where: { roomId_userId: { roomId: id, userId: employee.id } },
    });
    if (!membership) return NextResponse.json({ error: 'Not a member of this room' }, { status: 403 });

    // Task 122 — a deleted (deactivated) room rejects new messages. History
    // stays queryable by Super Admin; members see the room vanish instead.
    const roomState = await db.chatRoom.findUnique({ where: { id }, select: { isActive: true, roomType: true } });
    if (!roomState || !roomState.isActive) {
      return NextResponse.json({ error: 'This chat was deleted' }, { status: 404 });
    }

    // ─── Block enforcement: check if the sender is blocked by any direct chat member ───
    if (roomState.roomType === 'direct') {
      const otherMembers = await db.chatRoomMember.findMany({
        where: { roomId: id, userId: { not: employee.id } },
        select: { userId: true },
      });
      for (const m of otherMembers) {
        const blockExists = await db.chatBlock.findUnique({
          where: { blockerId_blockedId: { blockerId: m.userId, blockedId: employee.id } },
        }).catch(() => null);
        if (blockExists) {
          return NextResponse.json({ error: 'You cannot send messages to this person', code: 'BLOCKED' }, { status: 403 });
        }
      }
    }

    const dlpResult = scanContentForPII(messageBody);
    if (dlpResult.action === 'block') {
      // Log the DLP block
      await db.dLPScanLog.create({
        data: {
          sourceType: 'chat_message',
          sourceId: id,
          userId: employee.id,
          patterns: JSON.stringify(dlpResult.patterns),
          riskScore: dlpResult.riskScore,
          action: 'block',
          reasonText: dlpResult.reason,
        },
      });
      return NextResponse.json({
        error: 'Message blocked by DLP policy',
        reason: dlpResult.reason,
        patterns: dlpResult.patterns,
      }, { status: 422 });
    }

    // REQ-COL-03: Detect inline actions (dates like "tomorrow at 3 PM")
    const detectedActions = detectInlineActions(messageBody);

    // ── Task 121: attachment validation ──────────────────────────────────
    // ≤5 files per message, each ≤4 MB (base64 data URL), names DLP-scanned.
    // Content is stored as a base64 data URL (same convention as employee
    // photos) so it survives Vercel's read-only filesystem.
    let safeAttachments: Record<string, unknown>[] | null = null;
    if (Array.isArray(attachments) && attachments.length > 0) {
      if (attachments.length > 5) {
        return NextResponse.json({ error: 'Too many attachments (max 5 per message)' }, { status: 400 });
      }
      safeAttachments = [];
      for (const a of attachments as Record<string, unknown>[]) {
        if (!a || typeof a !== 'object') continue;
        const name = typeof a.name === 'string' && a.name.trim() ? a.name.trim() : 'attachment';
        const dataUrl = typeof a.dataUrl === 'string' ? a.dataUrl : '';
        if (!dataUrl.startsWith('data:')) continue;
        if (dataUrl.length > 6 * 1024 * 1024) {
          return NextResponse.json({ error: `Attachment "${name}" exceeds the 4 MB limit` }, { status: 413 });
        }
        const scan = scanContentForPII(name);
        if (scan.action === 'block') {
          return NextResponse.json({ error: 'Attachment blocked by DLP policy', reason: scan.reason }, { status: 422 });
        }
        const meta = dataUrl.slice(0, 100).match(/^data:([^;,]+)/);
        safeAttachments.push({
          name,
          mimeType: typeof a.mimeType === 'string' && a.mimeType ? a.mimeType : (meta?.[1] || 'application/octet-stream'),
          sizeBytes: typeof a.sizeBytes === 'number' ? a.sizeBytes : Math.round((dataUrl.length - dataUrl.indexOf(',')) * 0.75),
          dataUrl,
        });
      }
      if (safeAttachments.length === 0) safeAttachments = null;
    }

    // Create message
    const message = await db.chatMessage.create({
      data: {
        roomId: id,
        senderId: employee.id,
        parentMessageId: parentMessageId || null,
        body: messageBody,
        attachments: safeAttachments ? JSON.stringify(safeAttachments) : null,
        detectedActions: detectedActions ? JSON.stringify(detectedActions) : null,
        dlpStatus: dlpResult.action === 'flag' ? 'flagged' : 'clean',
        dlpReason: dlpResult.action === 'flag' ? dlpResult.reason : null,
      },
      include: {
        sender: { select: { id: true, firstName: true, lastName: true, avatar: true, email: true } },
      },
    });

    // ─── Sync attachments to File Manager (FileNode table) ─────────────
    // When a user shares a file/image in chat, also create a FileNode record
    // so it appears in the File Manager's personal drive automatically.
    if (safeAttachments && safeAttachments.length > 0) {
      for (const att of safeAttachments) {
        try {
          await db.fileNode.create({
            data: {
              name: att.name as string,
              driveType: 'personal',
              ownerEmployeeId: employee.id,
              companyId: employee.companyId || null,
              nodeType: 'file',
              mimeType: att.mimeType as string,
              sizeBytes: att.sizeBytes as number,
              storagePath: att.dataUrl as string, // base64 data URL stored as storagePath
              currentVersion: 1,
              dlpScanStatus: 'clean',
              watermarkEnabled: false,
              description: `Shared in chat`,
              uploadedById: employee.id,
              versions: {
                create: {
                  versionNumber: 1,
                  sizeBytes: att.sizeBytes as number,
                  storagePath: att.dataUrl as string,
                  mimeType: att.mimeType as string,
                  uploadedById: employee.id,
                  changeLog: 'Shared via chat',
                  isActive: true,
                },
              },
            },
          });
        } catch (fileErr) {
          // FileNode creation is best-effort — don't fail the message send
          console.error('[chat] Failed to sync attachment to File Manager:', fileErr);
        }
      }
    }

    // If DLP flagged, log it
    if (dlpResult.action === 'flag') {
      await db.dLPScanLog.create({
        data: {
          sourceType: 'chat_message',
          sourceId: message.id,
          userId: employee.id,
          patterns: JSON.stringify(dlpResult.patterns),
          riskScore: dlpResult.riskScore,
          action: 'flag',
          reasonText: dlpResult.reason,
        },
      });
    }

    // Update room's lastMessageAt
    await db.chatRoom.update({
      where: { id },
      data: { lastMessageAt: new Date() },
    });

    // Task 122 — a new message resurfaces the room for members who had
    // "deleted" (hidden) their direct-chat copy, so replies are never lost.
    await db.chatRoomMember
      .updateMany({ where: { roomId: id, isHidden: true }, data: { isHidden: false } })
      .catch(() => null);

    // ─── Broadcast to the real-time service ─────────────────────────────
    // After the message is saved, notify all room members via socket.io so
    // the message appears instantly without a page refresh.
    try {
      const members = await db.chatRoomMember.findMany({
        where: { roomId: id, userId: { not: employee.id } },
        select: { userId: true },
      });
      const recipientIds = members.map((m) => m.userId);
      const senderName = `${employee.firstName} ${employee.lastName}`.trim();
      const messagePreview = messageBody.length > 80 ? messageBody.substring(0, 80) + '…' : messageBody;

      const broadcastUrl = process.env.CHAT_REALTIME_URL;
      const broadcastSecret = process.env.CHAT_BROADCAST_SECRET || 'chat-broadcast-secret-dev';

      // Broadcast message:new to the room
      if (broadcastUrl) await fetch(`${broadcastUrl}/broadcast`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-internal-secret': broadcastSecret,
        },
        body: JSON.stringify({
          event: 'message:new',
          roomId: id,
          payload: {
            id: message.id,
            roomId: id,
            senderId: employee.id,
            body: message.body,
            createdAt: message.createdAt,
            sender: message.sender,
            attachments: message.attachments,
            isEdited: false,
            isDeleted: false,
          },
        }),
      }).catch(() => null);

      // Broadcast notification:new to each recipient (not the sender)
      if (recipientIds.length > 0) {
        if (broadcastUrl) await fetch(`${broadcastUrl}/broadcast`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-internal-secret': broadcastSecret,
          },
          body: JSON.stringify({
            event: 'notification:new',
            recipientIds,
            payload: {
              roomId: id,
              senderId: employee.id,
              senderName,
              senderAvatar: employee.avatar || null,
              messagePreview,
            },
          }),
        }).catch(() => null);
      }
    } catch {
      // Broadcast is best-effort — don't fail the message send if the real-time service is down
    }

    // ─── Trigger AI Agent if enabled for this room ─────────────────────
    // After the message is saved + broadcast, check if the room has AI agent
    // enabled. If so, call the AI agent endpoint to generate a response.
    // This is fire-and-forget (non-blocking) so the message send isn't delayed.
    try {
      const roomInfo = await db.chatRoom.findUnique({
        where: { id },
        select: { aiAgentEnabled: true, roomType: true },
      });
      if (roomInfo?.aiAgentEnabled && roomInfo.roomType !== 'direct') {
        // Fire-and-forget — don't block the response
        fetch(`${new URL(request.url).origin}/api/collaboration/chat/ai-agent`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ roomId: id, message: messageBody }),
        }).catch(() => null);
      }
    } catch {
      // AI agent trigger is best-effort
    }

    return NextResponse.json({ message }, { status: 201 });
  } catch (error) {
    console.error('POST chat messages error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

/**
 * Detect inline date/time patterns in a message body.
 * REQ-COL-03: "Let's meet tomorrow at 3 PM" → calendar invite suggestion
 *
 * This is a lightweight regex-based detector. A more sophisticated NLP
 * extractor could be plugged in later.
 */
function detectInlineActions(text: string): Array<{ type: string; value: string; suggestion: string }> | null {
  const actions: Array<{ type: string; value: string; suggestion: string }> = [];

  // Date/time pattern: "tomorrow at 3 PM", "Monday 9am", "Jun 25 at 10:00"
  const dateTimeRegex = /\b(tomorrow|today|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\s+at\s+\d{1,2}(:\d{2})?\s*(am|pm)?/gi;
  let match;
  while ((match = dateTimeRegex.exec(text)) !== null) {
    actions.push({
      type: 'calendar_invite',
      value: match[0],
      suggestion: 'Create calendar invite',
    });
  }

  // File reference pattern: "see attached", "file:abc123"
  const fileRegex = /\b(see attached|attached file|file:[a-zA-Z0-9_-]+)/gi;
  while ((match = fileRegex.exec(text)) !== null) {
    actions.push({
      type: 'file_reference',
      value: match[0],
      suggestion: 'Open file in repository',
    });
  }

  return actions.length > 0 ? actions : null;
}
