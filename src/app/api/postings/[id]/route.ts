import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { toPosting } from "@/lib/hrms/server";

export const dynamic = "force-dynamic";

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const body = (await req.json()) as { status: "open" | "paused" | "closed" };
    if (!["open", "paused", "closed"].includes(body.status)) {
      return NextResponse.json({ error: "Invalid posting status." }, { status: 400 });
    }
    const updated = await db.jobPosting.update({ where: { id }, data: { status: body.status } });
    return NextResponse.json(toPosting(updated as unknown as Record<string, unknown>));
  } catch (err) {
    console.error("posting patch failed:", err);
    return NextResponse.json({ error: "Failed to update posting." }, { status: 500 });
  }
}
