import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { SESSION_COOKIE, getSessionCandidate } from "@/lib/hrms/portal";
import { toApplication } from "@/lib/hrms/server";

export const dynamic = "force-dynamic";

/**
 * Apply to a job posting from the Candidate Portal.
 * - 401 AUTH_REQUIRED  → not signed in (UI opens the account creation screen)
 * - 403 EMAIL_UNVERIFIED → signed in but the email is not verified (UI opens verify step)
 * - 409 → already applied
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;

    const candidate = await getSessionCandidate(req.cookies.get(SESSION_COOKIE)?.value);
    if (!candidate) {
      return NextResponse.json(
        { error: "Create and verify a candidate account before applying.", code: "AUTH_REQUIRED" },
        { status: 401 },
      );
    }
    if (!candidate.emailVerified) {
      return NextResponse.json(
        { error: "Verify your email address before applying.", code: "EMAIL_UNVERIFIED" },
        { status: 403 },
      );
    }

    const posting = await db.jobPosting.findUnique({ where: { id } });
    if (!posting) {
      return NextResponse.json({ error: "This job no longer exists." }, { status: 404 });
    }
    if (posting.status !== "open") {
      return NextResponse.json({ error: "This posting is not open for applications." }, { status: 400 });
    }

    const duplicate = await db.application.findFirst({
      where: { candidateId: candidate.id, postingId: posting.id },
    });
    if (duplicate) {
      return NextResponse.json({ error: "You have already applied to this job.", code: "DUPLICATE" }, { status: 409 });
    }

    const application = await db.application.create({
      data: {
        candidateId: candidate.id,
        postingId: posting.id,
        requisitionId: posting.requisitionId,
        stage: "applied",
      },
    });

    // Portal applications always come from the candidate themselves.
    if (candidate.source !== "applied") {
      await db.candidate.update({ where: { id: candidate.id }, data: { source: "applied" } });
    }

    return NextResponse.json({
      application: toApplication(application as unknown as Record<string, unknown>),
      posting: { id: posting.id, title: posting.title },
    });
  } catch (err) {
    console.error("apply failed:", err);
    return NextResponse.json({ error: "Could not submit the application. Please try again." }, { status: 500 });
  }
}
