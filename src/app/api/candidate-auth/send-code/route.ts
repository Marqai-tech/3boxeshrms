import { NextRequest, NextResponse } from "next/server";
import { deliverVerificationCode, normalizeEmail } from "@/lib/hrms/portal";

export const dynamic = "force-dynamic";

/**
 * Resend the verification email. Delivery ALWAYS succeeds when an active code
 * exists — within the 30s cooldown the same code is re-delivered (reused=true),
 * so candidates never get stuck behind "please wait" errors. The UI shows a
 * live countdown based on cooldownSec.
 */
export async function POST(req: NextRequest) {
  try {
    const { email } = (await req.json()) as { email?: string };
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalizeEmail(email))) {
      return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
    }

    const result = await deliverVerificationCode(normalizeEmail(email));
    if (!result.ok) {
      return NextResponse.json(
        { error: result.error, retryAfterSec: result.cooldownSec },
        { status: 429 },
      );
    }

    return NextResponse.json({
      ok: true,
      devCode: result.delivery.code,
      expiresAt: result.delivery.expiresAt.toISOString(),
      cooldownSec: result.delivery.cooldownSec,
      reused: result.delivery.reused,
    });
  } catch (err) {
    console.error("send-code failed:", err);
    return NextResponse.json({ error: "Could not send the code. Please try again." }, { status: 500 });
  }
}
