"use client";

/**
 * Recruitment Screen Mocks — 6 designs.
 *
 * Mocks 1-5 are Requisition screen redesigns (not reskins) — every one keeps
 * the EXACT same fields as the live screen. Mock 6 applies the approved Ops
 * Console language to the Create Jobs tab (Ready Reqs → Create Job → edit
 * Draft → Post locks + Portal Job Board).
 *
 * The difference is the INFORMATION ARCHITECTURE, not just colors/fonts:
 *   1. Gradient Hero        — hero band + glass KPIs + overlapping content card
 *   2. Split Workspace      — master list pane + detail pane (email-client style)
 *   3. Pipeline Board       — kanban columns per status + docked drawer with tabs
 *   4. Ops Console          — green & white 3-pane: icon rail + dense table + activity feed
 *   5. Document Dossier     — paper sheet + folder tabs + sticky meta rail
 *   6. Create Jobs Console  — Ops Console applied to Create Jobs (job lifecycle)
 *
 * Each mock uses only Tailwind utilities + lucide icons already in this project,
 * so the picked mock can be implemented 1:1 with zero deviation.
 *
 * Deep links for screenshots: #solo-1 … #solo-6 (chrome-less), #mock-N (tabs only).
 */

import * as React from "react";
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
  Globe,
  History,
  IndianRupee,
  Layers,
  LayoutGrid,
  ListFilter,
  Lock,
  MapPin,
  PanelRight,
  Pencil,
  Save,
  Search,
  Settings,
  ShieldCheck,
  Users,
  Workflow,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";

// ───────────────────────── shared mock data (same fields, no changes) ─────────────────────────

const MOCK_REQ = {
  reqNumber: "REQ-0012",
  title: "Junior Software Trainee",
  department: "Software Development",
  requestedBy: "Shakir Sinaj",
  requestedByInitials: "SS",
  priority: "Medium Priority",
  status: "Approved",
  skills: ["React", "Python", "SQL"],
};

const MOCK_STATS = [
  { icon: Users, label: "Openings", value: "1" },
  { icon: IndianRupee, label: "Budget", value: "3.5-4LPA" },
  { icon: CalendarDays, label: "Closing Date", value: "Dec 12, 2026" },
  { icon: Layers, label: "Interview Rounds", value: "3" },
];

const MOCK_DETAILS = [
  { label: "Experience", value: "0-1 years" },
  { label: "Qualification", value: "B.E. / B.Tech" },
  { label: "Position Type", value: "New" },
  { label: "Employment Type", value: "Full-Time" },
  { label: "Budget", value: "3.5-4LPA" },
  { label: "Grade", value: "Grade A" },
  { label: "Location", value: "Bangalore-Head Office — Bangalore" },
  { label: "Shift Timings", value: "Morning Shift : 09:00-18:00" },
];

const MOCK_TIMELINE = ["Submitted", "HR Review", "Finance", "Job Posting"];

/** Code-accurate chain — mirrors APPROVAL_CHAIN in src/lib/hrms/types.ts. */
const MOCK_CHAIN = [
  { label: "HR Review", approver: "HR Team" },
  { label: "Finance", approver: "Finance Team" },
];

const MOCK_HISTORY = [
  { icon: BriefcaseBusiness, title: "Job posting created from requisition", actor: "Tenant Admin", at: "2 Dec 2026, 6:46 pm" },
  { icon: CheckCircle2, title: "Approved", actor: "Finance Admin", at: "2 Dec 2026, 6:26 pm" },
  { icon: CheckCircle2, title: "Approved (tier)", actor: "Tenant Admin", at: "2 Dec 2026, 6:21 pm" },
  { icon: FileText, title: "Requisition created & submitted for review", actor: "Shakir Sinaj", at: "2 Dec 2026, 6:19 pm" },
];

/** Context rows for list-style mocks (same field set as the live list screen). */
const LIST_ROWS = [
  { reqNumber: "REQ-0015", title: "Senior QA Engineer", department: "Software Development", status: "Pending", priority: "High", initials: "RM", by: "Ravi Menon" },
  { reqNumber: "REQ-0014", title: "Operations Executive", department: "Operations", status: "Draft", priority: "Low", initials: "AK", by: "Anita Kaur" },
  { reqNumber: "REQ-0012", title: MOCK_REQ.title, department: MOCK_REQ.department, status: "Approved", priority: "Medium", initials: "SS", by: MOCK_REQ.requestedBy },
  { reqNumber: "REQ-0009", title: "Finance Analyst", department: "Finance", status: "Rejected", priority: "Medium", initials: "JD", by: "John Dsouza" },
];

const ACTIONS_TEXT = "No actions available for your role at this stage.";

type TabKey = "overview" | "approval" | "history";

// ─────────────────────────────────────────────────────────────────────────────────────────────
// MOCK 1 — GRADIENT HERO
// Hero band (emerald → teal gradient) holds identity + glass KPI cards.
// A white card overlaps the hero bottom edge and carries the three sub-tabs.
// ─────────────────────────────────────────────────────────────────────────────────────────────

function GradientHeroTabs({ tab, setTab }: { tab: TabKey; setTab: (t: TabKey) => void }) {
  const tabs: { key: TabKey; label: string }[] = [
    { key: "overview", label: "Overview" },
    { key: "approval", label: "Approval" },
    { key: "history", label: "History" },
  ];
  return (
    <div className="flex flex-wrap gap-1.5">
      {tabs.map((t) => (
        <button
          key={t.key}
          type="button"
          onClick={() => setTab(t.key)}
          aria-pressed={tab === t.key}
          className={cn(
            "rounded-full px-4 py-1.5 text-[11.5px] font-extrabold transition",
            tab === t.key
              ? "bg-emerald-600 text-white shadow-sm"
              : "bg-slate-100 text-slate-500 hover:bg-slate-200 hover:text-slate-700",
          )}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

function MockGradientHero() {
  const [tab, setTab] = React.useState<TabKey>("overview");
  return (
    <div className="min-h-screen bg-slate-100">
      {/* ── hero band ── */}
      <div className="relative overflow-hidden bg-gradient-to-br from-emerald-950 via-emerald-800 to-teal-600 pb-32">
        {/* soft decorative glows (plain blurred divs — fully implementable) */}
        <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-teal-400/25 blur-3xl" aria-hidden />
        <div className="pointer-events-none absolute -left-16 top-32 h-64 w-64 rounded-full bg-emerald-400/15 blur-3xl" aria-hidden />

        <div className="relative mx-auto w-full max-w-6xl px-5 pt-8">
          {/* breadcrumb */}
          <p className="text-[11px] font-semibold tracking-wide text-white/60">
            Recruitment <span className="mx-1.5">/</span>
            <span className="text-white/90">Requisitions</span>
          </p>

          {/* id + status chips */}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <span className="rounded-md bg-white/15 px-2.5 py-1 font-mono text-[11px] font-bold tracking-wider text-white/95 backdrop-blur">
              {MOCK_REQ.reqNumber}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-400/20 px-3 py-1 text-[11px] font-extrabold text-emerald-100 ring-1 ring-emerald-300/40 backdrop-blur">
              <CheckCircle2 className="h-3 w-3" aria-hidden />
              {MOCK_REQ.status}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-400/20 px-3 py-1 text-[11px] font-extrabold text-amber-100 ring-1 ring-amber-300/40 backdrop-blur">
              {MOCK_REQ.priority}
            </span>
          </div>

          {/* identity */}
          <h1 className="mt-3 max-w-3xl text-3xl font-extrabold leading-tight tracking-[-0.02em] text-white sm:text-4xl">
            {MOCK_REQ.title}
          </h1>
          <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] font-medium text-white/80">
            <span className="inline-flex items-center gap-1.5">
              <Building2 className="h-3.5 w-3.5" aria-hidden />
              {MOCK_REQ.department}
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white/20 text-[9px] font-extrabold text-white ring-1 ring-white/30">
                {MOCK_REQ.requestedByInitials}
              </span>
              Requested by <b className="font-bold text-white">{MOCK_REQ.requestedBy}</b>
            </span>
          </p>

          {/* glass KPI cards INSIDE the hero */}
          <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {MOCK_STATS.map((s) => (
              <div
                key={s.label}
                className="rounded-xl border border-white/20 bg-white/10 px-4 py-3 backdrop-blur"
              >
                <s.icon className="h-4 w-4 text-emerald-200" aria-hidden />
                <p className="mt-2 text-[10px] font-bold uppercase tracking-[0.08em] text-white/60">{s.label}</p>
                <p className="mt-0.5 text-[15px] font-extrabold text-white">{s.value}</p>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* ── overlapping content card ── */}
      <div className="relative z-10 mx-auto -mt-24 w-full max-w-6xl px-5 pb-12">
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl shadow-emerald-950/10">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
            <GradientHeroTabs tab={tab} setTab={setTab} />
            <p className="text-[10.5px] font-semibold text-slate-400">{ACTIONS_TEXT}</p>
          </div>

          <div className="p-5">
            {tab === "overview" ? (
              <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
                {/* job details */}
                <div>
                  <h3 className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-slate-400">Job Details</h3>
                  <div className="mt-3 grid grid-cols-1 gap-x-8 sm:grid-cols-2">
                    {MOCK_DETAILS.map((d) => (
                      <div key={d.label} className="border-b border-slate-100 py-2.5">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{d.label}</p>
                        <p className="mt-0.5 break-words text-[13px] font-bold text-slate-800">{d.value}</p>
                      </div>
                    ))}
                  </div>
                </div>
                {/* skills + rounds */}
                <div className="flex flex-col gap-4">
                  <div className="rounded-xl border border-emerald-100 bg-emerald-50/70 p-4">
                    <h3 className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-emerald-700">Required Skills</h3>
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {MOCK_REQ.skills.map((s) => (
                        <span key={s} className="rounded-full bg-white px-3 py-1 text-[11px] font-bold text-emerald-800 ring-1 ring-emerald-200">
                          {s}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                    <h3 className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-slate-500">Interview Rounds</h3>
                    <p className="mt-1.5 inline-flex items-center gap-2 text-[13px] font-extrabold text-slate-800">
                      <Layers className="h-4 w-4 text-emerald-600" aria-hidden />
                      {MOCK_STATS[3].value} rounds configured
                    </p>
                  </div>
                </div>
              </div>
            ) : null}

            {tab === "approval" ? (
              <div>
                <h3 className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-slate-400">Approval Chain</h3>
                {/* horizontal stepper */}
                <div className="mt-4 flex items-start">
                  {MOCK_TIMELINE.map((step, i) => (
                    <React.Fragment key={step}>
                      <div className="flex min-w-0 flex-1 flex-col items-center text-center">
                        <span
                          className={cn(
                            "flex h-8 w-8 items-center justify-center rounded-full text-[12px] font-extrabold ring-2",
                            i < MOCK_TIMELINE.length - 1
                              ? "bg-emerald-600 text-white ring-emerald-200"
                              : "bg-white text-emerald-600 ring-emerald-400",
                          )}
                        >
                          {i < MOCK_TIMELINE.length - 1 ? <Check className="h-4 w-4" aria-hidden /> : i + 1}
                        </span>
                        <p className="mt-1.5 text-[11px] font-extrabold text-slate-700">{step}</p>
                        <p className="text-[9.5px] font-semibold text-slate-400">
                          {i < MOCK_TIMELINE.length - 1 ? "Completed" : "Current stage"}
                        </p>
                      </div>
                      {i < MOCK_TIMELINE.length - 1 ? (
                        <div className="mt-4 h-0.5 w-8 flex-none rounded bg-emerald-300 sm:w-16" aria-hidden />
                      ) : null}
                    </React.Fragment>
                  ))}
                </div>
                <div className="mt-5 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-[11px] font-semibold text-slate-500">
                  {ACTIONS_TEXT}
                </div>
              </div>
            ) : null}

            {tab === "history" ? (
              <div>
                <h3 className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-slate-400">Approval History</h3>
                <ol className="mt-3 flex flex-col">
                  {MOCK_HISTORY.map((h, i) => (
                    <li key={i} className="relative flex gap-3 pb-4 pl-1 last:pb-0">
                      {/* connector */}
                      {i < MOCK_HISTORY.length - 1 ? (
                        <span className="absolute left-[19px] top-8 h-full w-px bg-slate-200" aria-hidden />
                      ) : null}
                      <span className="relative z-10 flex h-8 w-8 flex-none items-center justify-center rounded-full bg-emerald-50 text-emerald-600 ring-1 ring-emerald-100">
                        <h.icon className="h-3.5 w-3.5" aria-hidden />
                      </span>
                      <div className="min-w-0 pt-1">
                        <p className="text-[12.5px] font-bold leading-snug text-slate-800">{h.title}</p>
                        <p className="mt-0.5 text-[10.5px] font-medium text-slate-400">
                          {h.actor} · {h.at}
                        </p>
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// MOCK 2 — SPLIT WORKSPACE (master–detail, email-client style)
// Left pane: searchable list. Right pane: detail with a segmented tab bar.
// No page-level stat cards at all — the structure is two independent panes.
// ─────────────────────────────────────────────────────────────────────────────────────────────

const STATUS_DOT: Record<string, string> = {
  Pending: "bg-amber-500",
  Approved: "bg-emerald-500",
  Draft: "bg-slate-400",
  Rejected: "bg-rose-500",
};

function MockSplitWorkspace() {
  const [tab, setTab] = React.useState<TabKey>("overview");
  const tabs: { key: TabKey; label: string }[] = [
    { key: "overview", label: "Overview" },
    { key: "approval", label: "Approval" },
    { key: "history", label: "History" },
  ];
  return (
    <div className="flex h-screen flex-col bg-slate-200">
      <div className="flex min-h-0 flex-1">
        {/* ── left master pane ── */}
        <aside className="flex w-[300px] flex-none flex-col border-r border-slate-200 bg-slate-50 sm:w-[340px]">
          <div className="border-b border-slate-200 px-4 py-3.5">
            <div className="flex items-center justify-between">
              <h2 className="text-[14px] font-extrabold text-slate-900">Requisitions</h2>
              <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-extrabold text-slate-500">
                {LIST_ROWS.length}
              </span>
            </div>
            <div className="relative mt-2.5">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden />
              <input
                aria-label="Search requisitions"
                placeholder="Search…"
                className="h-8 w-full rounded-lg border border-slate-200 bg-white pl-8 pr-2 text-[11.5px] font-medium text-slate-700 outline-none placeholder:text-slate-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
              />
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {LIST_ROWS.map((r) => {
              const active = r.reqNumber === MOCK_REQ.reqNumber;
              return (
                <button
                  key={r.reqNumber}
                  type="button"
                  className={cn(
                    "flex w-full flex-col gap-0.5 border-b border-slate-100 px-4 py-3 text-left transition",
                    active ? "bg-white shadow-[inset_3px_0_0_0_#059669]" : "hover:bg-white/70",
                  )}
                >
                  <div className="flex items-center gap-2">
                    <span className={cn("h-2 w-2 flex-none rounded-full", STATUS_DOT[r.status])} aria-hidden />
                    <span className="min-w-0 flex-1 truncate text-[12.5px] font-extrabold text-slate-800">{r.title}</span>
                    <span className="font-mono text-[9.5px] font-bold text-slate-400">{r.reqNumber}</span>
                  </div>
                  <div className="flex items-center justify-between pl-4">
                    <span className="truncate text-[10.5px] text-slate-500">{r.department}</span>
                    <span className="text-[10px] font-bold text-slate-400">{r.status}</span>
                  </div>
                </button>
              );
            })}
          </div>
          <p className="border-t border-slate-200 px-4 py-2 text-[10px] font-semibold text-slate-400">
            4 requisitions · read-first workspace
          </p>
        </aside>

        {/* ── right detail pane ── */}
        <main className="flex min-w-0 flex-1 flex-col bg-white">
          {/* detail header */}
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
            <div className="min-w-0">
              <p className="font-mono text-[10.5px] font-bold tracking-wider text-emerald-600">{MOCK_REQ.reqNumber}</p>
              <h1 className="mt-0.5 text-[20px] font-extrabold tracking-[-0.01em] text-slate-900">{MOCK_REQ.title}</h1>
              <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-slate-500">
                <span className="inline-flex items-center gap-1.5">
                  <Building2 className="h-3.5 w-3.5" aria-hidden />
                  {MOCK_REQ.department}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-100 text-[8.5px] font-extrabold text-emerald-700">
                    {MOCK_REQ.requestedByInitials}
                  </span>
                  Requested by <b className="font-bold text-slate-700">{MOCK_REQ.requestedBy}</b>
                </span>
              </p>
            </div>
            <div className="flex flex-none flex-col items-end gap-1.5">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-[11px] font-extrabold text-emerald-700 ring-1 ring-emerald-200">
                <CheckCircle2 className="h-3 w-3" aria-hidden />
                {MOCK_REQ.status}
              </span>
              <span className="inline-flex items-center rounded-full bg-amber-50 px-3 py-1 text-[11px] font-extrabold text-amber-700 ring-1 ring-amber-200">
                {MOCK_REQ.priority}
              </span>
            </div>
          </div>

          {/* segmented tab bar */}
          <div className="border-b border-slate-200 bg-slate-100/70 px-5 py-2">
            <div className="grid w-full max-w-md grid-cols-3 gap-1 rounded-lg bg-slate-200/70 p-1">
              {tabs.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setTab(t.key)}
                  aria-pressed={tab === t.key}
                  className={cn(
                    "rounded-md px-3 py-1.5 text-[11.5px] font-extrabold transition",
                    tab === t.key ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700",
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          {/* tab body */}
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
            {tab === "overview" ? (
              <div className="flex flex-col gap-5">
                {/* inline stat strip */}
                <div className="grid grid-cols-2 divide-slate-100 overflow-hidden rounded-xl border border-slate-200 sm:grid-cols-4 sm:divide-x">
                  {MOCK_STATS.map((s) => (
                    <div key={s.label} className="px-4 py-3">
                      <s.icon className="h-4 w-4 text-emerald-600" aria-hidden />
                      <p className="mt-1.5 text-[9.5px] font-bold uppercase tracking-[0.07em] text-slate-400">{s.label}</p>
                      <p className="text-[13px] font-extrabold text-slate-800">{s.value}</p>
                    </div>
                  ))}
                </div>

                {/* macOS-settings style definition list */}
                <div className="overflow-hidden rounded-xl border border-slate-200">
                  {MOCK_DETAILS.map((d, i) => (
                    <div
                      key={d.label}
                      className={cn(
                        "flex flex-wrap items-center gap-x-4 gap-y-0.5 px-4 py-2.5",
                        i > 0 && "border-t border-slate-100",
                      )}
                    >
                      <span className="w-36 flex-none text-[11px] font-bold text-slate-500">{d.label}</span>
                      <span className="min-w-0 flex-1 break-words text-[12px] font-semibold text-slate-800">{d.value}</span>
                    </div>
                  ))}
                </div>

                {/* skills */}
                <div>
                  <h3 className="text-[11px] font-extrabold uppercase tracking-[0.07em] text-slate-400">Required Skills</h3>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {MOCK_REQ.skills.map((s) => (
                      <span key={s} className="rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-800">
                        {s}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}

            {tab === "approval" ? (
              <div className="max-w-lg">
                <h3 className="text-[11px] font-extrabold uppercase tracking-[0.07em] text-slate-400">Approval Chain</h3>
                {/* vertical timeline with left connector */}
                <ol className="mt-3">
                  {MOCK_TIMELINE.map((step, i) => {
                    const done = i < MOCK_TIMELINE.length - 1;
                    const last = i === MOCK_TIMELINE.length - 1;
                    return (
                      <li key={step} className="relative flex gap-3 pb-5 last:pb-0">
                        {i < MOCK_TIMELINE.length - 1 ? (
                          <span className="absolute left-[11px] top-6 h-full w-px bg-slate-200" aria-hidden />
                        ) : null}
                        <span
                          className={cn(
                            "relative z-10 flex h-6 w-6 flex-none items-center justify-center rounded-full text-[10px] font-extrabold ring-2",
                            done
                              ? "bg-emerald-600 text-white ring-emerald-100"
                              : "bg-white text-emerald-600 ring-emerald-300",
                          )}
                        >
                          {done ? <Check className="h-3 w-3" aria-hidden /> : i + 1}
                        </span>
                        <div className="min-w-0 pt-0.5">
                          <p className="text-[12.5px] font-extrabold text-slate-800">{step}</p>
                          <p className="text-[10.5px] font-medium text-slate-400">
                            {last ? "Current stage" : "Completed"}
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ol>
                <p className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-[11px] font-semibold text-slate-500">
                  {ACTIONS_TEXT}
                </p>
              </div>
            ) : null}

            {tab === "history" ? (
              <div className="max-w-xl">
                <h3 className="text-[11px] font-extrabold uppercase tracking-[0.07em] text-slate-400">Approval History</h3>
                <div className="mt-3 overflow-hidden rounded-xl border border-slate-200">
                  {MOCK_HISTORY.map((h, i) => (
                    <div key={i} className={cn("flex gap-3 px-4 py-3", i > 0 && "border-t border-slate-100")}>
                      <span className="flex h-7 w-7 flex-none items-center justify-center rounded-lg bg-slate-100 text-slate-500">
                        <h.icon className="h-3.5 w-3.5" aria-hidden />
                      </span>
                      <div className="min-w-0">
                        <p className="text-[12px] font-bold leading-snug text-slate-800">{h.title}</p>
                        <p className="mt-0.5 text-[10.5px] text-slate-400">
                          {h.actor} · {h.at}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </main>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// MOCK 3 — PIPELINE BOARD
// Toolbar + kanban columns per status. The selected card opens a DOCKED DRAWER
// on the right carrying the three sub-tabs.
// ─────────────────────────────────────────────────────────────────────────────────────────────

const BOARD_COLS = [
  { name: "Draft", dot: "bg-slate-400", rows: LIST_ROWS.filter((r) => r.status === "Draft") },
  { name: "Pending", dot: "bg-amber-500", rows: LIST_ROWS.filter((r) => r.status === "Pending") },
  { name: "Approved", dot: "bg-emerald-500", rows: LIST_ROWS.filter((r) => r.status === "Approved") },
  { name: "Rejected", dot: "bg-rose-500", rows: LIST_ROWS.filter((r) => r.status === "Rejected") },
];

const PRIO_EDGE: Record<string, string> = {
  High: "border-l-rose-400",
  Medium: "border-l-amber-400",
  Low: "border-l-slate-300",
};

function MockPipelineBoard() {
  const [tab, setTab] = React.useState<TabKey>("overview");
  const tabs: { key: TabKey; label: string }[] = [
    { key: "overview", label: "Overview" },
    { key: "approval", label: "Approval" },
    { key: "history", label: "History" },
  ];
  return (
    <div className="flex h-screen flex-col bg-slate-100">
      {/* toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-3">
        <div>
          <h1 className="text-[15px] font-extrabold tracking-[-0.01em] text-slate-900">Requisition Pipeline</h1>
          <p className="text-[10.5px] text-slate-400">Board view · click a card to inspect</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-bold text-slate-500">
            <ListFilter className="h-3.5 w-3.5" aria-hidden />
            All departments
          </span>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden />
            <input
              aria-label="Search board"
              placeholder="Search…"
              className="h-8 w-44 rounded-lg border border-slate-200 bg-white pl-8 pr-2 text-[11.5px] font-medium text-slate-700 outline-none placeholder:text-slate-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
            />
          </div>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* ── board columns ── */}
        <div className="flex min-w-0 flex-1 gap-3 overflow-x-auto p-4">
          {BOARD_COLS.map((col) => (
            <section key={col.name} className="flex w-[250px] flex-none flex-col rounded-xl bg-slate-200/50 p-2 sm:w-[270px]">
              <header className="flex items-center gap-2 px-1.5 pb-2 pt-1">
                <span className={cn("h-2 w-2 rounded-full", col.dot)} aria-hidden />
                <h2 className="text-[11.5px] font-extrabold text-slate-600">{col.name}</h2>
                <span className="ml-auto rounded-full bg-white px-2 py-0.5 text-[10px] font-extrabold text-slate-500">
                  {col.rows.length}
                </span>
              </header>
              <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
                {col.rows.map((r) => {
                  const selected = r.reqNumber === MOCK_REQ.reqNumber;
                  return (
                    <article
                      key={r.reqNumber}
                      className={cn(
                        "rounded-lg border border-slate-200 border-l-4 bg-white p-3 shadow-sm",
                        PRIO_EDGE[r.priority],
                        selected && "ring-2 ring-emerald-500",
                      )}
                    >
                      <p className="font-mono text-[9.5px] font-bold tracking-wider text-slate-400">{r.reqNumber}</p>
                      <h3 className="mt-0.5 break-words text-[12.5px] font-extrabold leading-snug text-slate-800">{r.title}</h3>
                      <p className="mt-0.5 text-[10px] text-slate-500">{r.department}</p>
                      <div className="mt-2 flex flex-wrap gap-1">
                        <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[9.5px] font-bold text-slate-600">
                          <Users className="h-2.5 w-2.5" aria-hidden />
                          1 opening
                        </span>
                        <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[9.5px] font-bold text-slate-600">
                          <IndianRupee className="h-2.5 w-2.5" aria-hidden />
                          3.5-4LPA
                        </span>
                      </div>
                      <footer className="mt-2.5 flex items-center justify-between border-t border-slate-100 pt-2">
                        <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold text-slate-500">
                          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-100 text-[8px] font-extrabold text-emerald-700">
                            {r.initials}
                          </span>
                          {r.by}
                        </span>
                        <span className={cn("h-2 w-2 rounded-full", STATUS_DOT[r.status])} aria-hidden />
                      </footer>
                    </article>
                  );
                })}
                {col.rows.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-slate-300 px-3 py-6 text-center text-[10px] font-semibold text-slate-400">
                    Nothing here
                  </p>
                ) : null}
              </div>
            </section>
          ))}
        </div>

        {/* ── docked drawer with sub-tabs ── */}
        <aside className="hidden w-[360px] flex-none flex-col border-l border-slate-200 bg-white lg:flex">
          <div className="flex items-start justify-between gap-2 border-b border-slate-200 px-4 py-3.5">
            <div className="min-w-0">
              <p className="font-mono text-[10px] font-bold tracking-wider text-emerald-600">{MOCK_REQ.reqNumber}</p>
              <h2 className="mt-0.5 break-words text-[15px] font-extrabold leading-snug text-slate-900">{MOCK_REQ.title}</h2>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[10px] font-extrabold text-emerald-700 ring-1 ring-emerald-200">
                  <CheckCircle2 className="h-2.5 w-2.5" aria-hidden />
                  {MOCK_REQ.status}
                </span>
                <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[10px] font-extrabold text-amber-700 ring-1 ring-amber-200">
                  {MOCK_REQ.priority}
                </span>
              </div>
            </div>
            <button
              type="button"
              aria-label="Close details"
              className="flex h-7 w-7 flex-none items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>

          {/* underline tabs */}
          <div className="flex border-b border-slate-200 px-4">
            {tabs.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                aria-pressed={tab === t.key}
                className={cn(
                  "-mb-px border-b-2 px-3.5 py-2.5 text-[11.5px] font-extrabold transition",
                  tab === t.key
                    ? "border-emerald-600 text-emerald-700"
                    : "border-transparent text-slate-400 hover:text-slate-600",
                )}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
            {tab === "overview" ? (
              <div className="flex flex-col gap-4">
                <div className="grid grid-cols-2 gap-2">
                  {MOCK_STATS.map((s) => (
                    <div key={s.label} className="rounded-lg border border-slate-200 px-3 py-2">
                      <s.icon className="h-3.5 w-3.5 text-emerald-600" aria-hidden />
                      <p className="mt-1 text-[9px] font-bold uppercase tracking-wide text-slate-400">{s.label}</p>
                      <p className="text-[12px] font-extrabold text-slate-800">{s.value}</p>
                    </div>
                  ))}
                </div>
                <div className="overflow-hidden rounded-lg border border-slate-200">
                  {MOCK_DETAILS.map((d, i) => (
                    <div
                      key={d.label}
                      className={cn("flex flex-wrap gap-x-3 gap-y-0.5 px-3 py-2", i > 0 && "border-t border-slate-100")}
                    >
                      <span className="w-28 flex-none text-[10.5px] font-bold text-slate-500">{d.label}</span>
                      <span className="min-w-0 flex-1 break-words text-[11.5px] font-semibold text-slate-800">{d.value}</span>
                    </div>
                  ))}
                </div>
                <div>
                  <h3 className="text-[10.5px] font-extrabold uppercase tracking-[0.07em] text-slate-400">Required Skills</h3>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {MOCK_REQ.skills.map((s) => (
                      <span key={s} className="rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-bold text-emerald-800">
                        {s}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}

            {tab === "approval" ? (
              <div>
                <ol>
                  {MOCK_TIMELINE.map((step, i) => {
                    const done = i < MOCK_TIMELINE.length - 1;
                    const last = i === MOCK_TIMELINE.length - 1;
                    return (
                      <li key={step} className="relative flex gap-2.5 pb-4 last:pb-0">
                        {i < MOCK_TIMELINE.length - 1 ? (
                          <span className="absolute left-[9px] top-5 h-full w-px bg-slate-200" aria-hidden />
                        ) : null}
                        <span
                          className={cn(
                            "relative z-10 flex h-5 w-5 flex-none items-center justify-center rounded-full text-[9px] font-extrabold ring-2",
                            done ? "bg-emerald-600 text-white ring-emerald-100" : "bg-white text-emerald-600 ring-emerald-300",
                          )}
                        >
                          {done ? <Check className="h-2.5 w-2.5" aria-hidden /> : i + 1}
                        </span>
                        <div className="min-w-0">
                          <p className="text-[12px] font-extrabold text-slate-800">{step}</p>
                          <p className="text-[10px] text-slate-400">{last ? "Current stage" : "Completed"}</p>
                        </div>
                      </li>
                    );
                  })}
                </ol>
                <p className="mt-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[10.5px] font-semibold text-slate-500">
                  {ACTIONS_TEXT}
                </p>
              </div>
            ) : null}

            {tab === "history" ? (
              <div className="flex flex-col">
                {MOCK_HISTORY.map((h, i) => (
                  <div key={i} className={cn("flex gap-2.5 py-2.5", i > 0 && "border-t border-slate-100")}>
                    <span className="flex h-6 w-6 flex-none items-center justify-center rounded-md bg-slate-100 text-slate-500">
                      <h.icon className="h-3 w-3" aria-hidden />
                    </span>
                    <div className="min-w-0">
                      <p className="text-[11.5px] font-bold leading-snug text-slate-800">{h.title}</p>
                      <p className="mt-0.5 text-[10px] text-slate-400">
                        {h.actor} · {h.at}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          <p className="border-t border-slate-100 px-4 py-2.5 text-[10px] font-semibold text-slate-400">
            <PanelRight className="mr-1 inline h-3 w-3" aria-hidden />
            Details drawer · {ACTIONS_TEXT.toLowerCase()}
          </p>
        </aside>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// MOCK 4 — OPS CONSOLE (green & white 3-pane command center)
// Top command bar + left icon rail + center tabbed table + right live-activity feed.
// ─────────────────────────────────────────────────────────────────────────────────────────────

function MockOpsConsole() {
  type ConsoleTab = "requisitions" | "info" | "approval" | "history";
  const [tab, setTab] = React.useState<ConsoleTab>("requisitions");
  const tabs: { key: ConsoleTab; label: string }[] = [
    { key: "requisitions", label: "Requisitions" },
    { key: "info", label: "Req Info" },
    { key: "approval", label: "Approval" },
    { key: "history", label: "History" },
  ];
  const railIcons = [LayoutGrid, ClipboardList, Users, History, Settings];
  // User guide — what happens / how to approve / where history (matches real app flow)
  const tips = [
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
  return (
    <div className="flex h-screen flex-col bg-white text-slate-800">
      {/* command bar */}
      <header className="flex h-12 flex-none items-center gap-3 border-b border-emerald-100 bg-white px-3">
        <span className="flex h-7 w-7 items-center justify-center rounded-md bg-emerald-600 text-[10px] font-extrabold text-white">3B</span>
        <span className="text-[12px] font-extrabold tracking-tight text-slate-900">Requisition Ops</span>
        <div className="relative ml-4 hidden max-w-md flex-1 sm:block">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden />
          <input
            aria-label="Global search"
            placeholder="Search REQ, department, requester…"
            className="h-8 w-full rounded-md border border-emerald-100 bg-emerald-50/70 pl-8 pr-2 text-[11.5px] text-slate-700 outline-none placeholder:text-slate-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15"
          />
        </div>
        <div className="ml-auto flex items-center gap-2">
          <span className="hidden items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[10px] font-extrabold text-emerald-700 sm:inline-flex">
            <span className="relative flex h-1.5 w-1.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" aria-hidden />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden />
            </span>
            LIVE
          </span>
          <button type="button" aria-label="Notifications" className="flex h-7 w-7 items-center justify-center rounded-md text-slate-500 hover:bg-emerald-50 hover:text-emerald-700">
            <Bell className="h-4 w-4" aria-hidden />
          </button>
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-emerald-600 text-[9px] font-extrabold text-white">PS</span>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {/* icon rail */}
        <nav className="flex w-12 flex-none flex-col items-center gap-1 border-r border-emerald-100 bg-emerald-50/50 py-3" aria-label="Console sections">
          {railIcons.map((Icon, i) => (
            <button
              key={i}
              type="button"
              aria-label={`Section ${i + 1}`}
              className={cn(
                "flex h-8 w-8 items-center justify-center rounded-lg transition",
                i === 0 ? "bg-emerald-600 text-white shadow-sm" : "text-emerald-700/60 hover:bg-emerald-100 hover:text-emerald-800",
              )}
            >
              <Icon className="h-4 w-4" aria-hidden />
            </button>
          ))}
        </nav>

        {/* center pane */}
        <section className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center justify-between border-b border-emerald-100 px-4 py-2.5">
            <h1 className="text-[13px] font-extrabold text-slate-900">Requisitions</h1>
            <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-extrabold text-emerald-700">
              {LIST_ROWS.length} records
            </span>
          </div>

          {/* underline tabs */}
          <div className="flex border-b border-emerald-100 px-4">
            {tabs.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                aria-pressed={tab === t.key}
                className={cn(
                  "-mb-px border-b-2 px-3.5 py-2 text-[11.5px] font-extrabold transition",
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
            {tips.map((t) => (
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
            {tab === "requisitions" ? (
              <div className="min-w-[760px]">
                {/* table head */}
                <div className="grid grid-cols-[90px_minmax(0,1fr)_150px_130px_150px_100px] items-center gap-3 border-b border-emerald-100 bg-emerald-50/40 px-4 py-2 text-[9px] font-extrabold uppercase tracking-[0.08em] text-slate-500">
                  <span>Req ID</span>
                  <span>Position</span>
                  <span>Requested by</span>
                  <span>Priority</span>
                  <span>Approval</span>
                  <span className="text-right">Status</span>
                </div>
                {LIST_ROWS.map((r) => {
                  const selected = r.reqNumber === MOCK_REQ.reqNumber;
                  const steps = r.status === "Approved" ? 4 : r.status === "Pending" ? 2 : r.status === "Rejected" ? 2 : 0;
                  return (
                    <div
                      key={r.reqNumber}
                      className={cn(
                        "grid grid-cols-[90px_minmax(0,1fr)_150px_130px_150px_100px] items-center gap-3 border-b border-emerald-50 px-4 py-2.5 transition",
                        selected ? "bg-emerald-50" : "hover:bg-emerald-50/60",
                      )}
                    >
                      <span className="font-mono text-[10.5px] font-bold tracking-wider text-emerald-600">{r.reqNumber}</span>
                      <span className="min-w-0">
                        <span className="block truncate text-[12px] font-bold text-slate-900">{r.title}</span>
                        <span className="block truncate text-[9.5px] text-slate-500">{r.department}</span>
                      </span>
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="flex h-5 w-5 flex-none items-center justify-center rounded-full bg-emerald-100 text-[8px] font-extrabold text-emerald-700">
                          {r.initials}
                        </span>
                        <span className="truncate text-[10.5px] text-slate-600">{r.by}</span>
                      </span>
                      <span className="flex items-center gap-1.5 text-[10.5px] font-bold text-slate-700">
                        <span
                          className={cn(
                            "h-1.5 w-1.5 rounded-full",
                            r.priority === "High" ? "bg-rose-500" : r.priority === "Medium" ? "bg-amber-500" : "bg-slate-400",
                          )}
                          aria-hidden
                        />
                        {r.priority}
                      </span>
                      {/* inline approval progress */}
                      <span className="flex items-center gap-1" aria-label={`${steps} of 4 approval steps done`}>
                        {[0, 1, 2, 3].map((seg) => (
                          <span
                            key={seg}
                            className={cn(
                              "h-1.5 flex-1 rounded-full",
                              seg < steps ? "bg-emerald-500" : "bg-emerald-100",
                            )}
                            aria-hidden
                          />
                        ))}
                        <span className="ml-1 text-[9px] font-extrabold text-emerald-700">{steps}/4</span>
                      </span>
                      <span className="text-right">
                        <span
                          className={cn(
                            "inline-flex rounded-full px-2 py-0.5 text-[9.5px] font-extrabold",
                            r.status === "Approved"
                              ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                              : r.status === "Pending"
                                ? "bg-amber-50 text-amber-700 ring-1 ring-amber-200"
                                : r.status === "Draft"
                                  ? "bg-slate-100 text-slate-600 ring-1 ring-slate-200"
                                  : "bg-rose-50 text-rose-700 ring-1 ring-rose-200",
                          )}
                        >
                          {r.status}
                        </span>
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : null}

            {tab === "info" ? (
              <div className="flex flex-col gap-4 px-4 py-4">
                {/* identity header */}
                <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-emerald-100 bg-emerald-50/40 px-4 py-3">
                  <div className="min-w-0">
                    <p className="font-mono text-[10px] font-bold tracking-wider text-emerald-600">{MOCK_REQ.reqNumber}</p>
                    <h2 className="mt-0.5 text-[16px] font-extrabold tracking-[-0.01em] text-slate-900">{MOCK_REQ.title}</h2>
                    <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                      <span className="inline-flex items-center gap-1.5">
                        <Building2 className="h-3.5 w-3.5" aria-hidden />
                        {MOCK_REQ.department}
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-100 text-[8.5px] font-extrabold text-emerald-700">
                          {MOCK_REQ.requestedByInitials}
                        </span>
                        Requested by <b className="font-bold text-slate-700">{MOCK_REQ.requestedBy}</b>
                      </span>
                    </p>
                  </div>
                  <div className="flex flex-none flex-col items-end gap-1.5">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-[11px] font-extrabold text-emerald-700 ring-1 ring-emerald-200">
                      <CheckCircle2 className="h-3 w-3" aria-hidden />
                      {MOCK_REQ.status}
                    </span>
                    <span className="inline-flex items-center rounded-full bg-amber-50 px-3 py-1 text-[11px] font-extrabold text-amber-700 ring-1 ring-amber-200">
                      {MOCK_REQ.priority}
                    </span>
                  </div>
                </div>

                {/* stat tiles */}
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {MOCK_STATS.map((s) => (
                    <div key={s.label} className="rounded-lg border border-emerald-100 px-3 py-2">
                      <s.icon className="h-3.5 w-3.5 text-emerald-600" aria-hidden />
                      <p className="mt-1 text-[9px] font-bold uppercase tracking-wide text-slate-400">{s.label}</p>
                      <p className="text-[12px] font-extrabold text-slate-800">{s.value}</p>
                    </div>
                  ))}
                </div>

                {/* status actions — code-accurate for the Approved state */}
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-100 px-4 py-3">
                  <button
                    type="button"
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-[11.5px] font-extrabold text-white shadow-sm"
                  >
                    <BriefcaseBusiness className="h-3.5 w-3.5" aria-hidden />
                    Create Job Posting
                  </button>
                  <button
                    type="button"
                    className="inline-flex h-8 items-center rounded-lg border border-slate-300 bg-white px-3.5 text-[11.5px] font-extrabold text-slate-700"
                  >
                    Hide Full Details
                  </button>
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700">
                    <MapPin className="h-3.5 w-3.5" aria-hidden />
                    Job posting created ✓ — live on the Jobs board
                  </span>
                </div>

                {/* full details */}
                <div className="overflow-hidden rounded-lg border border-emerald-100">
                  {MOCK_DETAILS.map((d, i) => (
                    <div
                      key={d.label}
                      className={cn("flex flex-wrap gap-x-4 gap-y-0.5 px-4 py-2.5", i > 0 && "border-t border-emerald-50")}
                    >
                      <span className="w-36 flex-none text-[11px] font-bold text-slate-500">{d.label}</span>
                      <span className="min-w-0 flex-1 break-words text-[12px] font-semibold text-slate-800">{d.value}</span>
                    </div>
                  ))}
                </div>

                {/* skills */}
                <div>
                  <h3 className="text-[10.5px] font-extrabold uppercase tracking-[0.07em] text-slate-400">Required Skills</h3>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {MOCK_REQ.skills.map((s) => (
                      <span key={s} className="rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-800">
                        {s}
                      </span>
                    ))}
                  </div>
                </div>

                <p className="rounded-lg border border-emerald-100 bg-emerald-50/60 px-4 py-2.5 text-[10.5px] font-semibold text-slate-500">
                  Tip: drafts can be edited freely — once submitted, details are locked and changes happen only through the approval decisions.
                </p>
              </div>
            ) : null}

            {tab === "approval" ? (
              <div className="flex flex-col gap-4 px-4 py-4">
                {/* decision bar FIRST — action required, highlighted at the top */}
                <div className="rounded-xl border-2 border-amber-400 bg-white p-4 shadow-lg shadow-amber-500/10">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="flex h-9 w-9 flex-none items-center justify-center rounded-lg bg-amber-500 text-white shadow-sm">
                        <ShieldCheck className="h-4 w-4" aria-hidden />
                      </span>
                      <div className="min-w-0">
                        <p className="text-[13px] font-extrabold text-amber-900">Your approval is required — {MOCK_CHAIN[0].label}</p>
                        <p className="text-[9.5px] font-semibold text-amber-700/80">Approve to send it to the next step, or Reject to stop it.</p>
                      </div>
                    </div>
                    <div className="flex flex-none items-center gap-2">
                      <button
                        type="button"
                        className="inline-flex h-9 items-center rounded-lg bg-rose-600 px-4 text-[12px] font-extrabold text-white shadow-sm"
                      >
                        Reject
                      </button>
                      <button
                        type="button"
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-5 text-[12.5px] font-extrabold text-white shadow-md shadow-emerald-600/30 ring-2 ring-emerald-600/20"
                      >
                        <Check className="h-4 w-4" aria-hidden />
                        Approve
                      </button>
                    </div>
                  </div>
                  <input
                    aria-label="Approval note (optional)"
                    placeholder="Add a note (optional)…"
                    className="mt-3 h-9 w-full rounded-md border border-amber-300 bg-amber-50/50 px-3 text-[11.5px] font-medium text-slate-700 outline-none placeholder:text-amber-700/50 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15"
                  />
                  <p className="mt-2 text-[9.5px] leading-relaxed text-amber-700/80">
                    This bar appears on the requisition and inside My Approval when the current step&apos;s approver role matches yours (you approve for HR Team and Finance Team).
                  </p>
                </div>

                <div>
                  <p className="font-mono text-[10px] font-bold tracking-wider text-emerald-600">{MOCK_REQ.reqNumber}</p>
                  <h2 className="mt-0.5 text-[15px] font-extrabold text-slate-900">{MOCK_REQ.title}</h2>
                </div>

                {/* code-accurate chain: Submitted → APPROVAL_CHAIN[0] → APPROVAL_CHAIN[1] → Job Posting */}
                <ol className="flex flex-col">
                  {[
                    { label: "Submitted", approver: "Requested by " + MOCK_REQ.requestedBy, done: true, note: "Left the draft stage" },
                    { label: MOCK_CHAIN[0].label, approver: "Approver: " + MOCK_CHAIN[0].approver, done: true, note: "Approved (tier) — Tenant Admin" },
                    { label: MOCK_CHAIN[1].label, approver: "Approver: " + MOCK_CHAIN[1].approver, done: true, note: "Approved — Finance Admin" },
                    { label: "Job Posting", approver: "Unlocked by final approval", done: true, note: "Created by Tenant Admin" },
                  ].map((step, i, arr) => (
                    <li key={step.label} className="relative flex gap-3 pb-4 last:pb-0">
                      {i < arr.length - 1 ? (
                        <span className="absolute left-[11px] top-6 h-full w-px bg-emerald-200" aria-hidden />
                      ) : null}
                      <span
                        className={cn(
                          "relative z-10 flex h-6 w-6 flex-none items-center justify-center rounded-full text-[10px] font-extrabold ring-2",
                          step.done ? "bg-emerald-600 text-white ring-emerald-100" : "bg-white text-emerald-600 ring-emerald-300",
                        )}
                      >
                        {step.done ? <Check className="h-3 w-3" aria-hidden /> : i + 1}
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
                    { title: "Rejected", text: "Requisition stops — the reviewer&apos;s note is recorded in History for reference." },
                  ].map((c) => (
                    <div key={c.title} className="rounded-lg border border-emerald-100 px-3 py-2.5">
                      <p className="text-[10.5px] font-extrabold text-emerald-800">{c.title}</p>
                      <p className="mt-0.5 text-[10px] leading-relaxed text-slate-600">{c.text}</p>
                    </div>
                  ))}
                </div>

                <p className="rounded-lg border border-emerald-100 bg-emerald-50/60 px-4 py-2.5 text-[11px] font-semibold text-slate-500">
                  {ACTIONS_TEXT}
                </p>
              </div>
            ) : null}

            {tab === "history" ? (
              <div className="flex flex-col">
                {MOCK_HISTORY.map((h, i) => (
                  <div key={i} className={cn("flex gap-3 px-4 py-3", i > 0 && "border-t border-emerald-50")}>
                    <span className="flex h-7 w-7 flex-none items-center justify-center rounded-lg bg-emerald-50 text-emerald-600">
                      <h.icon className="h-3.5 w-3.5" aria-hidden />
                    </span>
                    <div className="min-w-0">
                      <p className="text-[12px] font-bold leading-snug text-slate-800">{h.title}</p>
                      <p className="mt-0.5 text-[10px] text-slate-500">
                        {h.actor} · {h.at}
                      </p>
                    </div>
                  </div>
                ))}
                <p className="mt-auto border-t border-emerald-100 bg-emerald-50/40 px-4 py-2.5 text-[9.5px] leading-relaxed text-slate-500">
                  Recorded automatically — created, submitted, approved, rejected, job posting created — each with actor, optional note and timestamp.
                </p>
              </div>
            ) : null}
          </div>
        </section>

        {/* right activity feed */}
        <aside className="hidden w-[290px] flex-none flex-col border-l border-emerald-100 bg-emerald-50/40 xl:flex">
          <div className="flex items-center gap-2 border-b border-emerald-100 px-4 py-2.5">
            <Activity className="h-3.5 w-3.5 text-emerald-600" aria-hidden />
            <h2 className="text-[11.5px] font-extrabold text-slate-900">Live Activity</h2>
            <span className="ml-auto text-[9px] font-extrabold uppercase tracking-wider text-emerald-600/70">Audit stream</span>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
            {MOCK_HISTORY.map((h, i) => (
              <div key={i} className="relative flex gap-2.5 pb-4 last:pb-0">
                {i < MOCK_HISTORY.length - 1 ? (
                  <span className="absolute left-[10px] top-6 h-full w-px bg-emerald-200/70" aria-hidden />
                ) : null}
                <span className="relative z-10 mt-0.5 h-2.5 w-2.5 flex-none rounded-full bg-emerald-500 ring-4 ring-emerald-50" aria-hidden />
                <div className="min-w-0">
                  <p className="text-[11px] font-bold leading-snug text-slate-700">{h.title}</p>
                  <p className="mt-0.5 text-[9.5px] text-slate-500">
                    {h.actor} · {h.at}
                  </p>
                </div>
              </div>
            ))}
          </div>
          <p className="border-t border-emerald-100 px-4 py-2 text-[9.5px] font-semibold text-slate-500">
            Showing audit trail for all requisitions
          </p>
        </aside>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// MOCK 5 — DOCUMENT DOSSIER (paper sheet + folder tabs + sticky meta rail)
// A centered "document" on a desk. Left rail = stamps + key numbers ledger.
// Right = folder-tab content (Overview / Approval / History) with numbered sections.
// ─────────────────────────────────────────────────────────────────────────────────────────────

function LedgerRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline gap-2 py-1.5">
      <span className="flex-none text-[11px] font-semibold text-stone-500">{label}</span>
      <span className="min-w-[16px] flex-1 border-b border-dotted border-stone-300" aria-hidden />
      <span className="min-w-0 max-w-[62%] break-words text-right text-[11.5px] font-bold text-stone-800">{value}</span>
    </div>
  );
}

function MockDocumentDossier() {
  const [tab, setTab] = React.useState<TabKey>("overview");
  const tabs: { key: TabKey; label: string }[] = [
    { key: "overview", label: "Overview" },
    { key: "approval", label: "Approval" },
    { key: "history", label: "History" },
  ];
  return (
    <div className="min-h-screen bg-stone-200 px-4 py-8 font-serif">
      <div className="mx-auto w-full max-w-5xl">
        {/* desk meta line */}
        <p className="mb-3 text-[10px] font-bold uppercase tracking-[0.25em] text-stone-500">
          3Boxes HRMS · Recruitment File
        </p>

        <div className="flex overflow-hidden rounded-md border border-stone-300 bg-stone-50 shadow-[0_2px_24px_rgba(68,64,60,0.14)]">
          {/* ── meta rail ── */}
          <aside className="hidden w-[230px] flex-none flex-col gap-6 border-r border-stone-200 bg-stone-100/70 p-6 md:flex">
            <div>
              <p className="font-mono text-[11px] font-bold tracking-[0.14em] text-stone-500">{MOCK_REQ.reqNumber}</p>
              {/* rubber-stamp status */}
              <span className="mt-3 inline-block -rotate-3 rounded border-2 border-emerald-700 px-3 py-1 text-[13px] font-black uppercase tracking-[0.22em] text-emerald-800">
                {MOCK_REQ.status}
              </span>
              <p className="mt-2 inline-block rounded border border-amber-500 bg-amber-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-amber-700">
                {MOCK_REQ.priority}
              </p>
            </div>

            <div>
              <p className="text-[9px] font-black uppercase tracking-[0.2em] text-stone-400">Requested by</p>
              <div className="mt-2 flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-md border border-stone-300 bg-white text-[11px] font-black text-stone-700">
                  {MOCK_REQ.requestedByInitials}
                </span>
                <div className="min-w-0">
                  <p className="text-[12px] font-bold leading-tight text-stone-800">{MOCK_REQ.requestedBy}</p>
                  <p className="text-[9.5px] italic text-stone-500">Raised this request</p>
                </div>
              </div>
            </div>

            <div>
              <p className="text-[9px] font-black uppercase tracking-[0.2em] text-stone-400">Key numbers</p>
              <div className="mt-1.5">
                {MOCK_STATS.map((s) => (
                  <LedgerRow key={s.label} label={s.label} value={s.value} />
                ))}
              </div>
            </div>

            <p className="mt-auto text-[9px] italic leading-relaxed text-stone-400">
              Filed under Recruitment · handled through the standard approval chain.
            </p>
          </aside>

          {/* ── document content ── */}
          <div className="min-w-0 flex-1">
            {/* document header */}
            <div className="border-b border-stone-200 px-6 pb-4 pt-6 sm:px-8">
              <h1 className="text-[26px] font-bold leading-tight tracking-[-0.01em] text-stone-900 sm:text-[30px]">
                {MOCK_REQ.title}
              </h1>
              <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] italic text-stone-500">
                <span className="inline-flex items-center gap-1.5">
                  <Building2 className="h-3.5 w-3.5" aria-hidden />
                  {MOCK_REQ.department}
                </span>
                <span className="md:hidden">
                  {MOCK_REQ.reqNumber} · {MOCK_REQ.status} · {MOCK_REQ.priority}
                </span>
              </p>
            </div>

            {/* folder tabs */}
            <div className="flex gap-1 px-6 pt-4 sm:px-8">
              {tabs.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setTab(t.key)}
                  aria-pressed={tab === t.key}
                  className={cn(
                    "-mb-px rounded-t-md border border-b-0 px-4 py-2 text-[11.5px] font-bold transition",
                    tab === t.key
                      ? "border-stone-300 bg-stone-50 text-stone-900"
                      : "border-transparent bg-stone-200/70 text-stone-500 hover:text-stone-700",
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* tab body sits on the same paper as the active folder tab */}
            <div className="border-t border-stone-300 px-6 py-5 sm:px-8">
              {tab === "overview" ? (
                <div className="flex flex-col gap-6">
                  <section>
                    <h2 className="text-[10px] font-black uppercase tracking-[0.2em] text-stone-400">01 · Position</h2>
                    <div className="mt-2">
                      <LedgerRow label="Department" value={MOCK_REQ.department} />
                      <LedgerRow label="Position Type" value={MOCK_DETAILS[2].value} />
                      <LedgerRow label="Employment Type" value={MOCK_DETAILS[3].value} />
                      <LedgerRow label="Grade" value={MOCK_DETAILS[5].value} />
                    </div>
                  </section>
                  <section>
                    <h2 className="text-[10px] font-black uppercase tracking-[0.2em] text-stone-400">02 · Candidate Requirements</h2>
                    <div className="mt-2">
                      <LedgerRow label="Experience" value={MOCK_DETAILS[0].value} />
                      <LedgerRow label="Qualification" value={MOCK_DETAILS[1].value} />
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-semibold text-stone-500">Skills:</span>
                      {MOCK_REQ.skills.map((s) => (
                        <span key={s} className="rounded border border-stone-300 bg-white px-2 py-0.5 text-[10.5px] font-bold text-stone-700">
                          {s}
                        </span>
                      ))}
                    </div>
                  </section>
                  <section>
                    <h2 className="text-[10px] font-black uppercase tracking-[0.2em] text-stone-400">03 · Compensation &amp; Logistics</h2>
                    <div className="mt-2">
                      <LedgerRow label="Budget" value={MOCK_DETAILS[4].value} />
                      <LedgerRow label="Location" value={MOCK_DETAILS[6].value} />
                      <LedgerRow label="Shift Timings" value={MOCK_DETAILS[7].value} />
                      <LedgerRow label="Closing Date" value={MOCK_STATS[2].value} />
                    </div>
                  </section>
                </div>
              ) : null}

              {tab === "approval" ? (
                <div>
                  <h2 className="text-[10px] font-black uppercase tracking-[0.2em] text-stone-400">Approval Chain</h2>
                  <ol className="mt-3">
                    {MOCK_TIMELINE.map((step, i) => {
                      const done = i < MOCK_TIMELINE.length - 1;
                      const last = i === MOCK_TIMELINE.length - 1;
                      return (
                        <li key={step} className="relative flex gap-3.5 pb-5 last:pb-0">
                          {i < MOCK_TIMELINE.length - 1 ? (
                            <span className="absolute left-[13px] top-7 h-full w-px border-l border-dashed border-stone-300" aria-hidden />
                          ) : null}
                          <span
                            className={cn(
                              "relative z-10 flex h-7 w-7 flex-none items-center justify-center rounded-full border text-[10px] font-black",
                              done
                                ? "border-emerald-700 bg-emerald-700 text-white"
                                : "border-stone-300 bg-white text-stone-500",
                            )}
                          >
                            {done ? <Check className="h-3.5 w-3.5" aria-hidden /> : i + 1}
                          </span>
                          <div className="min-w-0 pt-0.5">
                            <p className="text-[13.5px] font-bold text-stone-800">{step}</p>
                            <p className="text-[10.5px] italic text-stone-500">{last ? "Current stage" : "Completed"}</p>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                  <p className="mt-2 border-l-2 border-stone-300 pl-3 text-[11px] italic text-stone-500">{ACTIONS_TEXT}</p>
                </div>
              ) : null}

              {tab === "history" ? (
                <div>
                  <h2 className="text-[10px] font-black uppercase tracking-[0.2em] text-stone-400">Audit Ledger</h2>
                  <div className="mt-2">
                    {MOCK_HISTORY.map((h, i) => (
                      <div key={i} className="border-b border-dotted border-stone-300 py-2.5 last:border-0">
                        <p className="text-[12.5px] font-bold leading-snug text-stone-800">{h.title}</p>
                        <p className="mt-0.5 text-[10.5px] italic text-stone-500">
                          {h.actor} — {h.at}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>

        <p className="mt-3 text-center text-[9.5px] italic text-stone-400">
          Document dossier layout · all fields identical to the live screen
        </p>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// MOCK 6 — CREATE JOBS CONSOLE (the approved Ops Console language, applied to Create Jobs)
// Flow: approved requisitions land here automatically → HR creates the job (Draft,
// fully editable) → Post puts it live on the Portal Job Board → posted jobs LOCK.
// Sub-tabs: Ready Reqs / Jobs / Job Info / History + tips strip + Live Activity feed.
// ─────────────────────────────────────────────────────────────────────────────────────────────

const READY_ROWS = [
  { reqNumber: "REQ-0016", title: "Senior QA Engineer", department: "Software Development", by: "Ravi Menon", initials: "RM", openings: 2, budget: "6-8 LPA", closes: "Jan 15, 2027" },
  { reqNumber: "REQ-0013", title: "Marketing Lead", department: "Marketing", by: "Anita Kaur", initials: "AK", openings: 1, budget: "12-15 LPA", closes: "Jan 30, 2027" },
];

const CREATED_ROWS = [
  { reqNumber: "REQ-0012", job: "JOB-0041", title: "Junior Software Trainee", department: "Software Development", by: "Shakir Sinaj", initials: "SS" },
];

const JOB_ROWS = [
  { id: "JOB-0041", fromReq: "REQ-0012", title: "Junior Software Trainee", department: "Software Development", openings: 1, type: "Full-Time", location: "Bangalore-Head Office — Bangalore", grade: "Grade A — TechCorp Global", closes: "Dec 12, 2026", status: "Posted", applicants: 12, postedAt: "Dec 2, 2026, 04:30 pm", skills: ["React", "Python", "SQL"], about: "Entry-level trainee role. Work on production web features with the platform team, guided by senior engineers." },
  { id: "JOB-0040", fromReq: "REQ-0011", title: "Data Engineer 2", department: "IT — TechCorp Global", openings: 2, type: "Full-Time", location: "Hyderabad-Head Office — Hyderabad", grade: "Grade B — TechCorp Global", closes: "Dec 30, 2026", status: "Draft", applicants: 0, postedAt: null, skills: ["Python", "SQL", "Spark", "Airflow"], about: "Own ingestion pipelines and warehouse models. Python + SQL daily, Spark and Airflow for orchestration at scale." },
  { id: "JOB-0039", fromReq: "REQ-0007", title: "QA Engineer", department: "IT — HealthFirst Solutions", openings: 1, type: "Contract", location: "Bangalore-Head Office — Bangalore", grade: "Grade C — HealthFirst Solutions", closes: "Dec 20, 2026", status: "Posted", applicants: 7, postedAt: "Nov 28, 2026, 03:00 pm", skills: ["Manual QA", "Selenium", "Jira"], about: "Own test plans and regression cycles for the claims module. Selenium automation experience preferred." },
];

const JOB_HISTORY = [
  { icon: Globe, title: "Job posted — JOB-0041 live on the Portal Job Board", actor: "Priya Sharma", at: "Dec 2, 2026, 04:30 pm" },
  { icon: Pencil, title: "Job edited — JOB-0040 skills + closing date updated", actor: "Ravi Menon", at: "Dec 2, 2026, 10:05 am" },
  { icon: FileText, title: "Job created — JOB-0040 from approved requisition REQ-0011", actor: "Priya Sharma", at: "Dec 1, 2026, 09:12 am" },
  { icon: Globe, title: "Job posted — JOB-0039 live on the Portal Job Board", actor: "Ravi Menon", at: "Nov 28, 2026, 03:00 pm" },
  { icon: CheckCircle2, title: "Requisition approved — REQ-0016 ready for job creation", actor: "Priya Sharma", at: "Nov 27, 2026, 05:12 pm" },
];

const READY_GRID = "grid grid-cols-[90px_minmax(0,1.2fr)_150px_76px_92px_100px_112px] items-center gap-3";
const JOBS_GRID =
  "grid grid-cols-[84px_minmax(0,1.25fr)_150px_64px_84px_minmax(0,1fr)_132px_104px] items-center gap-3";

function JobsFormFields({
  title,
  department,
  openings,
  type,
  location,
  grade,
  closes,
  about,
  skills,
}: {
  title: string;
  department: string;
  openings: number;
  type: string;
  location: string;
  grade: string;
  closes: string;
  about: string;
  skills: string[];
}) {
  const field =
    "h-8 w-full rounded-md border border-slate-300 bg-white px-2.5 text-[11px] font-semibold text-slate-800 outline-none placeholder:font-normal placeholder:text-slate-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20";
  const label = "mb-1 block text-[9px] font-extrabold uppercase tracking-[0.08em] text-slate-400";
  return (
    <div className="overflow-hidden rounded-lg border border-emerald-100">
      <div className="border-b border-emerald-50 bg-emerald-50/40 px-4 py-2 text-[9.5px] font-extrabold uppercase tracking-[0.08em] text-slate-500">
        Job details — editable while Draft
      </div>
      <div className="grid grid-cols-1 gap-x-4 gap-y-3 px-4 py-3 sm:grid-cols-2">
        <div>
          <span className={label}>Job Title</span>
          <input aria-label="Job title" defaultValue={title} className={field} />
        </div>
        <div>
          <span className={label}>Department</span>
          <input aria-label="Department" defaultValue={department} className={field} />
        </div>
        <div>
          <span className={label}>Openings</span>
          <input aria-label="Openings" defaultValue={openings} className={field} />
        </div>
        <div>
          <span className={label}>Employment Type</span>
          <select aria-label="Employment type" defaultValue={type} className={cn(field, "appearance-none")}>
            <option>Full-Time</option>
            <option>Part-Time</option>
            <option>Contract</option>
            <option>Internship</option>
          </select>
        </div>
        <div>
          <span className={label}>Location</span>
          <input aria-label="Location" defaultValue={location} className={field} />
        </div>
        <div>
          <span className={label}>Grade</span>
          <input aria-label="Grade" defaultValue={grade} className={field} />
        </div>
        <div>
          <span className={label}>Closing Date</span>
          <input aria-label="Closing date" defaultValue={closes} className={field} />
        </div>
        <div className="flex items-end">
          <div className="w-full">
            <span className={label}>Skills</span>
            <div className="flex flex-wrap gap-1.5">
              {skills.map((s) => (
                <span key={s} className="rounded-md bg-emerald-50 px-2 py-1 text-[10px] font-bold text-emerald-700 ring-1 ring-emerald-200">
                  {s}
                </span>
              ))}
              <button
                type="button"
                className="rounded-md border border-dashed border-emerald-300 px-2 py-1 text-[10px] font-bold text-emerald-600 hover:bg-emerald-50"
              >
                + Add skill
              </button>
            </div>
          </div>
        </div>
        <div className="sm:col-span-2">
          <span className={label}>Job Description</span>
          <textarea
            aria-label="Job description"
            rows={3}
            defaultValue={about}
            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-[11px] font-medium leading-relaxed text-slate-800 outline-none placeholder:font-normal placeholder:text-slate-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
          />
        </div>
      </div>
    </div>
  );
}

function MockJobsConsole() {
  type JobsTab = "ready" | "jobs" | "info" | "history";
  const [tab, setTab] = React.useState<JobsTab>("ready");
  const [jobFilter, setJobFilter] = React.useState<"all" | "draft" | "posted">("all");
  const [selectedJobId, setSelectedJobId] = React.useState<string>(JOB_ROWS[1].id);
  const [newFromReq, setNewFromReq] = React.useState<(typeof READY_ROWS)[number] | null>(null);

  const tabs: { key: JobsTab; label: string }[] = [
    { key: "ready", label: "Ready Reqs (2)" },
    { key: "jobs", label: "Jobs (3)" },
    { key: "info", label: "Job Info" },
    { key: "history", label: "History" },
  ];
  const railIcons = [LayoutGrid, BriefcaseBusiness, Users, History, Settings];

  // User guide — what happens / how to edit / when locked (the Create Jobs flow)
  const tips = [
    {
      icon: Workflow,
      title: "What happens",
      text: "Approved requisition lands here → Create Job → edit the Draft → Post puts it live on the Portal Job Board.",
    },
    {
      icon: Pencil,
      title: "How to edit",
      text: "Open a Draft job → Job Info → change any field → Save Draft. Click a job row to switch between jobs.",
    },
    {
      icon: Lock,
      title: "When locked",
      text: "Once posted successfully the job locks — every field becomes read-only and only History keeps recording.",
    },
  ];

  const selectedJob = JOB_ROWS.find((j) => j.id === selectedJobId) ?? JOB_ROWS[1];
  const draftCount = JOB_ROWS.filter((j) => j.status === "Draft").length;
  const postedCount = JOB_ROWS.filter((j) => j.status === "Posted").length;
  const jobsShown = JOB_ROWS.filter((j) => jobFilter === "all" || jobFilter.toLowerCase() === j.status.toLowerCase());

  const startCreate = (r: (typeof READY_ROWS)[number]) => {
    setNewFromReq(r);
    setTab("info");
  };
  const openJob = (id: string) => {
    setNewFromReq(null);
    setSelectedJobId(id);
    setTab("info");
  };

  const BTN_PRIMARY =
    "inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg bg-emerald-600 px-3.5 text-[11px] font-extrabold text-white shadow-sm transition-colors hover:bg-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 disabled:cursor-not-allowed disabled:opacity-50";
  const BTN_SECONDARY =
    "inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3.5 text-[11px] font-extrabold text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 disabled:cursor-not-allowed disabled:opacity-50";

  return (
    <div className="flex h-screen flex-col bg-white text-slate-800">
      {/* command bar */}
      <header className="flex h-12 flex-none items-center gap-3 border-b border-emerald-100 bg-white px-3">
        <span className="flex h-7 w-7 items-center justify-center rounded-md bg-emerald-600 text-[10px] font-extrabold text-white">3B</span>
        <span className="text-[12px] font-extrabold tracking-tight text-slate-900">Create Jobs Ops</span>
        <div className="relative ml-4 hidden max-w-md flex-1 sm:block">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden />
          <input
            aria-label="Global search"
            placeholder="Search job, REQ, department…"
            className="h-8 w-full rounded-md border border-emerald-100 bg-emerald-50/70 pl-8 pr-2 text-[11.5px] text-slate-700 outline-none placeholder:text-slate-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15"
          />
        </div>
        <div className="ml-auto flex items-center gap-2">
          <span className="hidden items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[10px] font-extrabold text-emerald-700 sm:inline-flex">
            <span className="relative flex h-1.5 w-1.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" aria-hidden />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden />
            </span>
            LIVE
          </span>
          <button type="button" aria-label="Notifications" className="flex h-7 w-7 items-center justify-center rounded-md text-slate-500 hover:bg-emerald-50 hover:text-emerald-700">
            <Bell className="h-4 w-4" aria-hidden />
          </button>
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-emerald-600 text-[9px] font-extrabold text-white">PS</span>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {/* icon rail */}
        <nav className="flex w-12 flex-none flex-col items-center gap-1 border-r border-emerald-100 bg-emerald-50/50 py-3" aria-label="Console sections">
          {railIcons.map((Icon, i) => (
            <button
              key={i}
              type="button"
              aria-label={`Section ${i + 1}`}
              className={cn(
                "flex h-8 w-8 items-center justify-center rounded-lg transition",
                i === 1 ? "bg-emerald-600 text-white shadow-sm" : "text-emerald-700/60 hover:bg-emerald-100 hover:text-emerald-800",
              )}
            >
              <Icon className="h-4 w-4" aria-hidden />
            </button>
          ))}
        </nav>

        {/* center pane */}
        <section className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center justify-between border-b border-emerald-100 px-4 py-2.5">
            <h1 className="text-[13px] font-extrabold text-slate-900">Create Jobs</h1>
            <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-extrabold text-emerald-700">
              {JOB_ROWS.length} jobs · {READY_ROWS.length} ready
            </span>
          </div>

          {/* underline tabs */}
          <div className="flex border-b border-emerald-100 px-4">
            {tabs.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                aria-pressed={tab === t.key}
                className={cn(
                  "-mb-px border-b-2 px-3.5 py-2 text-[11.5px] font-extrabold transition",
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
            {tips.map((t) => (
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
            {/* ══════════ TAB: READY REQS ══════════ */}
            {tab === "ready" ? (
              <div className="min-w-[780px]">
                <div className="flex items-center gap-2 border-b border-emerald-50 bg-emerald-50/40 px-4 py-2.5">
                  <Workflow className="h-3.5 w-3.5 flex-none text-emerald-600" aria-hidden />
                  <p className="text-[10.5px] font-semibold leading-snug text-slate-600">
                    <b className="font-extrabold text-emerald-800">Approved requisitions land here automatically.</b>{" "}
                    Create the job, edit it while Draft, then Post — posting locks it and puts it live on the Portal Job Board.
                  </p>
                </div>
                <div className={cn(READY_GRID, "border-b border-emerald-100 bg-emerald-50/40 px-4 py-2 text-[9px] font-extrabold uppercase tracking-[0.08em] text-slate-500")}>
                  <span>Req ID</span>
                  <span>Position</span>
                  <span>Requested by</span>
                  <span className="text-center">Openings</span>
                  <span>Budget</span>
                  <span>Closes</span>
                  <span className="text-right">Action</span>
                </div>
                {READY_ROWS.map((r) => (
                  <div key={r.reqNumber} className={cn(READY_GRID, "border-b border-emerald-50 px-4 py-2.5 transition hover:bg-emerald-50/60")}>
                    <span className="font-mono text-[10.5px] font-bold tracking-wider text-emerald-600">{r.reqNumber}</span>
                    <span className="min-w-0">
                      <span className="block truncate text-[12px] font-bold text-slate-900">{r.title}</span>
                      <span className="block truncate text-[9.5px] text-slate-500">{r.department}</span>
                    </span>
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="flex h-5 w-5 flex-none items-center justify-center rounded-full bg-emerald-100 text-[8px] font-extrabold text-emerald-700">{r.initials}</span>
                      <span className="truncate text-[10.5px] text-slate-600">{r.by}</span>
                    </span>
                    <span className="text-center text-[11px] font-bold text-slate-700">{r.openings}</span>
                    <span className="inline-flex items-center gap-1 text-[10.5px] font-bold text-slate-700">
                      <IndianRupee className="h-3 w-3 text-slate-400" aria-hidden />
                      {r.budget}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[10.5px] text-slate-600">
                      <CalendarDays className="h-3 w-3 text-slate-400" aria-hidden />
                      {r.closes}
                    </span>
                    <span className="text-right">
                      <button type="button" onClick={() => startCreate(r)} className={BTN_PRIMARY}>
                        <BriefcaseBusiness className="h-3.5 w-3.5" aria-hidden />
                        Create Job
                      </button>
                    </span>
                  </div>
                ))}
                {CREATED_ROWS.map((r) => (
                  <div key={r.reqNumber} className={cn(READY_GRID, "border-b border-emerald-50 bg-slate-50/60 px-4 py-2.5")}>
                    <span className="font-mono text-[10.5px] font-bold tracking-wider text-slate-400">{r.reqNumber}</span>
                    <span className="min-w-0">
                      <span className="block truncate text-[12px] font-bold text-slate-500">{r.title}</span>
                      <span className="block truncate text-[9.5px] text-slate-400">{r.department}</span>
                    </span>
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="flex h-5 w-5 flex-none items-center justify-center rounded-full bg-slate-200 text-[8px] font-extrabold text-slate-500">{r.initials}</span>
                      <span className="truncate text-[10.5px] text-slate-400">{r.by}</span>
                    </span>
                    <span className="text-center text-[11px] font-bold text-slate-400">1</span>
                    <span className="text-[10.5px] text-slate-400">—</span>
                    <span className="text-[10.5px] text-slate-400">—</span>
                    <span className="text-right">
                      <button
                        type="button"
                        onClick={() => openJob(r.job)}
                        className="inline-flex items-center gap-1.5 text-[10.5px] font-extrabold text-emerald-700 hover:text-emerald-800"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                        Job created · {r.job}
                      </button>
                    </span>
                  </div>
                ))}
              </div>
            ) : null}

            {/* ══════════ TAB: JOBS BOARD ══════════ */}
            {tab === "jobs" ? (
              <div className="min-w-[860px]">
                <div className="flex flex-wrap items-center gap-1.5 border-b border-emerald-50 px-3 py-2.5">
                  {([
                    { key: "all", label: `All jobs (${JOB_ROWS.length})` },
                    { key: "draft", label: `Draft — editable (${draftCount})` },
                    { key: "posted", label: `Posted — locked (${postedCount})` },
                  ] as const).map((c) => (
                    <button
                      key={c.key}
                      type="button"
                      onClick={() => setJobFilter(c.key)}
                      className={cn(
                        "whitespace-nowrap rounded-full border px-2.5 py-1 text-[10px] font-semibold transition-colors",
                        jobFilter === c.key
                          ? "border-emerald-700 bg-emerald-700 text-white shadow-sm"
                          : "border-slate-300 bg-white text-slate-600 hover:border-slate-400 hover:text-slate-900",
                      )}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
                <div className={cn(JOBS_GRID, "border-b border-emerald-100 bg-emerald-50/40 px-4 py-2 text-[9px] font-extrabold uppercase tracking-[0.08em] text-slate-500")}>
                  <span>Job ID</span>
                  <span>Position</span>
                  <span>Department</span>
                  <span className="text-center">Open.</span>
                  <span>Type</span>
                  <span>Location</span>
                  <span>Status</span>
                  <span className="text-right">Action</span>
                </div>
                {jobsShown.map((j) => {
                  const posted = j.status === "Posted";
                  return (
                    <div
                      key={j.id}
                      className={cn(JOBS_GRID, "cursor-pointer border-b border-emerald-50 px-4 py-2.5 transition hover:bg-emerald-50/60")}
                      onClick={() => openJob(j.id)}
                    >
                      <span className="font-mono text-[10.5px] font-bold tracking-wider text-emerald-600">{j.id}</span>
                      <span className="min-w-0">
                        <span className="block truncate text-[12px] font-bold text-slate-900">{j.title}</span>
                        <span className="block truncate text-[9.5px] text-slate-500">from REQ · {j.fromReq}</span>
                      </span>
                      <span className="truncate text-[10.5px] text-slate-600">{j.department}</span>
                      <span className="text-center text-[11px] font-bold text-slate-700">{j.openings}</span>
                      <span className="text-[10.5px] text-slate-600">{j.type}</span>
                      <span className="truncate text-[10.5px] text-slate-600">{j.location}</span>
                      <span className="min-w-0">
                        <span
                          className={cn(
                            "inline-flex rounded-full px-2 py-0.5 text-[9.5px] font-extrabold",
                            posted ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200" : "bg-amber-50 text-amber-700 ring-1 ring-amber-200",
                          )}
                        >
                          {posted ? "Posted" : "Draft"}
                        </span>
                        <span className={cn("mt-1 block truncate text-[9px] font-bold", posted ? "text-emerald-600" : "text-slate-400")}>
                          {posted ? "Live on Portal Job Board" : "Not on portal yet"}
                        </span>
                      </span>
                      <span className="text-right">
                        {posted ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-400">
                            <Lock className="h-3 w-3" aria-hidden />
                            View only
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openJob(j.id);
                            }}
                            className={BTN_PRIMARY}
                          >
                            <Pencil className="h-3 w-3" aria-hidden />
                            Edit
                          </button>
                        )}
                      </span>
                    </div>
                  );
                })}
                <p className="px-4 py-3 text-[10px] font-semibold text-slate-400">
                  Click any row to open its Job Info — Draft opens editable, Posted opens locked.
                </p>
              </div>
            ) : null}

            {/* ══════════ TAB: JOB INFO ══════════ */}
            {tab === "info" ? (
              newFromReq ? (
                <div className="flex flex-col gap-4 px-4 py-4">
                  {/* identity header — new job from an approved requisition */}
                  <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-emerald-100 bg-emerald-50/40 px-4 py-3">
                    <div className="min-w-0">
                      <p className="font-mono text-[10px] font-bold tracking-wider text-emerald-600">
                        New Job · from {newFromReq.reqNumber}
                      </p>
                      <h2 className="mt-0.5 text-[16px] font-extrabold tracking-[-0.01em] text-slate-900">{newFromReq.title}</h2>
                      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                        <span className="inline-flex items-center gap-1.5">
                          <Building2 className="h-3.5 w-3.5" aria-hidden />
                          {newFromReq.department}
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-100 text-[8.5px] font-extrabold text-emerald-700">
                            {newFromReq.initials}
                          </span>
                          Requested by <b className="font-bold text-slate-700">{newFromReq.by}</b>
                        </span>
                      </p>
                    </div>
                    <div className="flex flex-none flex-col items-end gap-1.5">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-[11px] font-extrabold text-emerald-700 ring-1 ring-emerald-200">
                        <CheckCircle2 className="h-3 w-3" aria-hidden />
                        Approved requisition
                      </span>
                      <span className="inline-flex items-center rounded-full bg-amber-50 px-3 py-1 text-[11px] font-extrabold text-amber-700 ring-1 ring-amber-200">
                        Saves as Draft
                      </span>
                    </div>
                  </div>

                  <JobsFormFields
                    title={newFromReq.title}
                    department={newFromReq.department}
                    openings={newFromReq.openings}
                    type="Full-Time"
                    location="Bangalore-Head Office — Bangalore"
                    grade="Grade B — TechCorp Global"
                    closes={newFromReq.closes}
                    about={`Role raised via ${newFromReq.reqNumber}. Describe responsibilities, must-have skills and interview rounds here.`}
                    skills={["Communication"]}
                  />

                  {/* actions + lock explainer */}
                  <div className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-100 px-4 py-3">
                    <button type="button" className={BTN_SECONDARY}>
                      <Save className="h-3.5 w-3.5" aria-hidden />
                      Save Draft
                    </button>
                    <button type="button" className={BTN_PRIMARY}>
                      <Globe className="h-3.5 w-3.5" aria-hidden />
                      Post to Portal
                    </button>
                    <span className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold text-slate-500">
                      <Lock className="h-3.5 w-3.5 text-amber-500" aria-hidden />
                      Posting publishes it on the Portal Job Board and locks every field.
                    </span>
                  </div>
                </div>
              ) : selectedJob.status === "Draft" ? (
                <div className="flex flex-col gap-4 px-4 py-4">
                  {/* identity header — draft job */}
                  <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-amber-100 bg-amber-50/50 px-4 py-3">
                    <div className="min-w-0">
                      <p className="font-mono text-[10px] font-bold tracking-wider text-emerald-600">
                        {selectedJob.id} · from {selectedJob.fromReq}
                      </p>
                      <h2 className="mt-0.5 text-[16px] font-extrabold tracking-[-0.01em] text-slate-900">{selectedJob.title}</h2>
                      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                        <span className="inline-flex items-center gap-1.5">
                          <Building2 className="h-3.5 w-3.5" aria-hidden />
                          {selectedJob.department}
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <MapPin className="h-3.5 w-3.5" aria-hidden />
                          {selectedJob.location}
                        </span>
                      </p>
                    </div>
                    <div className="flex flex-none flex-col items-end gap-1.5">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-[11px] font-extrabold text-amber-700 ring-1 ring-amber-200">
                        <Pencil className="h-3 w-3" aria-hidden />
                        Draft — editable
                      </span>
                      <span className="inline-flex items-center rounded-full bg-slate-100 px-3 py-1 text-[10px] font-extrabold text-slate-500 ring-1 ring-slate-200">
                        Not on portal yet
                      </span>
                    </div>
                  </div>

                  {/* stat tiles */}
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {[
                      { icon: Users, label: "Openings", value: String(selectedJob.openings) },
                      { icon: BriefcaseBusiness, label: "Employment", value: selectedJob.type },
                      { icon: CalendarDays, label: "Closing Date", value: selectedJob.closes },
                      { icon: IndianRupee, label: "Grade", value: selectedJob.grade.split(" — ")[0] },
                    ].map((s) => (
                      <div key={s.label} className="rounded-lg border border-emerald-100 px-3 py-2">
                        <s.icon className="h-3.5 w-3.5 text-emerald-600" aria-hidden />
                        <p className="mt-1 text-[9px] font-bold uppercase tracking-wide text-slate-400">{s.label}</p>
                        <p className="text-[12px] font-extrabold text-slate-800">{s.value}</p>
                      </div>
                    ))}
                  </div>

                  <JobsFormFields
                    title={selectedJob.title}
                    department={selectedJob.department}
                    openings={selectedJob.openings}
                    type={selectedJob.type}
                    location={selectedJob.location}
                    grade={selectedJob.grade}
                    closes={selectedJob.closes}
                    about={selectedJob.about}
                    skills={selectedJob.skills}
                  />

                  {/* actions + portal preview + lock playbook */}
                  <div className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-100 px-4 py-3">
                    <button type="button" className={BTN_SECONDARY}>
                      <Save className="h-3.5 w-3.5" aria-hidden />
                      Save Draft
                    </button>
                    <button type="button" className={BTN_PRIMARY}>
                      <Globe className="h-3.5 w-3.5" aria-hidden />
                      Post to Portal
                    </button>
                    <span className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold text-slate-500">
                      <Lock className="h-3.5 w-3.5 text-amber-500" aria-hidden />
                      Posting publishes it on the Portal Job Board and locks every field.
                    </span>
                  </div>

                  <div className="grid gap-3 lg:grid-cols-2">
                    {/* portal preview */}
                    <div className="rounded-lg border border-emerald-100 bg-emerald-50/30 p-3">
                      <p className="text-[9px] font-extrabold uppercase tracking-[0.08em] text-emerald-700">
                        Portal preview — candidate view once posted
                      </p>
                      <div className="mt-2 rounded-lg border border-slate-200 bg-white p-3">
                        <p className="text-[12px] font-extrabold text-slate-900">{selectedJob.title}</p>
                        <p className="mt-0.5 text-[10px] text-slate-500">
                          {selectedJob.department} · {selectedJob.type} · {selectedJob.location}
                        </p>
                        <div className="mt-2.5 flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[9.5px] font-extrabold text-emerald-700 ring-1 ring-emerald-200">
                            <Globe className="h-2.5 w-2.5" aria-hidden />
                            portal.3boxes.com/jobs
                          </span>
                          <span className="inline-flex h-7 items-center rounded-lg bg-emerald-600 px-3 text-[10.5px] font-extrabold text-white">
                            Apply now
                          </span>
                        </div>
                      </div>
                      <p className="mt-2 text-[9.5px] leading-relaxed text-slate-500">
                        The job appears on the Portal Job Board the moment it is posted. Before posting, it stays inside this console only.
                      </p>
                    </div>

                    {/* state playbook */}
                    <div className="grid gap-2 sm:grid-cols-2">
                      {[
                        { title: "Draft", text: "Fully editable — change any field and Save Draft as often as needed." },
                        { title: "Posted", text: "Locked forever — fields freeze, History records who did what. Only posting status (Open / Paused / Closed) can still change." },
                        { title: "Portal", text: "Posting publishes the job to the Portal Job Board instantly — candidates see the info and can apply." },
                        { title: "History", text: "Every create, edit and post is recorded automatically with actor and timestamp." },
                      ].map((c) => (
                        <div key={c.title} className="rounded-lg border border-emerald-100 px-3 py-2.5">
                          <p className="text-[10.5px] font-extrabold text-emerald-800">{c.title}</p>
                          <p className="mt-0.5 text-[10px] leading-relaxed text-slate-600">{c.text}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-4 px-4 py-4">
                  {/* identity header — posted job (locked) */}
                  <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-emerald-100 bg-emerald-50/40 px-4 py-3">
                    <div className="min-w-0">
                      <p className="font-mono text-[10px] font-bold tracking-wider text-emerald-600">
                        {selectedJob.id} · from {selectedJob.fromReq}
                      </p>
                      <h2 className="mt-0.5 text-[16px] font-extrabold tracking-[-0.01em] text-slate-900">{selectedJob.title}</h2>
                      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                        <span className="inline-flex items-center gap-1.5">
                          <Building2 className="h-3.5 w-3.5" aria-hidden />
                          {selectedJob.department}
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <MapPin className="h-3.5 w-3.5" aria-hidden />
                          {selectedJob.location}
                        </span>
                      </p>
                    </div>
                    <div className="flex flex-none flex-col items-end gap-1.5">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-[11px] font-extrabold text-emerald-700 ring-1 ring-emerald-200">
                        <Globe className="h-3 w-3" aria-hidden />
                        Posted — Live on Portal
                      </span>
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1 text-[10px] font-extrabold text-slate-500 ring-1 ring-slate-200">
                        <Lock className="h-3 w-3" aria-hidden />
                        Posted {selectedJob.postedAt}
                      </span>
                    </div>
                  </div>

                  {/* locked banner */}
                  <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3">
                    <Lock className="mt-0.5 h-4 w-4 flex-none text-amber-500" aria-hidden />
                    <p className="text-[11px] font-semibold leading-relaxed text-amber-800">
                      This job is posted successfully — <b className="font-extrabold">editing is locked</b>. All fields below are
                      read-only; History keeps every change that was made before posting.
                    </p>
                  </div>

                  {/* stat tiles */}
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {[
                      { icon: Users, label: "Openings", value: String(selectedJob.openings) },
                      { icon: BriefcaseBusiness, label: "Employment", value: selectedJob.type },
                      { icon: CalendarDays, label: "Closing Date", value: selectedJob.closes },
                      { icon: Users, label: "Applicants", value: String(selectedJob.applicants) },
                    ].map((s) => (
                      <div key={s.label} className="rounded-lg border border-emerald-100 px-3 py-2">
                        <s.icon className="h-3.5 w-3.5 text-emerald-600" aria-hidden />
                        <p className="mt-1 text-[9px] font-bold uppercase tracking-wide text-slate-400">{s.label}</p>
                        <p className="text-[12px] font-extrabold text-slate-800">{s.value}</p>
                      </div>
                    ))}
                  </div>

                  {/* read-only details */}
                  <div className="overflow-hidden rounded-lg border border-emerald-100">
                    <div className="border-b border-emerald-50 bg-emerald-50/40 px-4 py-2 text-[9.5px] font-extrabold uppercase tracking-[0.08em] text-slate-500">
                      Job details — read-only
                    </div>
                    {[
                      { label: "Job Title", value: selectedJob.title },
                      { label: "Department", value: selectedJob.department },
                      { label: "Openings", value: String(selectedJob.openings) },
                      { label: "Employment Type", value: selectedJob.type },
                      { label: "Location", value: selectedJob.location },
                      { label: "Grade", value: selectedJob.grade },
                      { label: "Closing Date", value: selectedJob.closes },
                    ].map((d, i) => (
                      <div
                        key={d.label}
                        className={cn(
                          "grid grid-cols-[150px_minmax(0,1fr)] items-center gap-3 px-4 py-2.5",
                          i > 0 && "border-t border-emerald-50",
                        )}
                      >
                        <span className="text-[9.5px] font-extrabold uppercase tracking-wide text-slate-400">{d.label}</span>
                        <span className="text-[11.5px] font-bold text-slate-700">{d.value}</span>
                      </div>
                    ))}
                    <div className="grid grid-cols-[150px_minmax(0,1fr)] items-center gap-3 border-t border-emerald-50 px-4 py-2.5">
                      <span className="text-[9.5px] font-extrabold uppercase tracking-wide text-slate-400">Skills</span>
                      <span className="flex flex-wrap gap-1.5">
                        {selectedJob.skills.map((s) => (
                          <span key={s} className="rounded-md bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 ring-1 ring-emerald-200">
                            {s}
                          </span>
                        ))}
                      </span>
                    </div>
                  </div>

                  {/* actions — view only */}
                  <div className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-100 px-4 py-3">
                    <button type="button" className={BTN_SECONDARY}>
                      <Globe className="h-3.5 w-3.5" aria-hidden />
                      View on Portal
                    </button>
                    <button type="button" disabled className={BTN_SECONDARY}>
                      <Lock className="h-3.5 w-3.5" aria-hidden />
                      Edit — locked
                    </button>
                    <span className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold text-slate-500">
                      Posted jobs never change — applicants keep a stable view of the role.
                    </span>
                  </div>
                </div>
              )
            ) : null}

            {/* ══════════ TAB: HISTORY ══════════ */}
            {tab === "history" ? (
              <div className="flex flex-col">
                {JOB_HISTORY.map((h, i) => (
                  <div key={i} className={cn("flex gap-3 px-4 py-3", i > 0 && "border-t border-emerald-50")}>
                    <span className="flex h-7 w-7 flex-none items-center justify-center rounded-lg bg-emerald-50 text-emerald-600">
                      <h.icon className="h-3.5 w-3.5" aria-hidden />
                    </span>
                    <div className="min-w-0">
                      <p className="text-[12px] font-bold leading-snug text-slate-800">{h.title}</p>
                      <p className="mt-0.5 text-[10px] text-slate-500">
                        {h.actor} · {h.at}
                      </p>
                    </div>
                  </div>
                ))}
                <p className="mt-auto border-t border-emerald-100 bg-emerald-50/40 px-4 py-2.5 text-[9.5px] leading-relaxed text-slate-500">
                  Recorded automatically — job created, job edited, job posted — each with actor, optional note and timestamp. Posted jobs
                  are locked, so History is the only thing that still changes.
                </p>
              </div>
            ) : null}
          </div>
        </section>

        {/* right activity feed */}
        <aside className="hidden w-[290px] flex-none flex-col border-l border-emerald-100 bg-emerald-50/40 xl:flex">
          <div className="flex items-center gap-2 border-b border-emerald-100 px-4 py-2.5">
            <Activity className="h-3.5 w-3.5 text-emerald-600" aria-hidden />
            <h2 className="text-[11.5px] font-extrabold text-slate-900">Live Activity</h2>
            <span className="ml-auto text-[9px] font-extrabold uppercase tracking-wider text-emerald-600/70">Audit stream</span>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
            {JOB_HISTORY.map((h, i) => (
              <div key={i} className="relative flex gap-2.5 pb-4 last:pb-0">
                {i < JOB_HISTORY.length - 1 ? (
                  <span className="absolute left-[10px] top-6 h-full w-px bg-emerald-200/70" aria-hidden />
                ) : null}
                <span className="relative z-10 mt-0.5 h-2.5 w-2.5 flex-none rounded-full bg-emerald-500 ring-4 ring-emerald-50" aria-hidden />
                <div className="min-w-0">
                  <p className="text-[11px] font-bold leading-snug text-slate-700">{h.title}</p>
                  <p className="mt-0.5 text-[9.5px] text-slate-500">
                    {h.actor} · {h.at}
                  </p>
                </div>
              </div>
            ))}
          </div>
          <p className="border-t border-emerald-100 px-4 py-2 text-[9.5px] font-semibold text-slate-500">
            Showing audit trail for all jobs
          </p>
        </aside>
      </div>
    </div>
  );
}

// ───────────────────────────────────────────────────────────── gallery shell ─────────────────────────────────────────────────────────────

const MOCKS: { id: string; name: string; structure: string; Component: React.ComponentType }[] = [
  { id: "gradient-hero", name: "1 · Gradient Hero", structure: "Gradient hero band + glass KPIs + overlapping tab card", Component: MockGradientHero },
  { id: "split-workspace", name: "2 · Split Workspace", structure: "Master list pane + detail pane, segmented tabs", Component: MockSplitWorkspace },
  { id: "pipeline-board", name: "3 · Pipeline Board", structure: "Kanban columns per status + docked drawer tabs", Component: MockPipelineBoard },
  { id: "ops-console", name: "4 · Ops Console", structure: "Green & white console: guide tips + Req Info screen + code-accurate approval + audit feed", Component: MockOpsConsole },
  { id: "document-dossier", name: "5 · Document Dossier", structure: "Paper sheet + folder tabs + meta rail ledger", Component: MockDocumentDossier },
  { id: "jobs-console", name: "6 · Create Jobs Console", structure: "Create Jobs in the approved Ops Console style: Ready Reqs → Create Job → edit Draft → Post locks + Portal Job Board", Component: MockJobsConsole },
];

export function RequisitionMockGallery({ onOpenApp }: { onOpenApp: () => void }) {
  const [active, setActive] = React.useState(0);
  const [solo, setSolo] = React.useState(false);

  // Deep links: ?solo=N (full reload, preferred) or #solo-N / #mock-N (hash nav).
  React.useEffect(() => {
    const sync = () => {
      const m =
        window.location.hash.match(/^#(?:solo-|mock-)([1-6])$/) ??
        window.location.search.match(/[?&]solo=([1-6])/);
      if (m) setActive(Number(m[1]) - 1);
      setSolo(window.location.hash.startsWith("#solo-") || /[?&]solo=[1-6]/.test(window.location.search));
    };
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);

  const Active = MOCKS[active].Component;

  // solo mode — chrome-less render for clean screenshots
  if (solo) {
    return <Active />;
  }

  return (
    <div className="flex min-h-screen flex-col bg-slate-950">
      <header className="sticky top-0 z-40 border-b border-slate-800 bg-slate-950/90 backdrop-blur">
        <div className="mx-auto flex w-full max-w-[1400px] flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 flex-none items-center justify-center rounded-lg bg-emerald-600 text-[12px] font-extrabold text-white">
              3B
            </span>
            <div className="min-w-0">
              <p className="text-[13px] font-extrabold leading-tight text-white">Recruitment Screen Mocks — 6 Designs</p>
              <p className="text-[10px] text-slate-400">1-5 · Requisition redesigns · 6 · Create Jobs Ops Console · sub-tabs inside · same fields</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenApp}
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 px-3.5 py-2 text-[11.5px] font-bold text-slate-300 transition hover:border-emerald-500 hover:text-emerald-400"
          >
            <LayoutGrid className="h-3.5 w-3.5" aria-hidden />
            Open HRMS App
          </button>
        </div>

        {/* mock switcher */}
        <div className="mx-auto flex w-full max-w-[1400px] flex-wrap gap-2 px-4 pb-3">
          {MOCKS.map((m, i) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setActive(i)}
              aria-pressed={active === i}
              className={cn(
                "inline-flex items-center gap-2 rounded-full border px-3.5 py-2 text-[11.5px] font-bold transition",
                active === i
                  ? "border-emerald-500 bg-emerald-600 text-white shadow-[0_0_0_3px_rgba(5,150,105,0.25)]"
                  : "border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-500",
              )}
            >
              <span
                className={cn(
                  "flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-extrabold",
                  active === i ? "bg-white text-emerald-700" : "bg-slate-800 text-slate-400",
                )}
              >
                {i + 1}
              </span>
              {m.name}
            </button>
          ))}
        </div>
      </header>

      {/* active mock info */}
      <div className="border-b border-slate-800/60 bg-slate-900/40">
        <div className="mx-auto flex w-full max-w-[1400px] flex-wrap items-center justify-between gap-2 px-4 py-2">
          <p className="text-[11.5px] text-slate-400">
            <b className="font-extrabold text-slate-200">{MOCKS[active].name}</b> — {MOCKS[active].structure}
          </p>
          <p className="text-[10.5px] text-slate-500">
            Fields: REQ ID · Title · Department · Requested by · Openings · Budget · Closing Date · Rounds · Skills · Details · Timeline · History
          </p>
        </div>
      </div>

      <main className="flex-1">
        <Active />
      </main>
    </div>
  );
}
