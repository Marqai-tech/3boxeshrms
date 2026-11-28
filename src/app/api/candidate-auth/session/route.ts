import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE, getSessionCandidate } from "@/lib/hrms/portal";
import type { PortalSession } from "@/lib/hrms/types";

export const dynamic = "force-dynamic";

/** Current Candidate Portal session (null when signed out). */
export async function GET(req: NextRequest) {
  try {
    const candidate = await getSessionCandidate(req.cookies.get(SESSION_COOKIE)?.value);
    if (!candidate) return NextResponse.json({ candidate: null });
    const session: PortalSession = {
      id: candidate.id,
      name: candidate.name,
      email: candidate.email,
      phone: candidate.phone,
      title: candidate.title,
      emailVerified: candidate.emailVerified,
    };
    return NextResponse.json({ candidate: session });
  } catch (err) {
    console.error("session lookup failed:", err);
    return NextResponse.json({ candidate: null });
  }
}
