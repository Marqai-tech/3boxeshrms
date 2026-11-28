import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { SESSION_COOKIE, getSessionCandidate, markEmailVerified, verifyCode } from "@/lib/hrms/portal";

export const dynamic = "force-dynamic";

/** Check the 6-digit code and flip the candidate's emailVerified flag. */
export async function POST(req: NextRequest) {
  try {
    const { email, code } = (await req.json()) as { email?: string; code?: string };
    if (!email || !code) {
      return NextResponse.json({ error: "Enter the 6-digit code from your email." }, { status: 400 });
    }

    const result = await verifyCode(email, code);
    if (!result.ok) {
      const status = result.kind === "too_many" ? 429 : result.kind === "no_code" ? 409 : 400;
      return NextResponse.json({ error: result.error, code: result.kind }, { status });
    }

    await markEmailVerified(email);

    // Keep the session in sync with the freshly verified candidate.
    const sessionCandidate = await getSessionCandidate(req.cookies.get(SESSION_COOKIE)?.value);
    const candidate = sessionCandidate?.email === email.toLowerCase()
      ? sessionCandidate
      : await db.candidate.findUnique({ where: { email: email.toLowerCase() } });

    return NextResponse.json({
      ok: true,
      candidate: candidate
        ? {
            id: candidate.id,
            name: candidate.name,
            email: candidate.email,
            phone: candidate.phone,
            title: candidate.title,
            emailVerified: true,
          }
        : null,
    });
  } catch (err) {
    console.error("verify failed:", err);
    return NextResponse.json({ error: "Verification failed. Please try again." }, { status: 500 });
  }
}
