import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { toOffer } from "@/lib/hrms/server";
import { offerActionLabel, type OfferAction, type OfferHistoryEntry, type OfferStatus } from "@/lib/hrms/offers";

export const dynamic = "force-dynamic";

type Action = OfferAction;

interface PatchBody {
  action: Action;
}

/** Allowed status transitions — the real state machine (the UI only offers these buttons). */
const TRANSITIONS: Record<Action, { from: OfferStatus[]; to: OfferStatus; extendExpiryDays?: number }> = {
  send_approval: { from: ["draft"], to: "in_approval" },
  approve_send: { from: ["in_approval"], to: "sent" },
  reject: { from: ["in_approval"], to: "declined" },
  accept: { from: ["sent"], to: "accepted" },
  decline: { from: ["sent"], to: "declined" },
  reopen: { from: ["declined"], to: "draft" },
  resend: { from: ["expired"], to: "sent", extendExpiryDays: 14 },
};

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const row = await db.offer.findUnique({ where: { id } });
  if (!row) return NextResponse.json({ error: "Offer not found." }, { status: 404 });
  return NextResponse.json(toOffer(row as unknown as Record<string, unknown>));
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const body = (await req.json()) as PatchBody;
    const row = await db.offer.findUnique({ where: { id } });
    if (!row) return NextResponse.json({ error: "Offer not found." }, { status: 404 });

    const rule = TRANSITIONS[body.action];
    if (!rule) return NextResponse.json({ error: "Unknown action." }, { status: 400 });
    if (!rule.from.includes(row.status as OfferStatus)) {
      return NextResponse.json({ error: "This offer is not in a state for that action." }, { status: 400 });
    }

    const history = JSON.parse(row.history || "[]") as OfferHistoryEntry[];
    const actor =
      body.action === "accept" || body.action === "decline"
        ? row.candidate
        : body.action === "approve_send"
          ? "Finance Team (approved)"
          : body.action === "resend"
            ? "Priya Sharma (HR Lead) — re-sent"
            : body.action === "reject"
              ? "Finance Team (rejected)"
              : "Priya Sharma (HR Lead)";
    history.push({ action: offerActionLabel(body.action), actor, at: new Date().toISOString() });

    const expiryDate =
      rule.extendExpiryDays && rule.extendExpiryDays > 0
        ? new Date(Date.now() + rule.extendExpiryDays * 86400000)
        : row.expiryDate;

    const updated = await db.offer.update({
      where: { id },
      data: { status: rule.to, expiryDate, history: JSON.stringify(history) },
    });
    return NextResponse.json(toOffer(updated as unknown as Record<string, unknown>));
  } catch (err) {
    console.error("offer patch failed:", err);
    return NextResponse.json({ error: "Failed to update the offer." }, { status: 500 });
  }
}
