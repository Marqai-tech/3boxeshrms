import { NextRequest, NextResponse } from 'next/server';
import { verifyToken } from '@/lib/auth';
import { google } from 'googleapis';

/**
 * GET /api/collaboration/chat/google-meet/auth
 * Returns the Google OAuth consent URL for the frontend to redirect to.
 *
 * Required env vars:
 * - GOOGLE_CLIENT_ID
 * - GOOGLE_CLIENT_SECRET
 * - GOOGLE_REDIRECT_URI
 */
export async function GET(request: NextRequest) {
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid token' }, { status: 401 });

    const clientId = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
    const redirectUri = process.env.GOOGLE_REDIRECT_URI;

    if (!clientId || !clientSecret || !redirectUri) {
      return NextResponse.json({
        error: 'Google Meet is not configured. Ask your admin to set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REDIRECT_URI.',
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

// Import at top level — needed for getTokenFromHeaders
import { getTokenFromHeaders } from '@/lib/auth';
