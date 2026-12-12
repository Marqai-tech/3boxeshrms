import { NextRequest, NextResponse } from 'next/server';

/**
 * GET /api/collaboration/chat/google-meet/auth
 *
 * DEPRECATED — use /api/collaboration/chat/google-meet/connect instead.
 * The connect endpoint is admin-only and connects the company Google account.
 *
 * This endpoint is kept for backward compatibility but simply redirects
 * to the connect endpoint.
 */
export async function GET(request: NextRequest) {
  return NextResponse.json({
    error: 'Use /api/collaboration/chat/google-meet/connect instead. This endpoint is deprecated.',
    redirect: '/api/collaboration/chat/google-meet/connect',
  }, { status: 301 });
}
