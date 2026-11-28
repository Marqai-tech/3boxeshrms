"use client";

import * as React from "react";
import { CheckCircle2, Clock, RotateCw, Search } from "lucide-react";
import { BackBtn, Badge, Card, Chip, Crumb, Micro, PageHeader, Stat } from "./ui";
import {
  isMyApprovalStep,
  priorityBadgeClass,
  statusBadgeClass,
  statusLabel,
  type RequisitionRecord,
} from "@/lib/hrms/types";
import { cn } from "@/lib/utils";

type Filter = "all" | "action" | "pending" | "approved" | "rejected" | "draft";

interface Props {
  requisitions: RequisitionRecord[];
  onOpen: (id: string) => void;
  onBack: () => void;
  showBack: boolean;
}

const GRID =
  "grid grid-cols-[92px_minmax(0,1fr)_44px_72px_136px_minmax(120px,190px)] items-center gap-2 px-3 " +
  // mobile: two-line row — badges on line 1 (req id · priority · status), full-width title below
  "max-[820px]:grid-cols-[minmax(0,1fr)_auto_auto] max-[820px]:gap-x-2 max-[820px]:gap-y-1";
const MINW = "min-w-[640px] max-[820px]:min-w-0";
const HIDE_GL = "max-[820px]:hidden"; // Grade · Location hides on small screens (mock behaviour)
// mobile grid placement (row 1: req id + priority + status, row 2: full-width position)
const M_ID = "max-[820px]:col-start-1 max-[820px]:row-start-1";
const M_PRIO = "max-[820px]:col-start-2 max-[820px]:row-start-1";
const M_STATUS = "max-[820px]:col-start-3 max-[820px]:row-start-1";
const M_POS = "max-[820px]:col-span-3 max-[820px]:row-start-2";

export function RequisitionsList({ requisitions, onOpen, onBack, showBack }: Props) {
  const [q, setQ] = React.useState("");
  const [filter, setFilter] = React.useState<Filter>("all");

  const counts = React.useMemo(() => {
    const c: Record<Filter, number> = {
      all: requisitions.length,
      action: 0,
      pending: 0,
      approved: 0,
      rejected: 0,
      draft: 0,
    };
    for (const r of requisitions) {
      if (isMyApprovalStep(r)) c.action += 1;
      if (r.status === "pending") c.pending += 1;
      else if (r.status === "approved") c.approved += 1;
      else if (r.status === "rejected") c.rejected += 1;
      else if (r.status === "draft") c.draft += 1;
    }
    return c;
  }, [requisitions]);

  const filtered = React.useMemo(() => {
    const needle = q.trim().toLowerCase();
    return requisitions.filter((r) => {
      if (filter === "action" && !isMyApprovalStep(r)) return false;
      if (filter === "pending" && r.status !== "pending") return false;
      if (filter === "approved" && r.status !== "approved") return false;
      if (filter === "rejected" && r.status !== "rejected") return false;
      if (filter === "draft" && r.status !== "draft") return false;
      if (!needle) return true;
      return (
        r.reqNumber.toLowerCase().includes(needle) ||
        r.title.toLowerCase().includes(needle) ||
        r.department.toLowerCase().includes(needle)
      );
    });
  }, [requisitions, q, filter]);

  const chips: { key: Filter; label: string }[] = [
    { key: "all", label: `All (${counts.all})` },
    { key: "action", label: `Needs Action (${counts.action})` },
    { key: "pending", label: `Pending (${counts.pending})` },
    { key: "approved", label: `Approved (${counts.approved})` },
    { key: "rejected", label: `Rejected (${counts.rejected})` },
    { key: "draft", label: `Draft (${counts.draft})` },
  ];

  return (
    <div className="flex flex-col gap-3">
      {showBack ? (
        <div>
          <BackBtn onClick={onBack} label="Back" />
        </div>
      ) : null}
      <Crumb
        items={[
          <span key="mod">Recruitment</span>,
          <span key="cur" className="font-bold text-green-700">Requisitions</span>,
        ]}
      />

      <PageHeader
        title="Requisitions"
        sub="Raise, review, and approve hiring requests in one place"
        // NOTE: "Approval Chain Settings" and "+ Raise Requisition" buttons were
        // removed per requirement — the list is now read-first, no header clutter.
      />

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <Stat
          tone="green"
          icon={<CheckCircle2 className="h-4 w-4" aria-hidden />}
          label="Needs My Action"
          value={counts.action}
          onClick={() => setFilter("action")}
        />
        <Stat
          tone="amber"
          icon={<Clock className="h-4 w-4" aria-hidden />}
          label="Pending Approvals"
          value={counts.pending}
          onClick={() => setFilter("pending")}
        />
        <Stat
          tone="teal"
          icon={<RotateCw className="h-4 w-4" aria-hidden />}
          label="Approved"
          value={counts.approved}
          onClick={() => setFilter("approved")}
        />
      </div>

      <Card className="overflow-hidden">
        <div className="border-b border-slate-100 p-3">
          <h3 className="text-[12px] font-extrabold text-slate-900">Requisition List</h3>
          <div className="relative mt-2 max-w-sm">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-400"
              aria-hidden
            />
            <input
              aria-label="Search requisitions"
              placeholder="Search by ID, title, or department..."
              value={q}
              onChange={(e) => setQ(e.target.value)}
              className="h-[30px] w-full rounded-md border border-slate-300 bg-white pl-7 pr-2.5 text-[11px] font-medium text-slate-800 outline-none placeholder:font-normal placeholder:text-slate-400 focus:border-green-500 focus:ring-2 focus:ring-green-500/25"
            />
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {chips.map((c) => (
              <Chip key={c.key} on={filter === c.key} onClick={() => setFilter(c.key)}>
                {c.label}
              </Chip>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <div className={cn(GRID, MINW, "border-b border-slate-100 bg-slate-50/90 px-3 py-2 max-[820px]:hidden")}>
            <span className="text-[9px] font-extrabold uppercase tracking-[0.04em] text-slate-500">Req ID</span>
            <span className="text-[9px] font-extrabold uppercase tracking-[0.04em] text-slate-500">Position</span>
            <span className="text-center text-[9px] font-extrabold uppercase tracking-[0.04em] text-slate-500 max-[820px]:hidden">Open</span>
            <span className="text-center text-[9px] font-extrabold uppercase tracking-[0.04em] text-slate-500">Priority</span>
            <span className="text-center text-[9px] font-extrabold uppercase tracking-[0.04em] text-slate-500">Status</span>
            <span className={cn("text-center text-[9px] font-extrabold uppercase tracking-[0.04em] text-slate-500", HIDE_GL)}>Grade · Location</span>
          </div>
          {filtered.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => onOpen(r.id)}
              className={cn(
                GRID,
                MINW,
                "w-full border-b border-slate-50 px-3 py-2.5 text-left transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:bg-green-50/50",
              )}
            >
              <span className={cn("text-[10px] font-extrabold text-slate-800", M_ID)}>{r.reqNumber}</span>
              <span className={cn("min-w-0", M_POS)}>
                <span className="block break-words text-[11px] font-extrabold leading-snug text-slate-900">{r.title}</span>
                <span className="block text-[9px] text-slate-500">{r.department}</span>
              </span>
              <span className="text-center text-[11px] text-slate-700 max-[820px]:hidden">{r.vacancies}</span>
              <span className={cn("text-center", M_PRIO)}>
                <Badge className={priorityBadgeClass(r.priority)}>{r.priority}</Badge>
              </span>
              <span className={cn("text-center", M_STATUS)}>
                <Badge className={statusBadgeClass(r.status)}>{statusLabel(r)}</Badge>
              </span>
              <span className={cn("text-center text-[9px] leading-snug text-slate-500", HIDE_GL)}>
                {[r.grade?.split(" — ")[0], r.location?.split(" — ")[0].replace(/-Head Office/, " HQ") ?? "—"]
                  .filter(Boolean)
                  .join(" · ") || "—"}
              </span>
            </button>
          ))}
          {filtered.length === 0 ? (
            <p className="px-3 py-8 text-center text-[11px] text-slate-400">
              No requisitions match this filter.
            </p>
          ) : null}
        </div>
        <div className="px-3 py-2">
          <Micro>
            {filtered.length} of {requisitions.length} requisitions
          </Micro>
        </div>
      </Card>
    </div>
  );
}
