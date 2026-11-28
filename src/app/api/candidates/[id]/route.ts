import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { toCandidate } from "@/lib/hrms/server";
import { CANDIDATE_STATUSES, type CandidateStatus } from "@/lib/hrms/types";

export const dynamic = "force-dynamic";

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const body = (await req.json()) as {
      action: "addToTalentPool" | "removeFromTalentPool" | "setStatus";
      status?: string;
    };
    const row = await db.candidate.findUnique({ where: { id } });
    if (!row) return NextResponse.json({ error: "Candidate not found." }, { status: 404 });

    if (body.action === "setStatus") {
      const status = body.status as CandidateStatus | undefined;
      if (!status || !CANDIDATE_STATUSES.includes(status)) {
        return NextResponse.json({ error: "Invalid candidate status." }, { status: 400 });
      }
      const updated = await db.candidate.update({ where: { id }, data: { status } });
      return NextResponse.json(toCandidate(updated as unknown as Record<string, unknown>));
    }

    const inTalentPool = body.action === "addToTalentPool";
    const updated = await db.candidate.update({ where: { id }, data: { inTalentPool } });
    return NextResponse.json(toCandidate(updated as unknown as Record<string, unknown>));
  } catch (err) {
    console.error("candidate patch failed:", err);
    return NextResponse.json({ error: "Failed to update candidate." }, { status: 500 });
  }
}
