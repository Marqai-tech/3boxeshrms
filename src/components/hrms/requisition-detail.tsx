"use client";

import * as React from "react";
import { toast } from "sonner";
import {
  CalendarDays,
  FileText,
  IndianRupee,
  Layers,
  MapPin,
  ShieldCheck,
  Users,
} from "lucide-react";
import {
  Badge,
  BackBtn,
  Btn,
  Card,
  SkillChip,
  Timeline,
} from "./ui";
import {
  APPROVAL_CHAIN,
  fmtDate,
  fmtDateTime,
  isMyApprovalStep,
  priorityBadgeClass,
  statusBadgeClass,
  statusLabel,
  type HistoryEntry,
  type PostingRecord,
  type RequisitionRecord,
} from "@/lib/hrms/types";
import { cn } from "@/lib/utils";

interface Props {
  requisition: RequisitionRecord;
  posting: PostingRecord | null;
  onBack: () => void;
  onAction: (action: "approve" | "reject", note: string) => Promise<boolean>;
  onSubmit: () => Promise<boolean>;
  onDelete: () => Promise<boolean>;
  onCreatePosting: () => Promise<boolean>;
}

function Tile({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className="min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-2">
      <span className="block text-green-600">{icon}</span>
      <p className="mt-1 text-[10px] text-slate-500">{label}</p>
      <p className="break-words text-[12px] font-extrabold text-slate-900">{value}</p>
    </div>
  );
}

function DetailField({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-2">
      <p className="text-[10px] text-slate-500">{label}</p>
      <p className="mt-0.5 break-words text-[12px] font-bold text-slate-800">{value || "—"}</p>
    </div>
  );
}

const ACTION_LABELS: Record<string, string> = {
  created: "Created as draft",
  submitted: "Submitted by",
  approved: "Approved by",
  rejected: "Rejected by",
  job_posting_created: "Job posting created by",
};

function HistoryRow({ h }: { h: HistoryEntry }) {
  const base = ACTION_LABELS[h.action] ?? h.action;
  return (
    <div className="mx-2 my-1 rounded-md border border-slate-200 bg-white px-3 py-2 text-[10px] leading-relaxed text-slate-600">
      <span className="font-semibold text-slate-700">
        {base} <span className="text-slate-800">{h.actor}</span>
      </span>
      <span className="text-slate-400"> · {fmtDateTime(h.at)}</span>
      {h.note ? <p className="mt-1 break-words text-slate-500">Note: {h.note}</p> : null}
    </div>
  );
}

export function RequisitionDetail({
  requisition: r,
  posting,
  onBack,
  onAction,
  onSubmit,
  onDelete,
  onCreatePosting,
}: Props) {
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState<string | null>(null);
  const [showFull, setShowFull] = React.useState(true);
  const [histOpen, setHistOpen] = React.useState(true);

  const canAct = isMyApprovalStep(r);

  const timeline = React.useMemo(() => {
    const submittedIdx = r.history.findIndex((h) => h.action === "submitted");
    const steps: { label: string; state: "done" | "current" | "todo" }[] = [];
    steps.push({ label: "Submitted", state: submittedIdx >= 0 ? "done" : "current" });
    for (let i = 0; i < APPROVAL_CHAIN.length; i++) {
      const label = APPROVAL_CHAIN[i].label;
      if (r.status === "approved") steps.push({ label, state: "done" });
      else if (r.status === "pending") {
        if (i < r.currentStep) steps.push({ label, state: "done" });
        else if (i === r.currentStep) steps.push({ label, state: "current" });
        else steps.push({ label, state: "todo" });
      } else if (r.status === "rejected") {
        steps.push({ label, state: i <= r.currentStep ? "done" : "todo" });
      } else {
        steps.push({ label, state: "todo" });
      }
    }
    steps.push({ label: "Job Posting", state: r.status === "approved" ? "done" : "todo" });
    return steps;
  }, [r]);

  const act = async (action: "approve" | "reject") => {
    setBusy(action);
    const ok = await onAction(action, note.trim());
    setBusy(null);
    if (ok) {
      if (action === "approve") toast.success(`${r.reqNumber} approved.`);
      else toast.success(`${r.reqNumber} rejected.`);
      setNote("");
    }
  };

  const submit = async () => {
    setBusy("submit");
    const ok = await onSubmit();
    setBusy(null);
    if (ok) toast.success(`${r.reqNumber} submitted for approval.`);
  };

  const del = async () => {
    setBusy("delete");
    const ok = await onDelete();
    setBusy(null);
    if (ok) toast.success(`${r.reqNumber} draft deleted.`);
  };

  const createPosting = async () => {
    setBusy("posting");
    const ok = await onCreatePosting();
    setBusy(null);
    if (ok) toast.success(`Job posting created from ${r.reqNumber}.`);
  };

  return (
    <div className="flex flex-col gap-3">
      <Card className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <BackBtn onClick={onBack} label="Back to Requisitions" />
          <Badge className={statusBadgeClass(r.status)}>{statusLabel(r)}</Badge>
        </div>

        {/* header */}
        <div className="mt-3 flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex min-w-0 items-start gap-2.5">
            <span className="flex h-9 w-9 flex-none items-center justify-center rounded-lg bg-green-50 text-green-600">
              <FileText className="h-4 w-4" aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="text-[11px] font-extrabold text-slate-500">{r.reqNumber}</p>
              <h2 className="text-[16px] font-extrabold tracking-[-0.01em] text-slate-900">{r.title}</h2>
              <p className="mt-0.5 text-[11px] text-slate-500">{r.department}</p>
            </div>
          </div>
          <Badge className={priorityBadgeClass(r.priority)}>{r.priority} Priority</Badge>
        </div>

        {/* tiles */}
        <div className="mt-3 grid grid-cols-2 gap-2 lg:grid-cols-4">
          <Tile icon={<Users className="h-3.5 w-3.5" aria-hidden />} label="Openings" value={String(r.vacancies)} />
          <Tile icon={<IndianRupee className="h-3.5 w-3.5 text-amber-500" aria-hidden />} label="Budget" value={r.budget ?? "—"} />
          <Tile icon={<CalendarDays className="h-3.5 w-3.5" aria-hidden />} label="Closing Date" value={fmtDate(r.closingDate)} />
          <Tile icon={<Layers className="h-3.5 w-3.5" aria-hidden />} label="Interview Rounds" value={String(r.rounds.length)} />
        </div>

        {/* ── decision panel: visible immediately when opened from the list ── */}
        {canAct ? (
          <div
            data-testid="decision-panel"
            className="mt-3 rounded-lg border border-amber-200 bg-amber-50/60 p-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex items-center gap-1.5 text-[11px] font-extrabold text-amber-800">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
                Your approval is required — {APPROVAL_CHAIN[r.currentStep]?.label}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Btn
                  variant="danger"
                  disabled={busy !== null}
                  onClick={() => act("reject")}
                >
                  {busy === "reject" ? "Rejecting…" : "Reject"}
                </Btn>
                <Btn
                  variant="primary"
                  disabled={busy !== null}
                  onClick={() => act("approve")}
                >
                  {busy === "approve" ? "Approving…" : "Approve"}
                </Btn>
              </div>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input
                aria-label="Approval note (optional)"
                placeholder="Add a note (optional)…"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                className="h-[30px] min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2.5 text-[11px] font-medium text-slate-800 outline-none placeholder:font-normal placeholder:text-slate-400 focus:border-green-500 focus:ring-2 focus:ring-green-500/25"
              />
            </div>
          </div>
        ) : null}

        {/* skills */}
        {r.skills.length > 0 ? (
          <div className="mt-3">
            <h3 className="text-[11px] font-extrabold text-slate-900">Required Skills</h3>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {r.skills.map((s) => (
                <SkillChip key={s}>{s}</SkillChip>
              ))}
            </div>
          </div>
        ) : null}

        {/* timeline */}
        <div className="mt-3">
          <h3 className="text-[11px] font-extrabold text-slate-900">Approval Timeline</h3>
          <div className="mt-2 overflow-x-auto pb-1">
            <Timeline steps={timeline} />
          </div>
        </div>

        {/* full details — every value wraps, nothing is cropped */}
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
          <DetailField label="Experience" value={r.experience ?? ""} />
          <DetailField label="Qualification" value={r.qualification ?? ""} />
          <DetailField label="Position Type" value={r.positionType} />
          <DetailField label="Employment Type" value={r.employmentType} />
          <DetailField label="Budget" value={r.budget ?? ""} />
          <DetailField label="Grade" value={r.grade?.split(" — ")[0] ?? ""} />
          <DetailField label="Location" value={r.location ?? ""} />
          <DetailField label="Shift Timings" value={r.shiftTimings ?? ""} />
        </div>

        {/* rounds */}
        {r.rounds.length > 0 ? (
          <div className="mt-3">
            <h3 className="text-[11px] font-extrabold text-slate-900">Interview Rounds</h3>
            <div className="mt-1.5 overflow-hidden rounded-lg border border-slate-200">
              {r.rounds.map((rd, i) => (
                <div
                  key={`${rd.name}-${i}`}
                  className={cn(
                    "flex flex-wrap items-center gap-2 px-3 py-2 text-[11px]",
                    i > 0 && "border-t border-slate-100",
                  )}
                >
                  <span className="w-5 flex-none font-bold text-slate-400">{i + 1}</span>
                  <span className="min-w-0 flex-1 break-words font-semibold text-slate-800">{rd.name}</span>
                  <Badge className="bg-slate-100 capitalize text-slate-600">{rd.type}</Badge>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {/* history */}
        <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50">
          <button
            type="button"
            onClick={() => setHistOpen((o) => !o)}
            aria-expanded={histOpen}
            className="flex w-full items-center justify-between px-3 py-2 text-[11px] font-semibold text-slate-700"
          >
            <span>Approval history ({r.history.length})</span>
            <span className={cn("text-slate-400 transition-transform", histOpen && "rotate-90")} aria-hidden>›</span>
          </button>
          {histOpen ? (
            <div className="border-t border-slate-200 py-1">
              {r.history.map((h, i) => (
                <HistoryRow key={i} h={h} />
              ))}
            </div>
          ) : null}
        </div>

        {/* actions */}
        <div className="mt-3 flex flex-wrap gap-2 border-t border-slate-100 pt-3">
          {r.status === "draft" ? (
            <>
              <Btn variant="primary" disabled={busy !== null} onClick={submit}>
                {busy === "submit" ? "Submitting…" : "Submit for Approval"}
              </Btn>
              <Btn variant="danger" disabled={busy !== null} onClick={del}>
                {busy === "delete" ? "Deleting…" : "Delete Draft"}
              </Btn>
            </>
          ) : null}

          {r.status === "approved" ? (
            <>
              <Btn
                variant="primary"
                disabled={busy !== null || posting !== null}
                onClick={createPosting}
              >
                {busy === "posting"
                  ? "Creating…"
                  : posting
                    ? "Job Posting Created ✓"
                    : "Create Job Posting"}
              </Btn>
              <Btn variant="default" onClick={() => setShowFull((s) => !s)}>
                {showFull ? "Hide Full Details" : "View Full Details"}
              </Btn>
            </>
          ) : null}

          {r.status === "rejected" ? (
            <p className="text-[11px] text-slate-500">
              This requisition was rejected. Check the approval history for the reviewer&apos;s note.
            </p>
          ) : null}

          {r.status === "pending" && !canAct ? (
            <p className="text-[11px] text-slate-500">
              Waiting on <b className="text-slate-700">{APPROVAL_CHAIN[r.currentStep]?.approver}</b> — it will appear in their My Approval queue.
            </p>
          ) : null}

          {posting ? (
            <span className="flex items-center gap-1.5 text-[11px] font-semibold text-green-700">
              <MapPin className="h-3.5 w-3.5" aria-hidden />
              Live job posting on the Jobs board
            </span>
          ) : null}
        </div>
      </Card>
    </div>
  );
}
