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
 * THREE MODES (auto-detected from env vars):
 *
 * Mode A — Service Account with Domain-Wide Delegation (best):
 *   GOOGLE_SERVICE_ACCOUNT_EMAIL + GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY + GOOGLE_MEET_DELEGATED_EMAIL
 *   Impersonates a dedicated company account. No OAuth needed.
 *   Requires Workspace super admin to grant meetings.space.created scope.
 *
 * Mode B — Company OAuth (admin connects once):
 *   GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET + GOOGLE_REDIRECT_URI
 *   An admin connects the company Google account once via /connect.
 *   The refresh token is stored on the admin's User record.
 *   Any HRMS user can then create meetings — the server uses the
 *   admin's stored refresh token to generate access tokens.
 *
 * Mode C — Not configured:
 *   Returns an error telling the admin to set up Google Meet.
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

    // Verify chat membership
    const membership = await db.chatRoomMember.findUnique({
      where: { roomId_userId: { roomId, userId: employee.id } },
    }).catch(() => null);
    if (!membership) {
      return NextResponse.json({ error: 'Not a member of this chat' }, { status: 403 });
    }

    // ─── Get an access token ───
    let accessToken: string;

    const saEmail = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
    const saKey = process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY;
    const delegatedEmail = process.env.GOOGLE_MEET_DELEGATED_EMAIL;

    if (saEmail && saKey && delegatedEmail) {
      // ─── Mode A: Service Account with domain-wide delegation ───
      try {
        const jwtClient = new JWT({
          email: saEmail,
          key: saKey.replace(/\\n/g, '\n'),
          scopes: ['https://www.googleapis.com/auth/meetings.space.created'],
          subject: delegatedEmail,
        });
        await jwtClient.authorize();
        accessToken = jwtClient.credentials.access_token!;
      } catch (err) {
        console.error('Service account auth failed:', err);
        return NextResponse.json({
          error: 'Google service account authentication failed. Check credentials and domain-wide delegation settings.',
        }, { status: 500 });
      }
    } else {
      // ─── Mode B: Company OAuth (use admin's stored refresh token) ───
      const clientId = process.env.GOOGLE_CLIENT_ID;
      const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
      const redirectUri = process.env.GOOGLE_REDIRECT_URI;

      if (!clientId || !clientSecret || !redirectUri) {
        return NextResponse.json({
          error: 'Google Meet is not configured. An admin must set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI (or service account vars) in Vercel environment variables, then connect the company Google account.',
          code: 'NOT_CONFIGURED',
        }, { status: 500 });
      }

      // Find any admin's stored refresh token (the company account)
      try {
        await platformDb.$executeRawUnsafe(`ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "googleRefreshToken" TEXT`);
      } catch { /* ignore */ }

      const adminRoles = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin'];
      const adminRows = await platformDb.$queryRawUnsafe(
        `SELECT "id", "googleRefreshToken" FROM "User" WHERE "googleRefreshToken" IS NOT NULL AND "role" = ANY($1) LIMIT 1`,
        adminRoles
      ) as Array<Record<string, unknown>>;

      const refreshToken = adminRows?.[0]?.googleRefreshToken as string | null;

      if (!refreshToken) {
        return NextResponse.json({
          error: 'Company Google account is not connected. An admin must click "Connect Google Account" first.',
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
          error: 'Company Google authorization expired. An admin must reconnect the Google account.',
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

    // Broadcast via real-time service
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
