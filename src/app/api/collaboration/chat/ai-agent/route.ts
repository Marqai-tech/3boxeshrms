import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';
import { ensureChatSchema } from '@/lib/chat-schema';

/**
 * POST /api/collaboration/chat/ai-agent
 * Body: { roomId, message }
 *
 * Generates an AI response to the given message and posts it in the room.
 * The AI agent employee is auto-created if it doesn't exist.
 * Uses z-ai-web-dev-sdk (same as chat summarize/translate).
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
    const { roomId, message: userMessage } = body as { roomId?: string; message?: string };
    if (!roomId || !userMessage) {
      return NextResponse.json({ error: 'roomId and message are required' }, { status: 400 });
    }

    // Verify the room exists and has AI agent enabled
    const room = await db.chatRoom.findFirst({ where: { id: roomId, isActive: true } });
    if (!room) return NextResponse.json({ error: 'Room not found' }, { status: 404 });
    if (!room.aiAgentEnabled) {
      return NextResponse.json({ error: 'AI agent is not enabled for this chat' }, { status: 403 });
    }

    // Find or create the AI agent employee
    const AI_EMAIL = 'ai-agent@3boxes-hrms.bot';
    let aiEmployee = await db.employee.findFirst({ where: { email: AI_EMAIL } });

    if (!aiEmployee) {
      // Find the first department and designation to satisfy required FKs
      const firstDept = await db.department.findFirst({});
      const firstDesignation = await db.designation.findFirst({});

      if (!firstDept || !firstDesignation) {
        return NextResponse.json({ error: 'Cannot create AI agent — missing department/designation' }, { status: 500 });
      }

      aiEmployee = await db.employee.create({
        data: {
          employeeId: 'AI-AGENT',
          firstName: 'AI',
          lastName: 'Agent',
          email: AI_EMAIL,
          phone: null,
          departmentId: firstDept.id,
          designationId: firstDesignation.id,
          dateOfJoining: new Date(),
          status: 'active',
        },
      });

      // Add AI agent as a member of the room
      await db.chatRoomMember.create({
        data: { roomId, userId: aiEmployee.id, role: 'member' },
      }).catch(() => null); // ignore if already a member
    } else {
      // Ensure AI agent is a member of this room
      const existingMember = await db.chatRoomMember.findUnique({
        where: { roomId_userId: { roomId, userId: aiEmployee.id } },
      }).catch(() => null);
      if (!existingMember) {
        await db.chatRoomMember.create({
          data: { roomId, userId: aiEmployee.id, role: 'member' },
        }).catch(() => null);
      }
    }

    // Fetch recent messages for context (last 10)
    const recentMessages = await db.chatMessage.findMany({
      where: { roomId, isDeleted: false },
      orderBy: { createdAt: 'desc' },
      take: 10,
      include: {
        sender: { select: { id: true, firstName: true, lastName: true } },
      },
    });

    const transcript = recentMessages
      .reverse()
      .map((m) => {
        const name = m.senderId === aiEmployee!.id ? 'AI Agent' : `${m.sender?.firstName || 'User'} ${m.sender?.lastName || ''}`.trim();
        return `${name}: ${m.body}`;
      })
      .join('\n');

    // Generate AI response
    let aiResponse = '';
    try {
      const ZAI = (await import('z-ai-web-dev-sdk')).default;
      const zai = await ZAI.create();

      const response = await zai.chat.completions.create({
        messages: [
          {
            role: 'system',
            content: `You are an AI Assistant integrated into a HRMS chat. You help employees with work-related questions, provide information, and assist with tasks. Keep responses concise (2-3 sentences max) and friendly. If the question is not work-related, still try to help briefly.`,
          },
          { role: 'user', content: `Conversation so far:\n${transcript}\n\nRespond to the latest message.` },
        ],
        stream: false,
      });

      aiResponse = response?.choices?.[0]?.message?.content || 'I apologize, I could not generate a response right now.';
      // Trim to 500 chars max
      if (aiResponse.length > 500) aiResponse = aiResponse.substring(0, 500) + '...';
    } catch (aiError) {
      console.error('AI agent response failed:', aiError);
      aiResponse = 'I apologize, I am having trouble responding right now. Please try again later.';
    }

    // Post the AI response as a message
    const aiMessage = await db.chatMessage.create({
      data: {
        roomId,
        senderId: aiEmployee.id,
        body: aiResponse,
      },
      include: {
        sender: { select: { id: true, firstName: true, lastName: true, avatar: true, email: true } },
      },
    });

    // Update room's lastMessageAt
    await db.chatRoom.update({
      where: { id: roomId },
      data: { lastMessageAt: new Date() },
    });

    // Broadcast to the real-time service
    try {
      const broadcastUrl = process.env.CHAT_REALTIME_URL;
      const broadcastSecret = process.env.CHAT_BROADCAST_SECRET || 'chat-broadcast-secret-dev';

      const members = await db.chatRoomMember.findMany({
        where: { roomId },
        select: { userId: true },
      });
      const recipientIds = members.map((m) => m.userId);

      // Broadcast message:new
      if (broadcastUrl) await fetch(`${broadcastUrl}/broadcast`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-internal-secret': broadcastSecret },
        body: JSON.stringify({
          event: 'message:new',
          roomId,
          payload: {
            id: aiMessage.id,
            roomId,
            senderId: aiEmployee.id,
            body: aiMessage.body,
            createdAt: aiMessage.createdAt,
            sender: aiMessage.sender,
            attachments: null,
            isEdited: false,
            isDeleted: false,
          },
        }),
      }).catch(() => null);

      // Broadcast notification:new
      if (broadcastUrl) await fetch(`${broadcastUrl}/broadcast`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-internal-secret': broadcastSecret },
        body: JSON.stringify({
          event: 'notification:new',
          recipientIds,
          payload: {
            roomId,
            senderId: aiEmployee.id,
            senderName: 'AI Agent',
            senderAvatar: null,
            messagePreview: aiResponse.length > 80 ? aiResponse.substring(0, 80) + '…' : aiResponse,
          },
        }),
      }).catch(() => null);
    } catch {
      // Broadcast is best-effort
    }

    return NextResponse.json({ ok: true, response: aiResponse, messageId: aiMessage.id });
  } catch (error) {
    console.error('POST ai-agent error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
