import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { toRequisition, toPosting } from "@/lib/hrms/server";
import { APPROVAL_CHAIN, type HistoryEntry } from "@/lib/hrms/types";

export const dynamic = "force-dynamic";

type Action = "submit" | "approve" | "reject" | "createPosting";

interface PatchBody {
  action: Action;
  note?: string;
}

function rowToJson(r: Record<string, unknown>) {
  return {
    history: JSON.parse((r.history as string) || "[]") as HistoryEntry[],
    rounds: JSON.parse((r.rounds as string) || "[]"),
    skills: JSON.parse((r.skills as string) || "[]"),
  };
}

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const row = await db.requisition.findUnique({ where: { id } });
  if (!row) return NextResponse.json({ error: "Requisition not found." }, { status: 404 });
  return NextResponse.json(toRequisition(row as unknown as Record<string, unknown>));
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const body = (await req.json()) as PatchBody;
    const row = await db.requisition.findUnique({ where: { id } });
    if (!row) return NextResponse.json({ error: "Requisition not found." }, { status: 404 });

    const r = row as unknown as Record<string, unknown>;
    const { history } = rowToJson(r);
    const now = new Date().toISOString();
    const actor = "Priya Sharma";
    const status = r.status as string;
    const currentStep = r.currentStep as number;

    switch (body.action) {
      case "submit": {
        if (status !== "draft") {
          return NextResponse.json({ error: "Only draft requisitions can be submitted." }, { status: 400 });
        }
        history.push({ action: "submitted", actor: `${actor} (HR Lead)`, at: now });
        const updated = await db.requisition.update({
          where: { id },
          data: { status: "pending", currentStep: 0, history: JSON.stringify(history) },
        });
        return NextResponse.json(toRequisition(updated as unknown as Record<string, unknown>));
      }

      case "approve": {
        if (status !== "pending") {
          return NextResponse.json({ error: "Only pending requisitions can be approved." }, { status: 400 });
        }
        const step = APPROVAL_CHAIN[currentStep];
        if (!step) {
          return NextResponse.json({ error: "Requisition is already fully approved." }, { status: 400 });
        }
        history.push({
          action: "approved",
          actor: step.approver,
          note: body.note?.trim() || undefined,
          at: now,
        });
        const nextStep = currentStep + 1;
        const fullyApproved = nextStep >= APPROVAL_CHAIN.length;
        const updated = await db.requisition.update({
          where: { id },
          data: {
            status: fullyApproved ? "approved" : "pending",
            currentStep: nextStep,
            history: JSON.stringify(history),
          },
        });
        return NextResponse.json(toRequisition(updated as unknown as Record<string, unknown>));
      }

      case "reject": {
        if (status !== "pending") {
          return NextResponse.json({ error: "Only pending requisitions can be rejected." }, { status: 400 });
        }
        const step = APPROVAL_CHAIN[currentStep];
        history.push({
          action: "rejected",
          actor: step?.approver ?? "Approver",
          note: body.note?.trim() || undefined,
          at: now,
        });
        const updated = await db.requisition.update({
          where: { id },
          data: { status: "rejected", currentStep, history: JSON.stringify(history) },
        });
        return NextResponse.json(toRequisition(updated as unknown as Record<string, unknown>));
      }

      case "createPosting": {
        if (status !== "approved") {
          return NextResponse.json(
            { error: "A job posting can only be created for an approved requisition." },
            { status: 400 },
          );
        }
        const existing = await db.jobPosting.findFirst({ where: { requisitionId: id } });
        if (existing) {
          return NextResponse.json(
            { requisition: toRequisition(row as unknown as Record<string, unknown>), posting: toPosting(existing as unknown as Record<string, unknown>), duplicate: true },
            { status: 200 },
          );
        }
        const posting = await db.jobPosting.create({
          data: {
            requisitionId: id,
            reqNumber: r.reqNumber as string,
            title: r.title as string,
            department: r.department as string,
            company: (r.company as string) || "TechCorp Global",
            openings: r.vacancies as number,
            employmentType: (r.employmentType as string) || "full-time",
            location: (r.location as string) ?? null,
            grade: (r.grade as string) ?? null,
            status: "open",
          },
        });
        history.push({ action: "job_posting_created", actor: `${actor} (HR Lead)`, at: now });
        await db.requisition.update({ where: { id }, data: { history: JSON.stringify(history) } });
        return NextResponse.json(
          { requisition: toRequisition(row as unknown as Record<string, unknown>), posting: toPosting(posting as unknown as Record<string, unknown>) },
          { status: 201 },
        );
      }

      default:
        return NextResponse.json({ error: "Unknown action." }, { status: 400 });
    }
  } catch (err) {
    console.error("requisition patch failed:", err);
    return NextResponse.json({ error: "Failed to update requisition." }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const row = await db.requisition.findUnique({ where: { id } });
  if (!row) return NextResponse.json({ error: "Requisition not found." }, { status: 404 });
  if (row.status !== "draft") {
    return NextResponse.json({ error: "Only draft requisitions can be deleted." }, { status: 400 });
  }
  await db.requisition.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
