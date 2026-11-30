import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function DELETE(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const row = await db.offerTemplate.findUnique({ where: { id } });
  if (!row) return NextResponse.json({ error: "Template not found." }, { status: 404 });
  await db.offerTemplate.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
