"use client";

// ─────────────────────────────────────────────────────────────────────────────
// REQUISITION OPS CONSOLE — the approved green & white Ops Console mock,
// implemented 1:1 against the live API + data model.
//
// Structure (mirrors MockOpsConsole in requisition-mocks.tsx):
//   command bar (logo · search · LIVE · bell · avatar)
//   → icon rail
//   → center pane: "Requisition List" header + underline tabs
//     (Requisitions / Req Info / Approval / History) + user-guide tips strip
//   → right Live Activity audit feed
//
// Code-accurate approval: APPROVAL_CHAIN (HR Review → Finance),
// decision bar highlighted AT THE TOP of the Approval tab,
// isMyApprovalStep gate, Create Job Posting unlock on final approval.
// ─────────────────────────────────────────────────────────────────────────────

import * as React from "react";
import { toast } from "sonner";
import {
  Activity,
  Bell,
  BriefcaseBusiness,
  Building2,
  CalendarDays,
  Check,
  CheckCircle2,
  ClipboardList,
  FileText,
  History,
  IndianRupee,
  Layers,
  LayoutGrid,
  MapPin,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Users,
  Workflow,
  XCircle,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { BackBtn, EmptyState, Micro } from "./ui";
import {
  APPROVAL_CHAIN,
  fmtDate,
  fmtDateTime,
  isMyApprovalStep,
  type PostingRecord,
  type RequisitionRecord,
} from "@/lib/hrms/types";

export type ConsoleTab = "requisitions" | "info" | "approval" | "history";
type Filter = "all" | "action" | "pending" | "approved" | "rejected" | "draft";

interface Props {
  requisitions: RequisitionRecord[];
  postings: PostingRecord[];
  initialTab?: ConsoleTab;
  initialId?: string;
  onAction: (id: string, action: "approve" | "reject", note: string) => Promise<boolean>;
  onSubmit: (id: string) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
  onCreatePosting: (id: string) => Promise<boolean>;
  onBack: () => void;
  showBack: boolean;
}

const TABS: { key: ConsoleTab; label: string }[] = [
  { key: "requisitions", label: "Requisitions" },
  { key: "info", label: "Req Info" },
  { key: "approval", label: "Approval" },
  { key: "history", label: "History" },
];

const RAIL_ICONS = [LayoutGrid, ClipboardList, Users, History, Settings];

// User guide — what happens / how to approve / where history (matches the real flow)
const TIPS = [
  {
    icon: Workflow,
    title: "What happens",
    text: "Draft → Submit → HR Review → Finance → Approved → job posting goes live on the Jobs board.",
  },
  {
    icon: ShieldCheck,
    title: "How to approve",
    text: "When it is your turn it lands in My Approval (sidebar) — add an optional note, press Approve or Reject.",
  },
  {
    icon: History,
    title: "Where history",
    text: "The History tab logs every action with actor, note and time — also under My Approval → Recent decisions.",
  },
];

const ACTION_LABELS: Record<string, string> = {
  created: "Requisition created",
  submitted: "Submitted for approval",
  approved: "Approved",
  rejected: "Rejected",
  job_posting_created: "Job posting created",
};

const HISTORY_ICONS: Record<string, React.ElementType> = {
  created: FileText,
  submitted: Send,
  approved: CheckCircle2,
  rejected: XCircle,
  job_posting_created: BriefcaseBusiness,
};

/** Actor who raised the requisition — first history entry, without role suffix. */
function createdBy(r: RequisitionRecord): string {
  const actor = r.history[0]?.actor;
  if (!actor) return "—";
  return actor.replace(/\s*\(.*\)$/, "");
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "??";
  return parts
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

/** Approval progress segments in the list: Submitted → HR → Finance → Posting. */
function stepsDone(r: RequisitionRecord): number {
  if (r.status === "approved") return 4;
  if (r.status === "pending" || r.status === "rejected") return Math.min(1 + r.currentStep, 3);
  return 0;
}

const STATUS_PILL: Record<string, string> = {
  approved: "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200",
  pending: "bg-amber-50 text-amber-700 ring-1 ring-amber-200",
  rejected: "bg-rose-50 text-rose-700 ring-1 ring-rose-200",
  draft: "bg-slate-100 text-slate-600 ring-1 ring-slate-200",
};

const PRIORITY_PILL: Record<string, string> = {
  high: "bg-rose-50 text-rose-700 ring-1 ring-rose-200",
  critical: "bg-rose-50 text-rose-700 ring-1 ring-rose-200",
  medium: "bg-amber-50 text-amber-700 ring-1 ring-amber-200",
  low: "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200",
};

const PRIORITY_DOT: Record<string, string> = {
  high: "bg-rose-500",
  critical: "bg-rose-500",
  medium: "bg-amber-500",
  low: "bg-slate-400",
};

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function FilterChip({ on, onClick, children }: { on?: boolean; onClick?: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "whitespace-nowrap rounded-full border px-2.5 py-1 text-[10px] font-semibold transition-colors",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40",
        on
          ? "border-emerald-700 bg-emerald-700 text-white shadow-sm"
          : "border-slate-300 bg-white text-slate-600 hover:border-slate-400 hover:text-slate-900",
      )}
    >
      {children}
    </button>
  );
}

const ROW_GRID =
  "grid grid-cols-[96px_minmax(0,1fr)_112px_64px_92px_88px] items-center gap-2 px-3";

export function RequisitionConsole({
  requisitions,
  postings,
  initialTab = "requisitions",
  initialId,
  onAction,
  onSubmit,
  onDelete,
  onCreatePosting,
  onBack,
  showBack,
}: Props) {
  const [tab, setTab] = React.useState<ConsoleTab>(initialTab);
  const [selectedId, setSelectedId] = React.useState<string | null>(initialId ?? requisitions[0]?.id ?? null);
  const [q, setQ] = React.useState("");
  const [filter, setFilter] = React.useState<Filter>("all");
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState<string | null>(null);

  // Keep the selection valid when data refreshes (e.g. a deleted draft).
  const selected = requisitions.find((r) => r.id === selectedId) ?? requisitions[0] ?? null;
  React.useEffect(() => {
    if (selected && selected.id !== selectedId) setSelectedId(selected.id);
  }, [selected, selectedId]);

  const posting = selected ? (postings.find((p) => p.requisitionId === selected.id) ?? null) : null;
  const canAct = selected ? isMyApprovalStep(selected) : false;

  // ── list: counts + search + filter (same behaviour as the previous list screen)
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
        r.department.toLowerCase().includes(needle) ||
        createdBy(r).toLowerCase().includes(needle)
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

  // ── Live Activity feed: audit stream across ALL requisitions, newest first
  const feed = React.useMemo(() => {
    const evts = requisitions.flatMap((r) =>
      r.history.map((h) => ({ ...h, reqNumber: r.reqNumber, reqId: r.id })),
    );
    evts.sort((a, b) => (a.at < b.at ? 1 : -1));
    return evts.slice(0, 9);
  }, [requisitions]);

  // ── code-accurate vertical chain for the Approval tab
  const chain = React.useMemo(() => {
    if (!selected) return [];
    const r = selected;
    const approvedEntries = r.history.filter((h) => h.action === "approved");
    const submitted = r.history.find((h) => h.action === "submitted");
    const steps: { label: string; approver: string; note: string; state: "done" | "current" | "todo" }[] = [];
    steps.push({
      label: "Submitted",
      approver: `Requested by ${createdBy(r)}`,
      note: submitted ? `${fmtDateTime(submitted.at)}${submitted.note ? ` — “${submitted.note}”` : ""}` : "Draft stage",
      state: submitted || r.status !== "draft" ? "done" : "current",
    });
    for (let i = 0; i < APPROVAL_CHAIN.length; i++) {
      const step = APPROVAL_CHAIN[i];
      const entry = approvedEntries[i];
      let state: "done" | "current" | "todo" = "todo";
      if (r.status === "approved") state = "done";
      else if (r.status === "pending") state = i < r.currentStep ? "done" : i === r.currentStep ? "current" : "todo";
      else if (r.status === "rejected") state = i <= r.currentStep ? "done" : "todo";
      let note = "Pending";
      if (state === "done") {
        if (entry) {
          note = `Approved by ${entry.actor} · ${fmtDateTime(entry.at)}`;
        } else if (r.status === "rejected" && i === r.currentStep) {
          const rej = r.history.find((h) => h.action === "rejected");
          note = rej
            ? `Rejected by ${rej.actor} · ${fmtDateTime(rej.at)}${rej.note ? ` — “${rej.note}”` : ""}`
            : "Stopped here";
        } else {
          note = "Cleared";
        }
      } else if (state === "current") {
        note = `Waiting on ${step.approver}`;
      }
      steps.push({
        label: step.label,
        approver: `Approver: ${step.approver}`,
        note,
        state,
      });
    }
    steps.push({
      label: "Job Posting",
      approver: "Unlocked by final approval",
      note: posting
        ? `Created — live on the Jobs board · ${fmtDateTime(posting.createdAt)}`
        : r.status === "approved"
          ? "Ready — create it from the Req Info tab"
          : "Waiting for final approval",
      state: posting ? "done" : r.status === "approved" ? "current" : "todo",
    });
    return steps;
  }, [selected, posting]);

  // ── actions (all real API calls, mirroring the previous detail screen)
  const decide = async (action: "approve" | "reject") => {
    if (!selected) return;
    setBusy(action);
    const ok = await onAction(selected.id, action, note.trim());
    setBusy(null);
    if (ok) {
      toast.success(action === "approve" ? `${selected.reqNumber} approved.` : `${selected.reqNumber} rejected.`);
      setNote("");
    }
  };

  const submitReq = async () => {
    if (!selected) return;
    setBusy("submit");
    const ok = await onSubmit(selected.id);
    setBusy(null);
    if (ok) toast.success(`${selected.reqNumber} submitted for approval.`);
  };

  const delReq = async () => {
    if (!selected) return;
    setBusy("delete");
    const ok = await onDelete(selected.id);
    setBusy(null);
    if (ok) toast.success(`${selected.reqNumber} draft deleted.`);
  };

  const makePosting = async () => {
    if (!selected) return;
    setBusy("posting");
    const ok = await onCreatePosting(selected.id);
    setBusy(null);
    if (ok) toast.success(`Job posting created from ${selected.reqNumber}.`);
  };

  const openReq = (r: RequisitionRecord) => {
    setSelectedId(r.id);
    setTab("info");
  };

  const BTN_PRIMARY =
    "inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg bg-emerald-600 px-3.5 text-[11.5px] font-extrabold text-white shadow-sm transition-colors hover:bg-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 disabled:cursor-not-allowed disabled:opacity-50";
  const BTN_SECONDARY =
    "inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3.5 text-[11.5px] font-extrabold text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 disabled:cursor-not-allowed disabled:opacity-50";
  const BTN_DANGER =
    "inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-rose-200 bg-white px-3.5 text-[11.5px] font-extrabold text-rose-600 transition-colors hover:bg-rose-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400/40 disabled:cursor-not-allowed disabled:opacity-50";

  return (
    <div className="flex flex-col gap-3">
      {showBack ? (
        <div>
          <BackBtn onClick={onBack} label="Back" />
        </div>
      ) : null}

      <div className="flex flex-col overflow-hidden rounded-xl border border-emerald-200 bg-white shadow-sm lg:h-[calc(100vh-168px)] lg:min-h-[600px]">
        {/* ── command bar ── */}
        <header className="flex h-12 flex-none items-center gap-3 border-b border-emerald-100 bg-white px-3">
          <span className="flex h-7 w-7 flex-none items-center justify-center rounded-md bg-emerald-600 text-[10px] font-extrabold text-white">
            3B
          </span>
          <span className="text-[12px] font-extrabold tracking-tight text-slate-900">Requisition Ops</span>
          <div className="relative ml-4 hidden max-w-md flex-1 sm:block">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
              aria-hidden
            />
            <input
              aria-label="Search requisitions"
              placeholder="Search REQ, department, requester…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              className="h-8 w-full rounded-md border border-emerald-100 bg-emerald-50/70 pl-8 pr-2 text-[11.5px] font-medium text-slate-700 outline-none placeholder:font-normal placeholder:text-slate-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15"
            />
          </div>
          <div className="ml-auto flex flex-none items-center gap-2">
            <span className="hidden items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[10px] font-extrabold text-emerald-700 sm:inline-flex">
              <span className="relative flex h-1.5 w-1.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" aria-hidden />
                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden />
              </span>
              LIVE
            </span>
            <button
              type="button"
              aria-label="Notifications"
              className="flex h-7 w-7 items-center justify-center rounded-md text-slate-500 hover:bg-emerald-50 hover:text-emerald-700"
            >
              <Bell className="h-4 w-4" aria-hidden />
            </button>
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-emerald-600 text-[9px] font-extrabold text-white">
              PS
            </span>
          </div>
        </header>

        <div className="flex min-h-0 flex-1">
          {/* ── icon rail ── */}
          <nav
            className="hidden w-12 flex-none flex-col items-center gap-1 border-r border-emerald-100 bg-emerald-50/50 py-3 sm:flex"
            aria-label="Console sections"
          >
            {RAIL_ICONS.map((Icon, i) => (
              <button
                key={i}
                type="button"
                aria-label={`Section ${i + 1}`}
                className={cn(
                  "flex h-8 w-8 items-center justify-center rounded-lg transition",
                  i === 0
                    ? "bg-emerald-600 text-white shadow-sm"
                    : "text-emerald-700/60 hover:bg-emerald-100 hover:text-emerald-800",
                )}
              >
                <Icon className="h-4 w-4" aria-hidden />
              </button>
            ))}
          </nav>

          {/* ── center pane ── */}
          <section className="flex min-w-0 flex-1 flex-col">
            <div className="flex items-center justify-between gap-2 border-b border-emerald-100 px-4 py-2.5">
              <h1 className="text-[13px] font-extrabold text-slate-900">Requisition List</h1>
              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-extrabold text-emerald-700">
                {requisitions.length} records
              </span>
            </div>

            {/* underline tabs */}
            <div role="tablist" aria-label="Requisition sections" className="flex overflow-x-auto border-b border-emerald-100 px-4">
              {TABS.map((t) => (
                <button
                  key={t.key}
                  role="tab"
                  type="button"
                  aria-selected={tab === t.key}
                  onClick={() => setTab(t.key)}
                  className={cn(
                    "-mb-px whitespace-nowrap border-b-2 px-3.5 py-2 text-[11.5px] font-extrabold transition",
                    tab === t.key
                      ? "border-emerald-600 text-emerald-700"
                      : "border-transparent text-slate-400 hover:text-slate-600",
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* user guide tips — always visible */}
            <div className="grid grid-cols-1 gap-2 border-b border-emerald-100 bg-emerald-50/50 px-4 py-2.5 sm:grid-cols-3">
              {TIPS.map((t) => (
                <div key={t.title} className="flex min-w-0 items-start gap-2">
                  <span className="mt-0.5 flex h-5 w-5 flex-none items-center justify-center rounded-md bg-emerald-600 text-white">
                    <t.icon className="h-3 w-3" aria-hidden />
                  </span>
                  <p className="min-w-0 text-[9.5px] leading-relaxed text-slate-600">
                    <b className="font-extrabold text-emerald-800">{t.title}: </b>
                    {t.text}
                  </p>
                </div>
              ))}
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto">
              {/* ══════════ TAB: REQUISITIONS ══════════ */}
              {tab === "requisitions" ? (
                <div>
                  <div className="flex flex-wrap items-center gap-1.5 border-b border-emerald-50 px-3 py-2.5">
                    {chips.map((c) => (
                      <FilterChip key={c.key} on={filter === c.key} onClick={() => setFilter(c.key)}>
                        {c.label}
                      </FilterChip>
                    ))}
                  </div>

                  <div className="overflow-x-auto">
                    <div className="min-w-[600px]">
                      <div
                        className={cn(
                          ROW_GRID,
                          "border-b border-emerald-100 bg-emerald-50/40 py-2 text-[9px] font-extrabold uppercase tracking-[0.08em] text-slate-500",
                        )}
                      >
                        <span>Req ID</span>
                        <span>Position</span>
                        <span>Requested by</span>
                        <span>Priority</span>
                        <span>Approval</span>
                        <span className="text-right">Status</span>
                      </div>
                      {filtered.map((r) => {
                        const isSelected = selected?.id === r.id;
                        const done = stepsDone(r);
                        const by = createdBy(r);
                        return (
                          <button
                            key={r.id}
                            type="button"
                            onClick={() => openReq(r)}
                            aria-label={`Open ${r.reqNumber} ${r.title}`}
                            className={cn(
                              ROW_GRID,
                              "w-full border-b border-emerald-50 py-2.5 text-left transition focus-visible:outline-none focus-visible:bg-emerald-50",
                              isSelected ? "bg-emerald-50" : "hover:bg-emerald-50/60",
                            )}
                          >
                            <span className="whitespace-nowrap font-mono text-[10.5px] font-bold tracking-wider text-emerald-600">
                              {r.reqNumber}
                            </span>
                            <span className="min-w-0">
                              <span className="block truncate text-[12px] font-bold text-slate-900">{r.title}</span>
                              <span className="block truncate text-[9.5px] text-slate-500">{r.department}</span>
                            </span>
                            <span className="flex min-w-0 items-center gap-1.5">
                              <span className="flex h-5 w-5 flex-none items-center justify-center rounded-full bg-emerald-100 text-[8px] font-extrabold text-emerald-700">
                                {initialsOf(by)}
                              </span>
                              <span className="truncate text-[10.5px] text-slate-600">{by}</span>
                            </span>
                            <span className="flex items-center gap-1.5 text-[10.5px] font-bold text-slate-700">
                              <span className={cn("h-1.5 w-1.5 flex-none rounded-full", PRIORITY_DOT[r.priority] ?? "bg-slate-400")} aria-hidden />
                              {cap(r.priority)}
                            </span>
                            <span className="flex items-center gap-1" aria-label={`${done} of 4 approval steps done`}>
                              {[0, 1, 2, 3].map((seg) => (
                                <span
                                  key={seg}
                                  className={cn("h-1.5 flex-1 rounded-full", seg < done ? "bg-emerald-500" : "bg-emerald-100")}
                                  aria-hidden
                                />
                              ))}
                              <span className="ml-1 text-[9px] font-extrabold text-emerald-700">{done}/4</span>
                            </span>
                            <span className="text-right">
                              <span
                                className={cn(
                                  "inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[9.5px] font-extrabold",
                                  STATUS_PILL[r.status],
                                )}
                              >
                                {r.status === "pending"
                                  ? `In ${APPROVAL_CHAIN[r.currentStep]?.label ?? "Review"}`
                                  : r.status === "draft"
                                    ? "Draft"
                                    : cap(r.status)}
                              </span>
                            </span>
                          </button>
                        );
                      })}
                      {filtered.length === 0 ? (
                        <p className="px-3 py-8 text-center text-[11px] text-slate-400">
                          No requisitions match this filter.
                        </p>
                      ) : null}
                    </div>
                  </div>

                  <div className="px-3 py-2">
                    <Micro>
                      {filtered.length} of {requisitions.length} requisitions
                    </Micro>
                  </div>
                </div>
              ) : null}

              {/* ══════════ TAB: REQ INFO ══════════ */}
              {tab === "info" ? (
                selected ? (
                  <div className="flex flex-col gap-4 px-4 py-4">
                    {/* identity header */}
                    <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-emerald-100 bg-emerald-50/40 px-4 py-3">
                      <div className="min-w-0">
                        <p className="font-mono text-[10px] font-bold tracking-wider text-emerald-600">{selected.reqNumber}</p>
                        <h2 className="mt-0.5 text-[16px] font-extrabold tracking-[-0.01em] text-slate-900">{selected.title}</h2>
                        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                          <span className="inline-flex items-center gap-1.5">
                            <Building2 className="h-3.5 w-3.5" aria-hidden />
                            {selected.department}
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-100 text-[8.5px] font-extrabold text-emerald-700">
                              {initialsOf(createdBy(selected))}
                            </span>
                            Requested by <b className="font-bold text-slate-700">{createdBy(selected)}</b>
                          </span>
                        </p>
                      </div>
                      <div className="flex flex-none flex-col items-end gap-1.5">
                        <span
                          className={cn(
                            "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-extrabold",
                            STATUS_PILL[selected.status],
                          )}
                        >
                          {selected.status === "approved" ? <CheckCircle2 className="h-3 w-3" aria-hidden /> : null}
                          {selected.status === "pending"
                            ? `In ${APPROVAL_CHAIN[selected.currentStep]?.label ?? "Review"}`
                            : selected.status === "draft"
                              ? "Draft"
                              : cap(selected.status)}
                        </span>
                        <span
                          className={cn(
                            "inline-flex items-center rounded-full px-3 py-1 text-[11px] font-extrabold",
                            PRIORITY_PILL[selected.priority] ?? "bg-slate-50 text-slate-600 ring-1 ring-slate-200",
                          )}
                        >
                          {cap(selected.priority)} Priority
                        </span>
                      </div>
                    </div>

                    {/* stat tiles */}
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {[
                        { icon: Users, label: "Openings", value: String(selected.vacancies) },
                        { icon: IndianRupee, label: "Budget", value: selected.budget ?? "—" },
                        { icon: CalendarDays, label: "Closing Date", value: fmtDate(selected.closingDate) },
                        { icon: Layers, label: "Interview Rounds", value: String(selected.rounds.length) },
                      ].map((s) => (
                        <div key={s.label} className="rounded-lg border border-emerald-100 px-3 py-2">
                          <s.icon className="h-3.5 w-3.5 text-emerald-600" aria-hidden />
                          <p className="mt-1 text-[9px] font-bold uppercase tracking-wide text-slate-400">{s.label}</p>
                          <p className="break-words text-[12px] font-extrabold text-slate-800">{s.value}</p>
                        </div>
                      ))}
                    </div>

                    {/* status actions — code-accurate per status */}
                    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-100 px-4 py-3">
                      {selected.status === "draft" ? (
                        <>
                          <button type="button" className={BTN_PRIMARY} disabled={busy !== null} onClick={submitReq}>
                            {busy === "submit" ? "Submitting…" : "Submit for Approval"}
                          </button>
                          <button type="button" className={BTN_DANGER} disabled={busy !== null} onClick={delReq}>
                            {busy === "delete" ? "Deleting…" : "Delete Draft"}
                          </button>
                        </>
                      ) : null}

                      {selected.status === "approved" ? (
                        <>
                          <button type="button" className={BTN_PRIMARY} disabled={busy !== null || posting !== null} onClick={makePosting}>
                            {busy === "posting" ? "Creating…" : posting ? "Job Posting Created ✓" : "Create Job Posting"}
                          </button>
                          {posting ? (
                            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700">
                              <MapPin className="h-3.5 w-3.5" aria-hidden />
                              Job posting created ✓ — live on the Jobs board
                            </span>
                          ) : null}
                        </>
                      ) : null}

                      {selected.status === "pending" && canAct ? (
                        <>
                          <button type="button" className={BTN_PRIMARY} onClick={() => setTab("approval")}>
                            <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
                            Review &amp; Approve
                          </button>
                          <span className="text-[11px] font-semibold text-amber-700">
                            Your approval is required — {APPROVAL_CHAIN[selected.currentStep]?.label}. The highlighted decision bar is at the top of the Approval tab.
                          </span>
                        </>
                      ) : null}

                      {selected.status === "pending" && !canAct ? (
                        <p className="text-[11px] text-slate-500">
                          Waiting on <b className="text-slate-700">{APPROVAL_CHAIN[selected.currentStep]?.approver}</b> — it will appear in their My Approval queue.
                        </p>
                      ) : null}

                      {selected.status === "rejected" ? (
                        <p className="text-[11px] text-slate-500">
                          This requisition was rejected — check the History tab for the reviewer&apos;s note.
                        </p>
                      ) : null}
                    </div>

                    {/* full details — every value wraps, nothing is cropped */}
                    <div className="overflow-hidden rounded-lg border border-emerald-100">
                      {(
                        [
                          { label: "Experience", value: selected.experience ?? "" },
                          { label: "Qualification", value: selected.qualification ?? "" },
                          { label: "Position Type", value: selected.positionType },
                          { label: "Employment Type", value: selected.employmentType },
                          { label: "Budget", value: selected.budget ?? "" },
                          { label: "Grade", value: selected.grade?.split(" — ")[0] ?? "" },
                          { label: "Location", value: selected.location ?? "" },
                          { label: "Shift Timings", value: selected.shiftTimings ?? "" },
                        ] as const
                      ).map((d, i) => (
                        <div
                          key={d.label}
                          className={cn("flex flex-wrap gap-x-4 gap-y-0.5 px-4 py-2.5", i > 0 && "border-t border-emerald-50")}
                        >
                          <span className="w-36 flex-none text-[11px] font-bold text-slate-500">{d.label}</span>
                          <span className="min-w-0 flex-1 break-words text-[12px] font-semibold text-slate-800">{d.value || "—"}</span>
                        </div>
                      ))}
                    </div>

                    {/* skills */}
                    {selected.skills.length > 0 ? (
                      <div>
                        <h3 className="text-[10.5px] font-extrabold uppercase tracking-[0.07em] text-slate-400">Required Skills</h3>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {selected.skills.map((s) => (
                            <span
                              key={s}
                              className="rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-800"
                            >
                              {s}
                            </span>
                          ))}
                        </div>
                      </div>
                    ) : null}

                    {/* interview rounds */}
                    {selected.rounds.length > 0 ? (
                      <div>
                        <h3 className="text-[10.5px] font-extrabold uppercase tracking-[0.07em] text-slate-400">Interview Rounds</h3>
                        <div className="mt-1.5 overflow-hidden rounded-lg border border-emerald-100">
                          {selected.rounds.map((rd, i) => (
                            <div
                              key={`${rd.name}-${i}`}
                              className={cn("flex flex-wrap items-center gap-2 px-4 py-2 text-[11px]", i > 0 && "border-t border-emerald-50")}
                            >
                              <span className="w-5 flex-none font-bold text-slate-400">{i + 1}</span>
                              <span className="min-w-0 flex-1 break-words font-semibold text-slate-800">{rd.name}</span>
                              <span className="inline-flex rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-bold capitalize text-slate-600">
                                {rd.type}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : null}

                    <p className="rounded-lg border border-emerald-100 bg-emerald-50/60 px-4 py-2.5 text-[10.5px] font-semibold text-slate-500">
                      Tip: drafts can be submitted for approval or deleted — once submitted, details are locked and changes happen only through the approval decisions.
                    </p>
                  </div>
                ) : (
                  <EmptyState
                    title="No requisition selected"
                    sub="Pick a requisition from the Requisitions tab to see its full info here."
                    icon={<ClipboardList className="h-6 w-6" aria-hidden />}
                  />
                )
              ) : null}

              {/* ══════════ TAB: APPROVAL ══════════ */}
              {tab === "approval" ? (
                selected ? (
                  <div className="flex flex-col gap-4 px-4 py-4">
                    {/* decision bar FIRST — action required, highlighted at the top */}
                    {canAct && selected.status === "pending" ? (
                      <div
                        data-testid="decision-panel"
                        className="rounded-xl border-2 border-amber-400 bg-white p-4 shadow-lg shadow-amber-500/10"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span className="flex h-9 w-9 flex-none items-center justify-center rounded-lg bg-amber-500 text-white shadow-sm">
                              <ShieldCheck className="h-4 w-4" aria-hidden />
                            </span>
                            <div className="min-w-0">
                              <p className="text-[13px] font-extrabold text-amber-900">
                                Your approval is required — {APPROVAL_CHAIN[selected.currentStep]?.label}
                              </p>
                              <p className="text-[9.5px] font-semibold text-amber-700/80">
                                Approve to send it to the next step, or Reject to stop it.
                              </p>
                            </div>
                          </div>
                          <div className="flex flex-none items-center gap-2">
                            <button
                              type="button"
                              className="inline-flex h-9 items-center rounded-lg bg-rose-600 px-4 text-[12px] font-extrabold text-white shadow-sm transition-colors hover:bg-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40 disabled:cursor-not-allowed disabled:opacity-50"
                              disabled={busy !== null}
                              onClick={() => decide("reject")}
                            >
                              {busy === "reject" ? "Rejecting…" : "Reject"}
                            </button>
                            <button
                              type="button"
                              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-5 text-[12.5px] font-extrabold text-white shadow-md shadow-emerald-600/30 ring-2 ring-emerald-600/20 transition-colors hover:bg-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 disabled:cursor-not-allowed disabled:opacity-50"
                              disabled={busy !== null}
                              onClick={() => decide("approve")}
                            >
                              <Check className="h-4 w-4" aria-hidden />
                              {busy === "approve" ? "Approving…" : "Approve"}
                            </button>
                          </div>
                        </div>
                        <input
                          aria-label="Approval note (optional)"
                          placeholder="Add a note (optional)…"
                          value={note}
                          onChange={(e) => setNote(e.target.value)}
                          className="mt-3 h-9 w-full rounded-md border border-amber-300 bg-amber-50/50 px-3 text-[11.5px] font-medium text-slate-700 outline-none placeholder:text-amber-700/50 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15"
                        />
                        <p className="mt-2 text-[9.5px] leading-relaxed text-amber-700/80">
                          This bar appears on the requisition and inside My Approval when the current step&apos;s approver role matches yours (you approve for HR Team and Finance Team).
                        </p>
                      </div>
                    ) : null}

                    <div>
                      <p className="font-mono text-[10px] font-bold tracking-wider text-emerald-600">{selected.reqNumber}</p>
                      <h2 className="mt-0.5 text-[15px] font-extrabold text-slate-900">{selected.title}</h2>
                    </div>

                    {/* code-accurate chain: Submitted → APPROVAL_CHAIN → Job Posting */}
                    <ol className="flex flex-col">
                      {chain.map((step, i) => (
                        <li key={step.label} className="relative flex gap-3 pb-4 last:pb-0">
                          {i < chain.length - 1 ? (
                            <span className="absolute left-[11px] top-6 h-full w-px bg-emerald-200" aria-hidden />
                          ) : null}
                          <span
                            className={cn(
                              "relative z-10 flex h-6 w-6 flex-none items-center justify-center rounded-full text-[10px] font-extrabold ring-2",
                              step.state === "done"
                                ? "bg-emerald-600 text-white ring-emerald-100"
                                : step.state === "current"
                                  ? "bg-white text-emerald-600 ring-emerald-500"
                                  : "bg-white text-slate-400 ring-slate-200",
                            )}
                          >
                            {step.state === "done" ? <Check className="h-3 w-3" aria-hidden /> : i}
                          </span>
                          <div className="min-w-0 pt-0.5">
                            <p className="text-[12.5px] font-extrabold text-slate-800">{step.label}</p>
                            <p className="text-[10px] font-semibold text-slate-500">{step.approver}</p>
                            <p className="text-[9.5px] text-slate-400">{step.note}</p>
                          </div>
                        </li>
                      ))}
                    </ol>

                    {/* status playbook — every state and its next action (from the code) */}
                    <div className="grid gap-2 sm:grid-cols-2">
                      {[
                        { title: "Draft", text: "Submit for Approval sends it to HR Review. Delete Draft removes it permanently." },
                        { title: "Waiting", text: "Waiting on HR Team / Finance Team — it appears in their My Approval queue, nothing for you to do." },
                        { title: "Final approval", text: "Approving the last step marks it Approved and unlocks Create Job Posting." },
                        { title: "Rejected", text: "Requisition stops — the reviewer's note is recorded in History for reference." },
                      ].map((c) => (
                        <div key={c.title} className="rounded-lg border border-emerald-100 px-3 py-2.5">
                          <p className="text-[10.5px] font-extrabold text-emerald-800">{c.title}</p>
                          <p className="mt-0.5 text-[10px] leading-relaxed text-slate-600">{c.text}</p>
                        </div>
                      ))}
                    </div>

                    {!canAct ? (
                      <p className="rounded-lg border border-emerald-100 bg-emerald-50/60 px-4 py-2.5 text-[11px] font-semibold text-slate-500">
                        No actions available for your role at this stage.
                      </p>
                    ) : null}
                  </div>
                ) : (
                  <EmptyState
                    title="No requisition selected"
                    sub="Pick a requisition from the Requisitions tab to see its approval chain here."
                    icon={<ShieldCheck className="h-6 w-6" aria-hidden />}
                  />
                )
              ) : null}

              {/* ══════════ TAB: HISTORY ══════════ */}
              {tab === "history" ? (
                selected ? (
                  <div className="flex flex-col">
                    {selected.history.map((h, i) => {
                      const Icon = HISTORY_ICONS[h.action] ?? FileText;
                      return (
                        <div key={i} className={cn("flex gap-3 px-4 py-3", i > 0 && "border-t border-emerald-50")}>
                          <span className="flex h-7 w-7 flex-none items-center justify-center rounded-lg bg-emerald-50 text-emerald-600">
                            <Icon className="h-3.5 w-3.5" aria-hidden />
                          </span>
                          <div className="min-w-0">
                            <p className="text-[12px] font-bold leading-snug text-slate-800">
                              {ACTION_LABELS[h.action] ?? h.action}
                            </p>
                            <p className="mt-0.5 text-[10px] text-slate-500">
                              {h.actor} · {fmtDateTime(h.at)}
                            </p>
                            {h.note ? <p className="mt-1 break-words text-[10px] italic text-slate-500">Note: {h.note}</p> : null}
                          </div>
                        </div>
                      );
                    })}
                    {selected.history.length === 0 ? (
                      <p className="px-4 py-8 text-center text-[11px] text-slate-400">No history recorded yet.</p>
                    ) : null}
                    <p className="mt-auto border-t border-emerald-100 bg-emerald-50/40 px-4 py-2.5 text-[9.5px] leading-relaxed text-slate-500">
                      Recorded automatically — created, submitted, approved, rejected, job posting created — each with actor, optional note and timestamp.
                    </p>
                  </div>
                ) : (
                  <EmptyState
                    title="No requisition selected"
                    sub="Pick a requisition from the Requisitions tab to see its audit trail here."
                    icon={<History className="h-6 w-6" aria-hidden />}
                  />
                )
              ) : null}
            </div>
          </section>

          {/* ── right activity feed ── */}
          <aside className="hidden w-[240px] flex-none flex-col border-l border-emerald-100 bg-emerald-50/40 xl:flex">
            <div className="flex items-center gap-2 border-b border-emerald-100 px-4 py-2.5">
              <Activity className="h-3.5 w-3.5 text-emerald-600" aria-hidden />
              <h2 className="text-[11.5px] font-extrabold text-slate-900">Live Activity</h2>
              <span className="ml-auto text-[9px] font-extrabold uppercase tracking-wider text-emerald-600/70">Audit stream</span>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
              {feed.map((h, i) => (
                <div key={`${h.reqId}-${i}`} className="relative flex gap-2.5 pb-4 last:pb-0">
                  {i < feed.length - 1 ? (
                    <span className="absolute left-[10px] top-6 h-full w-px bg-emerald-200/70" aria-hidden />
                  ) : null}
                  <span className="relative z-10 mt-0.5 h-2.5 w-2.5 flex-none rounded-full bg-emerald-500 ring-4 ring-emerald-50" aria-hidden />
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold leading-snug text-slate-700">
                      {ACTION_LABELS[h.action] ?? h.action} · <span className="font-mono text-[10px]">{h.reqNumber}</span>
                    </p>
                    <p className="mt-0.5 text-[9.5px] text-slate-500">
                      {h.actor} · {fmtDateTime(h.at)}
                    </p>
                  </div>
                </div>
              ))}
              {feed.length === 0 ? <p className="text-[10px] text-slate-400">No activity yet.</p> : null}
            </div>
            <p className="border-t border-emerald-100 px-4 py-2 text-[9.5px] font-semibold text-slate-500">
              Showing audit trail for all requisitions
            </p>
          </aside>
        </div>
      </div>
    </div>
  );
}
