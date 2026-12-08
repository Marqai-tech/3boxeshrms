/**
 * Email service using Resend (https://resend.com)
 *
 * ╔══════════════════════════════════════════════════════════════════════╗
 * ║  RESEND DOMAIN VERIFICATION — READ THIS BEFORE CONFIGURING EMAILS  ║
 * ╠══════════════════════════════════════════════════════════════════════╣
 * ║                                                                    ║
 * ║  Resend requires you to VERIFY the domain you send emails from.    ║
 * ║  If you use an unverified domain as the FROM address, the send     ║
 * ║  will fail with a domain verification error.                       ║
 * ║                                                                    ║
 * ║  The sandbox sender (onboarding@resend.dev) works WITHOUT domain   ║
 * ║  verification, but it has a critical limitation: it can ONLY send  ║
 * ║  emails to the email address registered with your Resend account.  ║
 * ║  This means real employees will NOT receive emails sent via the    ║
 * ║  sandbox — only you (the Resend account holder) will.              ║
 * ║                                                                    ║
 * ║  TO FIX EMAIL DELIVERY:                                            ║
 * ║  1. Go to https://resend.com/domains                               ║
 * ║  2. Add and verify your sending domain (e.g. yourcompany.com)      ║
 * ║  3. Set RESEND_FROM_EMAIL=noreply@yourcompany.com in env vars      ║
 * ║  4. Redeploy — emails will now be delivered to any recipient       ║
 * ║                                                                    ║
 * ╚══════════════════════════════════════════════════════════════════════╝
 *
 * Environment variables:
 *  - RESEND_API_KEY        (required) Your Resend API key
 *  - RESEND_FROM_EMAIL     (optional) Verified sending address, e.g. noreply@yourcompany.com
 *  - RESEND_CC_EMAIL       (optional) Additional recipient for HRMS notifications
 *                          If set AND the domain is verified in Resend, this takes precedence.
 *                          If not set, defaults to the Resend sandbox sender.
 *  - EMAIL_FROM            (deprecated) Legacy env var — still supported but RESEND_FROM_EMAIL
 *                          takes precedence. Avoid using this for new deployments.
 *
 * FROM address resolution order:
 *  1. Explicit `from` parameter passed to sendEmail()
 *  2. RESEND_FROM_EMAIL env var (if set — admin is responsible for verifying the domain)
 *  3. EMAIL_FROM env var (legacy — same caveat about domain verification)
 *  4. onboarding@resend.dev (Resend sandbox — only sends to the account holder's email)
 */

import { Resend } from 'resend';
import nodemailer from 'nodemailer';

/** Resend's default sandbox domain — works without domain verification, but ONLY sends to the account holder's email */
const RESEND_SANDBOX_FROM = 'onboarding@resend.dev';

let resend: Resend | null = null;

function getResendClient(): Resend | null {
  if (resend) return resend;
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.warn('[EmailService] RESEND_API_KEY not set — emails will be logged only.');
    return null;
  }
  resend = new Resend(apiKey);
  return resend;
}

/**
 * Task 142 — SMTP transport (PRIMARY provider when configured).
 *
 * Production runs on an SMTP account (SMTP_HOST / SMTP_USERNAME / SMTP_PASSWORD,
 * e.g. webhostbox). The Resend key historically held only a placeholder, so
 * OTP + notification emails silently never reached real employees. Resolution
 * order in sendEmail():
 *   1. SMTP (when SMTP_HOST + SMTP_USERNAME + SMTP_PASSWORD are set) — real
 *      credentials, verified sending domain, delivers to ANY recipient.
 *   2. Resend (when a real API key exists) — kept as fallback.
 *   3. Dev log (no provider) — flow keeps working locally.
 */
let smtpTransport: ReturnType<typeof nodemailer.createTransport> | null = null;

function getSmtpTransport(): ReturnType<typeof nodemailer.createTransport> | null {
  if (smtpTransport) return smtpTransport;
  const host = process.env.SMTP_HOST;
  const user = process.env.SMTP_USERNAME;
  const pass = process.env.SMTP_PASSWORD;
  if (!host || !user || !pass) return null;
  const port = Number(process.env.SMTP_PORT || 465);
  const encryption = String(process.env.SMTP_ENCRYPTION || '').toLowerCase();
  smtpTransport = nodemailer.createTransport({
    host,
    port,
    secure: port === 465 || encryption === 'ssl',
    auth: { user, pass },
    connectionTimeout: 15000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
  });
  return smtpTransport;
}

/** Resend keys that are obviously placeholders (e.g. "[SET_YOUR_KEY]") must not be used. */
function isPlaceholderResendKey(key: string | undefined): boolean {
  if (!key) return true;
  const k = key.trim();
  if (k.startsWith('[') || k.endsWith(']')) return true;
  if (/^(set|your|placeholder|xxx|changeme|test)_/i.test(k)) return true;
  return false;
}

/**
 * Determine the best FROM address for outgoing emails.
 *
 * Resolution order:
 *  1. RESEND_FROM_EMAIL env var (preferred — admin should set this to a verified domain address)
 *  2. EMAIL_FROM env var (legacy fallback)
 *  3. onboarding@resend.dev (Resend sandbox — CAN ONLY deliver to the Resend account holder's email)
 *
 * IMPORTANT: Using the sandbox sender means real recipients will NOT receive emails.
 * The admin MUST verify a domain in Resend and set RESEND_FROM_EMAIL for production use.
 */
export function getEmailFromAddress(): string {
  // Preferred: admin has explicitly configured a verified sending address
  if (process.env.RESEND_FROM_EMAIL) {
    return process.env.RESEND_FROM_EMAIL;
  }

  // Legacy: EMAIL_FROM was the old env var name — still supported
  if (process.env.EMAIL_FROM) {
    return process.env.EMAIL_FROM;
  }

  // Default: Resend sandbox sender.
  // WARNING: This can ONLY send to the email address registered with the Resend account.
  // Real employees will NOT receive emails from this address.
  return RESEND_SANDBOX_FROM;
}

/**
 * Check if an error is a domain / sender verification error from Resend.
 * These errors occur when the FROM address domain has not been verified in Resend.
 */
function isDomainVerificationError(error: unknown): boolean {
  if (!error) return false;

  // Resend returns errors as objects with a `message` and sometimes `name`
  const err = error as Record<string, unknown> | null;

  if (err?.message && typeof err.message === 'string') {
    const msg = err.message.toLowerCase();
    if (
      msg.includes('domain') ||
      msg.includes('verified') ||
      msg.includes('sender') ||
      msg.includes('not found') ||
      msg.includes('from address') ||
      msg.includes('validation_error')
    ) {
      return true;
    }
  }

  // Some Resend SDK errors expose a `name` field
  if (err?.name && typeof err.name === 'string') {
    const name = err.name.toLowerCase();
    if (name.includes('validation') || name.includes('forbidden')) {
      return true;
    }
  }

  return false;
}

/**
 * Log the full Resend error response for debugging.
 * This helps admins understand exactly why an email failed — e.g. which
 * domain is unverified, what the API responded with, etc.
 */
function logResendError(context: string, error: unknown): void {
  console.error(`[EmailService] ${context}`);
  console.error('[EmailService] Full Resend error response:', JSON.stringify(error, null, 2));

  // Also try to extract the most useful fields for quick scanning
  const err = error as Record<string, unknown> | null;
  if (err?.message) {
    console.error(`[EmailService] Error message: ${err.message}`);
  }
  if (err?.name) {
    console.error(`[EmailService] Error name: ${err.name}`);
  }
  if (err?.statusCode) {
    console.error(`[EmailService] HTTP status: ${err.statusCode}`);
  }
}

export interface SendEmailParams {
  to: string | string[];
  subject: string;
  html: string;
  from?: string;
}

export interface SendEmailResult {
  success: boolean;
  error?: string;
  /** Task 142 — which provider actually delivered ('smtp' | 'resend'). */
  via?: 'smtp' | 'resend';
  /** true if the email was sent using the Resend sandbox (onboarding@resend.dev)
   *  instead of the admin's configured FROM address. This usually means the
   *  admin's domain is not verified in Resend, and the email was ONLY delivered
   *  to the Resend account holder's email — NOT to the intended recipient. */
  usedFallbackFrom: boolean;
  /** If the sandbox sender was used, this is set to warn that the email
   *  was only delivered to the Resend account holder, not the actual recipient. */
  sandboxWarning?: string;
}

/**
 * Task 142 — Send an email. SMTP first (real credentials in production),
 * then Resend, then dev-log. See the provider notes above getSmtpTransport().
 */
// Task 167: internal email domains — use SMTP for these, Resend for everything else
const INTERNAL_DOMAINS = [
  'marqaitech.com', '3boxeshrms.com', '3boxesluxury.com',
  '3boxesconsulting.com', '3boxestechnologies.com',
];

export function isInternalEmail(email: string): boolean {
  const domain = email.split('@')[1]?.toLowerCase().trim() || '';
  return INTERNAL_DOMAINS.some(d => domain === d || domain.endsWith('.' + d));
}

export async function sendEmail(
  params: SendEmailParams,
): Promise<SendEmailResult> {
  const { to: primaryTo, subject, html, from } = params;
  const configuredCc = process.env.RESEND_CC_EMAIL?.trim();
  const to = configuredCc
    ? Array.from(new Set([...(Array.isArray(primaryTo) ? primaryTo : [primaryTo]), configuredCc]))
    : primaryTo;

  // Resolve the FROM address: explicit param > RESEND_FROM_EMAIL > EMAIL_FROM > sandbox
  const sender = from || getEmailFromAddress();
  const recipients = Array.isArray(to) ? to.join(', ') : to;

  // Provider order (candidate OTP incident 2026-11-25):
  //   1) Resend — the only provider PROVEN to deliver to real external
  //      mailboxes (BGV / welcome emails arrive via Resend; the env SMTP relay
  //      accepts messages but does NOT deliver them to external recipients).
  //   2) env SMTP — last resort (mainly for internal same-server delivery).
  // Callers get an honest failure when both real providers fail, so the UI can
  // surface a real error instead of "code sent" for an email that never left.
  let resendError: string | undefined;
  let smtpFailed = false;

  const resendKey = process.env.RESEND_API_KEY;
  if (!isPlaceholderResendKey(resendKey)) {
    const client = getResendClient();
    if (client) {
      // If the resolved sender is already the sandbox, skip the primary attempt
      // and go straight to sandbox send (no point trying and failing first).
      // NOTE: primaryTo (without RESEND_CC_EMAIL) — the sandbox can only deliver
      // to the Resend account owner, and one non-owner CC recipient makes Resend
      // reject the ENTIRE send.
      if (sender === RESEND_SANDBOX_FROM) {
        // PB-FIX (2026-12): fall through on sandbox failure instead of returning
        // early — the env-SMTP last resort (and the QA SMTP_DEV_SINK capture)
        // sat below this return and was unreachable whenever Resend failed.
        const sb = await sendWithSandbox(client, { to: primaryTo, subject, html }, true);
        if (sb.success) return sb;
        resendError = sb.error || 'Resend sandbox send failed';
      }

      try {
        const result = await client.emails.send({
          from: sender,
          to,
          subject,
          html,
        });

        // Resend SDK v2+ returns { data, error } — check for API-level errors
        if (result.error) {
          logResendError(`Primary send failed from "${sender}"`, result.error);

          // If this is a domain/sender verification error, retry with sandbox.
          // PB-FIX (2026-12): do NOT return early — a failed sandbox retry used to
          // short-circuit past the env-SMTP last resort below, so internal
          // recipients (and the QA SMTP_DEV_SINK) never got a fallback attempt.
          if (isDomainVerificationError(result.error)) {
            console.warn(`[EmailService] ⚠️  Domain verification failed for "${sender}".`);
            console.warn(`[EmailService] ⚠️  ADMIN ACTION REQUIRED: Verify your domain at https://resend.com/domains`);
            console.warn(`[EmailService] ⚠️  Then set RESEND_FROM_EMAIL=noreply@your-verified-domain.com`);
            console.warn(`[EmailService] Retrying with sandbox sender ${RESEND_SANDBOX_FROM}...`);
            const sb = await sendWithSandbox(client, { to: primaryTo, subject, html }, false);
            if (sb.success) return sb;
            resendError = sb.error || 'Resend sandbox send failed';
          } else {
            resendError = (result.error as Record<string, unknown>)?.message?.toString() || 'Resend send failed';
          }
        } else {
          console.log(`[EmailService] ✉️  Email sent to ${recipients} — Subject: "${subject}" — From: "${sender}"`);
          return { success: true, usedFallbackFrom: false };
        }
      } catch (err) {
        logResendError(`Exception during primary send from "${sender}"`, err);

        // If this looks like a domain verification error, retry with sandbox
        // (PB-FIX 2026-12: fall through to SMTP on sandbox failure — see above).
        if (isDomainVerificationError(err)) {
          console.warn(`[EmailService] ⚠️  Domain verification exception for "${sender}".`);
          console.warn(`[EmailService] ⚠️  ADMIN ACTION REQUIRED: Verify your domain at https://resend.com/domains`);
          console.warn(`[EmailService] ⚠️  Then set RESEND_FROM_EMAIL=noreply@your-verified-domain.com`);
          console.warn(`[EmailService] Retrying with sandbox sender ${RESEND_SANDBOX_FROM}...`);
          const sb = await sendWithSandbox(client, { to: primaryTo, subject, html }, false);
          if (sb.success) return sb;
          resendError = sb.error || 'Resend sandbox send failed';
        } else {
          resendError = err instanceof Error ? err.message : String(err);
        }
      }
    }
  }

  // ─── 2) env SMTP — last resort, INTERNAL recipients only ───
  // Deliverability proof (2026-11-25): this relay (webhostbox) accepts every
  // message with 250 OK but never delivers to external mailboxes — a polled
  // external test mailbox stayed empty while Gmail OTP mails never arrived.
  // Same-server internal delivery (e.g. @3boxeshrms.com) is its one working
  // mode, so external recipients must NOT trust its "success" — they would
  // get a fake "sent" while the mail vanishes. External sends fail honestly
  // here so callers surface a real error instead of lying.
  const toArr = Array.isArray(to) ? to : [to];
  const allInternal = toArr.length > 0 && toArr.every((addr) => isInternalEmail(String(addr)));
  // QA-SINK (2026-12): SMTP_DEV_SINK=1 — local QA stack only. The sandbox SMTP
  // endpoint is a capture sink, so external-looking recipients are deliverable
  // there; without this, candidate OTP/ack emails hit the no-provider dev path
  // and returned fake success:true while nothing was sent. Production never
  // sets the flag, keeping the webhostbox external black-hole protection.
  const devSink = process.env.SMTP_DEV_SINK === '1';
  const smtp = (allInternal || devSink) ? getSmtpTransport() : null;
  if (smtp) {
    const smtpFrom = process.env.SMTP_FROM_EMAIL || process.env.SMTP_USERNAME || sender;
    try {
      const info = await smtp.sendMail({
        from: `${process.env.SMTP_FROM_NAME || '3Boxes HRMS'} <${smtpFrom}>`,
        to,
        subject,
        html,
      });
      console.log(`[EmailService] ✉️  SMTP email sent to ${recipients} — Subject: "${subject}" — messageId: ${info?.messageId || 'n/a'}`);
      return { success: true, usedFallbackFrom: false, via: 'smtp' };
    } catch (smtpErr) {
      const msg = smtpErr instanceof Error ? smtpErr.message : String(smtpErr);
      console.error(`[EmailService] SMTP send failed (host: ${process.env.SMTP_HOST}): ${msg}`);
      smtpFailed = true;
    }
  }

  if (resendError || smtpFailed) {
    // Both real providers failed — report honestly so callers surface the error
    // instead of pretending the email was sent.
    const parts: string[] = [];
    if (resendError) parts.push(`Resend: ${resendError}`);
    if (smtpFailed) parts.push('SMTP: send failed');
    return { success: false, error: parts.join('; '), usedFallbackFrom: false };
  }

  // Dev mode: no provider configured at all — log the email so local flows don't break.
  console.log(`[EmailService DEV] To: ${recipients} | Subject: ${subject}`);
  console.log(`[EmailService DEV] From: ${sender}`);
  return { success: true, usedFallbackFrom: false };
}

/**
 * Internal: attempt to send using the Resend sandbox FROM address.
 *
 * @param isPrimarySandbox - true if the sandbox was the resolved FROM address
 *   from the start (i.e. no RESEND_FROM_EMAIL/EMAIL_FROM was configured),
 *   false if we fell back to sandbox after a domain verification failure.
 */
async function sendWithSandbox(
  client: Resend,
  params: { to: string | string[]; subject: string; html: string },
  isPrimarySandbox: boolean,
): Promise<SendEmailResult> {
  const { to, subject, html } = params;

  const sandboxWarning =
    'Email was sent via Resend sandbox (onboarding@resend.dev). ' +
    'Sandbox emails can ONLY be delivered to the email address registered with your Resend account. ' +
    'The intended recipient likely did NOT receive this email. ' +
    'To fix: verify your domain at https://resend.com/domains and set RESEND_FROM_EMAIL.';

  try {
    const result = await client.emails.send({
      from: RESEND_SANDBOX_FROM,
      to,
      subject,
      html,
    });

    if (result.error) {
      logResendError(`Sandbox send also failed`, result.error);
      const errorMsg =
        (result.error as Record<string, unknown>)?.message?.toString() ||
        'Resend send failed (sandbox retry)';
      return { success: false, error: errorMsg, usedFallbackFrom: true, sandboxWarning };
    }

    const recipients = Array.isArray(to) ? to.join(', ') : to;
    if (isPrimarySandbox) {
      console.warn(
        `[EmailService] ⚠️  Email sent via sandbox (no verified FROM configured) to ${recipients} — Subject: "${subject}"`,
      );
      console.warn(
        `[EmailService] ⚠️  ${sandboxWarning}`,
      );
    } else {
      console.warn(
        `[EmailService] ⚠️  Fallback to sandbox successful — email sent to ${recipients} — Subject: "${subject}"`,
      );
      console.warn(
        `[EmailService] ⚠️  ${sandboxWarning}`,
      );
    }

    return { success: true, usedFallbackFrom: true, sandboxWarning };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logResendError('Exception during sandbox send', err);
    return { success: false, error: message, usedFallbackFrom: true, sandboxWarning };
  }
}
