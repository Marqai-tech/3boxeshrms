import { NextRequest, NextResponse } from 'next/server';
import { getDb, getPlatformDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';

/**
 * GET /api/collaboration/chat/google-meet/status
 *
 * Returns whether the company Google account is connected.
 * Checks both:
 * - Service account mode (GOOGLE_SERVICE_ACCOUNT_EMAIL configured)
 * - OAuth mode (refresh token stored in platform DB)
 *
 * Any authenticated user can check status.
 */
export async function GET(request: NextRequest) {
  try {
    const token = getTokenFromHeaders(request);
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const decoded = await verifyToken(token);
    if (!decoded) return NextResponse.json({ error: 'Invalid token' }, { status: 401 });

    // Check if service account is configured
    if (process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL && process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY && process.env.GOOGLE_MEET_DELEGATED_EMAIL) {
      return NextResponse.json({
        connected: true,
        mode: 'service_account',
        message: 'Company Google service account is configured. All users can create meetings.',
      });
    }

    // Check if OAuth refresh token exists in platform DB
    const platformDb = getPlatformDb();
    try {
      await platformDb.$executeRawUnsafe(`ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "googleRefreshToken" TEXT`);
    } catch { /* ignore */ }

    // Check if any admin has a stored refresh token (company account)
    const adminRoles = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin'];
    const result = await platformDb.$queryRawUnsafe(
      `SELECT "googleRefreshToken" FROM "User" WHERE "googleRefreshToken" IS NOT NULL AND "role" = ANY($1) LIMIT 1`,
      adminRoles
    ) as Array<Record<string, unknown>>;

    if (result && result.length > 0) {
      return NextResponse.json({
        connected: true,
        mode: 'oauth',
        message: 'Company Google account is connected via OAuth.',
      });
    }

    return NextResponse.json({
      connected: false,
      mode: 'none',
      message: 'Google Meet is not connected. An admin needs to connect the company Google account.',
    });
  } catch (error) {
    console.error('Google Meet status error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
