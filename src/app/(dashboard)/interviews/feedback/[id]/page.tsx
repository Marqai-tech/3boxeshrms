'use client';

/* ═══════════════════════════════════════════════════════════════════════════
   HR Round Feedback — per hr-feedback.html (2026-12).

   HR's CONSOLIDATED candidate-facing message for one interview round —
   separate from the individual panel feedback and separate from the
   internal HR hiring decision:

     • Shows each panel member's private feedback summary (rating /
       recommendation / submitted date) so HR can review before writing.
     • GATE: sending is BLOCKED until every assigned panel member has
       submitted feedback (enforced server-side by PATCH action
       'final_feedback' — mirrored live in the UI).
     • Round outcome (Cleared / Cleared for Next Round / Rejected / On Hold)
       + the final feedback text go to the candidate (portal + email).

   Full-page route inside the existing shell. Endpoints (unchanged):
     GET   /api/interviews?limit=200                          find the round
     GET   /api/interviews/[id]/feedback                      panel feedback detail
     PATCH /api/interviews  { id, action: 'final_feedback', finalDecision, finalFeedback }
   ═══════════════════════════════════════════════════════════════════════════ */

import { useEffect, useState, useCallback } from 'react';
import { useParams, useRouter } from 'next/navigation';
import {
  FiChevronRight, FiLoader, FiAlertCircle, FiCheckCircle, FiSend, FiLock,
  FiMessageSquare, FiUsers, FiClipboard, FiArrowRight,
} from 'react-icons/fi';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/store/authStore';
import { BackButton } from '@/components/hrms/BackButton';

function getAuthHeaders() {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

interface PanelMember {
  id: string; userId: string; name: string; email: string; designation: string;
  confirmationStatus: string; hasFeedback?: boolean;
  feedbackRating?: number | null; feedbackRecommendation?: string | null;
}
interface InterviewRow {
  id: string; jobApplicationId: string; type: string; date: string; time: string | null;
  status: string; candidateName: string | null; candidateEmail?: string | null;
  jobTitle: string | null; round?: number | null; planTotal?: number | null;
  panelMembers?: PanelMember[];
  finalFeedback?: string | null; finalDecision?: string | null;
}

const HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin', 'recruiter', 'recruiter_admin'];
const CARD_CLS = 'rounded-xl border border-slate-200 bg-white shadow-sm';
const TEXTAREA = 'w-full rounded-[8px] border border-slate-300 bg-white px-2.5 py-2 text-[12px] text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-green-500 focus:ring-2 focus:ring-green-500/15';
const BTN_PRI = 'inline-flex items-center justify-center gap-1.5 h-[34px] px-4 rounded-[8px] bg-green-600 text-white text-[12px] font-bold hover:bg-green-700 transition disabled:opacity-50';
const BTN_GHOST = 'inline-flex items-center justify-center gap-1.5 h-[34px] px-3.5 rounded-[8px] border border-slate-300 bg-white text-slate-600 text-[12px] font-bold hover:bg-slate-50 transition disabled:opacity-50';

const OUTCOMES = [
  { key: 'cleared', label: 'Cleared' },
  { key: 'next_round', label: 'Cleared for Next Round' },
  { key: 'rejected', label: 'Rejected' },
  { key: 'on_hold', label: 'On Hold' },
];

const RECO_LABEL: Record<string, string> = {
  strong_hire: 'Strong Hire', hire: 'Hire', next_round: 'Next Round', hold: 'Hold', reject: 'Reject',
};

const fmtDate = (d?: string | null) => d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '—';

export default function HRRoundFeedbackPage() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const interviewId = params?.id || '';
  const { user } = useAuthStore();
  const isHr = HR_ROLES.includes(user?.role || '');

  const [iv, setIv] = useState<InterviewRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [outcome, setOutcome] = useState('');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/interviews?limit=200', { headers: getAuthHeaders() });
      if (res.ok) {
        const d = await res.json();
        const row = (d.data || []).find((x: InterviewRow) => x.id === interviewId) || null;
        setIv(row);
        if (row?.finalDecision) setOutcome(row.finalDecision);
        if (row?.finalFeedback) setMessage(row.finalFeedback);
      }
    } catch { toast.error('Failed to load the interview'); }
    finally { setLoading(false); }
  }, [interviewId]);

  useEffect(() => { queueMicrotask(() => load()); }, [load]);

  /* panel feedback state */
  const panel = iv?.panelMembers || [];
  const withFeedback = panel.filter(p => p.hasFeedback);
  const allIn = panel.length > 0 && withFeedback.length === panel.length;

  const send = async () => {
    if (!outcome) { toast.error('Choose the outcome for this round'); return; }
    if (!message.trim()) { toast.error('Write the final feedback for the candidate'); return; }
    if (!allIn) { toast.error(`Panel feedback still pending: ${withFeedback.length} of ${panel.length} received`); return; }
    setSending(true);
    try {
      const res = await fetch('/api/interviews', {
        method: 'PATCH', headers: getAuthHeaders(),
        body: JSON.stringify({ id: interviewId, action: 'final_feedback', finalDecision: outcome, finalFeedback: message.trim() }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Send failed');
      toast.success('Round feedback sent to the candidate — portal + email');
      router.push(`/interviews/candidate/${iv?.jobApplicationId}`);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Send failed'); }
    finally { setSending(false); }
  };

  if (loading) {
    return <div className="flex items-center gap-2 py-16 text-slate-400"><FiLoader className="h-4 w-4 animate-spin" /> <span className="text-[12px] font-semibold">Loading the round…</span></div>;
  }

  if (!iv || !isHr) {
    return (
      <div className="min-w-0 flex-1">
        <div className="mb-3 flex items-center gap-2 text-[11px] font-semibold text-slate-400"><BackButton fallback="/interviews" /> Recruitment <FiChevronRight className="h-3 w-3" /> Interview Management <FiChevronRight className="h-3 w-3" /> Round feedback</div>
        <div className={`${CARD_CLS} p-8 text-center`}>
          <FiAlertCircle className="mx-auto h-8 w-8 text-amber-400" />
          <p className="mt-2 text-[13px] font-bold text-amber-700">{!iv ? 'Round not found' : 'Only HR/Admin can send round feedback'}</p>
          <button className={`${BTN_GHOST} mt-4`} onClick={() => router.push('/interviews')}>Back to Interview Management</button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-w-0 flex-1">
      {/* header */}
      <div className="mb-4">
        <div className="mb-1 flex items-center gap-2 text-[11px] font-semibold text-slate-400">
          <BackButton fallback="/interviews" /> Recruitment <FiChevronRight className="h-3 w-3" /> Interview Management <FiChevronRight className="h-3 w-3" /> Round feedback
        </div>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-extrabold tracking-tight text-slate-900">Write round feedback for the candidate</h1>
            <p className="mt-1 text-[12px] text-slate-500">HR’s consolidated summary for one interview round. This is separate from individual panel feedback.</p>
          </div>
          <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[10.5px] font-extrabold ${allIn ? 'border-green-200 bg-green-50 text-green-700' : 'border-amber-200 bg-amber-50 text-amber-700'}`}>
            {allIn ? <><FiCheckCircle className="h-3 w-3" /> Panel feedback complete · {withFeedback.length} of {panel.length}</> : <><FiAlertCircle className="h-3 w-3" /> Panel feedback {withFeedback.length} of {panel.length}</>}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-5">
          {/* candidate summary */}
          <section className={CARD_CLS}>
            <div className="grid grid-cols-2 gap-2.5 p-4 sm:grid-cols-4">
              {[
                { l: 'Candidate', v: iv.candidateName || '—' },
                { l: 'Role', v: iv.jobTitle || '—' },
                { l: 'Round', v: `${iv.type} · Round ${iv.round}${iv.planTotal ? ` of ${iv.planTotal}` : ''}` },
                { l: 'Interview date', v: fmtDate(iv.date) },
              ].map(x => (
                <div key={x.l} className="rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-2">
                  <p className="text-[9px] font-extrabold uppercase tracking-wide text-slate-400">{x.l}</p>
                  <p className="text-[11.5px] font-bold text-slate-800">{x.v}</p>
                </div>
              ))}
            </div>
          </section>

          {/* panel feedback summary (private — review before writing) */}
          <section className={CARD_CLS}>
            <header className="border-b border-slate-100 px-4 py-3">
              <h2 className="text-[13px] font-extrabold text-slate-900">Panel feedback summary</h2>
              <p className="text-[10.5px] text-slate-500">Review interviewer submissions before writing the candidate-facing summary.</p>
            </header>
            <div className="divide-y divide-slate-50">
              {panel.length === 0 && <p className="px-4 py-4 text-center text-[11.5px] text-slate-400">No panel members were assigned to this round.</p>}
              {panel.map(p => (
                <div key={p.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-green-500 to-teal-600 text-[11px] font-extrabold text-white">
                    {p.name.split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[12px] font-bold text-slate-800">{p.name} <span className="font-medium text-slate-400">· {p.designation || 'Panel member'}</span></p>
                    {p.hasFeedback ? (
                      <p className="text-[10.5px] text-slate-500">{p.feedbackRating ? `${p.feedbackRating}/5 · ` : ''}{RECO_LABEL[p.feedbackRecommendation || ''] || 'Feedback'} · submitted</p>
                    ) : (
                      <p className="text-[10.5px] font-semibold text-amber-600">Feedback outstanding</p>
                    )}
                  </div>
                  <span className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[9.5px] font-bold ${p.hasFeedback ? 'border-green-200 bg-green-50 text-green-700' : 'border-amber-200 bg-amber-50 text-amber-700'}`}>
                    {p.hasFeedback ? 'Received' : 'Pending'}
                  </span>
                </div>
              ))}
            </div>
          </section>

          {/* round outcome + feedback message */}
          <section className={CARD_CLS}>
            <header className="border-b border-slate-100 px-4 py-3">
              <h2 className="text-[13px] font-extrabold text-slate-900">Round outcome</h2>
              <p className="text-[10.5px] text-slate-500">Choose the outcome that will be sent with this round’s feedback.</p>
            </header>
            <div className="space-y-4 p-4">
              <div>
                <p className="mb-1.5 text-[10px] font-extrabold uppercase tracking-wide text-slate-400">Decision for this round *</p>
                <div className="flex flex-wrap gap-2">
                  {OUTCOMES.map(o => (
                    <button key={o.key} onClick={() => setOutcome(o.key)}
                      className={`rounded-lg border px-3 py-1.5 text-[11.5px] font-bold transition ${outcome === o.key ? 'border-green-500 bg-green-600 text-white' : 'border-slate-300 bg-white text-slate-600 hover:border-green-300'}`}>
                      {o.label}
                    </button>
                  ))}
                </div>
              </div>
              <label className="block">
                <span className="mb-1 block text-[10px] font-extrabold uppercase tracking-wide text-slate-400">Feedback message *</span>
                <textarea rows={5} value={message} onChange={e => setMessage(e.target.value)} className={TEXTAREA}
                  placeholder="This summary is sent to the candidate for this round." />
              </label>
              {!allIn && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-700">
                  All panel members assigned to this round must submit feedback before HR can send the consolidated message — {panel.length - withFeedback.length} still outstanding.
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <button className={BTN_GHOST} onClick={() => router.push(`/interviews/candidate/${iv.jobApplicationId}`)}>Cancel</button>
                <button className={BTN_PRI} onClick={send} disabled={sending || !allIn || !outcome || !message.trim()}>
                  {sending ? <><FiLoader className="h-3.5 w-3.5 animate-spin" /> Sending…</> : <><FiSend className="h-3.5 w-3.5" /> Send to candidate</>}
                </button>
              </div>
              <p className="text-[10.5px] text-slate-400">The candidate will receive this text in the portal and by email.</p>
            </div>
          </section>
        </div>

        {/* rails */}
        <aside className="space-y-4 xl:sticky xl:top-4 xl:self-start">
          <div className={CARD_CLS}>
            <div className="border-b border-slate-100 px-4 py-3"><h3 className="text-[12.5px] font-extrabold text-slate-900">Keep the workflows distinct</h3></div>
            <div className="divide-y divide-slate-50">
              <div className="px-4 py-3">
                <p className="flex items-center gap-1.5 text-[11px] font-extrabold text-slate-800"><FiUsers className="h-3.5 w-3.5 text-green-600" /> Panel feedback</p>
                <p className="mt-0.5 text-[10.5px] leading-relaxed text-slate-500">Private individual assessments with rating, recommendation, evaluation areas, strengths, and concerns.</p>
              </div>
              <div className="px-4 py-3">
                <p className="flex items-center gap-1.5 text-[11px] font-extrabold text-slate-800"><FiMessageSquare className="h-3.5 w-3.5 text-green-600" /> HR round feedback</p>
                <p className="mt-0.5 text-[10.5px] leading-relaxed text-slate-500">A consolidated candidate-facing message for this round. Sending is blocked until every panel member has submitted.</p>
              </div>
              <div className="px-4 py-3">
                <p className="flex items-center gap-1.5 text-[11px] font-extrabold text-slate-800"><FiClipboard className="h-3.5 w-3.5 text-green-600" /> HR decision</p>
                <p className="mt-0.5 text-[10.5px] leading-relaxed text-slate-500">The internal hiring decision stays a separate action.</p>
                <button className="mt-1.5 flex items-center gap-1 text-[10.5px] font-bold text-green-700 hover:underline" onClick={() => router.push(`/interviews/decision/${iv.jobApplicationId}`)}>
                  Open internal HR decision form <FiArrowRight className="h-3 w-3" />
                </button>
              </div>
            </div>
          </div>
          <div className={CARD_CLS}>
            <div className="border-b border-slate-100 px-4 py-3"><h3 className="text-[12.5px] font-extrabold text-slate-900">Delivery</h3></div>
            <div className="px-4 py-3 text-[10.5px] leading-relaxed text-slate-500">Candidate portal + email. The panel never sees HR’s summary text, and the candidate never sees the panel’s individual notes.</div>
          </div>
        </aside>
      </div>
    </div>
  );
}
