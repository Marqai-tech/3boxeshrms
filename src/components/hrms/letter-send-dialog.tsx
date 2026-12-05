'use client';

/**
 * R82 — Send dialog for generated HR letters.
 *
 * Opens from the letters table "Send" action (and the preview modal). Lets HR
 * enter/edit the recipient Email ID (the field the generate form now carries),
 * add a personal note, then:
 *   - sends the letter by email (tenant SMTP → global fallback), and
 *   - for offer letters, provisions the Direct Offline Hire flow — the
 *     candidate gets portal login credentials + the view/accept link in the
 *     same email; on acceptance the Employee record + ESS wizard unlock.
 * "Mark sent only" keeps the old status-only behaviour (no email).
 */
import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { FiCopy, FiSend, FiX } from 'react-icons/fi';
import { getAuthHeaders } from '@/lib/token-storage';

export interface SendDialogLetter {
  id: string;
  title: string;
  recipientName?: string | null;
  recipientEmail?: string | null;
  type?: string;
}

interface SendResult {
  success: boolean;
  emailSent: boolean;
  emailError?: string | null;
  emailUsedFallback?: boolean;
  recipient?: string;
  offerToken?: string | null;
  acceptUrl?: string | null;
  portalCredentials?: { email: string; password: string; loginUrl: string } | null;
  warnings?: string[];
  markedSentOnly?: boolean;
}

export function LetterSendDialog({ letter, onClose, onSent }: { letter: SendDialogLetter; onClose: () => void; onSent?: () => void }) {
  const [email, setEmail] = useState(letter.recipientEmail || '');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SendResult | null>(null);

  const call = async (payload: Record<string, unknown>) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/hr-letters/letters/${letter.id}/send`, {
        method: 'POST', headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(d?.error || `HTTP ${res.status}`);
      return d as SendResult;
    } finally {
      setBusy(false);
    }
  };

  const sendEmail = async () => {
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      toast.error('Enter a valid recipient Email ID');
      return;
    }
    try {
      const r = await call({ email: email.trim(), note: note.trim() || undefined });
      setResult(r);
      if (r.emailSent) {
        toast.success(`Letter emailed to ${r.recipient}`);
        onSent?.();
      } else {
        toast.error(r.emailError || 'Email delivery failed — check Settings → SMTP Email');
        onSent?.();
      }
    } catch (e) {
      toast.error((e as Error).message || 'Send failed');
    }
  };

  const markOnly = async () => {
    try {
      await call({ markSentOnly: true });
      toast.success('Marked as sent (no email sent)');
      onSent?.();
      onClose();
    } catch (e) {
      toast.error((e as Error).message || 'Failed');
    }
  };

  const copy = (text: string) => {
    navigator.clipboard?.writeText(text).then(() => toast.success('Copied')).catch(() => toast.error('Copy failed'));
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4" onClick={onClose}>
      <div className="absolute inset-0 bg-black/40" />
      <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[92vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3 border-b border-slate-200 sticky top-0 bg-white z-10">
          <div>
            <h3 className="font-semibold text-slate-800 text-sm">Send letter</h3>
            <p className="text-[11px] text-slate-400 truncate max-w-[360px]">{letter.title}</p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100" title="Close"><FiX className="w-4 h-4 text-slate-500" /></button>
        </div>

        {!result ? (
          <div className="px-5 py-4 space-y-3">
            <label className="block text-xs font-semibold text-slate-500">
              Recipient Email ID <span className="text-red-500">*</span>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="candidate@company.com"
                className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-200 text-sm"
                autoFocus
              />
              <span className="mt-1 block text-[11px] font-normal text-slate-400">The letter is emailed to this address{letter.type === 'offer_letter' ? ' — offer letters also carry the candidate portal login and the view & accept link' : ''}.</span>
            </label>
            <label className="block text-xs font-semibold text-slate-500">
              Personal note (optional)
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={3}
                placeholder="Congratulations! We look forward to you joining us…"
                className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-200 text-sm resize-none"
              />
            </label>
            {letter.type === 'offer_letter' && (
              <div className="rounded-xl bg-violet-50 border border-violet-100 p-3 text-[11px] text-violet-800 leading-relaxed">
                <strong>Direct Offline Hire:</strong> sending an offer letter also provisions the candidate&apos;s portal login (emailed here) and the offer-accept link. Once the candidate accepts, the system emails the next-steps mail with the Employee-module onboarding wizard so they can complete their remaining details.
              </div>
            )}
            <div className="flex items-center justify-between pt-1">
              <button onClick={markOnly} disabled={busy} className="px-3 py-2 rounded-lg border border-slate-200 text-slate-600 text-xs font-semibold hover:bg-slate-50 disabled:opacity-50">Mark sent only</button>
              <button onClick={sendEmail} disabled={busy} className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 disabled:opacity-50">
                <FiSend className="w-4 h-4" />{busy ? 'Sending…' : 'Send via email'}
              </button>
            </div>
          </div>
        ) : (
          <div className="px-5 py-4 space-y-3">
            {result.emailSent ? (
              <div className="rounded-xl bg-emerald-50 border border-emerald-100 p-3 text-sm text-emerald-800">
                Letter emailed to <strong>{result.recipient}</strong>. The letter is now marked <strong>sent</strong>.
              </div>
            ) : (
              <div className="rounded-xl bg-amber-50 border border-amber-100 p-3 text-sm text-amber-800">
                Email delivery failed: {result.emailError || 'unknown error'}{result.emailUsedFallback ? ' (tenant SMTP failed — global sender also failed)' : ''}. Configure the outgoing mail server under <strong>Settings → SMTP Email</strong>, then send again. The letter has NOT been marked sent.
              </div>
            )}
            {result.acceptUrl && (
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs text-slate-600 space-y-1">
                <div className="font-semibold text-slate-700">Offer accept link (included in the email)</div>
                <div className="break-all text-[11px] text-blue-700">{result.acceptUrl}</div>
                <button onClick={() => copy(result.acceptUrl || '')} className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50"><FiCopy className="w-3 h-3" /> Copy link</button>
              </div>
            )}
            {result.portalCredentials && (
              <div className="rounded-xl bg-violet-50 border border-violet-100 p-3 text-xs text-violet-900 space-y-1.5">
                <div className="font-semibold">Candidate portal credentials issued</div>
                <div>Login: <a className="text-blue-700 underline" href={result.portalCredentials.loginUrl} target="_blank" rel="noreferrer">{result.portalCredentials.loginUrl}</a></div>
                <div>Email: {result.portalCredentials.email}</div>
                <div className="flex items-center gap-2">Password: <code className="bg-white border border-violet-200 rounded px-1.5 py-0.5">{result.portalCredentials.password}</code>
                  <button onClick={() => copy(result.portalCredentials?.password || '')} className="p-1 rounded-lg border border-violet-200 bg-white hover:bg-violet-50" title="Copy password"><FiCopy className="w-3 h-3" /></button>
                </div>
                <div className="text-[10px] text-violet-500">Also included in the email. On offer acceptance the candidate is converted and receives the onboarding (ESS) wizard link.</div>
              </div>
            )}
            {result.warnings && result.warnings.length > 0 && (
              <div className="rounded-xl bg-rose-50 border border-rose-100 p-3 text-[11px] text-rose-700">
                {result.warnings.map((w, i) => <div key={i}>• {w}</div>)}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-1">
              {!result.emailSent && (
                <button onClick={sendEmail} disabled={busy} className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 disabled:opacity-50"><FiSend className="w-4 h-4" />{busy ? 'Sending…' : 'Retry send'}</button>
              )}
              <button onClick={onClose} className="px-4 py-2 rounded-lg border border-slate-200 text-slate-600 text-sm font-semibold hover:bg-slate-50">Close</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
