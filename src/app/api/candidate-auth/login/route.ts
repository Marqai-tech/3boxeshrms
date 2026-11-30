import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  SESSION_COOKIE,
  SESSION_TTL_DAYS,
  checkPassword,
  createSession,
  deliverVerificationCode,
  normalizeEmail,
} from "@/lib/hrms/portal";
import type { PortalDeliveryDTO, PortalSession } from "@/lib/hrms/types";

export const dynamic = "force-dynamic";

type Body = { email?: string; password?: string };

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as Body;
    const email = normalizeEmail(body.email ?? "");
    const password = body.password ?? "";

    const fieldErrors: Partial<Record<"email" | "password", string>> = {};
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) fieldErrors.email = "Enter a valid email address.";
    if (!password) fieldErrors.password = "Enter your password.";
    if (Object.keys(fieldErrors).length > 0) {
      return NextResponse.json({ error: "Please fix the highlighted fields.", fields: fieldErrors }, { status: 400 });
    }

    const candidate = await db.candidate.findUnique({ where: { email } });
    if (!candidate || !candidate.passwordHash || !checkPassword(password, candidate.passwordHash)) {
      return NextResponse.json(
        { error: "Email or password is incorrect.", fields: { password: "Email or password is incorrect." } },
        { status: 401 },
      );
    }

    const { token } = await createSession(candidate.id);
    const session: PortalSession = {
      id: candidate.id,
      name: candidate.name,
      email: candidate.email,
      phone: candidate.phone,
      title: candidate.title,
      emailVerified: candidate.emailVerified,
    };

    // Unverified account → deliver the code immediately so the verify step is ready.
    let verification: PortalDeliveryDTO | null = null;
    if (!candidate.emailVerified) {
      const delivery = await deliverVerificationCode(candidate.email);
      if (delivery.ok) {
        verification = {
          devCode: delivery.delivery.code,
          expiresAt: delivery.delivery.expiresAt.toISOString(),
          cooldownSec: delivery.delivery.cooldownSec,
          reused: delivery.delivery.reused,
        };
      }
    }

    const res = NextResponse.json({
      candidate: session,
      needsVerification: !candidate.emailVerified,
      verification,
    });
    res.cookies.set(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      expires: new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000),
    });
    return res;
  } catch (err) {
    console.error("candidate login failed:", err);
    return NextResponse.json({ error: "Could not sign in. Please try again." }, { status: 500 });
  }
}
