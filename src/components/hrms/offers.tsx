"use client";

// ─────────────────────────────────────────────────────────────────────────────
// Offer Management — three simple screens built entirely on mock data:
//   1. OffersListScreen   — one row per offer, fixed 6-column grid (no overlap)
//   2. OfferDetailScreen  — summary | progress + one clear next action
//   3. NewOfferScreen     — short form with neutral → green → red field states
// Every screen reuses the shared design tokens so nothing drifts.
// ─────────────────────────────────────────────────────────────────────────────

import * as React from "react";
import {
  BadgeCheck,
  Banknote,
  ChevronRight,
  CircleCheck,
  Clock,
  FileSignature,
  Handshake,
  History,
  Inbox,
  LayoutTemplate,
  Plus,
  Sparkles,
  X,
} from "lucide-react";
import type { OfferTemplate } from "@/lib/hrms/offer-templates";
import { DEFAULT_BENEFITS, DEFAULT_DEPARTMENT, DEFAULT_LOCATION } from "@/lib/hrms/offer-templates";
import {
  BackBtn,
  Badge,
  Btn,
  Card,
  CardHead,
  Chip,
  EmptyState,
  Micro,
  PageHeader,
  Stat,
  Timeline,
} from "./ui";
import {
  MOCK_OFFERS,
  OFFER_STATUSES,
  offerActionLabel,
  offerNextAction,
  offerStatusBadgeClass,
  offerStatusLabel,
  offerStepper,
  type OfferAction,
  type OfferRecord,
  type OfferStatus,
} from "@/lib/hrms/offers";
import { fmtDate } from "@/lib/hrms/types";
import { cn } from "@/lib/utils";
import { fieldTone, PortalField, PortalInput, type FieldTone } from "./candidate-portal";

// Shared 6-column grid — header + every row use the SAME template so columns
// always line up, and minmax(0,..) keeps long text truncating instead of overlapping.
const OFFER_GRID =
  "grid grid-cols-1 gap-1.5 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_100px_120px_100px_36px] sm:items-center sm:gap-2";

function initials(name: string): string {
  return name
    .split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

function OfferAvatar({ name }: { name: string }) {
  return (
    <span className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-green-50 text-[10px] font-extrabold text-green-700">
      {initials(name)}
    </span>
  );
}

// ───────────────────────────── offers list ─────────────────────────────

export function OffersListScreen({
  offers,
  onOpen,
  onNew,
  onTemplates,
  onBack,
}: {
  offers: OfferRecord[];
  onOpen: (id: string) => void;
  onNew: () => void;
  onTemplates: () => void;
  onBack: () => void;
}) {
  const [filter, setFilter] = React.useState<OfferStatus | "all">("all");

  const counts = React.useMemo(() => {
    const c = {} as Record<OfferStatus | "all", number>;
    c.all = offers.length;
    for (const s of OFFER_STATUSES) c[s] = offers.filter((o) => o.status === s).length;
    return c;
  }, [offers]);

  const filtered = filter === "all" ? offers : offers.filter((o) => o.status === filter);
  const sorted = [...filtered].sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt));

  return (
    <div className="flex flex-col gap-3">
      <PageHeader
        title="Offer Management"
        sub="Draft, approve, send and track candidate offers — one clear status per offer."
        right={
          <>
            <BackBtn onClick={onBack} label="Back" />
            <Btn variant="outlineGreen" onClick={onTemplates}>
              <LayoutTemplate className="h-3.5 w-3.5" aria-hidden /> Templates
            </Btn>
            <Btn variant="primary" onClick={onNew}>
              <Plus className="h-3.5 w-3.5" aria-hidden /> New Offer
            </Btn>
          </>
        }
      />

      {/* pipeline at a glance — four numbers, nothing else */}
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Stat tone="amber" icon={<Clock className="h-4 w-4" aria-hidden />} label="In pipeline" value={counts.draft + counts.in_approval} />
        <Stat tone="teal" icon={<Inbox className="h-4 w-4" aria-hidden />} label="Awaiting candidate" value={counts.sent} />
        <Stat tone="green" icon={<BadgeCheck className="h-4 w-4" aria-hidden />} label="Accepted" value={counts.accepted} />
        <Stat tone="slate" icon={<FileSignature className="h-4 w-4" aria-hidden />} label="Closed" value={counts.declined + counts.expired} />
      </div>

      {/* status filter chips */}
      <div className="flex flex-wrap items-center gap-1.5">
        <Chip on={filter === "all"} onClick={() => setFilter("all")}>
          All ({counts.all})
        </Chip>
        {OFFER_STATUSES.map((s) => (
          <Chip key={s} on={filter === s} onClick={() => setFilter(s)}>
            {offerStatusLabel(s)} ({counts[s]})
          </Chip>
        ))}
      </div>

      {/* one offer per row — fixed template, aligned header */}
      <Card className="overflow-hidden">
        <div className={cn(OFFER_GRID, "border-b border-slate-100 bg-slate-50/60 px-4 py-2 max-sm:hidden")}>
          <Micro>Candidate</Micro>
          <Micro>Position</Micro>
          <Micro>Salary</Micro>
          <Micro>Status</Micro>
          <Micro>Updated</Micro>
          <span />
        </div>
        <div className="max-h-96 overflow-y-auto">
          {sorted.length === 0 ? (
            <div className="p-2">
              <EmptyState
                icon={<Handshake className="h-8 w-8" aria-hidden />}
                title={offers.length === 0 ? "No offers yet" : "No offers with this status"}
                sub={offers.length === 0 ? "Create the first offer with the New Offer button." : "Try a different status filter."}
              />
            </div>
          ) : (
            sorted.map((o) => (
              <button
                key={o.id}
                type="button"
                onClick={() => onOpen(o.id)}
                aria-label={`Open offer for ${o.candidate}`}
                className={cn(
                  OFFER_GRID,
                  "w-full border-b border-slate-50 px-4 py-2.5 text-left transition-colors last:border-0 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-green-500/40",
                )}
              >
                {/* candidate */}
                <span className="flex min-w-0 items-center gap-2">
                  <OfferAvatar name={o.candidate} />
                  <span className="min-w-0">
                    <span className="block truncate text-[12px] font-extrabold text-slate-900">{o.candidate}</span>
                    <span className="block truncate text-[10px] text-slate-400">{o.email}</span>
                  </span>
                </span>
                {/* position */}
                <span className="min-w-0">
                  <span className="block truncate text-[11px] font-semibold text-slate-700">{o.position}</span>
                  <span className="block truncate text-[10px] text-slate-400">{o.department}</span>
                </span>
                {/* salary */}
                <span className="text-[11px] font-extrabold text-slate-900">{o.salary}</span>
                {/* status */}
                <span>
                  <Badge className={offerStatusBadgeClass(o.status)}>{offerStatusLabel(o.status)}</Badge>
                </span>
                {/* updated */}
                <span className="text-[10px] text-slate-400">{fmtDate(o.updatedAt)}</span>
                <span className="flex justify-end">
                  <ChevronRight className="h-3.5 w-3.5 text-slate-300" aria-hidden />
                </span>
              </button>
            ))
          )}
        </div>
      </Card>
    </div>
  );
}

// ───────────────────────────── offer detail ─────────────────────────────

function InfoRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-slate-50 py-1.5 last:border-0">
      <span className="flex-none text-[10px] font-bold uppercase tracking-[0.05em] text-slate-400">{label}</span>
      <span className="min-w-0 truncate text-right text-[11px] font-semibold text-slate-700">{value}</span>
    </div>
  );
}

export function OfferDetailScreen({
  offer,
  onAction,
  onBack,
}: {
  offer: OfferRecord;
  onAction: (action: OfferAction) => void;
  onBack: () => void;
}) {
  const next = offerNextAction(offer.status);
  const [busy, setBusy] = React.useState(false);

  const run = (a: OfferAction) => {
    setBusy(true);
    onAction(a);
    // mock data updates synchronously; clear the busy flag on the next tick
    setTimeout(() => setBusy(false), 200);
  };

  return (
    <div className="flex flex-col gap-3">
      <PageHeader
        title={`Offer — ${offer.candidate}`}
        sub={`${offer.position} · ${offer.department} · ${offer.id}`}
        right={<BackBtn onClick={onBack} label="Back to offers" />}
      />

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 lg:items-start">
        {/* LEFT — offer summary */}
        <Card className="flex flex-col gap-4 p-4">
          <CardHead
            icon={<Banknote className="h-4 w-4" aria-hidden />}
            title="Offer summary"
            right={<Badge className={offerStatusBadgeClass(offer.status)}>{offerStatusLabel(offer.status)}</Badge>}
          />

          <div className="flex items-center gap-3 rounded-xl bg-slate-50 p-3">
            <OfferAvatar name={offer.candidate} />
            <div className="min-w-0">
              <p className="truncate text-[13px] font-extrabold text-slate-900">{offer.candidate}</p>
              <p className="truncate text-[11px] text-slate-500">{offer.email}</p>
            </div>
          </div>

          <div>
            <InfoRow label="Position" value={offer.position} />
            <InfoRow label="Department" value={offer.department} />
            <InfoRow label="Location" value={offer.location} />
            <InfoRow label="Requisition" value={offer.reqNumber} />
            <InfoRow label="Joining date" value={fmtDate(offer.joiningDate)} />
            <InfoRow label="Offer expires" value={fmtDate(offer.expiryDate)} />
          </div>

          {/* salary breakdown — four tidy rows */}
          <div className="rounded-xl border border-slate-100 p-3">
            <Micro className="pb-2">Salary breakdown</Micro>
            <InfoRow label="Fixed pay" value={offer.fixed} />
            <InfoRow label="Variable pay" value={offer.variable} />
            <InfoRow label="Benefits" value={offer.benefits} />
            <div className="flex items-center justify-between pt-2">
              <span className="text-[11px] font-extrabold text-slate-900">Total CTC</span>
              <span className="text-[14px] font-extrabold text-green-700">{offer.salary}</span>
            </div>
          </div>

          {offer.notes ? (
            <div className="rounded-xl bg-slate-50 p-3">
              <Micro className="pb-1">Notes</Micro>
              <p className="text-[11px] leading-snug text-slate-600">{offer.notes}</p>
            </div>
          ) : null}
        </Card>

        {/* RIGHT — progress + actions + history */}
        <div className="flex flex-col gap-3">
          <Card className="flex flex-col gap-4 p-4">
            <CardHead icon={<CircleCheck className="h-4 w-4" aria-hidden />} title="Progress" />
            <Timeline steps={offerStepper(offer.status)} />
          </Card>

          <Card className="flex flex-col gap-3 p-4">
            <CardHead icon={<Handshake className="h-4 w-4" aria-hidden />} title="Next step" />
            {offer.status === "accepted" ? (
              <div className="rounded-lg border border-green-200 bg-green-50 px-3 py-2.5">
                <p className="text-[11px] font-extrabold text-green-800">Offer accepted — onboarding is the next step.</p>
                <p className="mt-0.5 text-[10px] text-green-700/80">The candidate confirmed on {fmtDate(offer.updatedAt)}.</p>
              </div>
            ) : offer.status === "declined" ? (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5">
                <p className="text-[11px] font-extrabold text-red-700">Offer declined on {fmtDate(offer.updatedAt)}.</p>
                <p className="mt-0.5 text-[10px] text-red-600/80">{offer.notes || "You can reopen it as a draft to revise the terms."}</p>
              </div>
            ) : (
              <>
                <p className="text-[11px] leading-snug text-slate-500">{next?.helper}</p>
                <div className="flex flex-wrap items-center gap-2">
                  {next ? (
                    <Btn variant="primary" onClick={() => run(next.action)} disabled={busy} aria-busy={busy}>
                      {next.label}
                    </Btn>
                  ) : null}
                  {offer.status === "in_approval" ? (
                    <Btn variant="danger" onClick={() => run("reject")} disabled={busy}>
                      Reject offer
                    </Btn>
                  ) : null}
                  {offer.status === "sent" ? (
                    <Btn onClick={() => run("decline")} disabled={busy}>
                      Mark declined
                    </Btn>
                  ) : null}
                  {offer.status === "declined" ? (
                    <Btn onClick={() => run("reopen")} disabled={busy}>
                      Reopen as draft
                    </Btn>
                  ) : null}
                </div>
              </>
            )}
          </Card>

          <Card className="flex flex-col gap-2 p-4">
            <CardHead icon={<History className="h-4 w-4" aria-hidden />} title="History" />
            <div className="max-h-48 overflow-y-auto pr-1">
              {offer.history.length === 0 ? (
                <p className="py-2 text-[11px] text-slate-400">No activity yet.</p>
              ) : (
                [...offer.history].reverse().map((h, i) => (
                  <div key={i} className="flex items-start justify-between gap-2 border-b border-slate-50 py-2 last:border-0">
                    <div className="min-w-0">
                      <p className="truncate text-[11px] font-bold text-slate-800">{h.action}</p>
                      <p className="truncate text-[10px] text-slate-400">{h.actor}</p>
                    </div>
                    <span className="flex-none text-[10px] text-slate-400">{fmtDate(h.at)}</span>
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

// ───────────────────────────── new offer (mock) ─────────────────────────────

type OfferForm = {
  candidate: string;
  email: string;
  position: string;
  department: string;
  fixed: string;
  variable: string;
  benefits: string;
  joining: string;
  expiry: string;
  location: string;
  notes: string;
};

function formFromTemplate(t: OfferTemplate): OfferForm {
  const expiry = new Date(Date.now() + (t.validDays || 14) * 86400000).toISOString().slice(0, 10);
  return {
    candidate: "",
    email: "",
    position: t.position,
    department: t.department,
    fixed: t.fixed,
    variable: t.variable === "0" ? "" : t.variable,
    benefits: t.benefits,
    joining: "",
    expiry,
    location: t.location,
    notes: t.clauses,
  };
}

const required = (v: string) => (v.trim() ? null : "This field is required.");
const emailOk = (v: string) => (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim().toLowerCase()) ? null : "Enter a valid email address.");
const dateOk = (v: string) => (!Number.isNaN(new Date(v).getTime()) ? null : "Choose a valid date.");
function toIsoOrNow(v: string): string {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

export function NewOfferScreen({
  templates,
  initialTemplate,
  onCreate,
  onBack,
}: {
  templates: OfferTemplate[];
  initialTemplate?: OfferTemplate | null;
  onCreate: (offer: OfferRecord, templateId?: string) => void;
  onBack: () => void;
}) {
  const [values, setValues] = React.useState<OfferForm>(() =>
    initialTemplate
      ? formFromTemplate(initialTemplate)
      : {
          candidate: "",
          email: "",
          position: "",
          department: DEFAULT_DEPARTMENT,
          fixed: "",
          variable: "",
          benefits: DEFAULT_BENEFITS,
          joining: "",
          expiry: "",
          location: DEFAULT_LOCATION,
          notes: "",
        },
  );
  const [appliedTemplate, setAppliedTemplate] = React.useState<OfferTemplate | null>(initialTemplate ?? null);
  const [blurred, setBlurred] = React.useState<Record<string, boolean>>({});
  const [submitAttempted, setSubmitAttempted] = React.useState(false);

  const applyTemplate = (t: OfferTemplate) => {
    setValues((v) => ({ ...formFromTemplate(t), candidate: v.candidate, email: v.email }));
    setAppliedTemplate(t);
  };
  const clearTemplate = () => setAppliedTemplate(null);

  const set = (k: keyof OfferForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setValues((v) => ({ ...v, [k]: e.target.value }));
  const blur = (k: string) => () => setBlurred((b) => ({ ...b, [k]: true }));

  const tone = (k: keyof OfferForm, validate: (v: string) => string | null): FieldTone =>
    fieldTone(values[k], validate, !!blurred[k], submitAttempted);

  const submit = () => {
    setSubmitAttempted(true);
    const invalid = [tone("candidate", required), tone("email", emailOk), tone("position", required), tone("fixed", required), tone("joining", dateOk), tone("expiry", dateOk)];
    if (invalid.includes("error")) {
      return;
    }
    const fixedNum = parseFloat(values.fixed.replace(/[^\d.]/g, "")) || 0;
    const varNum = parseFloat(values.variable.replace(/[^\d.]/g, "")) || 0;
    const total = (fixedNum + varNum).toFixed(1).replace(/\.0$/, "");
    onCreate(
      {
        id: `OFF-2026-${String(Math.floor(Math.random() * 900) + 100)}`,
        candidate: values.candidate.trim(),
        email: values.email.trim().toLowerCase(),
        position: values.position.trim(),
        department: values.department.trim() || DEFAULT_DEPARTMENT,
        salary: `₹${total} LPA`,
        fixed: `₹${fixedNum} LPA`,
        variable: `₹${varNum} LPA`,
        benefits: values.benefits.trim() || DEFAULT_BENEFITS,
        joiningDate: toIsoOrNow(values.joining),
        expiryDate: toIsoOrNow(values.expiry),
        location: values.location,
        reqNumber: "REQ-2026-0113",
        status: "draft",
        notes: values.notes.trim(),
        history: [{ action: "Offer created", actor: "Priya Sharma (HR Lead)", at: new Date().toISOString() }],
        updatedAt: new Date().toISOString(),
      },
      appliedTemplate?.id,
    );
  };

  const t = {
    candidate: tone("candidate", required),
    email: tone("email", emailOk),
    position: tone("position", required),
    department: tone("department", required),
    fixed: tone("fixed", required),
    variable: "neutral" as FieldTone,
    benefits: "neutral" as FieldTone,
    joining: tone("joining", dateOk),
    expiry: tone("expiry", dateOk),
    location: "neutral" as FieldTone,
  };

  return (
    <div className="flex flex-col gap-3">
      <PageHeader
        title="New Offer"
        sub="A short mock form — required fields turn green as they become valid."
        right={<BackBtn onClick={onBack} label="Cancel" />}
      />

      <Card className="overflow-hidden">
        <div className="border-b border-slate-100 px-4 py-3">
          <h2 className="text-[15px] font-extrabold tracking-[-0.01em] text-slate-900">Offer details</h2>
          <p className="text-[10px] text-slate-400">Saved as a Draft — send it for approval when ready.</p>
        </div>

        {/* start from a template — one-tap prefill */}
        <div className="flex flex-col gap-2 border-b border-slate-100 bg-slate-50/60 px-4 py-3">
          <div className="flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 flex-none text-green-600" aria-hidden />
            <Micro>Start from a template</Micro>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Chip on={!appliedTemplate} onClick={clearTemplate}>
              Blank
            </Chip>
            {templates.map((tpl) => (
              <Chip key={tpl.id} on={appliedTemplate?.id === tpl.id} onClick={() => applyTemplate(tpl)}>
                {tpl.name}
              </Chip>
            ))}
          </div>
          {appliedTemplate ? (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-green-200 bg-green-50 px-3 py-2">
              <p className="min-w-0 text-[10px] font-bold text-green-800">
                <span className="truncate">
                  Using “{appliedTemplate.name}” — position, salary, benefits, validity and clauses are prefilled. Everything stays editable.
                </span>
              </p>
              <button
                type="button"
                onClick={clearTemplate}
                className="flex flex-none items-center gap-1 rounded-md px-2 py-1 text-[10px] font-bold text-green-700 hover:bg-green-100"
              >
                <X className="h-3 w-3" aria-hidden /> Clear
              </button>
            </div>
          ) : null}
        </div>

        <div className="grid grid-cols-1 gap-4 px-4 py-4 sm:grid-cols-2">
          <PortalField label="Candidate name" required tone={t.candidate} message={t.candidate === "error" ? required(values.candidate) : null}>
            <PortalInput tone={t.candidate} value={values.candidate} onChange={set("candidate")} onBlur={blur("candidate")} placeholder="e.g. Diya Kapoor" />
          </PortalField>
          <PortalField label="Candidate email" required tone={t.email} message={t.email === "error" ? emailOk(values.email) : null} hint="The offer email goes here.">
            <PortalInput tone={t.email} type="email" value={values.email} onChange={set("email")} onBlur={blur("email")} placeholder="you@example.com" />
          </PortalField>
          <PortalField label="Position" required tone={t.position} message={t.position === "error" ? required(values.position) : null}>
            <PortalInput tone={t.position} value={values.position} onChange={set("position")} onBlur={blur("position")} placeholder="e.g. Payroll Analyst" />
          </PortalField>
          <PortalField label="Department" required tone={t.department} message={t.department === "error" ? required(values.department) : null}>
            <PortalInput tone={t.department} value={values.department} onBlur={blur("department")} onChange={set("department")} />
          </PortalField>
          <PortalField label="Location" tone={t.location}>
            <PortalInput tone={t.location} value={values.location} onChange={set("location")} />
          </PortalField>
          <PortalField label="Fixed pay (LPA)" required tone={t.fixed} message={t.fixed === "error" ? required(values.fixed) : null} hint="Annual fixed, e.g. 8.2">
            <PortalInput tone={t.fixed} value={values.fixed} onChange={set("fixed")} onBlur={blur("fixed")} placeholder="8.2" />
          </PortalField>
          <PortalField label="Variable pay (LPA)" tone={t.variable} hint="Optional, e.g. 1.3">
            <PortalInput tone={t.variable} value={values.variable} onChange={set("variable")} placeholder="1.3" />
          </PortalField>
          <PortalField label="Benefits" tone={t.benefits} hint="One line shown on the offer.">
            <PortalInput tone={t.benefits} value={values.benefits} onChange={set("benefits")} />
          </PortalField>
          <PortalField label="Joining date" required tone={t.joining} message={t.joining === "error" ? dateOk(values.joining) : null}>
            <PortalInput tone={t.joining} type="date" value={values.joining} onChange={set("joining")} onBlur={blur("joining")} />
          </PortalField>
          <PortalField label="Offer expiry" required tone={t.expiry} message={t.expiry === "error" ? dateOk(values.expiry) : null}>
            <PortalInput tone={t.expiry} type="date" value={values.expiry} onChange={set("expiry")} onBlur={blur("expiry")} />
          </PortalField>
          <div className="flex flex-col gap-1 sm:col-span-2">
            <label className="text-[11px] font-semibold text-slate-600">Notes</label>
            <textarea
              value={values.notes}
              onChange={set("notes")}
              rows={3}
              placeholder="Anything the hiring team should know (optional)"
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-[12px] font-medium text-slate-800 outline-none placeholder:font-normal placeholder:text-slate-400 focus-visible:border-green-500 focus-visible:ring-2 focus-visible:ring-green-500/25"
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-slate-100 px-4 py-3">
          <p className="max-w-md text-[10px] leading-snug text-slate-400">
            Fields turn <span className="font-bold text-green-600">green</span> as soon as they are valid — red appears only after a submit attempt.
          </p>
          <Btn variant="primary" onClick={submit}>
            <Plus className="h-3.5 w-3.5" aria-hidden /> Create draft offer
          </Btn>
        </div>
      </Card>
    </div>
  );
}

// re-export the mock seed so page.tsx can pull it from one place
export { MOCK_OFFERS };
