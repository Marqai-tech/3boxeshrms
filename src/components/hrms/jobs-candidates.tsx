"use client";

import * as React from "react";
import { toast } from "sonner";
import {
  BriefcaseBusiness,
  Check,
  Search,
  Star,
  Users,
  Inbox,
  X,
} from "lucide-react";
import {
  BackBtn,
  Badge,
  Btn,
  Card,
  Chip,
  Crumb,
  EmptyState,
  Micro,
  PageHeader,
  SkillChip,
} from "./ui";
import {
  fmtDate,
  stageBadgeClass,
  type ApplicationRecord,
  type CandidateRecord,
  type PostingRecord,
} from "@/lib/hrms/types";
import { cn } from "@/lib/utils";

// ───────────────────────────── shared table scaffolding ─────────────────────────────

function Th({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("px-3 py-2 text-[9px] font-extrabold uppercase tracking-[0.04em] text-slate-500", className)}>
      {children}
    </div>
  );
}

/** Shared candidate card — identical structure on Find Candidates + Saved Candidates
 *  so every card lines up: avatar row, one detail line, one skill row, one footer. */
function CandidateCardShell({
  c,
  footer,
}: {
  c: CandidateRecord;
  footer: React.ReactNode;
}) {
  const initials = c.name.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase();
  const extra = c.skills.length - 4;
  return (
    <Card className="flex min-w-0 flex-col p-4">
      {/* Identity row — avatar + name/role left, source badge right */}
      <div className="flex items-start gap-2.5">
        <span className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-green-50 text-[12px] font-extrabold text-green-700">
          {initials}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[12px] font-extrabold text-slate-900" title={c.name}>{c.name}</p>
          <p className="line-clamp-2 break-words text-[11px] leading-4 text-slate-500" title={c.title ?? ""}>{c.title ?? "—"}</p>
        </div>
        <Badge className="flex-none bg-slate-100 capitalize text-slate-600">{c.source}</Badge>
      </div>

      {/* One detail line — experience only, plain words */}
      <p className="mt-2.5 truncate text-[10px] text-slate-400" title={c.experience ?? ""}>
        {c.experience || "Experience not added"}
      </p>

      {/* Skills — max 4 chips, then "+N more" so cards stay even */}
      <div className="mt-2 flex flex-wrap gap-1.5">
        {c.skills.slice(0, 4).map((s) => (
          <SkillChip key={s}>{s}</SkillChip>
        ))}
        {extra > 0 ? (
          <span className="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500">
            +{extra} more
          </span>
        ) : null}
      </div>

      {/* Footer — email left, one clear action right, always bottom-aligned */}
      <div className="mt-auto pt-3">
        <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
          <span className="min-w-0 truncate text-[10px] text-slate-400" title={c.email}>{c.email}</span>
          {footer}
        </div>
      </div>
    </Card>
  );
}

// ──────────────────────────────────────── Jobs ────────────────────────────────────────

export function JobsScreen({
  postings,
  onStatusChange,
  onBack,
}: {
  postings: PostingRecord[];
  onStatusChange: (id: string, status: PostingRecord["status"]) => Promise<boolean>;
  onBack: () => void;
}) {
  const [busyId, setBusyId] = React.useState<string | null>(null);

  const change = async (id: string, status: PostingRecord["status"]) => {
    setBusyId(id);
    const ok = await onStatusChange(id, status);
    setBusyId(null);
    if (ok) toast.success(`Posting marked ${status}.`);
  };

  return (
    <div className="flex flex-col gap-3">
      <div>
        <BackBtn onClick={onBack} label="Back" />
      </div>
      <Crumb
        items={[
          <span key="mod">Recruitment</span>,
          <span key="grp">Create Jobs</span>,
          <span key="cur" className="font-bold text-green-700">Jobs</span>,
        ]}
      />
      <PageHeader
        title="Jobs"
        sub="Openings published from approved requisitions — change a posting's status inline"
      />

      {postings.length === 0 ? (
        <EmptyState
          icon={<BriefcaseBusiness className="h-8 w-8" aria-hidden />}
          title="No job postings yet"
          sub="Open an approved requisition and use “Create Job Posting” to publish it here."
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="min-w-[720px] border-b border-slate-100 bg-slate-50/90">
            <div className="grid grid-cols-[minmax(0,1.4fr)_110px_minmax(0,1fr)_64px_84px_minmax(0,1fr)_92px] items-center">
              <Th>Position</Th>
              <Th>Req ID</Th>
              <Th>Department</Th>
              <Th className="text-center">Openings</Th>
              <Th>Type</Th>
              <Th>Location</Th>
              <Th className="text-center">Status</Th>
            </div>
          </div>
          {postings.map((p) => (
            <div
              key={p.id}
              data-testid={`posting-${p.title.replace(/\s+/g, "-").toLowerCase()}`}
              className="grid min-w-[720px] grid-cols-[minmax(0,1.4fr)_110px_minmax(0,1fr)_64px_84px_minmax(0,1fr)_92px] items-center border-b border-slate-50 px-3 py-2.5 text-[11px] last:border-0 hover:bg-slate-50"
            >
              <span className="min-w-0 pr-2">
                <span className="block truncate font-extrabold text-slate-900">{p.title}</span>
                <span className="block text-[9px] text-slate-400">Created {fmtDate(p.createdAt)}</span>
              </span>
              <span className="font-bold text-slate-600">{p.reqNumber ?? "—"}</span>
              <span className="break-words pr-2 text-slate-600">{p.department}</span>
              <span className="text-center text-slate-700">{p.openings}</span>
              <span className="capitalize text-slate-600">{p.employmentType}</span>
              <span className="break-words pr-2 text-slate-600">{p.location ?? "—"}</span>
              <span className="flex justify-center">
                <select
                  aria-label={`Status for ${p.title}`}
                  disabled={busyId === p.id}
                  value={p.status}
                  onChange={(e) => change(p.id, e.target.value as PostingRecord["status"])}
                  className={cn(
                    "h-[28px] w-full rounded-md border border-slate-300 bg-white px-1.5 text-[10px] font-bold capitalize text-slate-700 outline-none focus:border-green-500",
                    p.status === "open" && "border-green-200 text-green-700",
                    p.status === "paused" && "border-amber-200 text-amber-700",
                    p.status === "closed" && "border-slate-200 text-slate-500",
                  )}
                >
                  <option value="open">Open</option>
                  <option value="paused">Paused</option>
                  <option value="closed">Closed</option>
                </select>
              </span>
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}

// ─────────────────────────────────── Find Candidates ───────────────────────────────────

export function FindCandidateScreen({
  candidates,
  onTogglePool,
  onBack,
}: {
  candidates: CandidateRecord[];
  onTogglePool: (id: string, add: boolean) => Promise<boolean>;
  onBack: () => void;
}) {
  const [q, setQ] = React.useState("");
  const [busyId, setBusyId] = React.useState<string | null>(null);

  const filtered = React.useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return candidates;
    return candidates.filter(
      (c) =>
        c.name.toLowerCase().includes(needle) ||
        (c.title ?? "").toLowerCase().includes(needle) ||
        c.skills.some((s) => s.toLowerCase().includes(needle)),
    );
  }, [candidates, q]);

  const toggle = async (c: CandidateRecord) => {
    setBusyId(c.id);
    const ok = await onTogglePool(c.id, !c.inTalentPool);
    setBusyId(null);
    if (ok) {
      toast.success(c.inTalentPool ? `${c.name} removed from your saved list.` : `${c.name} saved.`);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div>
        <BackBtn onClick={onBack} label="Back" />
      </div>
      <Crumb
        items={[
          <span key="mod">Recruitment</span>,
          <span key="grp">Create Jobs</span>,
          <span key="cur" className="font-bold text-green-700">Find Candidates</span>,
        ]}
      />
      <PageHeader
        title="Find Candidates"
        sub="Search people by name, role, or skill — click Save on a card to keep them for later"
      />

      {/* Search bar — one aligned row with the result count on the right */}
      <Card className="flex items-center gap-2.5 p-2.5">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-400" aria-hidden />
          <input
            aria-label="Search candidates"
            placeholder="Search by name, role, or skill..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="h-[30px] w-full rounded-md border border-slate-300 bg-white pl-7 pr-2.5 text-[11px] font-medium text-slate-800 outline-none placeholder:font-normal placeholder:text-slate-400 focus:border-green-500 focus:ring-2 focus:ring-green-500/25"
          />
        </div>
        <Micro className="flex-none whitespace-nowrap">
          {filtered.length} of {candidates.length} found
        </Micro>
      </Card>

      {filtered.length === 0 ? (
        <EmptyState icon={<Search className="h-8 w-8" aria-hidden />} title="No candidates match your search" />
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((c) => (
            <CandidateCardShell
              key={c.id}
              c={c}
              footer={
                c.inTalentPool ? (
                  <Btn
                    variant="primary"
                    disabled={busyId === c.id}
                    onClick={() => toggle(c)}
                    aria-label={`${c.name} is saved. Click again to remove.`}
                  >
                    <Check className="h-3.5 w-3.5" aria-hidden /> Saved
                  </Btn>
                ) : (
                  <Btn variant="outlineGreen" disabled={busyId === c.id} onClick={() => toggle(c)}>
                    <Star className="h-3.5 w-3.5" aria-hidden /> Save
                  </Btn>
                )
              }
            />
          ))}
        </div>
      )}
    </div>
  );
}

// ────────────────────────────────────── Applicants ──────────────────────────────────────

export function ApplicantsScreen({
  applications,
  candidates,
  postings,
  onBack,
}: {
  applications: ApplicationRecord[];
  candidates: CandidateRecord[];
  postings: PostingRecord[];
  onBack: () => void;
}) {
  const [filter, setFilter] = React.useState<string>("all");
  const byId = React.useMemo(() => new Map(candidates.map((c) => [c.id, c])), [candidates]);
  const postingById = React.useMemo(() => new Map(postings.map((p) => [p.id, p])), [postings]);

  const stages = React.useMemo(() => ["all", ...Array.from(new Set(applications.map((a) => a.stage)))], [applications]);

  const filtered = React.useMemo(
    () => applications.filter((a) => (filter === "all" ? true : a.stage === filter)),
    [applications, filter],
  );

  return (
    <div className="flex flex-col gap-3">
      <div>
        <BackBtn onClick={onBack} label="Back" />
      </div>
      <Crumb
        items={[
          <span key="mod">Recruitment</span>,
          <span key="grp">Create Jobs</span>,
          <span key="cur" className="font-bold text-green-700">Applicants</span>,
        ]}
      />
      <PageHeader title="Applicants" sub="Candidates who applied to your published jobs" />

      <div className="flex flex-wrap gap-1.5">
        {stages.map((s) => (
          <Chip key={s} on={filter === s} onClick={() => setFilter(s)}>
            <span className="capitalize">{s}</span>
          </Chip>
        ))}
      </div>

      {filtered.length === 0 ? (
        <EmptyState icon={<Inbox className="h-8 w-8" aria-hidden />} title="No applicants for this filter" />
      ) : (
        <Card className="overflow-hidden">
          <div className="min-w-[640px] border-b border-slate-100 bg-slate-50/90">
            <div className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1.2fr)_90px_64px_110px] items-center">
              <Th>Candidate</Th>
              <Th>Applied for</Th>
              <Th className="text-center">Stage</Th>
              <Th className="text-center">Rating</Th>
              <Th className="text-right">Applied</Th>
            </div>
          </div>
          {filtered.map((a) => {
            const c = byId.get(a.candidateId);
            const p = a.postingId ? postingById.get(a.postingId) : null;
            return (
              <div
                key={a.id}
                className="grid min-w-[640px] grid-cols-[minmax(0,1.2fr)_minmax(0,1.2fr)_90px_64px_110px] items-center border-b border-slate-50 px-3 py-2.5 text-[11px] last:border-0 hover:bg-slate-50"
              >
                <span className="min-w-0 pr-2">
                  <span className="block truncate font-extrabold text-slate-900">{c?.name ?? "Candidate"}</span>
                  <span className="block break-words text-[9px] text-slate-400">{c?.title ?? "—"}</span>
                </span>
                <span className="break-words pr-2 text-slate-600">{p ? p.title : "General application"}</span>
                <span className="text-center">
                  <Badge className={stageBadgeClass(a.stage)}>
                    <span className="capitalize">{a.stage}</span>
                  </Badge>
                </span>
                <span className="text-center text-amber-500" aria-label={`Rating ${a.rating ?? 0} of 5`}>
                  {"★".repeat(a.rating ?? 0) || "—"}
                </span>
                <span className="text-right text-[10px] text-slate-500">{fmtDate(a.appliedAt)}</span>
              </div>
            );
          })}
        </Card>
      )}
      <Micro>
        {filtered.length} of {applications.length} applications
      </Micro>
    </div>
  );
}

// ─────────────────────────────────── Saved Candidates ───────────────────────────────────

export function TalentPoolScreen({
  candidates,
  onTogglePool,
  onBack,
}: {
  candidates: CandidateRecord[];
  onTogglePool: (id: string, add: boolean) => Promise<boolean>;
  onBack: () => void;
}) {
  const pool = candidates.filter((c) => c.inTalentPool);
  const [busyId, setBusyId] = React.useState<string | null>(null);

  const remove = async (c: CandidateRecord) => {
    setBusyId(c.id);
    const ok = await onTogglePool(c.id, false);
    setBusyId(null);
    if (ok) toast.success(`${c.name} removed from your saved list.`);
  };

  return (
    <div className="flex flex-col gap-3">
      <div>
        <BackBtn onClick={onBack} label="Back" />
      </div>
      <Crumb
        items={[
          <span key="mod">Recruitment</span>,
          <span key="grp">Create Jobs</span>,
          <span key="cur" className="font-bold text-green-700">Saved Candidates</span>,
        ]}
      />
      <PageHeader
        title="Saved Candidates"
        sub="People you saved from Find Candidates — ready for future openings"
      />

      {pool.length === 0 ? (
        <EmptyState
          icon={<Users className="h-8 w-8" aria-hidden />}
          title="No saved candidates yet"
          sub="Open Find Candidates and click Save on the people you like."
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {pool.map((c) => (
            <CandidateCardShell
              key={c.id}
              c={c}
              footer={
                <Btn variant="danger" disabled={busyId === c.id} onClick={() => remove(c)}>
                  <X className="h-3.5 w-3.5" aria-hidden /> Remove
                </Btn>
              }
            />
          ))}
        </div>
      )}
    </div>
  );
}
