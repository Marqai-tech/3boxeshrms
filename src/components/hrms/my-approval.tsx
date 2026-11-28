"use client";

import * as React from "react";
import { toast } from "sonner";
import { CheckCheck, ShieldCheck, Inbox } from "lucide-react";
import {
  BackBtn,
  Badge,
  Btn,
  Card,
  Crumb,
  EmptyState,
  PageHeader,
  SkillChip,
  Timeline,
} from "./ui";
import {
  APPROVAL_CHAIN,
  CURRENT_USER,
  fmtDateTime,
  isMyApprovalStep,
  priorityBadgeClass,
  statusBadgeClass,
  statusLabel,
  type RequisitionRecord,
} from "@/lib/hrms/types";
import { cn } from "@/lib/utils";

interface Props {
  requisitions: RequisitionRecord[];
  onDecision: (id: string, action: "approve" | "reject", note: string) => Promise<boolean>;
  onOpen: (id: string) => void;
  onBackToList: () => void;
}

function ApprovalCard({
  r,
  busy,
  onDecision,
  onOpen,
}: {
  r: RequisitionRecord;
  busy: string | null;
  onDecision: (id: string, action: "approve" | "reject", note: string) => Promise<boolean>;
  onOpen: (id: string) => void;
}) {
  const [note, setNote] = React.useState("");
  const step = APPROVAL_CHAIN[r.currentStep];

  const act = async (action: "approve" | "reject") => {
    const ok = await onDecision(r.id, action, note.trim());
    if (ok) {
      setNote("");
      toast.success(action === "approve" ? `${r.reqNumber} approved.` : `${r.reqNumber} rejected.`);
    }
  };

  const submitted = r.history.find((h) => h.action === "submitted");

  const timeline = React.useMemo(() => {
    const steps: { label: string; state: "done" | "current" | "todo" }[] = [
      { label: "Submitted", state: submitted ? "done" : "current" },
    ];
    APPROVAL_CHAIN.forEach((s, i) => {
      steps.push({
        label: s.label,
        state: i < r.currentStep ? "done" : i === r.currentStep ? "current" : "todo",
      });
    });
    steps.push({ label: "Job Posting", state: "todo" });
    return steps;
  }, [r.currentStep, submitted]);

  return (
    <Card className="p-4" data-testid={`approval-card-${r.reqNumber}`}>
      {/* row 1 — identity + badges (everything wraps, nothing overlaps) */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <button
          type="button"
          onClick={() => onOpen(r.id)}
          className="min-w-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-500/40"
        >
          <p className="text-[10px] font-extrabold text-slate-500">{r.reqNumber}</p>
          <h3 className="text-[14px] font-extrabold tracking-[-0.01em] text-slate-900 hover:text-green-700">
            {r.title}
          </h3>
          <p className="mt-0.5 break-words text-[11px] text-slate-500">{r.department}</p>
        </button>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge className={priorityBadgeClass(r.priority)}>{r.priority} Priority</Badge>
          <Badge className={statusBadgeClass(r.status)}>{statusLabel(r)}</Badge>
        </div>
      </div>

      {/* row 2 — facts, wrap-friendly definition chips (no truncation) */}
      <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1.5">
        {[
          ["Openings", String(r.vacancies)],
          ["Budget", r.budget ?? "—"],
          ["Grade", r.grade?.split(" — ")[0] ?? "—"],
          ["Location", r.location ?? "—"],
          ["Shift", r.shiftTimings ?? "—"],
          ["Experience", r.experience ?? "—"],
          ["Qualification", r.qualification ?? "—"],
        ].map(([l, v]) => (
          <span key={l} className="min-w-0 max-w-full text-[11px] leading-snug">
            <span className="font-semibold text-slate-500">{l}: </span>
            <span className="break-words font-bold text-slate-800">{v}</span>
          </span>
        ))}
      </div>

      {r.skills.length > 0 ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {r.skills.map((s) => (
            <SkillChip key={s}>{s}</SkillChip>
          ))}
        </div>
      ) : null}

      {/* row 3 — waiting-on banner */}
      <p className="mt-2.5 flex flex-wrap items-center gap-1.5 rounded-md bg-green-50 px-2.5 py-1.5 text-[11px] font-semibold text-green-800">
        <ShieldCheck className="h-3.5 w-3.5 flex-none" aria-hidden />
        Waiting on your sign-off as <b>{step?.approver}</b>
        {submitted ? (
          <span className="font-normal text-green-700">
            — submitted {fmtDateTime(submitted.at)}
          </span>
        ) : null}
      </p>

      {/* row 4 — timeline (scrolls horizontally on very small screens, labels never overlap) */}
      <div className="mt-2.5 overflow-x-auto pb-1">
        <Timeline steps={timeline} />
      </div>

      {/* row 5 — decision bar: note on its own line, buttons wrap below. Never overlaps. */}
      <div className="mt-3 border-t border-slate-100 pt-3">
        <input
          aria-label={`Approval note for ${r.reqNumber}`}
          placeholder="Add a note (optional)…"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className="h-[30px] w-full rounded-md border border-slate-300 bg-white px-2.5 text-[11px] font-medium text-slate-800 outline-none placeholder:font-normal placeholder:text-slate-400 focus:border-green-500 focus:ring-2 focus:ring-green-500/25"
        />
        <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
          <Btn variant="ghost" onClick={() => onOpen(r.id)}>
            View Details
          </Btn>
          <Btn variant="danger" disabled={busy !== null} onClick={() => act("reject")}>
            {busy === "reject" ? "Rejecting…" : "Reject"}
          </Btn>
          <Btn variant="primary" disabled={busy !== null} onClick={() => act("approve")}>
            {busy === "approve" ? "Approving…" : "Approve"}
          </Btn>
        </div>
      </div>
    </Card>
  );
}

/** Latest decisions made by my approver roles across all requisitions. */
function DecisionHistory({ requisitions, onOpen }: { requisitions: RequisitionRecord[]; onOpen: (id: string) => void }) {
  const rows = React.useMemo(() => {
    const out: { req: RequisitionRecord; h: RequisitionRecord["history"][number] }[] = [];
    for (const r of requisitions) {
      for (const h of r.history) {
        if ((h.action === "approved" || h.action === "rejected") && CURRENT_USER.approverRoles.includes(h.actor)) {
          out.push({ req: r, h });
        }
      }
    }
    return out.sort((a, b) => +new Date(b.h.at) - +new Date(a.h.at)).slice(0, 6);
  }, [requisitions]);

  if (rows.length === 0) return null;

  return (
    <section aria-label="Recent decisions" className="flex flex-col gap-2">
      <h2 className="text-[13px] font-extrabold text-slate-900">Recent decisions</h2>
      <Card className="divide-y divide-slate-100">
        {rows.map(({ req, h }) => (
          <button
            key={`${req.id}-${h.at}`}
            type="button"
            onClick={() => onOpen(req.id)}
            className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-left hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-green-500/40"
          >
            <span className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="text-[10px] font-extrabold text-slate-500">{req.reqNumber}</span>
              <span className="break-words text-[11px] font-bold text-slate-800">{req.title}</span>
              <Badge
                className={
                  h.action === "approved"
                    ? "bg-green-100 text-green-700"
                    : "bg-red-100 text-red-700"
                }
              >
                {h.action === "approved" ? "Approved" : "Rejected"}
              </Badge>
              {h.note ? <span className="break-words text-[10px] text-slate-500">“{h.note}”</span> : null}
            </span>
            <span className="flex-none text-[10px] text-slate-400">{fmtDateTime(h.at)}</span>
          </button>
        ))}
      </Card>
    </section>
  );
}

export function MyApproval({ requisitions, onDecision, onOpen, onBackToList }: Props) {
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [busyAction, setBusyAction] = React.useState<"approve" | "reject" | null>(null);

  const mine = requisitions.filter((r) => isMyApprovalStep(r));

  const decide = async (id: string, action: "approve" | "reject", note: string) => {
    setBusyId(id);
    setBusyAction(action);
    const ok = await onDecision(id, action, note);
    setBusyId(null);
    setBusyAction(null);
    return ok;
  };

  return (
    <div className="flex flex-col gap-3">
      <Crumb
        items={[
          <span key="mod">Recruitment</span>,
          <button
            key="list"
            type="button"
            onClick={onBackToList}
            className="font-semibold text-green-700 hover:underline"
          >
            Requisitions
          </button>,
          <span key="cur" className="font-bold text-green-700">My Approval</span>,
        ]}
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <PageHeader
          title="My Approval"
          sub="Hiring requests waiting on your sign-off before they move to the next step"
        />
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-semibold text-slate-400">Acting as</span>
          {CURRENT_USER.approverRoles.map((role) => (
            <Badge key={role} className="bg-green-50 text-green-700">
              {role}
            </Badge>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <BackBtn onClick={onBackToList} label="Back to Requisitions" />
        <Badge className="bg-slate-100 text-slate-600">
          {mine.length} pending {mine.length === 1 ? "request" : "requests"}
        </Badge>
      </div>

      {mine.length === 0 ? (
        <EmptyState
          icon={<Inbox className="h-8 w-8" aria-hidden />}
          title="Nothing is waiting on you"
          sub="When a requisition reaches the HR Review or Finance step, it shows up here with Approve and Reject actions."
        />
      ) : (
        <div className="flex flex-col gap-3">
          {mine.map((r) => (
            <ApprovalCard
              key={r.id}
              r={r}
              busy={busyId === r.id ? busyAction : null}
              onDecision={decide}
              onOpen={onOpen}
            />
          ))}
        </div>
      )}

      <DecisionHistory requisitions={requisitions} onOpen={onOpen} />

      <p className={cn("flex items-center gap-1.5 text-[10px] text-slate-400")}>
        <CheckCheck className="h-3.5 w-3.5" aria-hidden />
        Approving the final step marks the requisition as Approved and unlocks “Create Job Posting”.
      </p>
    </div>
  );
}
