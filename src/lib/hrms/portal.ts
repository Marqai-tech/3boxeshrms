// ─────────────────────────────────────────────────────────────────────────────
// Candidate Portal server helpers — accounts, sessions and email verification.
//
// Delivery note: this sandbox has no SMTP provider, so "sending" the email is
// an always-succeed operation — the 6-digit code is stored in the DB (simulated
// mailbox) and surfaced to the candidate in a Demo Inbox card. Delivery can
// therefore never fail with "We could not deliver the verification email".
//
// Anti-spam is still real: a 30s resend cooldown (returned to the UI as a live
// countdown) plus a flood guard (max 5 fresh codes per 15 min). When the
// cooldown blocks a *new* code, the last ACTIVE code is reused instead of
// failing the request — so the user is never stuck waiting behind an error.
// ─────────────────────────────────────────────────────────────────────────────

import { randomBytes, scryptSync, timingSafeEqual } from "crypto";
import { db } from "@/lib/db";

export const SESSION_COOKIE = "cand_session";
export const SESSION_TTL_DAYS = 30;
export const RESEND_COOLDOWN_SEC = 30; // user-visible countdown after each fresh code
export const CODE_TTL_MIN = 10; // OTP lifetime
export const MAX_ATTEMPTS_PER_CODE = 6;
export const FRESH_CODE_WINDOW_MIN = 15;
export const FRESH_CODE_MAX = 5;

export type PortalDelivery = {
  code: string;
  expiresAt: Date;
  cooldownSec: number; // seconds until a FRESH code may be generated
  reused: boolean; // true when an earlier active code was re-delivered
};

type IssueResult = { ok: true; delivery: PortalDelivery } | { ok: false; error: string; cooldownSec: number };

function freshCodeWindowStart(): Date {
  return new Date(Date.now() - FRESH_CODE_WINDOW_MIN * 60 * 1000);
}

function activeCodeFilter(email: string) {
  return {
    email,
    consumed: false,
    attempts: { lt: MAX_ATTEMPTS_PER_CODE },
    expiresAt: { gt: new Date() },
  };
}

/** Hash a password with scrypt (salt:hash — no external dependency). */
export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

/** Constant-time password check. */
export function checkPassword(password: string, stored: string | null | undefined): boolean {
  if (!stored) return false;
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const candidate = scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, "hex");
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Create a DB-backed session for the candidate (token goes into an httpOnly cookie). */
export async function createSession(candidateId: string): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(24).toString("hex");
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);
  await db.candidateSession.create({ data: { token, candidateId, expiresAt } });
  return { token, expiresAt };
}

/** Resolve the signed-in candidate from the session cookie value (null when invalid/expired). */
export async function getSessionCandidate(token: string | undefined | null) {
  if (!token) return null;
  const session = await db.candidateSession.findUnique({
    where: { token },
    include: { candidate: true },
  });
  if (!session) return null;
  if (session.expiresAt.getTime() < Date.now()) {
    await db.candidateSession.delete({ where: { id: session.id } }).catch(() => undefined);
    return null;
  }
  return session.candidate;
}

/** Destroy one session token (logout). */
export async function destroySession(token: string | undefined | null): Promise<void> {
  if (!token) return;
  await db.candidateSession.deleteMany({ where: { token } }).catch(() => undefined);
}

/**
 * "Send" the verification email. ALWAYS succeeds when an active code exists:
 * within the resend cooldown the previous code is re-delivered (reused=true)
 * instead of erroring, so the candidate is never blocked by a wait message.
 * A brand-new code is generated only outside the cooldown and below the flood cap.
 */
export async function deliverVerificationCode(email: string): Promise<IssueResult> {
  const normalized = normalizeEmail(email);

  // 1) any active code? it can always be (re-)delivered.
  const active = await db.verificationCode.findFirst({
    where: activeCodeFilter(normalized),
    orderBy: { createdAt: "desc" },
  });

  if (active) {
    const elapsedSec = Math.floor((Date.now() - active.createdAt.getTime()) / 1000);
    if (elapsedSec < RESEND_COOLDOWN_SEC) {
      // inside cooldown → re-deliver the same code, tell the UI when a fresh one unlocks
      return {
        ok: true,
        delivery: {
          code: active.code,
          expiresAt: active.expiresAt,
          cooldownSec: RESEND_COOLDOWN_SEC - elapsedSec,
          reused: true,
        },
      };
    }
    // outside cooldown → fresh code (still under flood cap?)
    const freshCount = await db.verificationCode.count({
      where: { email: normalized, createdAt: { gte: freshCodeWindowStart() } },
    });
    if (freshCount >= FRESH_CODE_MAX) {
      // flood guard — keep serving the active code, unlock later
      return {
        ok: true,
        delivery: { code: active.code, expiresAt: active.expiresAt, cooldownSec: 60, reused: true },
      };
    }
    const created = await insertCode(normalized);
    return { ok: true, delivery: created };
  }

  // 2) no active code — flood guard applies to genuinely new codes
  const freshCount = await db.verificationCode.count({
    where: { email: normalized, createdAt: { gte: freshCodeWindowStart() } },
  });
  if (freshCount >= FRESH_CODE_MAX) {
    return {
      ok: false,
      error: "Too many codes requested. Please try again in a few minutes.",
      cooldownSec: 120,
    };
  }
  const created = await insertCode(normalized);
  return { ok: true, delivery: created };
}

async function insertCode(email: string): Promise<PortalDelivery> {
  const code = String(Math.floor(100000 + Math.random() * 900000));
  const expiresAt = new Date(Date.now() + CODE_TTL_MIN * 60 * 1000);
  await db.verificationCode.create({ data: { email, code, expiresAt } });
  return { code, expiresAt, cooldownSec: RESEND_COOLDOWN_SEC, reused: false };
}

export type VerifyResult =
  | { ok: true }
  | { ok: false; error: string; kind: "no_code" | "expired" | "wrong" | "too_many" };

/** Check a 6-digit code; on success marks it consumed. */
export async function verifyCode(email: string, code: string): Promise<VerifyResult> {
  const normalized = normalizeEmail(email);
  const active = await db.verificationCode.findFirst({
    where: activeCodeFilter(normalized),
    orderBy: { createdAt: "desc" },
  });
  if (!active) return { ok: false, error: "No active code for this email. Send a new one.", kind: "no_code" };

  if (active.expiresAt.getTime() < Date.now()) {
    await db.verificationCode.update({ where: { id: active.id }, data: { consumed: true } }).catch(() => undefined);
    return { ok: false, error: "This code has expired. Send a new one.", kind: "expired" };
  }

  if (active.code !== code.trim()) {
    const attempts = active.attempts + 1;
    await db.verificationCode.update({
      where: { id: active.id },
      data: { attempts, consumed: attempts >= MAX_ATTEMPTS_PER_CODE },
    });
    if (attempts >= MAX_ATTEMPTS_PER_CODE) {
      return { ok: false, error: "Too many incorrect attempts. Send a new code.", kind: "too_many" };
    }
    return {
      ok: false,
      error: `That code is incorrect. ${MAX_ATTEMPTS_PER_CODE - attempts} ${MAX_ATTEMPTS_PER_CODE - attempts === 1 ? "try" : "tries"} left.`,
      kind: "wrong",
    };
  }

  await db.verificationCode.update({ where: { id: active.id }, data: { consumed: true } });
  return { ok: true };
}

/** Mark the candidate's email as verified (by normalized email). */
export async function markEmailVerified(email: string): Promise<void> {
  await db.candidate.update({
    where: { email: normalizeEmail(email) },
    data: { emailVerified: true },
  });
}
