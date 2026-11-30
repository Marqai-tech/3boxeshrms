"use client";

// ─────────────────────────────────────────────────────────────────────────────
// Candidate Portal — the candidate-facing side of the HRMS.
//
// 1. Browse Jobs   — open postings with Apply buttons
// 2. Create Account — smart form: fields are NEUTRAL until touched, turn GREEN
//                     the moment they become valid, and only show RED after a
//                     blur/submit with invalid content (never red on pristine)
// 3. Verify Email  — 6-digit OTP; the sandbox "delivers" the email into a Demo
//                     Inbox card so delivery ALWAYS succeeds, with a live
//                     resend countdown (30s) instead of blocking wait errors
// 4. My Applications — applications submitted from this portal
// ─────────────────────────────────────────────────────────────────────────────

import * as React from "react";
import { toast } from "sonner";
import {
  BadgeCheck,
  BellRing,
  BriefcaseBusiness,
  CalendarDays,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  Inbox,
  LogIn,
  LogOut,
  Mail,
  MapPin,
  Search,
  ShieldCheck,
  UserRound,
  UserRoundPlus,
  X,
} from "lucide-react";
import {
  BackBtn,
  Badge,
  Btn,
  Card,
  CardHead,
  EmptyState,
  Micro,
  PageHeader,
  Stat,
} from "./ui";
import {
  fmtDate,
  stageBadgeClass,
  type PortalDeliveryDTO,
  type PortalSession,
  type PostingRecord,
  type ApplicationRecord,
} from "@/lib/hrms/types";
import { cn } from "@/lib/utils";

/** Payload the Account step hands back after register/login succeeded. */
export interface AccountNextData {
  candidate: PortalSession;
  verification?: PortalDeliveryDTO | null;
  warning?: string;
  needsVerification?: boolean;
}

// ───────────────────────────── validation model ─────────────────────────────

type FieldTone = "neutral" | "valid" | "error";

export type { FieldTone };

/**
 * Pristine (empty, untouched, no submit) → neutral.
 * Valid while typing → GREEN immediately.
 * Invalid → RED only once the user blurred the filled field or tried to submit.
 */
export function fieldTone(
  value: string,
  validate: (v: string) => string | null,
  blurred: boolean,
  submitAttempted: boolean,
): FieldTone {
  const error = validate(value);
  if (!error) return value ? "valid" : "neutral";
  if (submitAttempted) return "error";
  if (blurred && value) return "error";
  return "neutral";
}

const validators = {
  name: (v: string) => (v.trim().length >= 2 ? null : "Enter your full name (at least 2 characters)."),
  email: (v: string) => (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim().toLowerCase()) ? null : "Enter a valid email address."),
  phone: (v: string) => {
    const digits = v.replace(/\D/g, "");
    if (digits.length < 7 || digits.length > 15) return "Enter a valid phone number (7-15 digits).";
    return null;
  },
  password: (v: string) => (v.length >= 6 ? null : "Use at least 6 characters."),
};

export function PortalInput({
  tone,
  className,
  ...rest
}: React.InputHTMLAttributes<HTMLInputElement> & { tone: FieldTone }) {
  return (
    <input
      {...rest}
      className={cn(
        "h-[34px] w-full rounded-md border bg-white px-2.5 pr-8 text-[12px] font-medium text-slate-800 shadow-none outline-none transition-colors",
        "placeholder:font-normal placeholder:text-slate-400 focus-visible:ring-2",
        tone === "neutral" &&
          "border-slate-300 focus-visible:border-green-500 focus-visible:ring-green-500/25",
        tone === "valid" &&
          "border-green-500 focus-visible:border-green-500 focus-visible:ring-green-500/25",
        tone === "error" &&
          "border-red-400 focus-visible:border-red-400 focus-visible:ring-red-500/20",
        className,
      )}
    />
  );
}

/** Label + input + tone icon + message row — the single source of field styling. */
export function PortalField({
  label,
  required,
  tone,
  message,
  hint,
  children,
}: {
  label: string;
  required?: boolean;
  tone: FieldTone;
  message?: string | null;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label className="text-[11px] font-semibold text-slate-600">
        {label}
        {required ? <span className="ml-0.5 text-slate-400">*</span> : null}
      </label>
      <div className="relative">
        {children}
        <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2">
          {tone === "valid" ? <Check className="h-3.5 w-3.5 text-green-600" aria-hidden /> : null}
          {tone === "error" ? <X className="h-3.5 w-3.5 text-red-500" aria-hidden /> : null}
        </span>
      </div>
      {tone === "error" && message ? (
        <p className="text-[10px] font-semibold leading-snug text-red-500">{message}</p>
      ) : tone === "valid" ? (
        <p className="text-[10px] font-semibold leading-snug text-green-600">Looks good.</p>
      ) : hint ? (
        <p className="text-[10px] leading-snug text-slate-400">{hint}</p>
      ) : null}
    </div>
  );
}

// ───────────────────────────── account (register / login) step ─────────────────────────────

type AccountValues = { name: string; email: string; phone: string; password: string; title: string; experience: string; skills: string };

function AccountStep({
  mode,
  values,
  onValues,
  onNext,
  onSwitchMode,
  pendingJobTitle,
}: {
  mode: "register" | "login";
  values: AccountValues;
  onValues: (v: AccountValues) => void;
  onNext: (data: AccountNextData) => void;
  onSwitchMode: (m: "register" | "login") => void;
  pendingJobTitle: string | null;
}) {
  const [blurred, setBlurred] = React.useState<Record<string, boolean>>({});
  const [submitAttempted, setSubmitAttempted] = React.useState(false);
  const [serverErrors, setServerErrors] = React.useState<Partial<Record<"name" | "email" | "phone" | "password", string>>>({});
  const [topError, setTopError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [showPw, setShowPw] = React.useState(false);

  const set = (k: keyof AccountValues) => (e: React.ChangeEvent<HTMLInputElement>) => {
    onValues({ ...values, [k]: e.target.value });
    setServerErrors((s) => ({ ...s, [k]: undefined }));
    setTopError(null);
  };
  const blur = (k: string) => () => setBlurred((b) => ({ ...b, [k]: true }));

  const tone = (
    k: "name" | "email" | "phone" | "password",
    validate: (v: string) => string | null,
  ): FieldTone => {
    if (serverErrors[k]) return "error";
    return fieldTone(values[k], validate, !!blurred[k], submitAttempted);
  };

  const registerMode = mode === "register";

  const submit = async () => {
    setSubmitAttempted(true);
    setTopError(null);
    const url = registerMode ? "/api/candidate-auth/register" : "/api/candidate-auth/login";
    setBusy(true);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          registerMode
            ? {
                name: values.name,
                email: values.email,
                phone: values.phone,
                password: values.password,
                title: values.title,
                experience: values.experience,
                skills: values.skills.split(",").map((s) => s.trim()).filter(Boolean),
              }
            : { email: values.email, password: values.password },
        ),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.fields) setServerErrors(data.fields);
        setTopError(data.error ?? "Something went wrong. Please try again.");
        return;
      }
      onNext(data);
    } catch {
      setTopError("Network error — please try again.");
    } finally {
      setBusy(false);
    }
  };

  const t = {
    name: tone("name", validators.name),
    email: tone("email", validators.email),
    phone: tone("phone", validators.phone),
    password: tone("password", validators.password),
  };

  return (
    <div className="flex flex-col gap-3">
      {pendingJobTitle ? (
        <div className="flex items-center gap-2 rounded-xl border border-green-200 bg-green-50 px-3 py-2.5">
          <BriefcaseBusiness className="h-4 w-4 flex-none text-green-600" aria-hidden />
          <p className="text-[11px] font-semibold text-green-800">
            You&apos;re applying for <span className="font-extrabold">{pendingJobTitle}</span> — finish the steps below and your application is submitted automatically.
          </p>
        </div>
      ) : null}

      <Card className="overflow-hidden">
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="flex h-[28px] w-[28px] flex-none items-center justify-center rounded-lg bg-green-50 text-green-600">
              {registerMode ? <UserRoundPlus className="h-4 w-4" aria-hidden /> : <LogIn className="h-4 w-4" aria-hidden />}
            </span>
            <div>
              <h2 className="text-[15px] font-extrabold tracking-[-0.01em] text-slate-900">
                {registerMode ? "Create your candidate account" : "Sign in to your candidate account"}
              </h2>
              <p className="text-[10px] text-slate-400">
                {registerMode ? "Step 1 of 3 — account details · Step 2 verifies your email" : "Step 1 of 3 — sign in to continue"}
              </p>
            </div>
          </div>
          <Btn onClick={() => onSwitchMode(registerMode ? "login" : "register")}>
            {registerMode ? "Sign in instead" : "Create account instead"}
          </Btn>
        </div>

        <div className="flex flex-col gap-4 px-4 py-4">
          {topError ? (
            <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2">
              <X className="mt-0.5 h-3.5 w-3.5 flex-none text-red-500" aria-hidden />
              <p className="text-[11px] font-semibold text-red-600">{topError}</p>
            </div>
          ) : null}

          {registerMode ? (
            <>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <PortalField label="Full name" required tone={t.name} message={t.name === "error" ? (serverErrors.name ?? validators.name(values.name)) : null} hint="As it should appear on your application.">
                  <PortalInput tone={t.name} value={values.name} onChange={set("name")} onBlur={blur("name")} placeholder="e.g. Priya Sharma" autoComplete="name" />
                </PortalField>
                <PortalField label="Email" required tone={t.email} message={t.email === "error" ? (serverErrors.email ?? validators.email(values.email)) : null} hint="A verification code will be sent here.">
                  <PortalInput tone={t.email} type="email" value={values.email} onChange={set("email")} onBlur={blur("email")} placeholder="you@example.com" autoComplete="email" />
                </PortalField>
                <PortalField label="Phone" required tone={t.phone} message={t.phone === "error" ? (serverErrors.phone ?? validators.phone(values.phone)) : null} hint="Include the country code, e.g. +91 98xxx.">
                  <PortalInput tone={t.phone} type="tel" value={values.phone} onChange={set("phone")} onBlur={blur("phone")} placeholder="+91 98765 43210" autoComplete="tel" />
                </PortalField>
                <PortalField label="Password" required tone={t.password} message={t.password === "error" ? (serverErrors.password ?? validators.password(values.password)) : null} hint="At least 6 characters.">
                  <PortalInput tone={t.password} type={showPw ? "text" : "password"} value={values.password} onChange={set("password")} onBlur={blur("password")} placeholder="••••••••" autoComplete="new-password" className="pr-16" />
                  <button
                    type="button"
                    aria-label={showPw ? "Hide password" : "Show password"}
                    onClick={() => setShowPw((s) => !s)}
                    className="absolute right-7 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded text-slate-400 hover:text-slate-600"
                  >
                    {showPw ? <EyeOff className="h-3.5 w-3.5" aria-hidden /> : <Eye className="h-3.5 w-3.5" aria-hidden />}
                  </button>
                </PortalField>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <PortalField label="Current title" tone="neutral" hint="Optional.">
                  <PortalInput tone="neutral" value={values.title} onChange={set("title")} placeholder="e.g. Payroll Analyst" />
                </PortalField>
                <PortalField label="Experience" tone="neutral" hint="Optional.">
                  <PortalInput tone="neutral" value={values.experience} onChange={set("experience")} placeholder="e.g. 4 years" />
                </PortalField>
                <PortalField label="Skills" tone="neutral" hint="Optional, comma separated.">
                  <PortalInput tone="neutral" value={values.skills} onChange={set("skills")} placeholder="Tally, Excel, GST" />
                </PortalField>
              </div>
            </>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <PortalField label="Email" required tone={t.email} message={t.email === "error" ? (serverErrors.email ?? validators.email(values.email)) : null} hint="The email you registered with.">
                <PortalInput tone={t.email} type="email" value={values.email} onChange={set("email")} onBlur={blur("email")} placeholder="you@example.com" autoComplete="email" />
              </PortalField>
              <PortalField label="Password" required tone={t.password} message={t.password === "error" ? (serverErrors.password ?? "Enter your password.") : null}>
                <PortalInput tone={t.password} type={showPw ? "text" : "password"} value={values.password} onChange={set("password")} onBlur={blur("password")} placeholder="••••••••" autoComplete="current-password" className="pr-16" />
                <button
                  type="button"
                  aria-label={showPw ? "Hide password" : "Show password"}
                  onClick={() => setShowPw((s) => !s)}
                  className="absolute right-7 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded text-slate-400 hover:text-slate-600"
                >
                  {showPw ? <EyeOff className="h-3.5 w-3.5" aria-hidden /> : <Eye className="h-3.5 w-3.5" aria-hidden />}
                </button>
              </PortalField>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
            <p className="max-w-md text-[10px] leading-snug text-slate-400">
              Fields turn <span className="font-bold text-green-600">green</span> as soon as they are valid. Nothing is marked wrong until you submit or leave a filled field.
            </p>
            <Btn variant="primary" onClick={submit} disabled={busy} aria-busy={busy}>
              {busy ? "Please wait…" : registerMode ? "Create account & send code" : "Sign in"}
            </Btn>
          </div>
        </div>
      </Card>
    </div>
  );
}

// ───────────────────────────── verify (OTP) step ─────────────────────────────

function VerifyStep({
  email,
  delivery,
  onDelivery,
  onVerified,
  onChangeEmail,
}: {
  email: string;
  delivery: { devCode: string; cooldownSec: number; reused: boolean; warning?: string } | null;
  onDelivery: (d: { devCode: string; cooldownSec: number; reused: boolean; warning?: string }) => void;
  onVerified: (candidate: PortalSession) => void;
  onChangeEmail: () => void;
}) {
  const [otp, setOtp] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [cooldown, setCooldown] = React.useState(delivery?.cooldownSec ?? 30);
  const [copied, setCopied] = React.useState(false);
  const autoSent = React.useRef(false);

  // live countdown for the resend button
  const counting = cooldown > 0;
  React.useEffect(() => {
    if (!counting) return;
    const t = setInterval(() => setCooldown((c) => (c > 0 ? c - 1 : 0)), 1000);
    return () => clearInterval(t);
  }, [counting]);

  const requestCode = React.useCallback(async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/candidate-auth/send-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Could not send the code. Please try again.");
        if (typeof data.retryAfterSec === "number") setCooldown(data.retryAfterSec);
        return;
      }
      onDelivery({ devCode: data.devCode, cooldownSec: data.cooldownSec, reused: !!data.reused });
      setCooldown(data.cooldownSec ?? 30);
      setCopied(false);
      toast.success(data.reused ? "Your code is still active — it's shown below." : "Verification code sent.");
    } catch {
      setError("Network error — please try again.");
    } finally {
      setBusy(false);
    }
  }, [email, onDelivery]);

  // First visit without a delivered code (e.g. "Verify now" from an unverified session).
  React.useEffect(() => {
    if (!delivery && !autoSent.current) {
      autoSent.current = true;
      void requestCode();
    }
  }, [delivery, requestCode]);

  const submit = async () => {
    if (otp.length < 6) {
      setError("Enter the 6-digit code.");
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/candidate-auth/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, code: otp }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Verification failed. Please try again.");
        return;
      }
      toast.success("Email verified — your candidate account is ready.");
      onVerified(data.candidate);
    } catch {
      setError("Network error — please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <Card className="overflow-hidden">
        <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-3">
          <span className="flex h-[28px] w-[28px] flex-none items-center justify-center rounded-lg bg-green-50 text-green-600">
            <ShieldCheck className="h-4 w-4" aria-hidden />
          </span>
          <div>
            <h2 className="text-[15px] font-extrabold tracking-[-0.01em] text-slate-900">Verify your email</h2>
            <p className="text-[10px] text-slate-400">Step 2 of 3 — enter the 6-digit code we sent to {email}</p>
          </div>
        </div>

        <div className="flex flex-col gap-4 px-4 py-4">
          {/* Demo Inbox — sandbox delivery always succeeds, so the code is shown here */}
          {delivery ? (
            <div className="flex flex-col gap-2 rounded-xl border border-green-200 bg-green-50 p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-2.5">
                <span className="flex h-9 w-9 flex-none items-center justify-center rounded-lg bg-white shadow-sm">
                  <Mail className="h-4 w-4 text-green-600" aria-hidden />
                </span>
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-[11px] font-extrabold text-green-800">
                    <CheckCircle2 className="h-3.5 w-3.5 text-green-600" aria-hidden />
                    Verification email delivered to {email}
                  </p>
                  <p className="mt-0.5 text-[10px] leading-snug text-green-700/80">
                    Demo inbox — this sandbox has no mail server, so your code is delivered here instead. It expires in 10 minutes.
                  </p>
                </div>
              </div>
              <div className="flex flex-none items-center gap-2">
                <span className="rounded-lg border border-green-300 bg-white px-3 py-1.5 text-[18px] font-extrabold tracking-[0.2em] text-green-700">
                  {delivery.devCode}
                </span>
                <button
                  type="button"
                  aria-label="Copy code"
                  onClick={() => {
                    void navigator.clipboard?.writeText(delivery.devCode);
                    setCopied(true);
                  }}
                  className="flex h-[30px] items-center gap-1 rounded-lg border border-green-300 bg-white px-2 text-[10px] font-bold text-green-700 hover:bg-green-50"
                >
                  {copied ? <Check className="h-3 w-3" aria-hidden /> : <Copy className="h-3 w-3" aria-hidden />}
                  {copied ? "Copied" : "Copy"}
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5" aria-busy="true">
              <BellRing className="h-4 w-4 flex-none animate-pulse text-slate-400" aria-hidden />
              <p className="text-[11px] font-semibold text-slate-500">Sending your verification email…</p>
            </div>
          )}

          {delivery?.warning ? (
            <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-700">
              {delivery.warning}
            </div>
          ) : null}

          <div className="flex flex-col gap-2">
            <p className="text-[11px] font-semibold text-slate-600">Enter the 6-digit code</p>
            <input
              inputMode="numeric"
              autoComplete="one-time-code"
              aria-label="Verification code"
              maxLength={6}
              value={otp}
              onChange={(e) => {
                const v = e.target.value.replace(/\D/g, "").slice(0, 6);
                setOtp(v);
                setError(null);
              }}
              placeholder="••••••"
              className={cn(
                "h-[44px] w-full max-w-[260px] rounded-md border bg-white text-center text-[20px] font-extrabold tracking-[0.35em] text-slate-900 outline-none transition-colors placeholder:font-normal placeholder:text-slate-300 focus-visible:ring-2",
                error
                  ? "border-red-400 focus-visible:border-red-400 focus-visible:ring-red-500/20"
                  : "border-slate-300 focus-visible:border-green-500 focus-visible:ring-green-500/25",
              )}
            />
            {error ? (
              <p role="alert" className="text-[10px] font-semibold text-red-500">
                {error}
              </p>
            ) : (
              <p className="text-[10px] text-slate-400">Tip: the code is also shown in the Demo Inbox above.</p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
            <Btn variant="primary" onClick={submit} disabled={busy || !delivery} aria-busy={busy}>
              {busy ? "Verifying…" : "Verify email & continue"}
            </Btn>
            <Btn onClick={requestCode} disabled={busy || cooldown > 0}>
              {cooldown > 0 ? `Resend code in ${cooldown}s` : "Resend code"}
            </Btn>
            <Btn variant="ghost" onClick={onChangeEmail}>
              Use a different email
            </Btn>
          </div>
        </div>
      </Card>
    </div>
  );
}

// ───────────────────────────── auth screen (account → verify) ─────────────────────────────

export function PortalAuthScreen({
  initialMode,
  startAtVerify,
  session,
  pendingJobTitle,
  onAuthenticated,
  onBack,
}: {
  initialMode: "register" | "login";
  startAtVerify?: boolean;
  session: PortalSession | null;
  pendingJobTitle: string | null;
  onAuthenticated: (c: PortalSession) => void;
  onBack: () => void;
}) {
  const [mode, setMode] = React.useState<"register" | "login">(initialMode);
  const [step, setStep] = React.useState<"account" | "verify">(startAtVerify ? "verify" : "account");
  const [values, setValues] = React.useState<AccountValues>({
    name: session?.name ?? "",
    email: session?.email ?? "",
    phone: session?.phone ?? "",
    password: "",
    title: session?.title ?? "",
    experience: "",
    skills: "",
  });
  const [delivery, setDelivery] = React.useState<{ devCode: string; cooldownSec: number; reused: boolean; warning?: string } | null>(null);
  const [verifyEmail, setVerifyEmail] = React.useState(session?.email ?? "");

  const handleAccountNext = (data: AccountNextData) => {
    setVerifyEmail(data.candidate.email);
    if (data.verification) {
      setDelivery({
        devCode: data.verification.devCode,
        cooldownSec: data.verification.cooldownSec,
        reused: data.verification.reused,
        warning: data.warning,
      });
    } else {
      setDelivery({ devCode: "", cooldownSec: 0, reused: false, warning: data.warning ?? "Could not send the code right now — press Resend code." });
    }
    if (data.needsVerification || initialMode === "register") {
      setStep("verify");
    } else {
      onAuthenticated(data.candidate);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <PageHeader
        title="Candidate Portal — Account"
        sub="Create and verify a candidate account, then apply to any open job in one click."
        right={<BackBtn onClick={onBack} label="Back to jobs" />}
      />

      {/* progress stepper */}
      <div className="flex items-center gap-2 px-1">
        {[
          { n: 1, label: "Create account", state: step === "account" ? "current" : "done" },
          { n: 2, label: "Verify email", state: step === "verify" ? "current" : "todo" },
          { n: 3, label: "Apply to jobs", state: "todo" },
        ].map((s, i) => (
          <React.Fragment key={s.n}>
            {i > 0 ? <span className="h-[2px] w-5 flex-none bg-slate-200" aria-hidden /> : null}
            <span
              className={cn(
                "flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-bold",
                s.state === "current"
                  ? "border-green-600 bg-green-600 text-white"
                  : s.state === "done"
                    ? "border-green-200 bg-green-50 text-green-700"
                    : "border-slate-200 bg-white text-slate-400",
              )}
            >
              <span className={cn("flex h-3.5 w-3.5 items-center justify-center rounded-full text-[8px] font-extrabold", s.state === "current" ? "bg-white/25 text-white" : s.state === "done" ? "bg-green-600 text-white" : "bg-slate-100 text-slate-400")}>
                {s.state === "done" ? "✓" : s.n}
              </span>
              {s.label}
            </span>
          </React.Fragment>
        ))}
      </div>

      {step === "account" ? (
        <AccountStep
          key={mode}
          mode={mode}
          values={values}
          onValues={setValues}
          onNext={handleAccountNext}
          onSwitchMode={setMode}
          pendingJobTitle={pendingJobTitle}
        />
      ) : (
        <VerifyStep
          email={verifyEmail}
          delivery={delivery}
          onDelivery={setDelivery}
          onVerified={(c) => onAuthenticated(c)}
          onChangeEmail={() => {
            setDelivery(null);
            setStep("account");
            setMode("register");
          }}
        />
      )}
    </div>
  );
}

// ───────────────────────────── browse jobs screen ─────────────────────────────

export function PortalJobsScreen({
  postings,
  applications,
  session,
  onApply,
  onCreateAccount,
  onSignIn,
  onVerifyNow,
  onMyApplications,
  onSignOut,
  onBack,
}: {
  postings: PostingRecord[];
  applications: ApplicationRecord[];
  session: PortalSession | null;
  onApply: (postingId: string) => void;
  onCreateAccount: () => void;
  onSignIn: () => void;
  onVerifyNow: () => void;
  onMyApplications: () => void;
  onSignOut: () => void;
  onBack: () => void;
}) {
  const [query, setQuery] = React.useState("");
  const open = postings.filter((p) => p.status === "open");
  const filtered = open.filter((p) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return [p.title, p.department, p.location ?? "", p.employmentType].join(" ").toLowerCase().includes(q);
  });
  const appliedIds = new Set(
    applications.filter((a) => a.candidateId === session?.id).map((a) => a.postingId).filter(Boolean) as string[],
  );
  const myApps = applications.filter((a) => a.candidateId === session?.id);

  return (
    <div className="flex flex-col gap-3">
      <PageHeader
        title="Candidate Portal"
        sub="Browse open positions and apply with your verified candidate account."
        right={<BackBtn onClick={onBack} label="Back to HRMS" />}
      />

      {/* account status banner */}
      {!session ? (
        <Card className="flex flex-wrap items-center justify-between gap-3 border-green-200 bg-green-50 p-4">
          <div className="flex min-w-0 items-start gap-2.5">
            <span className="flex h-9 w-9 flex-none items-center justify-center rounded-lg bg-white shadow-sm">
              <UserRoundPlus className="h-4 w-4 text-green-600" aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="text-[12px] font-extrabold text-slate-900">Create and verify a candidate account before applying</p>
              <p className="text-[11px] text-slate-500">
                It takes less than a minute: create the account, confirm the 6-digit code we email you, then apply instantly.
              </p>
            </div>
          </div>
          <div className="flex flex-none items-center gap-2">
            <Btn variant="primary" onClick={onCreateAccount}>
              <UserRoundPlus className="h-3.5 w-3.5" aria-hidden /> Create account
            </Btn>
            <Btn onClick={onSignIn}>
              <LogIn className="h-3.5 w-3.5" aria-hidden /> Sign in
            </Btn>
          </div>
        </Card>
      ) : !session.emailVerified ? (
        <Card className="flex flex-wrap items-center justify-between gap-3 border-amber-200 bg-amber-50 p-4">
          <div className="flex min-w-0 items-start gap-2.5">
            <span className="flex h-9 w-9 flex-none items-center justify-center rounded-lg bg-white shadow-sm">
              <Mail className="h-4 w-4 text-amber-500" aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="text-[12px] font-extrabold text-slate-900">One more step — verify your email to start applying</p>
              <p className="text-[11px] text-slate-500">We sent a 6-digit code to {session.email}. Enter it once and every Apply button unlocks.</p>
            </div>
          </div>
          <div className="flex flex-none items-center gap-2">
            <Btn variant="primary" onClick={onVerifyNow}>
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden /> Verify now
            </Btn>
            <Btn variant="ghost" onClick={onSignOut}>
              <LogOut className="h-3.5 w-3.5" aria-hidden /> Sign out
            </Btn>
          </div>
        </Card>
      ) : (
        <Card className="flex flex-wrap items-center justify-between gap-3 border-green-200 bg-green-50 p-4">
          <div className="flex min-w-0 items-start gap-2.5">
            <span className="flex h-9 w-9 flex-none items-center justify-center rounded-lg bg-white shadow-sm">
              <BadgeCheck className="h-4 w-4 text-green-600" aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="text-[12px] font-extrabold text-slate-900">
                Signed in as {session.name} — email verified
              </p>
              <p className="text-[11px] text-slate-500">Your account is active. Every Apply button below works instantly.</p>
            </div>
          </div>
          <div className="flex flex-none items-center gap-2">
            <Btn onClick={onMyApplications}>
              <Inbox className="h-3.5 w-3.5" aria-hidden /> My applications ({myApps.length})
            </Btn>
            <Btn variant="ghost" onClick={onSignOut}>
              <LogOut className="h-3.5 w-3.5" aria-hidden /> Sign out
            </Btn>
          </div>
        </Card>
      )}

      {/* stats */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Stat tone="green" icon={<BriefcaseBusiness className="h-4 w-4" aria-hidden />} label="Open roles" value={open.length} />
        <Stat tone="teal" icon={session ? <BadgeCheck className="h-4 w-4" aria-hidden /> : <UserRound className="h-4 w-4" aria-hidden />} label={session ? (session.emailVerified ? "Account verified" : "Verify email") : "Guest"} value={session ? (session.emailVerified ? 1 : 0) : 0} />
        <Stat tone="amber" icon={<Inbox className="h-4 w-4" aria-hidden />} label="My applications" value={myApps.length} />
      </div>

      {/* search */}
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by title, department, location…"
          aria-label="Search open jobs"
          className="h-[34px] w-full rounded-md border border-slate-300 bg-white pl-8 pr-3 text-[12px] font-medium text-slate-800 outline-none placeholder:font-normal placeholder:text-slate-400 focus-visible:border-green-500 focus-visible:ring-2 focus-visible:ring-green-500/25"
        />
      </div>

      {/* job cards */}
      {filtered.length === 0 ? (
        <EmptyState
          icon={<BriefcaseBusiness className="h-8 w-8" aria-hidden />}
          title={open.length === 0 ? "No open roles right now" : "No roles match your search"}
          sub={open.length === 0 ? "Check back soon — new postings appear here the moment HR publishes them." : "Try a different keyword or clear the search."}
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {filtered.map((p) => {
            const applied = appliedIds.has(p.id);
            const canApply = !!session?.emailVerified;
            return (
              <Card key={p.id} className="flex flex-col gap-3 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="truncate text-[14px] font-extrabold tracking-[-0.01em] text-slate-900">{p.title}</h3>
                    <p className="mt-0.5 truncate text-[11px] text-slate-500">{p.department}</p>
                  </div>
                  {applied ? <Badge className="bg-green-100 text-green-700">Applied</Badge> : <Badge className="bg-green-50 text-green-700">Open</Badge>}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge>{p.employmentType}</Badge>
                  <Badge>
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="h-2.5 w-2.5" aria-hidden /> {p.location?.split("—").pop()?.trim() ?? "—"}
                    </span>
                  </Badge>
                  <Badge>
                    <span className="inline-flex items-center gap-1">
                      <UserRound className="h-2.5 w-2.5" aria-hidden /> {p.openings} {p.openings === 1 ? "opening" : "openings"}
                    </span>
                  </Badge>
                  {p.reqNumber ? <Badge className="bg-slate-50 text-slate-500">{p.reqNumber}</Badge> : null}
                </div>
                <div className="mt-auto flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
                  <p className="inline-flex items-center gap-1 text-[10px] text-slate-400">
                    <CalendarDays className="h-3 w-3" aria-hidden /> Posted {fmtDate(p.createdAt)}
                  </p>
                  {applied ? (
                    <Btn disabled>
                      <Check className="h-3.5 w-3.5" aria-hidden /> Applied
                    </Btn>
                  ) : (
                    <Btn variant="primary" onClick={() => onApply(p.id)}>
                      Apply now
                    </Btn>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ───────────────────────────── my applications screen ─────────────────────────────

export function PortalApplicationsScreen({
  applications,
  postings,
  session,
  onBrowse,
  onBack,
}: {
  applications: ApplicationRecord[];
  postings: PostingRecord[];
  session: PortalSession | null;
  onBrowse: () => void;
  onBack: () => void;
}) {
  const mine = applications
    .filter((a) => a.candidateId === session?.id)
    .map((a) => ({ app: a, posting: postings.find((p) => p.id === a.postingId) ?? null }))
    .sort((x, y) => +new Date(y.app.appliedAt) - +new Date(x.app.appliedAt));

  return (
    <div className="flex flex-col gap-3">
      <PageHeader
        title="My Applications"
        sub={session ? `Applications submitted by ${session.name}` : "Sign in to see your applications"}
        right={<BackBtn onClick={onBack} label="Back to jobs" />}
      />

      {mine.length === 0 ? (
        <EmptyState
          icon={<Inbox className="h-8 w-8" aria-hidden />}
          title="No applications yet"
          sub="Browse open roles and hit Apply now — your applications will appear here with live status."
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="hidden grid-cols-[1fr_120px_110px_100px] gap-2 border-b border-slate-100 bg-slate-50/60 px-4 py-2 sm:grid">
            <Micro>Job</Micro>
            <Micro>Applied on</Micro>
            <Micro>Stage</Micro>
            <Micro>Req #</Micro>
          </div>
          <div className="max-h-96 overflow-y-auto">
            {mine.map(({ app, posting }) => (
              <div key={app.id} className="grid grid-cols-1 gap-1.5 border-b border-slate-50 px-4 py-2.5 last:border-0 sm:grid-cols-[1fr_120px_110px_100px] sm:items-center sm:gap-2">
                <div className="min-w-0">
                  <p className="truncate text-[12px] font-extrabold text-slate-900">{posting?.title ?? "General application"}</p>
                  <p className="truncate text-[10px] text-slate-400">{posting?.department ?? "—"}</p>
                </div>
                <p className="text-[11px] text-slate-500">{fmtDate(app.appliedAt)}</p>
                <div>
                  <Badge className={stageBadgeClass(app.stage)}>
                    {app.stage.charAt(0).toUpperCase() + app.stage.slice(1)}
                  </Badge>
                </div>
                <p className="text-[10px] text-slate-400">{posting?.reqNumber ?? "—"}</p>
              </div>
            ))}
          </div>
        </Card>
      )}

      <div>
        <Btn variant="outlineGreen" onClick={onBrowse}>
          <BriefcaseBusiness className="h-3.5 w-3.5" aria-hidden /> Browse open jobs
        </Btn>
      </div>
    </div>
  );
}
