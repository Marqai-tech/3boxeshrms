import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  SESSION_COOKIE,
  SESSION_TTL_DAYS,
  createSession,
  deliverVerificationCode,
  hashPassword,
  normalizeEmail,
} from "@/lib/hrms/portal";
import type { PortalSession } from "@/lib/hrms/types";

export const dynamic = "force-dynamic";

type Body = {
  name?: string;
  email?: string;
  phone?: string;
  password?: string;
  title?: string;
  experience?: string;
  skills?: string[];
};

type FieldErrors = Partial<Record<"name" | "email" | "phone" | "password", string>>;

function validateRegistration(body: Body): FieldErrors {
  const errors: FieldErrors = {};
  const name = (body.name ?? "").trim();
  const email = normalizeEmail(body.email ?? "");
  const phone = (body.phone ?? "").trim();
  const password = body.password ?? "";

  if (name.length < 2) errors.name = "Enter your full name (at least 2 characters).";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) errors.email = "Enter a valid email address.";
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) errors.phone = "Enter a valid phone number (7-15 digits).";
  if (password.length < 6) errors.password = "Password must be at least 6 characters.";
  return errors;
}

function toSession(c: {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  title: string | null;
  emailVerified: boolean;
}): PortalSession {
  return {
    id: c.id,
    name: c.name,
    email: c.email,
    phone: c.phone,
    title: c.title,
    emailVerified: c.emailVerified,
  };
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as Body;

    const fieldErrors = validateRegistration(body);
    if (Object.keys(fieldErrors).length > 0) {
      return NextResponse.json(
        { error: "Please fix the highlighted fields.", fields: fieldErrors },
        { status: 400 },
      );
    }

    const email = normalizeEmail(body.email!);
    const name = (body.name ?? "").trim();
    const phone = (body.phone ?? "").trim();
    const password = body.password!;
    const title = (body.title ?? "").trim() || null;
    const experience = (body.experience ?? "").trim() || null;
    const skills = Array.isArray(body.skills) ? body.skills.filter((s) => s.trim()) : [];

    const existing = await db.candidate.findUnique({ where: { email } });
    if (existing?.passwordHash) {
      return NextResponse.json(
        {
          error: "An account with this email already exists. Please sign in instead.",
          fields: { email: "This email already has an account — sign in instead." },
          code: "EMAIL_TAKEN",
        },
        { status: 409 },
      );
    }

    // Claim an HR-sourced profile (no password yet) or create a fresh candidate.
    const candidate = existing
      ? await db.candidate.update({
          where: { id: existing.id },
          data: {
            name,
            phone,
            title: title ?? existing.title,
            experience: experience ?? existing.experience,
            skills: skills.length ? JSON.stringify(skills) : existing.skills,
            passwordHash: hashPassword(password),
          },
        })
      : await db.candidate.create({
          data: {
            name,
            email,
            phone,
            title,
            experience,
            skills: JSON.stringify(skills),
            source: "applied",
            status: "applied",
            passwordHash: hashPassword(password),
          },
        });

    // Deliver the verification email — always succeeds (sandbox mailbox, reuse within cooldown).
    const delivery = await deliverVerificationCode(email);
    if (!delivery.ok) {
      // Account exists; the candidate can request a fresh code from the verify screen.
      return NextResponse.json({
        candidate: toSession(candidate),
        verification: null,
        warning: delivery.error,
      });
    }

    // Sign the candidate in right away (emailVerified flips true only after the OTP check).
    const { token } = await createSession(candidate.id);
    const res = NextResponse.json({
      candidate: toSession(candidate),
      verification: {
        devCode: delivery.delivery.code,
        expiresAt: delivery.delivery.expiresAt.toISOString(),
        cooldownSec: delivery.delivery.cooldownSec,
        reused: delivery.delivery.reused,
      },
    });
    res.cookies.set(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      expires: new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000),
    });
    return res;
  } catch (err) {
    console.error("candidate register failed:", err);
    return NextResponse.json({ error: "Could not create the account. Please try again." }, { status: 500 });
  }
}
