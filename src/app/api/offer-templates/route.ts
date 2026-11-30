import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { toOfferTemplate } from "@/lib/hrms/server";
import { DEFAULT_BENEFITS, type NewTemplateInput } from "@/lib/hrms/offer-templates";

export const dynamic = "force-dynamic";

function nextCode(existing: string[], prefix: string): string {
  let max = 0;
  for (const id of existing) {
    const m = new RegExp(`^${prefix}-(\\d+)$`).exec(id);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return `${prefix}-${String(max + 1).padStart(3, "0")}`;
}

export async function GET() {
  const rows = await db.offerTemplate.findMany({ orderBy: { createdAt: "desc" } });
  return NextResponse.json(
    rows.map((t) => toOfferTemplate(t as unknown as Record<string, unknown>)),
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as Partial<NewTemplateInput>;

    // ── server-side validation (the form validates too; this is the source of truth)
    const errors: Record<string, string> = {};
    if (!body.name?.trim()) errors.name = "Template name is required.";
    if (!body.position?.trim()) errors.position = "Position is required.";
    if (!body.department?.trim()) errors.department = "Department is required.";
    if (!body.fixed?.trim() || !/^\d*\.?\d+$/.test(body.fixed.trim())) errors.fixed = "Enter a number, e.g. 8.2.";
    if (body.variable?.trim() && !/^\d*\.?\d+$/.test(body.variable.trim())) errors.variable = "Enter a number, e.g. 1.3.";
    if (!body.validDays?.trim() || !/^\d+$/.test(body.validDays.trim()) || parseInt(body.validDays, 10) <= 0)
      errors.validDays = "Enter whole days, e.g. 14.";
    if (!body.location?.trim()) errors.location = "Location is required.";
    if (Object.keys(errors).length > 0) {
      return NextResponse.json({ error: "Please fix the highlighted fields.", fields: errors }, { status: 400 });
    }

    const existingIds = (await db.offerTemplate.findMany({ select: { id: true } })).map((r) => r.id);
    const created = await db.offerTemplate.create({
      data: {
        id: nextCode(existingIds, "TPL"),
        name: body.name!.trim(),
        position: body.position!.trim(),
        department: body.department!.trim(),
        fixed: body.fixed!.trim(),
        variable: body.variable?.trim() ? body.variable.trim() : "0",
        benefits: body.benefits?.trim() || DEFAULT_BENEFITS,
        validDays: parseInt(body.validDays!, 10) || 14,
        location: body.location!.trim(),
        clauses: body.clauses?.trim() ?? "",
        usageCount: 0,
      },
    });

    return NextResponse.json(toOfferTemplate(created as unknown as Record<string, unknown>), { status: 201 });
  } catch (err) {
    console.error("template create failed:", err);
    return NextResponse.json({ error: "Failed to create the template." }, { status: 500 });
  }
}
