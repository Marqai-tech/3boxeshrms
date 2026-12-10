'use client';

/* ═══════════════════════════════════════════════════════════════════════════
   Request a New Time — interviewer flow per request-new-time.html (2026-12).

   The interviewer sends HR a REQUEST with a required reason — they do NOT
   change the appointment directly. HR coordinates the new slot afterwards
   (via the HR reschedule flow). Endpoint (unchanged):
     POST /api/interviews/[id]/accept-decline { action: 'request_reschedule', reason }
   which records status 'requested_reschedule' + the reason and notifies HR.
   ═══════════════════════════════════════════════════════════════════════════ */

import { useEffect, useState, useCallback } from 'react';
import { useParams, useRouter } from 'next/navigation';
import {
  FiChevronRight, FiAlertCircle, FiLoader, FiCheckCircle, FiSend,
  FiCalendar, FiClock, FiUser,
} from 'react-icons/fi';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/store/authStore';
import { BackButton } from '@/components/hrms/BackButton';

function getAuthHeaders() {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

interface PanelMember { id: string; userId: string; name: string; email: string; confirmationStatus: string; reason?: string | null; }
interface InterviewRow {
  id: string; jobApplicationId: string; type: string; date: string; time: string | null;
  duration: number | null; status: string; candidateName: string | null; jobTitle: string | null;
  round?: number | null; planTotal?: number | null; panelMembers?: PanelMember[];
}

const CARD_CLS = 'rounded-xl border border-slate-200 bg-white shadow-sm';
const INPUT = 'h-[34px] w-full rounded-[8px] border border-slate-300 bg-white px-2.5 text-[12px] text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-green-500 focus:ring-2 focus:ring-green-500/15';
const TEXTAREA = 'w-full rounded-[8px] border border-slate-300 bg-white px-2.5 py-2 text-[12px] text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-green-500 focus:ring-2 focus:ring-green-500/15';
const BTN_PRI = 'inline-flex items-center justify-center gap-1.5 h-[34px] px-4 rounded-[8px] bg-green-600 text-white text-[12px] font-bold hover:bg-green-700 transition disabled:opacity-50';
const BTN_GHOST = 'inline-flex items-center justify-center gap-1.5 h-[34px] px-3.5 rounded-[8px] border border-slate-300 bg-white text-slate-600 text-[12px] font-bold hover:bg-slate-50 transition disabled:opacity-50';

const REASONS = [
  { key: 'different_date', label: 'Need different date', desc: 'I am available on another day.' },
  { key: 'different_time', label: 'Need different time', desc: 'The date works, but I need another time.' },
  { key: 'conflict', label: 'Conflict with another meeting', desc: 'I have a calendar conflict at this slot.' },
  { key: 'other', label: 'Other', desc: 'Add a short explanation for HR.' },
];

const fmtDate = (d?: string | null) => d ? new Date(d).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }) : '—';
const fmtTime = (t?: string | null) => {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m || 0).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};

export default function RequestNewTimePage() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const interviewId = params?.id || '';
  const { user } = useAuthStore();

  const [iv, setIv] = useState<InterviewRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [reasonKey, setReasonKey] = useState('');
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/interviews?scope=mine&limit=200', { headers: getAuthHeaders() });
      if (res.ok) {
        const d = await res.json();
        const row = (d.data || []).find((x: InterviewRow) => x.id === interviewId) || null;
        setIv(row);
        if (!row) toast.error('Interview not found in your assignments');
      }
    } catch { toast.error('Failed to load the interview'); }
    finally { setLoading(false); }
  }, [interviewId]);

  useEffect(() => { queueMicrotask(() => load()); }, [load]);

  const send = async () => {
    if (!reasonKey) { toast.error('Choose the reason that best fits'); return; }
    if (!note.trim()) { toast.error('A short explanation for HR is required'); return; }
    setSending(true);
    try {
      const res = await fetch(`/api/interviews/${interviewId}/accept-decline`, {
        method: 'POST', headers: getAuthHeaders(),
        body: JSON.stringify({ action: 'request_reschedule', reason: `${REASONS.find(r => r.key === reasonKey)?.label}: ${note.trim()}`, userId: user?.id }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Request failed');
      toast.success('Request sent to HR — they will arrange a new slot');
      setSent(true);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Request failed'); }
    finally { setSending(false); }
  };

  const myRow = (iv?.panelMembers || []).find(p => p.email === user?.email || p.userId === user?.id);

  return (
    <div className="min-w-0 flex-1">
      {/* header */}
      <div className="mb-4">
        <div className="mb-1 flex items-center gap-2 text-[11px] font-semibold text-slate-400">
          <BackButton fallback="/my-interviews" /> Recruitment <FiChevronRight className="h-3 w-3" /> My Interviews <FiChevronRight className="h-3 w-3" /> Request a different time
        </div>
        <h1 className="text-xl font-extrabold tracking-tight text-slate-900">Request a different time</h1>
        <p className="mt-1 text-[12px] text-slate-500">Send HR a reason so they can arrange a new slot for this panel interview.</p>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 py-16 text-slate-400"><FiLoader className="h-4 w-4 animate-spin" /> <span className="text-[12px] font-semibold">Loading the interview…</span></div>
      ) : !iv ? (
        <div className={`${CARD_CLS} p-8 text-center`}>
          <FiAlertCircle className="mx-auto h-8 w-8 text-amber-400" />
          <p className="mt-2 text-[13px] font-bold text-amber-700">This interview is not in your assignments</p>
          <button className={`${BTN_GHOST} mt-4`} onClick={() => router.push('/my-interviews')}>Back to My Interviews</button>
        </div>
      ) : sent || myRow?.confirmationStatus === 'requested_reschedule' ? (
        <div className={`${CARD_CLS} p-8 text-center`}>
          <FiCheckCircle className="mx-auto h-10 w-10 text-green-500" />
          <p className="mt-3 text-[14px] font-extrabold text-slate-900">Your request is with HR</p>
          <p className="mx-auto mt-1.5 max-w-md text-[12px] leading-relaxed text-slate-500">
            HR has been notified{myRow?.reason ? <> with your reason: “{myRow.reason}”</> : ''}. They will cancel the current slot and send a new invitation — the interview time is not changed by you.
          </p>
          <button className={`${BTN_PRI} mt-4`} onClick={() => router.push('/my-interviews')}>Back to My Interviews</button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0 space-y-5">
            {/* current interview summary */}
            <section className={CARD_CLS}>
              <div className="p-4">
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {[
                    { l: 'Candidate', v: iv.candidateName || '—' },
                    { l: 'Role', v: iv.jobTitle || '—' },
                    { l: 'Round', v: `${iv.type} · Round ${iv.round}${iv.planTotal ? ` of ${iv.planTotal}` : ''}` },
                    { l: 'Current slot', v: `${fmtDate(iv.date)} · ${fmtTime(iv.time)}` },
                  ].map(x => (
                    <div key={x.l} className="rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-2">
                      <p className="text-[9px] font-extrabold uppercase tracking-wide text-slate-400">{x.l}</p>
                      <p className="text-[11.5px] font-bold text-slate-800">{x.v}</p>
                    </div>
                  ))}
                </div>
                <p className="mt-2.5 text-[10.5px] font-semibold text-slate-400">Your response: {myRow?.confirmationStatus || 'pending'}</p>
              </div>
            </section>

            {/* reason picker */}
            <section className={CARD_CLS}>
              <header className="border-b border-slate-100 px-4 py-3">
                <h2 className="text-[13px] font-extrabold text-slate-900">Choose the reason that best fits *</h2>
                <p className="text-[10.5px] text-slate-500">This request tells HR why you cannot attend the scheduled slot. HR will follow up with a new time.</p>
              </header>
              <div className="space-y-2 p-4">
                {REASONS.map(r => (
                  <button key={r.key} onClick={() => setReasonKey(r.key)}
                    className={`flex w-full items-start gap-3 rounded-lg border p-3 text-left transition ${reasonKey === r.key ? 'border-green-400 bg-green-50/70' : 'border-slate-200 bg-white hover:border-green-300'}`}>
                    <span className={`mt-0.5 h-3.5 w-3.5 shrink-0 rounded-full border-2 ${reasonKey === r.key ? 'border-[5px] border-green-600' : 'border-slate-300'}`} />
                    <span>
                      <b className="block text-[12px] font-bold text-slate-900">{r.label}</b>
                      <span className="block text-[10.5px] text-slate-500">{r.desc}</span>
                    </span>
                  </button>
                ))}
              </div>
            </section>

            {/* note to HR */}
            <section className={CARD_CLS}>
              <header className="border-b border-slate-100 px-4 py-3">
                <h2 className="text-[13px] font-extrabold text-slate-900">Note to HR</h2>
              </header>
              <div className="p-4">
                <label className="block">
                  <span className="mb-1 block text-[10px] font-extrabold uppercase tracking-wide text-slate-400">Reason *</span>
                  <textarea rows={3} value={note} onChange={e => setNote(e.target.value)} className={TEXTAREA}
                    placeholder="Tell HR what happened and, if you know it, when you would be available instead." />
                </label>
                <p className="mt-2 text-[10.5px] leading-relaxed text-slate-500">
                  This submits a reschedule request; it does not change the interview time. HR will coordinate a new slot.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button className={BTN_GHOST} onClick={() => router.push('/my-interviews')}>Cancel</button>
                  <button className={BTN_PRI} onClick={send} disabled={sending || !reasonKey || !note.trim()}>
                    {sending ? <><FiLoader className="h-3.5 w-3.5 animate-spin" /> Sending…</> : <><FiSend className="h-3.5 w-3.5" /> Send request to HR</>}
                  </button>
                </div>
              </div>
            </section>
          </div>

          {/* rail */}
          <aside className="space-y-4 xl:sticky xl:top-4 xl:self-start">
            <div className={CARD_CLS}>
              <div className="border-b border-slate-100 px-4 py-3"><h3 className="text-[12.5px] font-extrabold text-slate-900">Why a request, not an edit?</h3></div>
              <div className="px-4 py-3 text-[10.5px] leading-relaxed text-slate-500">
                Panel members cannot move an interview directly — the slot is confirmed with the candidate only after every panel member accepts, so changes must go through HR. Your request appears in HR’s queue with your reason; HR cancels the current slot and books a fresh one.
              </div>
            </div>
            <div className={CARD_CLS}>
              <div className="border-b border-slate-100 px-4 py-3"><h3 className="text-[12.5px] font-extrabold text-slate-900">Before you send</h3></div>
              <div className="px-4 py-3 text-[10.5px] leading-relaxed text-slate-500">
                Declining or requesting a new time always requires a reason — HR shares it when they cancel the old invitation. You can also simply <b>Decline</b> from My Interviews if you cannot attend at all.
              </div>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
