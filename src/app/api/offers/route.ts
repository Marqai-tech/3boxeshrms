import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { toOffer } from "@/lib/hrms/server";
import { DEFAULT_BENEFITS } from "@/lib/hrms/offer-templates";
import type { NewOfferInput } from "@/lib/hrms/offers";

export const dynamic = "force-dynamic";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function nextCode(existing: string[], prefix: string): string {
  let max = 0;
  for (const id of existing) {
    const m = new RegExp(`^${prefix}-(\\d+)$`).exec(id);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return `${prefix}-${String(max + 1).padStart(3, "0")}`;
}

export async function GET() {
  const rows = await db.offer.findMany({ orderBy: { updatedAt: "desc" } });
  return NextResponse.json(
    rows.map((o) => toOffer(o as unknown as Record<string, unknown>)),
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as Partial<NewOfferInput> & { templateId?: string | null };

    // ── server-side validation (the form validates too; this is the source of truth)
    const errors: Record<string, string> = {};
    if (!body.candidate?.trim()) errors.candidate = "Candidate name is required.";
    if (!body.email?.trim() || !EMAIL_RE.test(body.email.trim())) errors.email = "Enter a valid email address.";
    if (!body.position?.trim()) errors.position = "Position is required.";
    if (!body.fixed?.trim()) errors.fixed = "Fixed pay is required.";
    if (!body.joining?.trim() || Number.isNaN(new Date(body.joining).getTime())) errors.joining = "Choose a valid joining date.";
    if (!body.expiry?.trim() || Number.isNaN(new Date(body.expiry).getTime())) errors.expiry = "Choose a valid expiry date.";
    if (Object.keys(errors).length > 0) {
      return NextResponse.json({ error: "Please fix the highlighted fields.", fields: errors }, { status: 400 });
    }

    // ── build the display figures server-side (single source of truth)
    const fixedNum = parseFloat(String(body.fixed).replace(/[^\d.]/g, "")) || 0;
    const varNum = parseFloat(String(body.variable ?? "").replace(/[^\d.]/g, "")) || 0;
    const total = (fixedNum + varNum).toFixed(1).replace(/\.0$/, "");

    // template link — validates the template exists and counts its usage
    let templateId: string | null = null;
    if (body.templateId) {
      const tpl = await db.offerTemplate.findUnique({ where: { id: body.templateId } });
      if (tpl) {
        templateId = tpl.id;
        await db.offerTemplate.update({ where: { id: tpl.id }, data: { usageCount: { increment: 1 } } });
      }
    }

    const existingIds = (await db.offer.findMany({ select: { id: true } })).map((r) => r.id);
    const created = await db.offer.create({
      data: {
        id: nextCode(existingIds, "OFF-2026"),
        candidate: body.candidate!.trim(),
        email: body.email!.trim().toLowerCase(),
        position: body.position!.trim(),
        department: body.department?.trim() || "Finance — TechCorp Global",
        salary: `₹${total} LPA`,
        fixed: `₹${fixedNum} LPA`,
        variable: `₹${varNum} LPA`,
        benefits: body.benefits?.trim() || DEFAULT_BENEFITS,
        joiningDate: new Date(body.joining!),
        expiryDate: new Date(body.expiry!),
        location: body.location?.trim() || "Bangalore-Head Office — Bangalore",
        reqNumber: "REQ-2026-0113",
        status: "draft",
        notes: body.notes?.trim() ?? "",
        history: JSON.stringify([
          {
            action: "Offer created",
            actor: templateId ? "Priya Sharma (HR Lead) — from template" : "Priya Sharma (HR Lead)",
            at: new Date().toISOString(),
          },
        ]),
        templateId,
      },
    });

    return NextResponse.json(toOffer(created as unknown as Record<string, unknown>), { status: 201 });
  } catch (err) {
    console.error("offer create failed:", err);
    return NextResponse.json({ error: "Failed to create the offer." }, { status: 500 });
  }
}
