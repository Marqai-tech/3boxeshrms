import { NextRequest, NextResponse } from 'next/server';
import { getPlatformDb } from '@/lib/tenant-db';
import { verifyToken } from '@/lib/auth';
import { google } from 'googleapis';

/**
 * GET /api/collaboration/chat/google-meet/callback?code=xxx&state=xxx
 *
 * Google redirects here after the admin grants permission for the company
 * organizer account. We exchange the code for tokens and store the refresh
 * token in the admin user's record (User.googleRefreshToken).
 *
 * The create endpoint looks for ANY admin's refresh token to use as the
 * company-wide token for creating meetings.
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const code = searchParams.get('code');
    const state = searchParams.get('state');
    const error = searchParams.get('error');

    if (error) {
      return NextResponse.redirect(new URL('/collaboration/chat?google_error=' + encodeURIComponent(error), request.url));
    }
    if (!code || !state) {
      return NextResponse.redirect(new URL('/collaboration/chat?google_error=missing_code', request.url));
    }

    // Verify the JWT token from state (must be an admin)
    const decoded = await verifyToken(state);
    if (!decoded) {
      return NextResponse.redirect(new URL('/collaboration/chat?google_error=invalid_token', request.url));
    }

    const adminRoles = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin'];
    if (!adminRoles.includes(decoded.role as string)) {
      return NextResponse.redirect(new URL('/collaboration/chat?google_error=not_admin', request.url));
    }

    const clientId = process.env.GOOGLE_CLIENT_ID!;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET!;
    const redirectUri = process.env.GOOGLE_REDIRECT_URI!;

    const oauth2Client = new google.auth.OAuth2(clientId, clientSecret, redirectUri);

    // Exchange the authorization code for tokens
    const { tokens } = await oauth2Client.getToken(code);

    if (!tokens.refresh_token) {
      return NextResponse.redirect(new URL('/collaboration/chat?google_error=no_refresh_token', request.url));
    }

    // Store the refresh token in the admin's User record
    // This becomes the "company Google account" token — any user can create meetings
    const platformDb = getPlatformDb();

    try {
      await platformDb.$executeRawUnsafe(`ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "googleRefreshToken" TEXT`);
    } catch { /* column might already exist */ }

    await platformDb.$executeRawUnsafe(
      `UPDATE "User" SET "googleRefreshToken" = $1 WHERE "id" = $2`,
      tokens.refresh_token, decoded.userId
    );

    return NextResponse.redirect(new URL('/collaboration/chat?google_connected=true', request.url));
  } catch (error) {
    console.error('Google Meet callback error:', error);
    return NextResponse.redirect(new URL('/collaboration/chat?google_error=callback_failed', request.url));
  }
}
