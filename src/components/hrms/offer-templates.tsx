"use client";

// ─────────────────────────────────────────────────────────────────────────────
// Offer Templates — two simple mock screens:
//   1. TemplatesListScreen — one card per template in a tidy grid
//   2. NewTemplateScreen   — short form on the left, LIVE offer-letter preview
//                            on the right (updates as you type)
// Same design tokens as the rest of the HRMS: green accent, slate borders,
// compact 11px type. No overlaps — every block is its own flex/grid row.
// ─────────────────────────────────────────────────────────────────────────────

import * as React from "react";
import {
  Clock,
  FileText,
  LayoutTemplate,
  MapPin,
  Plus,
  Sparkles,
  Trash2,
} from "lucide-react";
import {
  BackBtn,
  Badge,
  Btn,
  Card,
  EmptyState,
  IconBtn,
  Micro,
  PageHeader,
} from "./ui";
import {
  DEFAULT_BENEFITS,
  DEFAULT_DEPARTMENT,
  DEFAULT_LOCATION,
  templateTotalLpa,
  type NewTemplateInput,
  type OfferTemplate,
} from "@/lib/hrms/offer-templates";
import { cn } from "@/lib/utils";
import { fieldTone, PortalField, PortalInput, type FieldTone } from "./candidate-portal";

// ───────────────────────────── templates list ─────────────────────────────

export function TemplatesListScreen({
  templates,
  onNew,
  onUse,
  onDelete,
  onBack,
}: {
  templates: OfferTemplate[];
  onNew: () => void;
  onUse: (t: OfferTemplate) => void;
  onDelete: (id: string) => void;
  onBack: () => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      <PageHeader
        title="Offer Templates"
        sub="Reusable starting points for offers — pick one and the New Offer form fills itself."
        right={
          <>
            <BackBtn onClick={onBack} label="Back" />
            <Btn variant="primary" onClick={onNew}>
              <Plus className="h-3.5 w-3.5" aria-hidden /> New Template
            </Btn>
          </>
        }
      />

      {templates.length === 0 ? (
        <EmptyState
          icon={<LayoutTemplate className="h-8 w-8" aria-hidden />}
          title="No templates yet"
          sub="Create a template to save salary bands, benefits and clauses for reuse."
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {templates.map((t) => (
            <Card key={t.id} className="flex flex-col gap-3 p-4">
              {/* name row */}
              <div className="flex min-w-0 items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="flex h-8 w-8 flex-none items-center justify-center rounded-lg bg-green-50 text-green-600">
                    <FileText className="h-4 w-4" aria-hidden />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-[12px] font-extrabold text-slate-900">{t.name}</p>
                    <p className="truncate text-[10px] text-slate-400">{t.id}</p>
                  </div>
                </div>
                <Badge className={t.usageCount > 0 ? "bg-green-100 text-green-700" : "bg-slate-100 text-slate-500"}>
                  {t.usageCount} used
                </Badge>
              </div>

              {/* role */}
              <div className="min-w-0 rounded-lg bg-slate-50 px-3 py-2">
                <p className="truncate text-[12px] font-bold text-slate-800">{t.position}</p>
                <p className="truncate text-[10px] text-slate-400">{t.department}</p>
              </div>

              {/* salary — three tidy columns, never wraps into each other */}
              <div className="grid grid-cols-3 gap-2">
                <div className="min-w-0">
                  <Micro>Fixed</Micro>
                  <p className="truncate text-[11px] font-extrabold text-slate-800">₹{t.fixed} LPA</p>
                </div>
                <div className="min-w-0">
                  <Micro>Variable</Micro>
                  <p className="truncate text-[11px] font-extrabold text-slate-800">₹{t.variable} LPA</p>
                </div>
                <div className="min-w-0">
                  <Micro>Total</Micro>
                  <p className="truncate text-[11px] font-extrabold text-green-700">{templateTotalLpa(t)}</p>
                </div>
              </div>

              {/* validity + location tiles */}
              <div className="grid grid-cols-2 gap-2">
                <div className="flex min-w-0 items-center gap-1.5 rounded-lg border border-slate-100 px-2 py-1.5">
                  <Clock className="h-3.5 w-3.5 flex-none text-slate-400" aria-hidden />
                  <span className="truncate text-[10px] font-semibold text-slate-600">{t.validDays}-day validity</span>
                </div>
                <div className="flex min-w-0 items-center gap-1.5 rounded-lg border border-slate-100 px-2 py-1.5">
                  <MapPin className="h-3.5 w-3.5 flex-none text-slate-400" aria-hidden />
                  <span className="truncate text-[10px] font-semibold text-slate-600">{t.location.split("—")[0]?.trim() || t.location}</span>
                </div>
              </div>

              {/* actions */}
              <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
                <Btn variant="primary" onClick={() => onUse(t)} aria-label={`Use ${t.name} in a new offer`}>
                  <Sparkles className="h-3.5 w-3.5" aria-hidden /> Use in offer
                </Btn>
                <IconBtn
                  onClick={() => onDelete(t.id)}
                  aria-label={`Delete ${t.name}`}
                  title="Delete template"
                  className="hover:bg-red-50 hover:text-red-600"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden />
                </IconBtn>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

// ───────────────────────────── new template ─────────────────────────────

type TemplateForm = {
  name: string;
  position: string;
  department: string;
  fixed: string;
  variable: string;
  benefits: string;
  validDays: string;
  location: string;
  clauses: string;
};

const required = (v: string) => (v.trim() ? null : "This field is required.");
const numeric = (v: string) => (/^\d*\.?\d+$/.test(v.trim()) ? null : "Enter a number, e.g. 8.2.");
const intOk = (v: string) => (/^\d+$/.test(v.trim()) && parseInt(v, 10) > 0 ? null : "Enter whole days, e.g. 14.");

export function NewTemplateScreen({
  onCreate,
  onBack,
}: {
  onCreate: (input: NewTemplateInput) => Promise<void> | void;
  onBack: () => void;
}) {
  const [values, setValues] = React.useState<TemplateForm>({
    name: "",
    position: "",
    department: DEFAULT_DEPARTMENT,
    fixed: "",
    variable: "",
    benefits: DEFAULT_BENEFITS,
    validDays: "14",
    location: DEFAULT_LOCATION,
    clauses: "",
  });
  const [blurred, setBlurred] = React.useState<Record<string, boolean>>({});
  const [submitAttempted, setSubmitAttempted] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  const set = (k: keyof TemplateForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setValues((v) => ({ ...v, [k]: e.target.value }));
  const blur = (k: string) => () => setBlurred((b) => ({ ...b, [k]: true }));

  const tone = (k: keyof TemplateForm, validate: (v: string) => string | null): FieldTone =>
    fieldTone(values[k], validate, !!blurred[k], submitAttempted);

  const t = {
    name: tone("name", required),
    position: tone("position", required),
    department: tone("department", required),
    fixed: tone("fixed", numeric),
    variable: values.variable.trim() ? tone("variable", numeric) : ("neutral" as FieldTone),
    validDays: tone("validDays", intOk),
    location: tone("location", required),
  };

  const submit = async () => {
    if (busy) return;
    setSubmitAttempted(true);
    const invalid = [t.name, t.position, t.department, t.fixed, t.validDays, t.location];
    if (invalid.includes("error")) return;
    setBusy(true);
    try {
      await onCreate({
        name: values.name.trim(),
        position: values.position.trim(),
        department: values.department.trim(),
        fixed: values.fixed.trim(),
        variable: values.variable.trim(),
        benefits: values.benefits.trim() || DEFAULT_BENEFITS,
        validDays: values.validDays.trim(),
        location: values.location.trim(),
        clauses: values.clauses.trim(),
      });
    } finally {
      setBusy(false);
    }
  };

  // live preview values
  const previewTotal = templateTotalLpa({ fixed: values.fixed || "0", variable: values.variable || "0" });
  const preview = (v: string, fallback: string) =>
    v.trim() ? { text: v.trim(), muted: false } : { text: fallback, muted: true };

  const posP = preview(values.position, "Position title");
  const depP = preview(values.department, "Department");
  const nameP = preview(values.name, "Untitled template");
  const locP = preview(values.location, DEFAULT_LOCATION);
  const benP = preview(values.benefits, DEFAULT_BENEFITS);

  return (
    <div className="flex flex-col gap-3">
      <PageHeader
        title="New Offer Template"
        sub="Save salary band, benefits and clauses once — reuse them on every offer."
        right={<BackBtn onClick={onBack} label="Cancel" />}
      />

      <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-[1.15fr_1fr]">
        {/* LEFT — the form */}
        <Card className="overflow-hidden">
          <div className="border-b border-slate-100 px-4 py-3">
            <h2 className="text-[15px] font-extrabold tracking-[-0.01em] text-slate-900">Template details</h2>
            <p className="text-[10px] text-slate-400">Fields turn green as they become valid.</p>
          </div>

          <div className="grid grid-cols-1 gap-4 px-4 py-4 sm:grid-cols-2">
            <PortalField label="Template name" required tone={t.name} message={t.name === "error" ? required(values.name) : null} hint="Shown on the template card.">
              <PortalInput tone={t.name} value={values.name} onChange={set("name")} onBlur={blur("name")} placeholder="e.g. Analyst — Standard Offer" />
            </PortalField>
            <PortalField label="Position" required tone={t.position} message={t.position === "error" ? required(values.position) : null}>
              <PortalInput tone={t.position} value={values.position} onChange={set("position")} onBlur={blur("position")} placeholder="e.g. Payroll Analyst" />
            </PortalField>
            <PortalField label="Department" required tone={t.department} message={t.department === "error" ? required(values.department) : null}>
              <PortalInput tone={t.department} value={values.department} onChange={set("department")} onBlur={blur("department")} />
            </PortalField>
            <PortalField label="Location" required tone={t.location} message={t.location === "error" ? required(values.location) : null}>
              <PortalInput tone={t.location} value={values.location} onChange={set("location")} onBlur={blur("location")} />
            </PortalField>
            <PortalField label="Fixed pay (LPA)" required tone={t.fixed} message={t.fixed === "error" ? numeric(values.fixed) : null} hint="Annual fixed, e.g. 8.2">
              <PortalInput tone={t.fixed} value={values.fixed} onChange={set("fixed")} onBlur={blur("fixed")} placeholder="8.2" />
            </PortalField>
            <PortalField label="Variable pay (LPA)" tone={t.variable} message={t.variable === "error" ? numeric(values.variable) : null} hint="Optional, e.g. 1.3">
              <PortalInput tone={t.variable} value={values.variable} onChange={set("variable")} placeholder="1.3" />
            </PortalField>
            <PortalField label="Offer valid for (days)" required tone={t.validDays} message={t.validDays === "error" ? intOk(values.validDays) : null}>
              <PortalInput tone={t.validDays} value={values.validDays} onChange={set("validDays")} onBlur={blur("validDays")} placeholder="14" />
            </PortalField>
            <PortalField label="Benefits" tone="neutral" hint="One line, carried into every offer.">
              <PortalInput tone="neutral" value={values.benefits} onChange={set("benefits")} />
            </PortalField>
            <div className="flex flex-col gap-1 sm:col-span-2">
              <label className="text-[11px] font-semibold text-slate-600">Standard clauses / terms</label>
              <textarea
                value={values.clauses}
                onChange={set("clauses")}
                rows={3}
                placeholder="e.g. Probation of 6 months. Relocation support on request. (optional)"
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-[12px] font-medium text-slate-800 outline-none placeholder:font-normal placeholder:text-slate-400 focus-visible:border-green-500 focus-visible:ring-2 focus-visible:ring-green-500/25"
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-slate-100 px-4 py-3">
            <p className="max-w-md text-[10px] leading-snug text-slate-400">
              Saved templates appear as one-tap chips on the New Offer form.
            </p>
            <Btn variant="primary" onClick={submit} disabled={busy} aria-busy={busy}>
              <Plus className="h-3.5 w-3.5" aria-hidden /> {busy ? "Saving…" : "Create template"}
            </Btn>
          </div>
        </Card>

        {/* RIGHT — live preview (offer letter) */}
        <Card className="overflow-hidden" aria-label="Template live preview">
          <div className="bg-green-600 px-4 py-3 text-white">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[13px] font-extrabold tracking-tight">TechCorp Global</p>
              <FileText className="h-4 w-4 text-green-100" aria-hidden />
            </div>
            <p className="mt-0.5 text-[9px] font-bold uppercase tracking-[0.12em] text-green-100">Offer of employment — live preview</p>
          </div>

          <div className="flex flex-col gap-3 p-4">
            <div className="min-w-0">
              <p className={cn("truncate text-[15px] font-extrabold", posP.muted ? "text-slate-300" : "text-slate-900")}>{posP.text}</p>
              <p className={cn("truncate text-[11px]", depP.muted ? "text-slate-300" : "text-slate-500")}>{depP.text}</p>
              <p className={cn("mt-0.5 truncate text-[10px] font-semibold", nameP.muted ? "text-slate-300" : "text-green-700")}>{nameP.text}</p>
            </div>

            {/* salary block */}
            <div className="rounded-xl border border-slate-100 p-3">
              <Micro className="pb-2">Salary preview</Micro>
              <div className="flex items-baseline justify-between gap-3 border-b border-slate-50 py-1.5">
                <span className="flex-none text-[10px] font-bold uppercase tracking-[0.05em] text-slate-400">Fixed pay</span>
                <span className="text-[11px] font-semibold text-slate-700">{values.fixed.trim() ? `₹${values.fixed} LPA` : "—"}</span>
              </div>
              <div className="flex items-baseline justify-between gap-3 border-b border-slate-50 py-1.5">
                <span className="flex-none text-[10px] font-bold uppercase tracking-[0.05em] text-slate-400">Variable pay</span>
                <span className="text-[11px] font-semibold text-slate-700">{values.variable.trim() ? `₹${values.variable} LPA` : "—"}</span>
              </div>
              <div className="flex items-center justify-between pt-2">
                <span className="text-[11px] font-extrabold text-slate-900">Total CTC</span>
                <span className="text-[14px] font-extrabold text-green-700">{values.fixed.trim() ? previewTotal : "—"}</span>
              </div>
            </div>

            {/* benefits + validity tiles */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="flex min-w-0 items-center gap-1.5 rounded-lg border border-slate-100 px-2 py-1.5">
                <Clock className="h-3.5 w-3.5 flex-none text-slate-400" aria-hidden />
                <span className="truncate text-[10px] font-semibold text-slate-600">
                  {values.validDays.trim() ? `Valid ${values.validDays} days` : "Validity not set"}
                </span>
              </div>
              <div className="flex min-w-0 items-center gap-1.5 rounded-lg border border-slate-100 px-2 py-1.5">
                <MapPin className="h-3.5 w-3.5 flex-none text-slate-400" aria-hidden />
                <span className={cn("truncate text-[10px] font-semibold", locP.muted ? "text-slate-300" : "text-slate-600")}>{locP.text}</span>
              </div>
            </div>

            <div className="min-w-0 rounded-lg bg-slate-50 px-3 py-2">
              <Micro className="pb-1">Benefits</Micro>
              <p className={cn("truncate text-[11px]", benP.muted ? "text-slate-300" : "font-semibold text-slate-600")}>{benP.text}</p>
            </div>

            {/* clauses */}
            <div className="min-w-0 rounded-lg bg-slate-50 px-3 py-2">
              <Micro className="pb-1">Standard clauses</Micro>
              <p className={cn("text-[11px] leading-snug", values.clauses.trim() ? "text-slate-600" : "text-slate-300")}>
                {values.clauses.trim() || "Clauses added here appear in every offer created from this template."}
              </p>
            </div>

            <p className="text-center text-[10px] text-slate-400">This preview updates as you type — no saving needed.</p>
          </div>
        </Card>
      </div>
    </div>
  );
}

// (Seed data moved to src/lib/hrms/server.ts — offers and templates are DB-backed.)
