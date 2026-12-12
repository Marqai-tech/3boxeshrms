import { NextRequest, NextResponse } from 'next/server';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';
import { google } from 'googleapis';

/**
 * GET /api/collaboration/chat/google-meet/connect
 *
 * Admin-only endpoint. Generates the Google OAuth consent URL for the
 * dedicated company organizer account. Only super_admin / tenant_admin
 * / ceo / admin / hr_admin can access this.
 *
 * After consent, Google redirects to /api/collaboration/chat/google-meet/callback
 * where the refresh token is stored in a platform-level setting (not per-user).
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

    // Admin-only
    const adminRoles = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin'];
    if (!adminRoles.includes(decoded.role as string)) {
      return NextResponse.json({ error: 'Only HR/Admin can connect the company Google account.' }, { status: 403 });
    }

    const clientId = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
    const redirectUri = process.env.GOOGLE_REDIRECT_URI;

    if (!clientId || !clientSecret || !redirectUri) {
      return NextResponse.json({
        error: 'Google Meet is not configured. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REDIRECT_URI in Vercel environment variables.',
      }, { status: 500 });
    }

    const oauth2Client = new google.auth.OAuth2(clientId, clientSecret, redirectUri);

    const authUrl = oauth2Client.generateAuthUrl({
      access_type: 'offline',
      scope: ['https://www.googleapis.com/auth/meetings.space.created'],
      prompt: 'consent', // Force consent to get a refresh token
      state: token, // Pass the JWT so callback can verify the admin
      // The admin should sign in with the dedicated company organizer account
      // (e.g. meetings@yourcompany.com) — not their personal Gmail
    });

    return NextResponse.json({ authUrl });
  } catch (error) {
    console.error('Google Meet connect error:', error);
    return NextResponse.json({ error: 'Failed to generate OAuth URL' }, { status: 500 });
  }
}
