import { NextRequest, NextResponse } from 'next/server';
import { getDb, getPlatformDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';
import { ensureChatSchema } from '@/lib/chat-schema';
import { google } from 'googleapis';
import { JWT } from 'google-auth-library';

/**
 * POST /api/collaboration/chat/google-meet/create
 * Body: { roomId }
 *
 * Creates a Google Meet meeting and posts the link in chat.
 *
 * TWO MODES (auto-detected from env vars):
 *
 * Mode A — Company Service Account (preferred):
 *   Uses GOOGLE_SERVICE_ACCOUNT_EMAIL + GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY
 *   with domain-wide delegation to impersonate a dedicated company meeting
 *   account (e.g. meetings@yourcompany.com). Requires Workspace super admin
 *   to grant the meetings.space.created scope to the service account.
 *   No per-user OAuth needed — any HRMS user can create meetings instantly.
 *
 * Mode B — Per-User OAuth (fallback):
 *   Uses GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET + GOOGLE_REDIRECT_URI.
 *   Each user must connect their Google account once via OAuth consent.
 *   The refresh token is stored in User.googleRefreshToken.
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

    // ─── Get an access token (Mode A or Mode B) ───
    let accessToken: string;

    const serviceAccountEmail = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
    const serviceAccountKey = process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY;
    const delegatedEmail = process.env.GOOGLE_MEET_DELEGATED_EMAIL; // e.g. meetings@company.com

    if (serviceAccountEmail && serviceAccountKey && delegatedEmail) {
      // ─── Mode A: Service Account with domain-wide delegation ───
      try {
        const jwtClient = new JWT({
          email: serviceAccountEmail,
          key: serviceAccountKey.replace(/\\n/g, '\n'),
          scopes: ['https://www.googleapis.com/auth/meetings.space.created'],
          subject: delegatedEmail, // impersonate the dedicated meeting account
        });
        await jwtClient.authorize();
        accessToken = jwtClient.credentials.access_token!;
      } catch (serviceError) {
        console.error('Service account auth failed:', serviceError);
        return NextResponse.json({
          error: 'Google service account authentication failed. Check GOOGLE_SERVICE_ACCOUNT_EMAIL, GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY, and GOOGLE_MEET_DELEGATED_EMAIL. Ensure domain-wide delegation is configured in Google Workspace Admin Console.',
        }, { status: 500 });
      }
    } else {
      // ─── Mode B: Per-user OAuth ───
      const clientId = process.env.GOOGLE_CLIENT_ID;
      const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
      const redirectUri = process.env.GOOGLE_REDIRECT_URI;

      if (!clientId || !clientSecret || !redirectUri) {
        return NextResponse.json({
          error: 'Google Meet is not configured. An admin must set either service account credentials (GOOGLE_SERVICE_ACCOUNT_EMAIL + GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY + GOOGLE_MEET_DELEGATED_EMAIL) or OAuth credentials (GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET + GOOGLE_REDIRECT_URI).',
          code: 'NOT_CONFIGURED',
        }, { status: 500 });
      }

      // Get the user's stored Google refresh token
      let userDb = db;
      const tenantUser = await userDb.user.findUnique({ where: { id: decoded.userId } }).catch(() => null);
      if (!tenantUser) userDb = platformDb;

      try {
        await userDb.$executeRawUnsafe(`ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "googleRefreshToken" TEXT`);
      } catch { /* ignore */ }

      const userRows = await userDb.$queryRawUnsafe(
        `SELECT "googleRefreshToken" FROM "User" WHERE "id" = $1 LIMIT 1`, decoded.userId
      ) as Array<Record<string, unknown>>;

      const refreshToken = userRows?.[0]?.googleRefreshToken as string | null;

      if (!refreshToken) {
        return NextResponse.json({
          error: 'Your Google account is not connected. Click the Google Meet button again to sign in with Google.',
          code: 'NOT_CONNECTED',
        }, { status: 403 });
      }

      const oauth2Client = new google.auth.OAuth2(clientId, clientSecret, redirectUri);
      oauth2Client.setCredentials({ refresh_token: refreshToken });

      try {
        const { credentials } = await oauth2Client.refreshAccessToken();
        accessToken = credentials.access_token!;
      } catch {
        return NextResponse.json({
          error: 'Google authorization expired. Please reconnect your Google account.',
          code: 'RECONNECT_NEEDED',
        }, { status: 403 });
      }
    }

    // ─── Create the Google Meet space ───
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
        error: `Google Meet API returned ${meetResponse.status}.`,
        details: meetError.substring(0, 300),
      }, { status: 502 });
    }

    const meetData = await meetResponse.json();
    const meetingUri = meetData.meetingUri || meetData.meetingCode;

    if (!meetingUri) {
      return NextResponse.json({ error: 'Google Meet did not return a meeting URL' }, { status: 502 });
    }

    const meetUrl = meetingUri.startsWith('http') ? meetingUri : `https://meet.google.com/${meetingUri}`;

    // ─── Post the meeting link as a chat message ───
    const messageBody = `Join Google Meet: ${meetUrl}`;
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

    await db.chatRoom.update({ where: { id: roomId }, data: { lastMessageAt: new Date() } });

    // Broadcast via real-time service (best-effort)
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
            event: 'message:new', roomId,
            payload: { id: message.id, roomId, senderId: employee.id, body: message.body, createdAt: message.createdAt, sender: message.sender, attachments: null, isEdited: false, isDeleted: false },
          }),
        }).catch(() => null);

        await fetch(`${broadcastUrl}/broadcast`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-internal-secret': broadcastSecret },
          body: JSON.stringify({
            event: 'notification:new', recipientIds,
            payload: { roomId, senderId: employee.id, senderName, senderAvatar: employee.avatar || null, messagePreview: 'Google Meet link shared' },
          }),
        }).catch(() => null);
      }
    } catch { /* best-effort */ }

    return NextResponse.json({ ok: true, meetingUri: meetUrl, messageId: message.id });
  } catch (error) {
    console.error('Google Meet create error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
