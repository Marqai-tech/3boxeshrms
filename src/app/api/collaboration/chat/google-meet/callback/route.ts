import { NextRequest, NextResponse } from 'next/server';
import { getDb, getPlatformDb } from '@/lib/tenant-db';
import { verifyToken } from '@/lib/auth';
import { google } from 'googleapis';

/**
 * GET /api/collaboration/chat/google-meet/callback?code=xxx&state=xxx
 *
 * Google redirects here after the user grants permission.
 * We exchange the code for tokens and store them in the User table
 * (googleRefreshToken column).
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const code = searchParams.get('code');
    const state = searchParams.get('state'); // This is the JWT token
    const error = searchParams.get('error');

    if (error) {
      return NextResponse.redirect(new URL('/collaboration/chat?google_error=' + encodeURIComponent(error), request.url));
    }
    if (!code || !state) {
      return NextResponse.redirect(new URL('/collaboration/chat?google_error=missing_code', request.url));
    }

    // Verify the JWT token from state
    const decoded = await verifyToken(state);
    if (!decoded) {
      return NextResponse.redirect(new URL('/collaboration/chat?google_error=invalid_token', request.url));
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

    // Store the refresh token in the User table
    const db = await getDb(request);
    const platformDb = getPlatformDb();

    // Try to find the user in the tenant DB first, then platform DB
    let userDb = db;
    const tenantUser = await userDb.user.findUnique({ where: { id: decoded.userId } }).catch(() => null);
    if (!tenantUser) {
      userDb = platformDb;
    }

    // Store refresh token using raw SQL (the column may not exist in schema yet)
    try {
      await userDb.$executeRawUnsafe(
        `ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "googleRefreshToken" TEXT`
      );
    } catch { /* column might already exist */ }

    await userDb.$executeRawUnsafe(
      `UPDATE "User" SET "googleRefreshToken" = $1 WHERE "id" = $2`,
      tokens.refresh_token, decoded.userId
    );

    // Redirect back to the chat page with success
    return NextResponse.redirect(new URL('/collaboration/chat?google_connected=true', request.url));
  } catch (error) {
    console.error('Google Meet callback error:', error);
    return NextResponse.redirect(new URL('/collaboration/chat?google_error=callback_failed', request.url));
  }
}
