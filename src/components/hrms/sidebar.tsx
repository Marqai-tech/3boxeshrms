"use client";

import * as React from "react";
import {
  BriefcaseBusiness,
  ChevronDown,
  FileText,
  FolderOpen,
  LayoutDashboard,
  Search,
  Users,
  Star,
  ClipboardList,
  CalendarCheck,
  CheckCheck,
  Handshake,
  UserRound,
  Inbox,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Micro } from "./ui";

export type Screen =
  | { kind: "cand-dash" }
  | { kind: "candidate"; id: string }
  | { kind: "jobs" }
  | { kind: "find" }
  | { kind: "applicants" }
  | { kind: "talent" }
  | { kind: "req-form" }
  | { kind: "req-list" }
  | { kind: "req-approval" }
  | { kind: "req-detail"; id: string }
  | { kind: "interviews" }
  | { kind: "offers" }
  | { kind: "offer-new" }
  | { kind: "offer-detail"; id: string }
  | { kind: "offer-templates" }
  | { kind: "offer-template-new" }
  | { kind: "portal-jobs" }
  | { kind: "portal-auth" }
  | { kind: "portal-applications" };

export type GroupKey = "create-jobs" | "requisition";

const ICON_CLS = "h-3.5 w-3.5 flex-none";

function activeItemFor(screen: Screen): string {
  switch (screen.kind) {
    case "cand-dash":
      return "cand-dash";
    case "candidate":
      return "find";
    case "jobs":
      return "jobs";
    case "find":
      return "find";
    case "applicants":
      return "applicants";
    case "talent":
      return "talent";
    case "req-form":
      return "req-form";
    case "req-list":
    case "req-detail":
      return "req-list";
    case "req-approval":
      return "req-approval";
    case "interviews":
      return "interviews";
    case "offers":
    case "offer-new":
    case "offer-detail":
    case "offer-templates":
    case "offer-template-new":
      return "offers";
    case "portal-jobs":
    case "portal-auth":
      return "portal-jobs";
    case "portal-applications":
      return "portal-applications";
  }
}

function NavItem({
  active,
  icon,
  label,
  onClick,
}: {
  active: boolean;
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-[11px] font-bold transition-colors",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-500/40",
        active
          ? "bg-green-50 text-green-700 shadow-[inset_0_-2px_0_0_#16a34a]"
          : "text-slate-600 hover:bg-slate-50 hover:text-slate-900",
      )}
    >
      {icon}
      <span className="truncate">{label}</span>
    </button>
  );
}

function NavGroup({
  label,
  icon,
  expanded,
  onToggle,
  children,
}: {
  label: string;
  icon: React.ReactNode;
  expanded: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className={cn(
          "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-[11px] font-bold transition-colors",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-500/40",
          expanded ? "text-slate-800" : "text-slate-600 hover:bg-slate-50 hover:text-slate-900",
        )}
      >
        {icon}
        <span className="flex-1 truncate">{label}</span>
        <ChevronDown
          className={cn("h-3 w-3 flex-none text-slate-400 transition-transform", expanded && "rotate-180")}
          aria-hidden
        />
      </button>
      {expanded ? <div className="mb-1 ml-2.5 flex flex-col gap-0.5 border-l border-slate-100 pl-1.5">{children}</div> : null}
    </div>
  );
}

export function Sidebar({
  screen,
  expanded,
  onToggleGroup,
  onNavigate,
}: {
  screen: Screen;
  expanded: Record<GroupKey, boolean>;
  onToggleGroup: (g: GroupKey) => void;
  onNavigate: (s: Screen) => void;
}) {
  const active = activeItemFor(screen);

  return (
    <aside
      aria-label="Recruitment navigation"
      className="flex flex-none flex-col gap-1 rounded-xl border border-slate-200 bg-white p-1.5 shadow-sm lg:sticky lg:top-[60px] lg:w-[196px] lg:self-start"
    >
      <div className="hidden lg:block">
        <Micro className="px-2 pb-1 pt-1">Recruitment</Micro>
      </div>

      <NavGroup
        label="Create Jobs"
        icon={<FolderOpen className={ICON_CLS} aria-hidden />}
        expanded={expanded["create-jobs"]}
        onToggle={() => onToggleGroup("create-jobs")}
      >
        <NavItem
          active={active === "cand-dash"}
          icon={<LayoutDashboard className={ICON_CLS} aria-hidden />}
          label="Dashboard"
          onClick={() => onNavigate({ kind: "cand-dash" })}
        />
        <NavItem
          active={active === "jobs"}
          icon={<BriefcaseBusiness className={ICON_CLS} aria-hidden />}
          label="Jobs"
          onClick={() => onNavigate({ kind: "jobs" })}
        />
        <NavItem
          active={active === "find"}
          icon={<Search className={ICON_CLS} aria-hidden />}
          label="Find Candidates"
          onClick={() => onNavigate({ kind: "find" })}
        />
        <NavItem
          active={active === "applicants"}
          icon={<Users className={ICON_CLS} aria-hidden />}
          label="Applicants"
          onClick={() => onNavigate({ kind: "applicants" })}
        />
        <NavItem
          active={active === "talent"}
          icon={<Star className={ICON_CLS} aria-hidden />}
          label="Saved Candidates"
          onClick={() => onNavigate({ kind: "talent" })}
        />
      </NavGroup>

      <NavGroup
        label="Requisition"
        icon={<ClipboardList className={ICON_CLS} aria-hidden />}
        expanded={expanded["requisition"]}
        onToggle={() => onToggleGroup("requisition")}
      >
        <NavItem
          active={active === "req-form"}
          icon={<FileText className={ICON_CLS} aria-hidden />}
          label="Requisition Form"
          onClick={() => onNavigate({ kind: "req-form" })}
        />
        <NavItem
          active={active === "req-list"}
          icon={<ClipboardList className={ICON_CLS} aria-hidden />}
          label="Requisition List"
          onClick={() => onNavigate({ kind: "req-list" })}
        />
        <NavItem
          active={active === "req-approval"}
          icon={<CheckCheck className={ICON_CLS} aria-hidden />}
          label="My Approval"
          onClick={() => onNavigate({ kind: "req-approval" })}
        />
      </NavGroup>

      <NavItem
        active={active === "interviews"}
        icon={<CalendarCheck className={ICON_CLS} aria-hidden />}
        label="Interviews"
        onClick={() => onNavigate({ kind: "interviews" })}
      />
      <NavItem
        active={active === "offers"}
        icon={<Handshake className={ICON_CLS} aria-hidden />}
        label="Offers"
        onClick={() => onNavigate({ kind: "offers" })}
      />

      <div className="my-1 border-t border-slate-100" aria-hidden />
      <div className="hidden lg:block">
        <Micro className="px-2 pb-1 pt-1">Candidate Portal</Micro>
      </div>
      <NavItem
        active={active === "portal-jobs"}
        icon={<UserRound className={ICON_CLS} aria-hidden />}
        label="Browse Jobs"
        onClick={() => onNavigate({ kind: "portal-jobs" })}
      />
      <NavItem
        active={active === "portal-applications"}
        icon={<Inbox className={ICON_CLS} aria-hidden />}
        label="My Applications"
        onClick={() => onNavigate({ kind: "portal-applications" })}
      />
    </aside>
  );
}
