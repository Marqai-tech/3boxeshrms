"use client";

import * as React from "react";
import { toast } from "sonner";
import {
  BarChart3,
  BriefcaseBusiness,
  CalendarCheck,
  Check,
  ChevronRight,
  Clock,
  Download,
  FileText,
  Inbox,
  Mail,
  Search,
  Sparkles,
  Star,
  UserRound,
  Users,
  X,
} from "lucide-react";
import {
  BackBtn,
  Badge,
  Btn,
  Card,
  CardHead,
  Chip,
  Crumb,
  EmptyState,
  Micro,
  PageHeader,
  SkillChip,
  Stat,
} from "./ui";
import {
  candidateStatusBadgeClass,
  candidateStatusLabel,
  fmtDate,
  fmtDateTime,
  PIPELINE_STAGES,
  stageBadgeClass,
  STAGE_FLOW,
  type ApplicationRecord,
  type CandidateRecord,
  type CandidateStatus,
  type PostingRecord,
} from "@/lib/hrms/types";
import { makeResumeDataUrl } from "@/lib/hrms/resume-sample";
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
 *  so every card lines up: avatar row with status, one detail line, one skill row,
 *  one footer with email + actions. */
function CandidateCardShell({
  c,
  footer,
  onStatusChange,
}: {
  c: CandidateRecord;
  footer: React.ReactNode;
  onStatusChange?: (id: string, status: CandidateStatus) => Promise<boolean>;
}) {
  const initials = c.name.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase();
  const extra = c.skills.length - 4;
  const [busy, setBusy] = React.useState(false);

  const setStatus = async (status: CandidateStatus) => {
    if (!onStatusChange || status === c.status) return;
    setBusy(true);
    await onStatusChange(c.id, status);
    setBusy(false);
  };

  const flow = STAGE_FLOW[c.status as CandidateStatus];
  const next: CandidateStatus | null = flow ? flow.next : null;
  const nextAction: string | null = flow && flow.next ? flow.action : null;

  const sourceTxt = c.source === "applied" ? "Portal" : c.source === "sourced" ? "Sourced" : c.source === "referral" ? "Referral" : c.source;
  const detail = [c.experience, sourceTxt].filter(Boolean).join(" · ");

  return (
    <Card className="flex min-w-0 flex-col p-4">
      {/* Identity row — avatar + name/role left, status badge right */}
      <div className="flex items-start gap-2.5">
        <span className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-green-50 text-[12px] font-extrabold text-green-700">
          {initials}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[12px] font-extrabold text-slate-900" title={c.name}>{c.name}</p>
          <p className="line-clamp-2 break-words text-[11px] leading-4 text-slate-500" title={c.title ?? ""}>{c.title ?? "—"}</p>
        </div>
        {onStatusChange ? (
          <Badge className={cn("flex-none capitalize", candidateStatusBadgeClass(c.status))}>
            {candidateStatusLabel(c.status)}
          </Badge>
        ) : (
          <Badge className="flex-none bg-slate-100 capitalize text-slate-600">{c.source}</Badge>
        )}
      </div>

      {/* One detail line — experience · source, plain words */}
      <p className="mt-2.5 truncate text-[10px] text-slate-400" title={detail}>
        {detail || "—"}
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

      {/* Footer — one-click status button on top, then email + card actions, always bottom-aligned */}
      <div className="mt-auto pt-3">
        {onStatusChange && next && nextAction ? (
          <Btn
            variant="primary"
            className="mb-2 w-full justify-center"
            disabled={busy}
            onClick={() => setStatus(next)}
          >
            {nextAction}
            <ChevronRight className="h-3.5 w-3.5" aria-hidden />
          </Btn>
        ) : null}
        <p className="truncate text-[10px] text-slate-400" title={c.email}>{c.email}</p>
        <div className="mt-2 flex items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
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
  onStatusChange,
  onOpenProfile,
  onBack,
}: {
  candidates: CandidateRecord[];
  onTogglePool: (id: string, add: boolean) => Promise<boolean>;
  onStatusChange: (id: string, status: CandidateStatus) => Promise<boolean>;
  onOpenProfile: (id: string) => void;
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
              onStatusChange={onStatusChange}
              footer={
                <div className="flex flex-none items-center gap-1.5">
                  <Btn variant="default" onClick={() => onOpenProfile(c.id)}>
                    <UserRound className="h-3.5 w-3.5" aria-hidden /> View Profile
                  </Btn>
                  {c.inTalentPool ? (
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
                  )}
                </div>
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
  onStatusChange,
  onOpenProfile,
  onBack,
}: {
  candidates: CandidateRecord[];
  onTogglePool: (id: string, add: boolean) => Promise<boolean>;
  onStatusChange: (id: string, status: CandidateStatus) => Promise<boolean>;
  onOpenProfile: (id: string) => void;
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
              onStatusChange={onStatusChange}
              footer={
                <div className="flex flex-none items-center gap-1.5">
                  <Btn variant="default" onClick={() => onOpenProfile(c.id)}>
                    <UserRound className="h-3.5 w-3.5" aria-hidden /> View Profile
                  </Btn>
                  <Btn variant="danger" disabled={busyId === c.id} onClick={() => remove(c)}>
                    <X className="h-3.5 w-3.5" aria-hidden /> Remove
                  </Btn>
                </div>
              }
            />
          ))}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────── Candidate Profile ───────────────────────────────────

/** Small helpers shared by the profile screen. */
function interviewStatusBadge(s: string): string {
  switch (s) {
    case "completed":
      return "bg-green-100 text-green-700";
    case "cancelled":
      return "bg-red-100 text-red-700";
    default:
      return "bg-teal-100 text-teal-700";
  }
}

function InfoCell({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <Micro>{label}</Micro>
      <p className="mt-0.5 break-words text-[11px] font-semibold text-slate-700">{value}</p>
    </div>
  );
}

export function CandidateProfileScreen({
  candidate,
  applications,
  postings,
  interviews,
  onStatusChange,
  onTogglePool,
  onBack,
}: {
  candidate: CandidateRecord;
  applications: ApplicationRecord[];
  postings: PostingRecord[];
  interviews: { id: string; roundName: string; roundType: string; scheduledAt: string; mode: string; status: string }[];
  onStatusChange: (id: string, status: CandidateStatus) => Promise<boolean>;
  onTogglePool: (id: string, add: boolean) => Promise<boolean>;
  onBack: () => void;
}) {
  const [busy, setBusy] = React.useState(false);
  const initials = candidate.name.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase();
  const postingById = React.useMemo(() => new Map(postings.map((p) => [p.id, p])), [postings]);

  const flow = STAGE_FLOW[candidate.status as CandidateStatus];
  const next: CandidateStatus | null = flow ? flow.next : null;
  const nextAction: string | null = flow && flow.next ? flow.action : null;
  const curIdx = PIPELINE_STAGES.indexOf(candidate.status as (typeof PIPELINE_STAGES)[number]);

  const resumeUrl = React.useMemo(
    () => makeResumeDataUrl(candidate.name, candidate.title, candidate.experience, candidate.skills),
    [candidate.name, candidate.title, candidate.experience, candidate.skills],
  );
  const [resumeOpenFor, setResumeOpenFor] = React.useState<string | null>(null);
  const resumeOpen = resumeOpenFor === candidate.id;

  const setStatus = async (s: CandidateStatus) => {
    if (s === candidate.status) return;
    setBusy(true);
    await onStatusChange(candidate.id, s);
    setBusy(false);
  };

  const save = async () => {
    setBusy(true);
    await onTogglePool(candidate.id, !candidate.inTalentPool);
    setBusy(false);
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
          <span key="cur" className="font-bold text-green-700">Candidate Profile</span>,
        ]}
      />

      {/* Header — identity left, status + save actions right */}
      <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-12 w-12 flex-none items-center justify-center rounded-full bg-green-50 text-[14px] font-extrabold text-green-700">
            {initials}
          </span>
          <div className="min-w-0">
            <p className="break-words text-[15px] font-extrabold text-slate-900">{candidate.name}</p>
            <p className="break-words text-[11px] text-slate-500">
              {candidate.title ?? "—"}
              {candidate.experience ? ` · ${candidate.experience} experience` : ""}
            </p>
          </div>
        </div>
        <div className="flex flex-none flex-wrap items-center gap-2">
          <Badge className={cn("capitalize", candidateStatusBadgeClass(candidate.status))}>
            {candidateStatusLabel(candidate.status)}
          </Badge>
          {next && nextAction ? (
            <Btn variant="primary" disabled={busy} onClick={() => setStatus(next)}>
              {nextAction}
              <ChevronRight className="h-3.5 w-3.5" aria-hidden />
            </Btn>
          ) : null}
          {candidate.status !== "rejected" && candidate.status !== "hired" ? (
            <Btn variant="danger" disabled={busy} onClick={() => setStatus("rejected")}>
              <X className="h-3.5 w-3.5" aria-hidden /> Reject
            </Btn>
          ) : null}
          {candidate.inTalentPool ? (
            <Btn variant="primary" disabled={busy} onClick={save}>
              <Check className="h-3.5 w-3.5" aria-hidden /> Saved
            </Btn>
          ) : (
            <Btn variant="outlineGreen" disabled={busy} onClick={save}>
              <Star className="h-3.5 w-3.5" aria-hidden /> Save
            </Btn>
          )}
        </div>

        {/* Pipeline stepper — where the candidate is right now */}
        <div className="flex w-full flex-wrap items-center gap-1.5 border-t border-slate-100 pt-3">
          <Micro className="mr-1">Pipeline</Micro>
          {PIPELINE_STAGES.map((s, i) => (
            <React.Fragment key={s}>
              {i > 0 ? <ChevronRight className="h-3 w-3 flex-none text-slate-300" aria-hidden /> : null}
              <span
                className={cn(
                  "rounded-full px-2 py-0.5 text-[9px] font-extrabold capitalize",
                  s === candidate.status
                    ? candidateStatusBadgeClass(s)
                    : curIdx >= 0 && i < curIdx
                      ? "bg-green-50 text-green-600"
                      : "bg-slate-100 text-slate-400",
                )}
              >
                {candidateStatusLabel(s)}
              </span>
            </React.Fragment>
          ))}
          {candidate.status === "rejected" ? (
            <>
              <ChevronRight className="h-3 w-3 flex-none text-slate-300" aria-hidden />
              <span className="rounded-full bg-red-100 px-2 py-0.5 text-[9px] font-extrabold text-red-700">Rejected</span>
            </>
          ) : null}
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {/* Contact */}
        <Card className="p-4">
          <CardHead icon={<Mail className="h-4 w-4" aria-hidden />} title="Contact" />
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <InfoCell label="Email" value={candidate.email} />
            <InfoCell label="Phone" value={candidate.phone ?? "Not added"} />
            <InfoCell
              label="Source"
              value={
                candidate.source === "applied"
                  ? "Portal"
                  : candidate.source === "sourced"
                    ? "Sourced"
                    : candidate.source === "referral"
                      ? "Referral"
                      : candidate.source
              }
            />
            <InfoCell label="Added on" value={fmtDate(candidate.createdAt)} />
          </div>
        </Card>

        {/* Skills */}
        <Card className="p-4">
          <CardHead icon={<Sparkles className="h-4 w-4" aria-hidden />} title="Skills" />
          {candidate.skills.length === 0 ? (
            <p className="mt-3 text-[11px] text-slate-400">No skills added yet.</p>
          ) : (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {candidate.skills.map((s) => (
                <SkillChip key={s}>{s}</SkillChip>
              ))}
            </div>
          )}
        </Card>

        {/* Resume — HR can preview it right here or download a copy */}
        <Card className="p-4 lg:col-span-2">
          <CardHead
            icon={<FileText className="h-4 w-4" aria-hidden />}
            title="Resume"
            right={
              candidate.resumeName ? (
                <div className="flex items-center gap-1.5">
                  <Btn variant="default" onClick={() => setResumeOpenFor(resumeOpen ? null : candidate.id)}>
                    {resumeOpen ? "Hide Resume" : "View Resume"}
                  </Btn>
                  <a
                    href={resumeUrl}
                    download={candidate.resumeName}
                    className="inline-flex h-[28px] items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 text-[10px] font-extrabold text-slate-700 transition-colors hover:bg-slate-50"
                  >
                    <Download className="h-3 w-3" aria-hidden /> Download
                  </a>
                </div>
              ) : null
            }
          />
          {candidate.resumeName ? (
            resumeOpen ? (
              <iframe
                title={`Resume of ${candidate.name}`}
                src={resumeUrl}
                className="mt-3 h-[440px] w-full rounded-lg border border-slate-200 bg-white"
              />
            ) : (
              <p className="mt-3 text-[11px] text-slate-500">
                {candidate.resumeName} — click “View Resume” to preview it here, or download a copy.
              </p>
            )
          ) : (
            <p className="mt-3 text-[11px] text-slate-400">No resume uploaded yet.</p>
          )}
        </Card>

        {/* Applications */}
        <Card className="overflow-hidden p-4 lg:col-span-2">
          <CardHead
            icon={<BriefcaseBusiness className="h-4 w-4" aria-hidden />}
            title="Applications"
            right={<Micro>{applications.length} {applications.length === 1 ? "application" : "applications"}</Micro>}
          />
          {applications.length === 0 ? (
            <p className="mt-3 text-[11px] text-slate-400">No applications yet — this candidate came from sourcing or referral.</p>
          ) : (
            <div className="mt-3 max-h-72 overflow-y-auto rounded-lg border border-slate-100">
              <div className="grid grid-cols-[minmax(0,1.4fr)_110px_70px_110px] items-center border-b border-slate-100 bg-slate-50/90">
                <Th>Job applied for</Th>
                <Th className="text-center">Stage</Th>
                <Th className="text-center">Rating</Th>
                <Th className="text-right">Applied</Th>
              </div>
              {applications.map((a) => {
                const p = a.postingId ? postingById.get(a.postingId) : null;
                return (
                  <div
                    key={a.id}
                    className="grid grid-cols-[minmax(0,1.4fr)_110px_70px_110px] items-center border-b border-slate-50 px-3 py-2 text-[11px] last:border-0"
                  >
                    <span className="min-w-0 truncate pr-2 font-bold text-slate-800" title={p?.title ?? "General application"}>
                      {p?.title ?? "General application"}
                    </span>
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
            </div>
          )}
        </Card>

        {/* Interviews */}
        <Card className="overflow-hidden p-4 lg:col-span-2">
          <CardHead
            icon={<CalendarCheck className="h-4 w-4" aria-hidden />}
            title="Interviews"
            right={<Micro>{interviews.length} {interviews.length === 1 ? "interview" : "interviews"}</Micro>}
          />
          {interviews.length === 0 ? (
            <p className="mt-3 text-[11px] text-slate-400">No interviews scheduled yet.</p>
          ) : (
            <div className="mt-3 max-h-72 overflow-y-auto rounded-lg border border-slate-100">
              <div className="grid grid-cols-[minmax(0,1.3fr)_150px_90px_100px] items-center border-b border-slate-100 bg-slate-50/90">
                <Th>Round</Th>
                <Th>When</Th>
                <Th>Mode</Th>
                <Th className="text-center">Status</Th>
              </div>
              {interviews.map((iv) => (
                <div
                  key={iv.id}
                  className="grid grid-cols-[minmax(0,1.3fr)_150px_90px_100px] items-center border-b border-slate-50 px-3 py-2 text-[11px] last:border-0"
                >
                  <span className="min-w-0 truncate pr-2 font-bold text-slate-800" title={iv.roundName}>
                    {iv.roundName}
                  </span>
                  <span className="text-[10px] text-slate-600">{fmtDateTime(iv.scheduledAt)}</span>
                  <span className="text-[10px] capitalize text-slate-600">{iv.mode}</span>
                  <span className="text-center">
                    <Badge className={interviewStatusBadge(iv.status)}>
                      <span className="capitalize">{iv.status}</span>
                    </Badge>
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

// ─────────────────────────────────────── Dashboard ───────────────────────────────────────

export function CandidateDashboard({
  candidates,
  onOpenProfile,
  onBack,
}: {
  candidates: CandidateRecord[];
  onOpenProfile: (id: string) => void;
  onBack: () => void;
}) {
  const total = candidates.length;
  const count = (s: string) => candidates.filter((c) => c.status === s).length;
  const recent = React.useMemo(
    () => [...candidates].sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt)).slice(0, 5),
    [candidates],
  );

  const pipeline = [
    { key: "applied", bar: "bg-teal-400" },
    { key: "screening", bar: "bg-amber-400" },
    { key: "shortlisted", bar: "bg-violet-400" },
    { key: "interview", bar: "bg-orange-400" },
    { key: "hired", bar: "bg-green-500" },
    { key: "rejected", bar: "bg-red-400" },
  ] as const;

  return (
    <div className="flex flex-col gap-3">
      <div>
        <BackBtn onClick={onBack} label="Back" />
      </div>
      <Crumb
        items={[
          <span key="mod">Recruitment</span>,
          <span key="cur" className="font-bold text-green-700">Dashboard</span>,
        ]}
      />
      <PageHeader title="Dashboard" sub="Quick view of your candidate pipeline — click a person to open their profile" />

      {/* Stat cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat tone="teal" icon={<Users className="h-4 w-4" aria-hidden />} label="Total Candidates" value={total} />
        <Stat tone="amber" icon={<Search className="h-4 w-4" aria-hidden />} label="In Screening" value={count("screening")} />
        <Stat tone="teal" icon={<Star className="h-4 w-4" aria-hidden />} label="Shortlisted" value={count("shortlisted")} />
        <Stat tone="green" icon={<Check className="h-4 w-4" aria-hidden />} label="Hired" value={count("hired")} />
      </div>

      {/* Pipeline */}
      <Card className="p-4">
        <CardHead icon={<BarChart3 className="h-4 w-4" aria-hidden />} title="Pipeline" right={<Micro>{total} candidates</Micro>} />
        <div className="mt-3 flex flex-col gap-2.5">
          {pipeline.map((p) => {
            const n = count(p.key);
            const pct = total ? Math.round((n / total) * 100) : 0;
            return (
              <div key={p.key} className="flex items-center gap-2.5">
                <span className="w-[92px] flex-none text-[11px] font-bold capitalize text-slate-600">
                  {candidateStatusLabel(p.key)}
                </span>
                <div className="h-2 min-w-0 flex-1 rounded-full bg-slate-100">
                  <div
                    className={cn("h-2 rounded-full transition-all", p.bar)}
                    style={{ width: `${n > 0 ? Math.max(pct, 4) : 0}%` }}
                    aria-hidden
                  />
                </div>
                <span className="w-6 flex-none text-right text-[11px] font-extrabold text-slate-800">{n}</span>
              </div>
            );
          })}
        </div>
      </Card>

      {/* Recently added */}
      <Card className="overflow-hidden">
        <div className="p-4 pb-2">
          <CardHead icon={<Clock className="h-4 w-4" aria-hidden />} title="Recently Added" right={<Micro>Latest 5</Micro>} />
        </div>
        {recent.length === 0 ? (
          <p className="px-4 pb-4 text-[11px] text-slate-400">No candidates yet.</p>
        ) : (
          <div className="border-t border-slate-100">
            {recent.map((c) => {
              const initials = c.name.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase();
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onOpenProfile(c.id)}
                  className="flex w-full items-center gap-2.5 border-b border-slate-50 px-4 py-2.5 text-left transition-colors last:border-0 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-500/40"
                >
                  <span className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-green-50 text-[10px] font-extrabold text-green-700">
                    {initials}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[11px] font-extrabold text-slate-900">{c.name}</span>
                    <span className="block truncate text-[10px] text-slate-500">{c.title ?? "—"}</span>
                  </span>
                  <Badge className={candidateStatusBadgeClass(c.status)}>
                    <span className="capitalize">{candidateStatusLabel(c.status)}</span>
                  </Badge>
                  <span className="hidden w-[92px] flex-none text-right text-[10px] text-slate-400 sm:block">
                    {fmtDate(c.createdAt)}
                  </span>
                  <ChevronRight className="h-3.5 w-3.5 flex-none text-slate-300" aria-hidden />
                </button>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}
