import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { ensureSeed, toRequisition, loadAll } from "@/lib/hrms/server";
import type { HistoryEntry } from "@/lib/hrms/types";

export const dynamic = "force-dynamic";

interface CreateBody {
  title?: string;
  department?: string;
  positionType?: string;
  vacancies?: number;
  employmentType?: string;
  priority?: string;
  budget?: string;
  grade?: string;
  location?: string;
  shiftTimings?: string;
  skills?: string[];
  experience?: string;
  qualification?: string;
  closingDate?: string;
  rounds?: { name: string; type: string }[];
  submit?: boolean; // false → Save as Draft, true → Submit for Approval
}

async function nextReqNumber(): Promise<string> {
  const year = new Date().getFullYear();
  const rows = await db.requisition.findMany({ select: { reqNumber: true } });
  let max = 100;
  for (const r of rows) {
    const m = /^REQ-(\d{4})-(\d+)$/.exec(r.reqNumber);
    if (m && Number(m[2]) > max) max = Number(m[2]);
  }
  return `REQ-${year}-${String(max + 1).padStart(4, "0")}`;
}

export async function GET() {
  await ensureSeed();
  const data = await loadAll();
  return NextResponse.json(data.requisitions, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as CreateBody;

    if (!body.title?.trim()) {
      return NextResponse.json({ error: "Position / designation is required." }, { status: 400 });
    }
    if (!body.department?.trim()) {
      return NextResponse.json({ error: "Department is required." }, { status: 400 });
    }
    if (!body.vacancies || body.vacancies < 1) {
      return NextResponse.json({ error: "Vacancies must be at least 1." }, { status: 400 });
    }
    if (!body.budget?.trim()) {
      return NextResponse.json({ error: "Budget is required." }, { status: 400 });
    }
    if (!body.skills || body.skills.length === 0) {
      return NextResponse.json({ error: "Add at least one required skill." }, { status: 400 });
    }
    if (!body.rounds || body.rounds.length === 0) {
      return NextResponse.json({ error: "Add at least one interview round." }, { status: 400 });
    }

    const submit = body.submit === true;
    const now = new Date().toISOString();
    const history: HistoryEntry[] = [
      { action: "created", actor: "Priya Sharma (HR Lead)", at: now },
    ];
    if (submit) {
      history.push({ action: "submitted", actor: "Priya Sharma (HR Lead)", at: now });
    }

    const created = await db.requisition.create({
      data: {
        reqNumber: await nextReqNumber(),
        title: body.title.trim(),
        department: body.department,
        positionType: body.positionType ?? "new",
        vacancies: body.vacancies,
        employmentType: body.employmentType ?? "full-time",
        priority: body.priority ?? "medium",
        budget: body.budget?.trim() || null,
        grade: body.grade || null,
        location: body.location || null,
        shiftTimings: body.shiftTimings || null,
        skills: JSON.stringify(body.skills),
        experience: body.experience?.trim() || null,
        qualification: body.qualification?.trim() || null,
        closingDate: body.closingDate || null,
        status: submit ? "pending" : "draft",
        currentStep: submit ? 0 : 0,
        rounds: JSON.stringify(body.rounds),
        history: JSON.stringify(history),
      },
    });

    return NextResponse.json(toRequisition(created as unknown as Record<string, unknown>), { status: 201 });
  } catch (err) {
    console.error("create requisition failed:", err);
    return NextResponse.json({ error: "Failed to create requisition." }, { status: 500 });
  }
}
