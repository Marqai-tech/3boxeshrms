"use client";

import * as React from "react";
import { toast } from "sonner";
import { Palette, RefreshCcw } from "lucide-react";
import { RequisitionMockGallery } from "@/components/hrms/requisition-mocks";
import { Sidebar, type GroupKey, type Screen } from "@/components/hrms/sidebar";
import { RequisitionForm } from "@/components/hrms/requisition-form";
import { RequisitionConsole } from "@/components/hrms/requisition-console";
import { MyApproval } from "@/components/hrms/my-approval";
import { Interviews } from "@/components/hrms/interviews";
import { OffersListScreen, OfferDetailScreen, NewOfferScreen } from "@/components/hrms/offers";
import { TemplatesListScreen, NewTemplateScreen } from "@/components/hrms/offer-templates";
import {
  JobsScreen,
  FindCandidateScreen,
  ApplicantsScreen,
  TalentPoolScreen,
  CandidateProfileScreen,
  CandidateDashboard,
} from "@/components/hrms/jobs-candidates";
import {
  PortalAuthScreen,
  PortalJobsScreen,
  PortalApplicationsScreen,
} from "@/components/hrms/candidate-portal";
import { BackBtn, Card } from "@/components/hrms/ui";
import type {
  BootstrapData,
  CandidateStatus,
  PortalSession,
  PostingRecord,
  RequisitionRecord,
} from "@/lib/hrms/types";
import { type NewOfferInput, type OfferAction, type OfferRecord } from "@/lib/hrms/offers";
import { type NewTemplateInput, type OfferTemplate } from "@/lib/hrms/offer-templates";

const CURRENT_USER = { name: "Priya Sharma", role: "HR Lead · approvals: HR Team / Finance Team", initials: "PS" };

function HrmsApp() {
  const [data, setData] = React.useState<BootstrapData | null>(null);
  const [loadErr, setLoadErr] = React.useState<string | null>(null);
  const [screen, setScreen] = React.useState<Screen>({ kind: "find" });
  // Screen history — powers the Back button on EVERY screen.
  const [hist, setHist] = React.useState<Screen[]>([]);
  const [expanded, setExpanded] = React.useState<Record<GroupKey, boolean>>({
    "create-jobs": true,
    requisition: true,
  });
  // Candidate Portal session (cookie-backed) + the posting the user wanted to apply to
  const [portal, setPortal] = React.useState<PortalSession | null>(null);
  const [pendingApplyId, setPendingApplyId] = React.useState<string | null>(null);
  const [portalAuth, setPortalAuth] = React.useState<{ mode: "register" | "login"; startAtVerify?: boolean }>({
    mode: "register",
  });
  // Offer Management — DB-backed via /api/bootstrap (offers + templates persisted in SQLite)
  const [templatePrefill, setTemplatePrefill] = React.useState<OfferTemplate | null>(null);

  const refresh = React.useCallback(async () => {
    const res = await fetch("/api/bootstrap", { cache: "no-store" });
    if (!res.ok) throw new Error("Failed to load workspace data");
    setData((await res.json()) as BootstrapData);
  }, []);

  React.useEffect(() => {
    refresh().catch((e) => setLoadErr(e instanceof Error ? e.message : "Failed to load"));
    // restore the Candidate Portal session (httpOnly cookie → server lookup)
    fetch("/api/candidate-auth/session", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setPortal((d?.candidate as PortalSession | null) ?? null))
      .catch(() => undefined);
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

  // ─────────────────────── candidate portal actions ───────────────────────

  /** Direct apply — only called when a verified portal session exists. */
  const applyToJob = async (postingId: string): Promise<boolean> => {
    try {
      const res = await fetch(`/api/postings/${postingId}/apply`, { method: "POST" });
      const d = await res.json();
      if (!res.ok) {
        toast.error(d.error ?? "Could not submit the application.");
        return false;
      }
      toast.success(`Application submitted for ${d.posting.title}.`);
      await refresh();
      return true;
    } catch {
      toast.error("Network error — please try again.");
      return false;
    }
  };

  /** Apply button gate: guests → account creation, unverified → verify email. */
  const handlePortalApply = (postingId: string) => {
    if (!portal) {
      setPendingApplyId(postingId);
      setPortalAuth({ mode: "register" });
      navigate({ kind: "portal-auth" });
      return;
    }
    if (!portal.emailVerified) {
      setPendingApplyId(postingId);
      setPortalAuth({ mode: "login", startAtVerify: true });
      navigate({ kind: "portal-auth" });
      return;
    }
    void applyToJob(postingId);
  };

  /** After account creation / verification — continue the pending application. */
  const onPortalAuthenticated = async (candidate: PortalSession) => {
    setPortal(candidate);
    const jobId = pendingApplyId;
    setPendingApplyId(null);
    if (jobId && candidate.emailVerified) {
      const ok = await applyToJob(jobId);
      navigate({ kind: ok ? "portal-applications" : "portal-jobs" }, { replace: true });
    } else {
      navigate({ kind: "portal-jobs" }, { replace: true });
    }
  };

  const signOutPortal = async () => {
    try {
      await fetch("/api/candidate-auth/logout", { method: "POST" });
    } catch {
      /* cookie is cleared server-side; ignore network hiccups */
    }
    setPortal(null);
    setPendingApplyId(null);
    toast.success("Signed out of the Candidate Portal.");
    navigate({ kind: "portal-jobs" });
  };

  // ─────────────────────── offer management (DB-backed) actions ───────────────────────

  const createOffer = async (input: NewOfferInput, templateId?: string): Promise<void> => {
    try {
      const res = await fetch("/api/offers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...input, templateId: templateId ?? null }),
      });
      const d = (await res.json().catch(() => ({}))) as { error?: string; id?: string };
      if (!res.ok) {
        toast.error(d.error ?? "Could not create the offer.");
        return;
      }
      setTemplatePrefill(null);
      toast.success("Draft offer created.");
      await refresh();
      navigate({ kind: "offer-detail", id: d.id! }, { replace: true });
    } catch {
      toast.error("Network error — please try again.");
    }
  };

  const offerAction = async (id: string, action: OfferAction): Promise<void> => {
    try {
      const res = await fetch(`/api/offers/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(d.error ?? "Action failed.");
        return;
      }
      toast.success("Offer updated.");
      await refresh();
    } catch {
      toast.error("Network error — please try again.");
    }
  };

  // ─────────────────────── offer template (DB-backed) actions ───────────────────────

  const createTemplate = async (input: NewTemplateInput): Promise<void> => {
    try {
      const res = await fetch("/api/offer-templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(d.error ?? "Could not create the template.");
        return;
      }
      toast.success("Template created — it now appears on the New Offer form.");
      await refresh();
      navigate({ kind: "offer-templates" }, { replace: true });
    } catch {
      toast.error("Network error — please try again.");
    }
  };

  const deleteTemplate = async (id: string): Promise<void> => {
    try {
      const res = await fetch(`/api/offer-templates/${id}`, { method: "DELETE" });
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(d.error ?? "Could not delete the template.");
        return;
      }
      toast.success("Template deleted.");
      await refresh();
    } catch {
      toast.error("Network error — please try again.");
    }
  };

  const useTemplate = (t: OfferTemplate) => {
    setTemplatePrefill(t);
    navigate({ kind: "offer-new" });
  };

  // ─────────────────────── render ───────────────────────

  // Offer Management data comes from the server (persisted in SQLite).
  const offers: OfferRecord[] = data?.offers ?? [];
  const templates: OfferTemplate[] = data?.templates ?? [];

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
          <RequisitionConsole
            key="req-list"
            requisitions={data.requisitions}
            postings={data.postings}
            onAction={(id, action, note) => patchRequisition(id, action, note)}
            onSubmit={(id) => patchRequisition(id, "submit")}
            onDelete={(id) => deleteDraft(id)}
            onCreatePosting={(id) => patchRequisition(id, "createPosting")}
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
              <BackBtn onClick={goBack} label="Back to Requisition List" />
            </Card>
          );
        } else {
          // The Ops Console doubles as the detail screen — opens on the Req Info tab.
          content = (
            <RequisitionConsole
              key={`req-detail-${screen.id}`}
              requisitions={data.requisitions}
              postings={data.postings}
              initialTab="info"
              initialId={screen.id}
              onAction={(id, action, note) => patchRequisition(id, action, note)}
              onSubmit={(id) => patchRequisition(id, "submit")}
              onDelete={(id) => deleteDraft(id)}
              onCreatePosting={(id) => patchRequisition(id, "createPosting")}
              onBack={goBack}
              showBack={hist.length > 0}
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

      case "offers":
        content = (
          <OffersListScreen
            offers={offers}
            onOpen={(id) => navigate({ kind: "offer-detail", id })}
            onNew={() => {
              setTemplatePrefill(null);
              navigate({ kind: "offer-new" });
            }}
            onTemplates={() => navigate({ kind: "offer-templates" })}
            onBack={goBack}
          />
        );
        break;

      case "offer-templates":
        content = (
          <TemplatesListScreen
            templates={templates}
            onNew={() => navigate({ kind: "offer-template-new" })}
            onUse={useTemplate}
            onDelete={deleteTemplate}
            onBack={goBack}
          />
        );
        break;

      case "offer-template-new":
        content = <NewTemplateScreen onCreate={createTemplate} onBack={goBack} />;
        break;

      case "offer-new":
        content = (
          <NewOfferScreen
            templates={templates}
            initialTemplate={templatePrefill}
            onCreate={createOffer}
            onBack={goBack}
          />
        );
        break;

      case "offer-detail": {
        const offer = offers.find((o) => o.id === screen.id);
        const toOffers = () => navigate({ kind: "offers" });
        if (!offer) {
          content = (
            <Card className="flex flex-col items-start gap-3 p-6">
              <p className="text-[13px] font-extrabold text-slate-900">Offer not found</p>
              <BackBtn onClick={toOffers} label="Back to offers" />
            </Card>
          );
        } else {
          content = <OfferDetailScreen offer={offer} onAction={(a) => offerAction(offer.id, a)} onBack={toOffers} />;
        }
        break;
      }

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

      case "portal-jobs":
        content = (
          <PortalJobsScreen
            postings={data.postings}
            applications={data.applications}
            session={portal}
            onApply={handlePortalApply}
            onCreateAccount={() => {
              setPendingApplyId(null);
              setPortalAuth({ mode: "register" });
              navigate({ kind: "portal-auth" });
            }}
            onSignIn={() => {
              setPendingApplyId(null);
              setPortalAuth({ mode: "login" });
              navigate({ kind: "portal-auth" });
            }}
            onVerifyNow={() => {
              setPortalAuth({ mode: "login", startAtVerify: true });
              navigate({ kind: "portal-auth" });
            }}
            onMyApplications={() => navigate({ kind: "portal-applications" })}
            onSignOut={signOutPortal}
            onBack={goBack}
          />
        );
        break;

      case "portal-auth":
        content = (
          <PortalAuthScreen
            key={`${portalAuth.mode}-${portalAuth.startAtVerify ? "verify" : "account"}-${portal?.id ?? "guest"}`}
            initialMode={portalAuth.mode}
            startAtVerify={portalAuth.startAtVerify}
            session={portal}
            pendingJobTitle={
              pendingApplyId ? (data.postings.find((p) => p.id === pendingApplyId)?.title ?? null) : null
            }
            onAuthenticated={onPortalAuthenticated}
            onBack={goBack}
          />
        );
        break;

      case "portal-applications":
        content = (
          <PortalApplicationsScreen
            applications={data.applications}
            postings={data.postings}
            session={portal}
            onBrowse={() => navigate({ kind: "portal-jobs" })}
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
              <p className="text-[13px] font-extrabold leading-tight text-slate-900">
                3Boxes HRMS
                <span className="ml-2 inline-flex items-center rounded-full border border-green-200 bg-green-50 px-2 py-0.5 align-middle text-[9px] font-extrabold uppercase tracking-wide text-green-700">
                  Offers v2 live
                </span>
              </p>
              <p className="text-[10px] text-slate-400">Recruitment · Requisition List</p>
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
        <div className="mx-auto flex w-full max-w-[1180px] flex-wrap items-center justify-between gap-2 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 text-[10px] text-slate-400">
          <span>3Boxes HRMS — Recruitment module · Offers v2</span>
          <span>Requisition · Approval chain · Job postings · Interviews</span>
        </div>
      </footer>
    </div>
  );
}

// ─────────────────────────── design lab (mock screens) ───────────────────────────
// "/" opens the live HRMS workspace (the approved Ops Console design is now the
// real Requisition screen); "/#mocks" opens the 5-mock redesign gallery.

export default function Home() {
  const [view, setView] = React.useState<"mocks" | "app">("app");

  React.useEffect(() => {
    const sync = () => setView(window.location.hash === "#mocks" ? "mocks" : "app");
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);

  React.useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [view]);

  if (view === "app") {
    return (
      <div className="relative">
        <HrmsApp />
        <button
          type="button"
          onClick={() => {
            window.location.hash = "mocks";
          }}
          className="fixed bottom-5 right-5 z-50 inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-4 py-2.5 text-[12px] font-extrabold text-slate-700 shadow-lg shadow-slate-900/10 transition hover:border-green-500 hover:text-green-700"
        >
          <Palette className="h-4 w-4" aria-hidden />
          Design Mocks
        </button>
      </div>
    );
  }

  return <RequisitionMockGallery onOpenApp={() => { window.location.hash = ""; }} />;
}
