"use client";

import * as React from "react";
import { toast } from "sonner";
import { RefreshCcw } from "lucide-react";
import { Sidebar, type GroupKey, type Screen } from "@/components/hrms/sidebar";
import { RequisitionForm } from "@/components/hrms/requisition-form";
import { RequisitionsList } from "@/components/hrms/requisitions-list";
import { RequisitionDetail } from "@/components/hrms/requisition-detail";
import { MyApproval } from "@/components/hrms/my-approval";
import { Interviews } from "@/components/hrms/interviews";
import {
  JobsScreen,
  FindCandidateScreen,
  ApplicantsScreen,
  TalentPoolScreen,
  CandidateProfileScreen,
  CandidateDashboard,
} from "@/components/hrms/jobs-candidates";
import { BackBtn, Card } from "@/components/hrms/ui";
import type { BootstrapData, CandidateStatus, PostingRecord, RequisitionRecord } from "@/lib/hrms/types";

const CURRENT_USER = { name: "Priya Sharma", role: "HR Lead · approvals: HR Team / Finance Team", initials: "PS" };

export default function Home() {
  const [data, setData] = React.useState<BootstrapData | null>(null);
  const [loadErr, setLoadErr] = React.useState<string | null>(null);
  const [screen, setScreen] = React.useState<Screen>({ kind: "find" });
  // Screen history — powers the Back button on EVERY screen.
  const [hist, setHist] = React.useState<Screen[]>([]);
  const [expanded, setExpanded] = React.useState<Record<GroupKey, boolean>>({
    "create-jobs": true,
    requisition: true,
  });

  const refresh = React.useCallback(async () => {
    const res = await fetch("/api/bootstrap", { cache: "no-store" });
    if (!res.ok) throw new Error("Failed to load workspace data");
    setData((await res.json()) as BootstrapData);
  }, []);

  React.useEffect(() => {
    refresh().catch((e) => setLoadErr(e instanceof Error ? e.message : "Failed to load"));
  }, [refresh]);

  const navigate = (s: Screen, opts?: { replace?: boolean }) => {
    // replace=true swaps the current screen in place (used after form submit → detail,
    // so Back from the detail skips the already-submitted form and lands on the list).
    setHist((h) => (opts?.replace ? h.slice(0, -1) : [...h.slice(-19), screen]));
    if (s.kind.startsWith("req-")) {
      setExpanded((e) => ({ ...e, requisition: true }));
    }
    if (["cand-dash", "jobs", "find", "applicants", "talent"].includes(s.kind)) {
      setExpanded((e) => ({ ...e, "create-jobs": true }));
    }
    setScreen(s);
    window.scrollTo({ top: 0 });
  };

  /** Pop the last screen from history — used by the Back button on every screen. */
  const goBack = () => {
    if (hist.length === 0) return;
    setScreen(hist[hist.length - 1]);
    setHist(hist.slice(0, -1));
    window.scrollTo({ top: 0 });
  };

  // ─────────────────────── requisition actions ───────────────────────

  const patchRequisition = async (
    id: string,
    action: "submit" | "approve" | "reject" | "createPosting",
    note?: string,
  ): Promise<boolean> => {
    try {
      const res = await fetch(`/api/requisitions/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, note }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        toast.error(d.error ?? "Action failed.");
        return false;
      }
      await refresh();
      return true;
    } catch {
      toast.error("Network error — please try again.");
      return false;
    }
  };

  const deleteDraft = async (id: string): Promise<boolean> => {
    try {
      const res = await fetch(`/api/requisitions/${id}`, { method: "DELETE" });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        toast.error(d.error ?? "Delete failed.");
        return false;
      }
      await refresh();
      navigate({ kind: "req-list" });
      return true;
    } catch {
      toast.error("Network error — please try again.");
      return false;
    }
  };

  // ─────────────────────── candidate / posting actions ───────────────────────

  const togglePool = async (id: string, add: boolean): Promise<boolean> => {
    try {
      const res = await fetch(`/api/candidates/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: add ? "addToTalentPool" : "removeFromTalentPool" }),
      });
      if (!res.ok) {
        toast.error("Could not update the talent pool.");
        return false;
      }
      await refresh();
      return true;
    } catch {
      toast.error("Network error — please try again.");
      return false;
    }
  };

  const setCandidateStatus = async (id: string, status: CandidateStatus): Promise<boolean> => {
    try {
      const res = await fetch(`/api/candidates/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "setStatus", status }),
      });
      if (!res.ok) {
        toast.error("Could not update the candidate status.");
        return false;
      }
      await refresh();
      return true;
    } catch {
      toast.error("Network error — please try again.");
      return false;
    }
  };

  const setPostingStatus = async (id: string, status: PostingRecord["status"]): Promise<boolean> => {
    try {
      const res = await fetch(`/api/postings/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) {
        toast.error("Could not update the posting.");
        return false;
      }
      await refresh();
      return true;
    } catch {
      toast.error("Network error — please try again.");
      return false;
    }
  };

  // ─────────────────────── render ───────────────────────

  let content: React.ReactNode = null;

  if (loadErr) {
    content = (
      <Card className="flex flex-col items-center gap-3 p-8 text-center">
        <p className="text-[13px] font-extrabold text-slate-900">Something went wrong loading the workspace</p>
        <p className="text-[11px] text-slate-500">{loadErr}</p>
        <button
          type="button"
          onClick={() => {
            setLoadErr(null);
            refresh().catch((e) => setLoadErr(e instanceof Error ? e.message : "Failed to load"));
          }}
          className="inline-flex h-[30px] items-center gap-1.5 rounded-lg border border-green-600 bg-green-600 px-3 text-[11px] font-bold text-white hover:bg-green-700"
        >
          <RefreshCcw className="h-3.5 w-3.5" aria-hidden /> Retry
        </button>
      </Card>
    );
  } else if (!data) {
    content = (
      <div className="flex flex-col gap-3" aria-busy="true" aria-label="Loading workspace">
        <div className="h-9 w-64 animate-pulse rounded-lg bg-slate-200" />
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-[64px] animate-pulse rounded-xl bg-slate-200" />
          ))}
        </div>
        <div className="h-64 animate-pulse rounded-xl bg-slate-200" />
      </div>
    );
  } else {
    switch (screen.kind) {
      case "req-list":
        content = (
          <RequisitionsList
            requisitions={data.requisitions}
            onOpen={(id) => navigate({ kind: "req-detail", id })}
            onBack={goBack}
            showBack={hist.length > 0}
          />
        );
        break;

      case "req-detail": {
        const r = data.requisitions.find((x) => x.id === screen.id);
        if (!r) {
          content = (
            <Card className="flex flex-col items-start gap-3 p-6">
              <p className="text-[13px] font-extrabold text-slate-900">Requisition not found</p>
              <BackBtn onClick={goBack} label="Back to Requisitions" />
            </Card>
          );
        } else {
          const posting = data.postings.find((p) => p.requisitionId === r.id) ?? null;
          content = (
            <RequisitionDetail
              requisition={r}
              posting={posting}
              onBack={goBack}
              onAction={(action, note) => patchRequisition(r.id, action, note)}
              onSubmit={() => patchRequisition(r.id, "submit")}
              onDelete={() => deleteDraft(r.id)}
              onCreatePosting={() => patchRequisition(r.id, "createPosting")}
            />
          );
        }
        break;
      }

      case "req-form":
        content = (
          <RequisitionForm
            onBack={goBack}
            onCreated={(r: RequisitionRecord) => {
              refresh();
              navigate({ kind: "req-detail", id: r.id }, { replace: true });
            }}
          />
        );
        break;

      case "req-approval":
        content = (
          <MyApproval
            requisitions={data.requisitions}
            onDecision={(id, action, note) => patchRequisition(id, action, note)}
            onOpen={(id) => navigate({ kind: "req-detail", id })}
            onBackToList={goBack}
          />
        );
        break;

      case "interviews":
        content = (
          <Interviews
            interviews={data.interviews}
            candidates={data.candidates}
            onBack={goBack}
          />
        );
        break;

      case "jobs":
        content = (
          <JobsScreen postings={data.postings} onStatusChange={setPostingStatus} onBack={goBack} />
        );
        break;

      case "find":
        content = (
          <FindCandidateScreen
            candidates={data.candidates}
            onTogglePool={togglePool}
            onStatusChange={setCandidateStatus}
            onOpenProfile={(id) => navigate({ kind: "candidate", id })}
            onBack={goBack}
          />
        );
        break;

      case "candidate": {
        const c = data.candidates.find((x) => x.id === screen.id);
        if (!c) {
          content = (
            <Card className="flex flex-col items-start gap-3 p-6">
              <p className="text-[13px] font-extrabold text-slate-900">Candidate not found</p>
              <BackBtn onClick={goBack} label="Back" />
            </Card>
          );
        } else {
          content = (
            <CandidateProfileScreen
              candidate={c}
              applications={data.applications.filter((a) => a.candidateId === c.id)}
              postings={data.postings}
              interviews={data.interviews.filter((i) => i.candidateId === c.id)}
              onStatusChange={setCandidateStatus}
              onTogglePool={togglePool}
              onBack={goBack}
            />
          );
        }
        break;
      }

      case "cand-dash":
        content = (
          <CandidateDashboard
            candidates={data.candidates}
            onOpenProfile={(id) => navigate({ kind: "candidate", id })}
            onBack={goBack}
          />
        );
        break;

      case "applicants":
        content = (
          <ApplicantsScreen
            applications={data.applications}
            candidates={data.candidates}
            postings={data.postings}
            onBack={goBack}
          />
        );
        break;

      case "talent":
        content = (
          <TalentPoolScreen
            candidates={data.candidates}
            onTogglePool={togglePool}
            onStatusChange={setCandidateStatus}
            onOpenProfile={(id) => navigate({ kind: "candidate", id })}
            onBack={goBack}
          />
        );
        break;
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-slate-100">
      {/* top bar */}
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex w-full max-w-[1180px] flex-wrap items-center justify-between gap-2 px-4 py-2.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 flex-none items-center justify-center rounded-lg bg-green-600 text-[13px] font-extrabold text-white">
              3B
            </span>
            <div className="min-w-0">
              <p className="text-[13px] font-extrabold leading-tight text-slate-900">3Boxes HRMS</p>
              <p className="text-[10px] text-slate-400">Recruitment · Requisition module</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="text-right">
              <p className="text-[11px] font-bold leading-tight text-slate-800">{CURRENT_USER.name}</p>
              <p className="max-w-[220px] text-[9px] leading-tight text-slate-400">{CURRENT_USER.role}</p>
            </div>
            <span className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-green-50 text-[11px] font-extrabold text-green-700">
              {CURRENT_USER.initials}
            </span>
          </div>
        </div>
      </header>

      {/* module rail + screen */}
      <main className="mx-auto flex w-full max-w-[1180px] flex-1 flex-col gap-3 px-4 py-4 lg:flex-row lg:items-start">
        <Sidebar
          screen={screen}
          expanded={expanded}
          onToggleGroup={(g) => setExpanded((e) => ({ ...e, [g]: !e[g] }))}
          onNavigate={navigate}
        />
        <section aria-label="Screen content" className="min-w-0 flex-1 pb-6">
          {content}
        </section>
      </main>

      {/* sticky footer — sits at the bottom on short screens, pushed down on long ones */}
      <footer className="mt-auto border-t border-slate-200 bg-white">
        <div className="mx-auto flex w-full max-w-[1180px] flex-wrap items-center justify-between gap-2 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-[10px] text-slate-400">
          <span>3Boxes HRMS — Recruitment module</span>
          <span>Requisition · Approval chain · Job postings · Interviews</span>
        </div>
      </footer>
    </div>
  );
}
