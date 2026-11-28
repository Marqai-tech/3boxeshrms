import { NextResponse } from "next/server";
import { ensureSeed, loadAll } from "@/lib/hrms/server";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await ensureSeed();
    const data = await loadAll();
    return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("bootstrap failed:", err);
    return NextResponse.json({ error: "Failed to load workspace data" }, { status: 500 });
  }
}
