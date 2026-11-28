"use client";

import * as React from "react";
import {
  CalendarCheck,
  Clock,
  Monitor,
  MapPin,
  Phone,
  Video,
  User,
} from "lucide-react";
import { BackBtn, Badge, Card, Chip, Crumb, EmptyState, Micro, PageHeader } from "./ui";
import {
  fmtDateTime,
  roundTypeBadgeClass,
  type CandidateRecord,
  type InterviewRecord,
} from "@/lib/hrms/types";
import { cn } from "@/lib/utils";

type Filter = "all" | "scheduled" | "completed";

interface Props {
  interviews: InterviewRecord[];
  candidates: CandidateRecord[];
  onBack: () => void;
}

const MODE_ICONS: Record<string, React.ReactNode> = {
  video: <Video className="h-3 w-3" aria-hidden />,
  onsite: <MapPin className="h-3 w-3" aria-hidden />,
  phone: <Phone className="h-3 w-3" aria-hidden />,
};

export function Interviews({ interviews, candidates, onBack }: Props) {
  const [filter, setFilter] = React.useState<Filter>("all");
  const [typeFilter, setTypeFilter] = React.useState<string>("all");

  const byId = React.useMemo(() => {
    const m = new Map<string, CandidateRecord>();
    for (const c of candidates) m.set(c.id, c);
    return m;
  }, [candidates]);

  const counts = React.useMemo(() => {
    const c = { all: interviews.length, scheduled: 0, completed: 0 };
    for (const i of interviews) {
      if (i.status === "scheduled") c.scheduled += 1;
      if (i.status === "completed") c.completed += 1;
    }
    return c;
  }, [interviews]);

  const types = React.useMemo(() => {
    const set = new Set(interviews.map((i) => i.roundType));
    return ["all", ...Array.from(set)];
  }, [interviews]);

  // Upcoming (scheduled) first in chronological order, completed after.
  const sorted = React.useMemo(() => {
    return [...interviews]
      .filter((i) => (filter === "all" ? true : i.status === filter))
      .filter((i) => (typeFilter === "all" ? true : i.roundType === typeFilter))
      .sort((a, b) => {
        const rank = (s: string) => (s === "scheduled" ? 0 : 1);
        return (
          rank(a.status) - rank(b.status) ||
          +new Date(a.scheduledAt) - +new Date(b.scheduledAt)
        );
      });
  }, [interviews, filter, typeFilter]);

  return (
    // NOTE: this screen intentionally has NO max-height / overflow container —
    // all interview cards render in the normal page flow and the whole page
    // scrolls together (the old inner-scrolling card behaviour is removed).
    <div className="flex flex-col gap-3">
      <div>
        <BackBtn onClick={onBack} label="Back" />
      </div>
      <Crumb
        items={[
          <span key="mod">Recruitment</span>,
          <span key="cur" className="font-bold text-green-700">Interviews</span>,
        ]}
      />

      <PageHeader
        title="Interviews"
        sub="Every scheduled round across requisitions — scrolls with the page, no inner panels"
      />

      <Card className="flex flex-wrap items-center justify-between gap-2 p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <Chip on={filter === "all"} onClick={() => setFilter("all")}>
            All ({counts.all})
          </Chip>
          <Chip on={filter === "scheduled"} onClick={() => setFilter("scheduled")}>
            Scheduled ({counts.scheduled})
          </Chip>
          <Chip on={filter === "completed"} onClick={() => setFilter("completed")}>
            Completed ({counts.completed})
          </Chip>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Micro className="mr-0.5">Round type</Micro>
          {types.map((t) => (
            <Chip key={t} on={typeFilter === t} onClick={() => setTypeFilter(t)}>
              <span className="capitalize">{t}</span>
            </Chip>
          ))}
        </div>
      </Card>

      {sorted.length === 0 ? (
        <EmptyState
          icon={<CalendarCheck className="h-8 w-8" aria-hidden />}
          title="No interviews here"
          sub="Scheduled interview rounds will appear in this list as candidates advance."
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {sorted.map((i) => {
            const c = byId.get(i.candidateId);
            const upcoming = i.status === "scheduled" && +new Date(i.scheduledAt) >= Date.now() - 3_600_000;
            return (
              <Card key={i.id} className="flex min-w-0 flex-col gap-2 p-4" data-testid={`interview-card`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex min-w-0 items-start gap-2">
                    <span className="flex h-9 w-9 flex-none items-center justify-center rounded-lg bg-green-50 text-[11px] font-extrabold text-green-700">
                      {c?.name.split(" ").map((p) => p[0]).slice(0, 2).join("") ?? "?"}
                    </span>
                    <div className="min-w-0">
                      <p className="break-words text-[12px] font-extrabold text-slate-900">{c?.name ?? "Candidate"}</p>
                      <p className="break-words text-[10px] text-slate-500">{c?.title ?? "—"}</p>
                    </div>
                  </div>
                  <Badge
                    className={
                      i.status === "completed"
                        ? "bg-slate-100 text-slate-600"
                        : upcoming
                          ? "bg-green-100 text-green-700"
                          : "bg-amber-100 text-amber-700"
                    }
                  >
                    {i.status === "completed" ? "Completed" : upcoming ? "Upcoming" : "Scheduled"}
                  </Badge>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge className={roundTypeBadgeClass(i.roundType)}>
                    <span className="capitalize">{i.roundType}</span>
                  </Badge>
                  <span className="break-words text-[11px] font-semibold text-slate-700">{i.roundName}</span>
                </div>

                <div className="flex flex-col gap-1 border-t border-slate-100 pt-2 text-[10px] text-slate-600">
                  <span className="flex items-center gap-1.5">
                    <Clock className="h-3 w-3 flex-none text-slate-400" aria-hidden />
                    {fmtDateTime(i.scheduledAt)}
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="flex-none text-slate-400">{MODE_ICONS[i.mode]}</span>
                    <span className="capitalize">{i.mode}</span>
                    {i.requisitionNumber ? (
                      <span className="text-slate-400">· {i.requisitionNumber}</span>
                    ) : null}
                  </span>
                  <span className={cn("flex items-start gap-1.5")}>
                    <User className="mt-0.5 h-3 w-3 flex-none text-slate-400" aria-hidden />
                    <span className="min-w-0 break-words">
                      Panel: {i.interviewers.join(", ") || "TBA"}
                    </span>
                  </span>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <p className="text-[10px] text-slate-400">
        <Monitor className="mr-1 inline h-3 w-3" aria-hidden />
        {sorted.length} of {interviews.length} interviews shown
      </p>
    </div>
  );
}
