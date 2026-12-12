import { NextRequest, NextResponse } from 'next/server';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';
import { google } from 'googleapis';

/**
 * GET /api/collaboration/chat/google-meet/auth
 *
 * Returns the Google OAuth consent URL for per-user OAuth mode.
 *
 * NOTE: If the server is configured with a service account
 * (GOOGLE_SERVICE_ACCOUNT_EMAIL + GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY +
 * GOOGLE_MEET_DELEGATED_EMAIL), this endpoint is NOT needed — meetings
 * are created instantly without any per-user consent.
 *
 * This endpoint is only used in the fallback per-user OAuth mode.
 */
export async function GET(request: NextRequest) {
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid token' }, { status: 401 });

    // If service account is configured, no OAuth needed
    if (process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL && process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY && process.env.GOOGLE_MEET_DELEGATED_EMAIL) {
      return NextResponse.json({ serviceAccount: true, message: 'Service account is configured — no OAuth needed.' });
    }

    const clientId = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
    const redirectUri = process.env.GOOGLE_REDIRECT_URI;

    if (!clientId || !clientSecret || !redirectUri) {
      return NextResponse.json({
        error: 'Google Meet is not configured. An admin must set either service account credentials or OAuth credentials.',
      }, { status: 500 });
    }

    const oauth2Client = new google.auth.OAuth2(clientId, clientSecret, redirectUri);

    const authUrl = oauth2Client.generateAuthUrl({
      access_type: 'offline',
      scope: ['https://www.googleapis.com/auth/meetings.space.created'],
      prompt: 'consent',
      state: token,
    });

    return NextResponse.json({ authUrl });
  } catch (error) {
    console.error('Google Meet auth error:', error);
    return NextResponse.json({ error: 'Failed to start Google OAuth flow' }, { status: 500 });
  }
}
