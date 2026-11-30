"use client";

import * as React from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

// ─────────────────────────────────────────────────────────────────────────────
// HRMS compact design system — the single source of styling truth shared by
// EVERY screen (mirrors the Employee module: green-600 accent, slate-200
// borders, 11px compact type, system font stack, rounded-xl cards).
// ─────────────────────────────────────────────────────────────────────────────

export const INPUT_CLS =
  "h-[30px] w-full rounded-md border border-slate-300 bg-white px-2.5 text-[11px] font-medium text-slate-800 shadow-none " +
  "placeholder:font-normal placeholder:text-slate-400 focus-visible:border-green-500 focus-visible:ring-2 focus-visible:ring-green-500/25";

export const SELECT_CLS = INPUT_CLS;

/** Compact button built on the same metrics everywhere. */
export function Btn({
  variant = "default",
  className,
  children,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "default" | "primary" | "outlineGreen" | "danger" | "ghost";
}) {
  const styles: Record<string, string> = {
    default: "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900",
    primary: "border border-green-600 bg-green-600 text-white shadow-sm hover:bg-green-700 hover:border-green-700",
    outlineGreen: "border-2 border-green-600 bg-white text-green-700 hover:bg-green-50",
    danger: "border border-red-200 bg-white text-red-600 hover:bg-red-50 hover:border-red-300",
    ghost: "border border-transparent bg-transparent text-slate-500 hover:bg-slate-100 hover:text-slate-700",
  };
  return (
    <button
      type="button"
      className={cn(
        "inline-flex h-[30px] items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-[11px] font-bold transition-colors",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-500/40 disabled:cursor-not-allowed disabled:opacity-50",
        styles[variant],
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

/** Small icon-only square button (rounds editor delete, etc). */
export function IconBtn({
  className,
  children,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={cn(
        "inline-flex h-[28px] w-[28px] items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-500/40",
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Card({ className, children, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("rounded-xl border border-slate-200 bg-white shadow-sm", className)}
      {...rest}
    >
      {children}
    </div>
  );
}

/** Card heading with the 28px green icon tile used across all module screens. */
export function CardHead({
  icon,
  title,
  right,
  className,
}: {
  icon: React.ReactNode;
  title: React.ReactNode;
  right?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex items-center justify-between gap-3", className)}>
      <div className="flex min-w-0 items-center gap-2">
        <span className="flex h-[28px] w-[28px] flex-none items-center justify-center rounded-lg bg-green-50 text-green-600">
          {icon}
        </span>
        <h2 className="truncate text-[15px] font-extrabold tracking-[-0.01em] text-slate-900">{title}</h2>
      </div>
      {right ? <div className="flex flex-none items-center gap-2">{right}</div> : null}
    </div>
  );
}

/** Page heading block (h1 + subtitle + right slot) — identical on all screens. */
export function PageHeader({
  title,
  sub,
  right,
}: {
  title: string;
  sub?: string;
  right?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0">
        <h1 className="text-[16px] font-extrabold tracking-[-0.01em] text-slate-900">{title}</h1>
        {sub ? <p className="mt-0.5 text-[11px] text-slate-500">{sub}</p> : null}
      </div>
      {right ? <div className="flex flex-wrap items-center gap-2">{right}</div> : null}
    </div>
  );
}

export function Crumb({ items }: { items: React.ReactNode[] }) {
  return (
    <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
      {items.map((it, i) => (
        <span key={i} className="flex items-center gap-1.5">
          {i > 0 ? <ChevronRight className="h-3 w-3 text-slate-300" aria-hidden /> : null}
          {it}
        </span>
      ))}
    </nav>
  );
}

/** Micro uppercase label — 9px/800/tracking-wide, identical everywhere. */
export function Micro({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <p className={cn("text-[9px] font-extrabold uppercase tracking-[0.08em] text-slate-400", className)}>
      {children}
    </p>
  );
}

/** Form label — 11px/600/slate-600, with the red required star. */
export function FieldLabel({ required, children }: { required?: boolean; children: React.ReactNode }) {
  return (
    <label className="text-[11px] font-semibold text-slate-600">
      {children}
      {required ? <span className="ml-0.5 text-red-500">*</span> : null}
    </label>
  );
}

/** Label + control row used by the two-column form cards (118px label column). */
export function FieldRow({
  label,
  required,
  children,
  hint,
}: {
  label: string;
  required?: boolean;
  children: React.ReactNode;
  hint?: string;
}) {
  return (
    <>
      <FieldLabel required={required}>{label}</FieldLabel>
      <div className="min-w-0">
        {children}
        {hint ? <p className="mt-1 text-[10px] leading-snug text-slate-400">{hint}</p> : null}
      </div>
    </>
  );
}

export function Badge({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center rounded-md px-2 py-0.5 text-[10px] font-bold leading-4",
        className ?? "bg-slate-100 text-slate-600",
      )}
    >
      {/* never crops mid-word: badges stay on one line and size to their label */}
      <span className="whitespace-nowrap">{children}</span>
    </span>
  );
}

/** Skill chip with optional remove button (form) — green-100/green-700. */
export function SkillChip({
  children,
  onRemove,
}: {
  children: React.ReactNode;
  onRemove?: () => void;
}) {
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-green-100 px-2 py-0.5 text-[10px] font-semibold text-green-800">
      <span className="whitespace-nowrap">{children}</span>
      {onRemove ? (
        <button
          type="button"
          aria-label={`Remove ${children}`}
          onClick={onRemove}
          className="ml-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full text-green-600 hover:bg-green-200 hover:text-green-800"
        >
          ×
        </button>
      ) : null}
    </span>
  );
}

/** Filter chip row (status filters). `on` = selected. */
export function Chip({
  on,
  onClick,
  children,
}: {
  on?: boolean;
  onClick?: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "whitespace-nowrap rounded-full border px-2.5 py-1 text-[10px] font-semibold transition-colors",
        on
          ? "border-green-700 bg-green-700 text-white shadow-sm"
          : "border-slate-300 bg-white text-slate-600 hover:border-slate-400 hover:text-slate-900",
      )}
    >
      {children}
    </button>
  );
}

/** Colored stat card (list screen header). */
export function Stat({
  tone,
  icon,
  label,
  value,
  onClick,
}: {
  tone: "green" | "amber" | "teal" | "slate";
  icon: React.ReactNode;
  label: string;
  value: number;
  onClick?: () => void;
}) {
  const tones: Record<string, string> = {
    green: "bg-green-50 [&_.stat-ic]:text-green-600",
    amber: "bg-amber-50 [&_.stat-ic]:text-amber-500",
    teal: "bg-teal-50 [&_.stat-ic]:text-teal-600",
    slate: "bg-slate-50 [&_.stat-ic]:text-slate-500",
  };
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex items-center gap-2.5 rounded-xl p-3 text-left transition-shadow",
        onClick && "hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-500/40",
        tones[tone],
      )}
    >
      <span className="stat-ic flex h-9 w-9 flex-none items-center justify-center rounded-lg bg-white shadow-sm">
        {icon}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[11px] font-extrabold text-slate-800">{label}</span>
        <span className="block text-[18px] font-extrabold leading-6 text-slate-900">{value}</span>
      </span>
    </button>
  );
}

/** Approval timeline — Submitted → steps → Job Posting. Wraps on small screens,
 *  never overlaps: each step is a flex item with its own label below the dot. */
export function Timeline({
  steps,
}: {
  steps: { label: string; state: "done" | "current" | "todo" }[];
}) {
  return (
    <div className="flex flex-wrap items-start gap-y-2">
      {steps.map((s, i) => (
        <React.Fragment key={s.label}>
          {i > 0 ? (
            <span
              className={cn(
                "mt-2 h-[2px] w-4 flex-none sm:w-6",
                s.state === "done" ? "bg-green-500" : "bg-slate-200",
              )}
              aria-hidden
            />
          ) : null}
          <div className="flex min-w-0 flex-col items-center gap-1">
            <span
              className={cn(
                "flex h-4 w-4 items-center justify-center rounded-full border text-[9px] font-bold",
                s.state === "done"
                  ? "border-green-600 bg-green-600 text-white"
                  : s.state === "current"
                    ? "border-green-500 bg-white text-green-500"
                    : "border-slate-300 bg-white text-slate-300",
              )}
            >
              {s.state === "done" ? "✓" : "•"}
            </span>
            <span
              className={cn(
                "whitespace-nowrap text-[9px] font-semibold",
                s.state === "todo" ? "text-slate-400" : "text-slate-700",
              )}
            >
              {s.label}
            </span>
          </div>
        </React.Fragment>
      ))}
    </div>
  );
}

/** Back button used on EVERY screen (detail, form, list, interviews, jobs…). */
export function BackBtn({ onClick, label = "Back" }: { onClick: () => void; label?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex h-[30px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-[11px] font-bold text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-500/40"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-3.5 w-3.5" aria-hidden>
        <path d="M19 12H5" />
        <path d="m12 19-7-7 7-7" />
      </svg>
      {label}
    </button>
  );
}

export function EmptyState({ title, sub, icon }: { title: string; sub?: string; icon?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-slate-200 bg-white px-6 py-10 text-center">
      {icon ? <span className="mb-1 text-slate-300">{icon}</span> : null}
      <p className="text-[12px] font-bold text-slate-700">{title}</p>
      {sub ? <p className="max-w-sm text-[11px] text-slate-400">{sub}</p> : null}
    </div>
  );
}
