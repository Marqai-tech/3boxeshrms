import { NextRequest, NextResponse } from 'next/server';
import { getDb, getPlatformDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';
import { ensureChatSchema } from '@/lib/chat-schema';
import { google } from 'googleapis';

/**
 * POST /api/collaboration/chat/google-meet/create
 * Body: { roomId }
 *
 * 1. Gets the user's stored Google refresh token
 * 2. Refreshes the access token
 * 3. Calls Google Meet REST API (POST https://meet.googleapis.com/v2/spaces)
 * 4. Returns the meetingUri (Google Meet link)
 * 5. Posts the link as a chat message in the specified room
 */
export async function POST(request: NextRequest) {
  const db = await getDb(request);
  const platformDb = getPlatformDb();
  try {
    await ensureChatSchema(db);

    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid token' }, { status: 401 });

    const body = await request.json().catch(() => ({}));
    const { roomId } = body as { roomId?: string };
    if (!roomId) return NextResponse.json({ error: 'roomId is required' }, { status: 400 });

    const employee = await db.employee.findFirst({ where: { userId: decoded.userId } });
    if (!employee) return NextResponse.json({ error: 'Employee not found' }, { status: 404 });

    // Verify room membership
    const membership = await db.chatRoomMember.findUnique({
      where: { roomId_userId: { roomId, userId: employee.id } },
    }).catch(() => null);
    if (!membership) {
      return NextResponse.json({ error: 'Not a member of this room' }, { status: 403 });
    }

    // Get the user's Google refresh token
    let userDb = db;
    const tenantUser = await userDb.user.findUnique({ where: { id: decoded.userId } }).catch(() => null);
    if (!tenantUser) {
      userDb = platformDb;
    }

    // Ensure column exists
    try {
      await userDb.$executeRawUnsafe(`ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "googleRefreshToken" TEXT`);
    } catch { /* ignore */ }

    const userRows = await userDb.$queryRawUnsafe(
      `SELECT "googleRefreshToken" FROM "User" WHERE "id" = $1 LIMIT 1`,
      decoded.userId
    ) as Array<Record<string, unknown>>;

    const refreshToken = userRows?.[0]?.googleRefreshToken as string | null;

    if (!refreshToken) {
      return NextResponse.json({
        error: 'Google account not connected. Click the Google Meet button to sign in with Google first.',
        code: 'NOT_CONNECTED',
        authUrl: '/api/collaboration/chat/google-meet/auth',
      }, { status: 403 });
    }

    // Create OAuth2 client with the refresh token
    const clientId = process.env.GOOGLE_CLIENT_ID!;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET!;
    const redirectUri = process.env.GOOGLE_REDIRECT_URI!;

    const oauth2Client = new google.auth.OAuth2(clientId, clientSecret, redirectUri);
    oauth2Client.setCredentials({ refresh_token: refreshToken });

    // Refresh the access token
    let accessToken: string;
    try {
      const { credentials } = await oauth2Client.refreshAccessToken();
      accessToken = credentials.access_token!;
    } catch (refreshError) {
      console.error('Google token refresh failed:', refreshError);
      return NextResponse.json({
        error: 'Google authorization expired. Please reconnect your Google account.',
        code: 'RECONNECT_NEEDED',
        authUrl: '/api/collaboration/chat/google-meet/auth',
      }, { status: 403 });
    }

    // Call Google Meet REST API to create a space (meeting)
    const meetResponse = await fetch('https://meet.googleapis.com/v2/spaces', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    });

    if (!meetResponse.ok) {
      const meetError = await meetResponse.text();
      console.error('Google Meet API error:', meetResponse.status, meetError);
      return NextResponse.json({
        error: `Google Meet API error: ${meetResponse.status}`,
        details: meetError.substring(0, 200),
      }, { status: 502 });
    }

    const meetData = await meetResponse.json();
    const meetingUri = meetData.meetingUri || meetData.meetingCode;

    if (!meetingUri) {
      return NextResponse.json({ error: 'Google Meet did not return a meeting URL' }, { status: 502 });
    }

    // Construct the full Google Meet URL
    const meetUrl = meetingUri.startsWith('http') ? meetingUri : `https://meet.google.com/${meetingUri}`;

    // Post the meeting link as a chat message
    const messageBody = `📎 Join Google Meet: ${meetUrl}`;
    const message = await db.chatMessage.create({
      data: {
        roomId,
        senderId: employee.id,
        body: messageBody,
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

    // Broadcast the message via real-time service
    try {
      const broadcastUrl = process.env.CHAT_REALTIME_URL;
      const broadcastSecret = process.env.CHAT_BROADCAST_SECRET || 'chat-broadcast-secret-dev';
      if (broadcastUrl) {
        const members = await db.chatRoomMember.findMany({
          where: { roomId, userId: { not: employee.id } },
          select: { userId: true },
        });
        const recipientIds = members.map((m) => m.userId);
        const senderName = `${employee.firstName} ${employee.lastName}`.trim();

        await fetch(`${broadcastUrl}/broadcast`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-internal-secret': broadcastSecret },
          body: JSON.stringify({
            event: 'message:new',
            roomId,
            payload: {
              id: message.id,
              roomId,
              senderId: employee.id,
              body: message.body,
              createdAt: message.createdAt,
              sender: message.sender,
              attachments: null,
              isEdited: false,
              isDeleted: false,
            },
          }),
        }).catch(() => null);

        await fetch(`${broadcastUrl}/broadcast`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-internal-secret': broadcastSecret },
          body: JSON.stringify({
            event: 'notification:new',
            recipientIds,
            payload: {
              roomId,
              senderId: employee.id,
              senderName,
              senderAvatar: employee.avatar || null,
              messagePreview: 'Google Meet link shared',
            },
          }),
        }).catch(() => null);
      }
    } catch { /* best-effort */ }

    return NextResponse.json({
      ok: true,
      meetingUri: meetUrl,
      messageId: message.id,
    });
  } catch (error) {
    console.error('Google Meet create error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
