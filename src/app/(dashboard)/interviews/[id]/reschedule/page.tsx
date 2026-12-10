'use client';

/* ═══════════════════════════════════════════════════════════════════════════
   Reschedule Interview — HR flow per reschedule-interview.html (2026-12).

   TWO CLEAR STEPS, no silent editing of the existing appointment:
     Step 1 · Cancel current interview — a reason is REQUIRED; the cancel
              action notifies the candidate and the panel, then…
     Step 2 · Schedule fresh slot   — redirects to the full Schedule
              Interview page pre-filled with this candidate (a fresh
              booking: panel must accept again; the candidate hears only
              after every panel member accepts).

   Full-page route inside the existing shell. Endpoint:
     PATCH /api/interviews  { id, action: 'cancel', cancelReason }
   ═══════════════════════════════════════════════════════════════════════════ */

import { useEffect, useState, useCallback } from 'react';
import { useParams, useRouter } from 'next/navigation';
import {
  FiChevronRight, FiAlertCircle, FiCheckCircle, FiArrowRight, FiLoader,
  FiCalendar, FiClock, FiVideo, FiUsers, FiXCircle,
} from 'react-icons/fi';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/store/authStore';
import { BackButton } from '@/components/hrms/BackButton';

function getAuthHeaders() {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

interface PanelMember { id: string; userId: string; name: string; email: string; confirmationStatus: string; }
interface InterviewRow {
  id: string; jobApplicationId: string; type: string; date: string; time: string | null;
  duration: number | null; mode?: string | null; location?: string | null; status: string;
  candidateName: string | null; jobTitle: string | null; round?: number | null; planTotal?: number | null;
  panelMembers?: PanelMember[];
}

const HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin', 'recruiter', 'recruiter_admin'];
const CARD_CLS = 'rounded-xl border border-slate-200 bg-white shadow-sm';
const INPUT = 'h-[34px] w-full rounded-[8px] border border-slate-300 bg-white px-2.5 text-[12px] text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-green-500 focus:ring-2 focus:ring-green-500/15';
const TEXTAREA = 'w-full rounded-[8px] border border-slate-300 bg-white px-2.5 py-2 text-[12px] text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-green-500 focus:ring-2 focus:ring-green-500/15';
const BTN_PRI = 'inline-flex items-center justify-center gap-1.5 h-[34px] px-4 rounded-[8px] bg-green-600 text-white text-[12px] font-bold hover:bg-green-700 transition disabled:opacity-50';
const BTN_DANGER = 'inline-flex items-center justify-center gap-1.5 h-[34px] px-4 rounded-[8px] bg-red-600 text-white text-[12px] font-bold hover:bg-red-700 transition disabled:opacity-50';
const BTN_GHOST = 'inline-flex items-center justify-center gap-1.5 h-[34px] px-3.5 rounded-[8px] border border-slate-300 bg-white text-slate-600 text-[12px] font-bold hover:bg-slate-50 transition disabled:opacity-50';

const fmtDate = (d?: string | null) => d ? new Date(d).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : '—';
const fmtTime = (t?: string | null) => {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m || 0).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};

export default function RescheduleInterviewPage() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const interviewId = params?.id || '';
  const { user } = useAuthStore();
  const isHr = HR_ROLES.includes(user?.role || '');

  const [iv, setIv] = useState<InterviewRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [reason, setReason] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [cancelled, setCancelled] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/interviews?limit=200', { headers: getAuthHeaders() });
      if (res.ok) {
        const d = await res.json();
        const row = (d.data || []).find((x: InterviewRow) => x.id === interviewId) || null;
        setIv(row);
        if (!row) toast.error('Interview not found');
      }
    } catch { toast.error('Failed to load the interview'); }
    finally { setLoading(false); }
  }, [interviewId]);

  useEffect(() => { queueMicrotask(() => load()); }, [load]);

  /* Step 1: cancel the current slot WITH a reason (notifies candidate + panel) */
  const cancelAndContinue = async () => {
    if (!reason.trim()) { toast.error('A cancellation reason is required'); return; }
    setCancelling(true);
    try {
      const res = await fetch('/api/interviews', {
        method: 'PATCH', headers: getAuthHeaders(),
        body: JSON.stringify({ id: interviewId, action: 'cancel', cancelReason: reason.trim() }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Cancel failed');
      toast.success('Interview cancelled — the candidate and panel were notified with your reason');
      setCancelled(true);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Cancel failed'); }
    finally { setCancelling(false); }
  };

  /* Step 2: fresh scheduling flow for the same candidate */
  const goScheduleFresh = () => {
    if (!iv?.jobApplicationId) return;
    router.push(`/schedule-interview?application=${encodeURIComponent(iv.jobApplicationId)}`);
  };

  const panelNames = (iv?.panelMembers || []).map(p => p.name).join(', ') || '—';

  return (
    <div className="min-w-0 flex-1">
      {/* header */}
      <div className="mb-4">
        <div className="mb-1 flex items-center gap-2 text-[11px] font-semibold text-slate-400">
          <BackButton fallback="/interviews" /> Recruitment <FiChevronRight className="h-3 w-3" /> Interview Management <FiChevronRight className="h-3 w-3" /> Reschedule
        </div>
        <h1 className="text-xl font-extrabold tracking-tight text-slate-900">Reschedule interview</h1>
        <p className="mt-1 text-[12px] text-slate-500">HR rescheduling uses two clear steps: cancel the current slot, then book a new one.</p>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 py-16 text-slate-400"><FiLoader className="h-4 w-4 animate-spin" /> <span className="text-[12px] font-semibold">Loading the interview…</span></div>
      ) : !iv ? (
        <div className={`${CARD_CLS} p-8 text-center`}>
          <FiXCircle className="mx-auto h-8 w-8 text-red-400" />
          <p className="mt-2 text-[13px] font-bold text-red-600">Interview not found</p>
          <button className={`${BTN_GHOST} mt-4`} onClick={() => router.push('/interviews')}>Back to Interview Management</button>
        </div>
      ) : !isHr ? (
        <div className={`${CARD_CLS} p-8 text-center`}>
          <FiAlertCircle className="mx-auto h-8 w-8 text-amber-400" />
          <p className="mt-2 text-[13px] font-bold text-amber-700">Only HR/Admin can reschedule an interview</p>
          <p className="mt-1 text-[11.5px] text-slate-500">As a panel member, use “Request new time” from My Interviews instead — HR coordinates the new slot.</p>
          <button className={`${BTN_GHOST} mt-4`} onClick={() => router.push(`/interviews/${iv.id}/request-time`)}>Open Request new time →</button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
          <div className="min-w-0 space-y-5">
            {/* STEP 1 — CANCEL CURRENT */}
            <section className={`${CARD_CLS} ${cancelled ? 'opacity-70' : ''}`}>
              <header className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-3">
                <span className={`flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-extrabold text-white ${cancelled ? 'bg-green-600' : 'bg-red-500'}`}>
                  {cancelled ? <FiCheckCircle className="h-3.5 w-3.5" /> : 1}
                </span>
                <h2 className="text-[13px] font-extrabold text-slate-900">{cancelled ? 'Current interview cancelled' : 'Step 1 · Cancel current interview'}</h2>
              </header>
              <div className="p-4">
                {/* current interview summary */}
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {[
                    { l: 'Candidate', v: iv.candidateName || '—' },
                    { l: 'Role', v: iv.jobTitle || '—' },
                    { l: 'Interview', v: `${iv.type} · Round ${iv.round}${iv.planTotal ? ` of ${iv.planTotal}` : ''}` },
                    { l: 'Current status', v: iv.status, capitalize: true },
                  ].map(x => (
                    <div key={x.l} className="rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-2">
                      <p className="text-[9px] font-extrabold uppercase tracking-wide text-slate-400">{x.l}</p>
                      <p className={`text-[11.5px] font-bold capitalize ${x.capitalize ? '' : 'text-slate-800'}`}>{x.v}</p>
                    </div>
                  ))}
                </div>
                <div className="mt-3 rounded-xl border border-slate-200 bg-white p-3">
                  <p className="text-[10px] font-extrabold uppercase tracking-wide text-slate-400">Current slot</p>
                  <div className="mt-1 flex flex-wrap items-center gap-4 text-[11.5px] font-semibold text-slate-700">
                    <span className="inline-flex items-center gap-1.5"><FiCalendar className="h-3.5 w-3.5 text-green-600" /> {fmtDate(iv.date)} · {fmtTime(iv.time)}</span>
                    <span className="inline-flex items-center gap-1.5"><FiClock className="h-3.5 w-3.5 text-green-600" /> {iv.duration || 60} minutes</span>
                    <span className="inline-flex items-center gap-1.5"><FiVideo className="h-3.5 w-3.5 text-green-600" /> {iv.mode || 'Video'}</span>
                  </div>
                  <p className="mt-2 text-[10.5px] text-slate-500"><FiUsers className="mr-1 inline h-3 w-3" />Panel: {panelNames}</p>
                  <p className="mt-1 text-[10.5px] font-semibold text-amber-700">Candidate notification: the current invite will be cancelled.</p>
                </div>

                {!cancelled ? (
                  <>
                    <label className="mt-4 block">
                      <span className="mb-1 block text-[10px] font-extrabold uppercase tracking-wide text-slate-400">Why does this slot need to change? *</span>
                      <textarea rows={3} value={reason} onChange={e => setReason(e.target.value)} className={TEXTAREA}
                        placeholder="Give the candidate and panel a clear cancellation reason before continuing." />
                    </label>
                    <p className="mt-2 text-[10.5px] text-slate-400">This action cancels the current interview and notifies the candidate and panel. It does not silently edit the existing appointment.</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button className={BTN_GHOST} onClick={() => router.push('/interviews')}>Keep current slot</button>
                      <button className={BTN_DANGER} onClick={cancelAndContinue} disabled={cancelling || !reason.trim()}>
                        {cancelling ? <><FiLoader className="h-3.5 w-3.5 animate-spin" /> Cancelling…</> : 'Cancel interview & continue to new schedule'}
                      </button>
                    </div>
                  </>
                ) : (
                  <p className="mt-3 rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-[11.5px] font-semibold text-green-700">
                    Cancelled with the reason: “{reason}”. Continue to the fresh booking below.
                  </p>
                )}
              </div>
            </section>

            {/* STEP 2 — FRESH SCHEDULE */}
            <section className={`${CARD_CLS} ${!cancelled ? 'opacity-60' : ''}`}>
              <header className="flex items-center gap-2 border-b border-slate-100 px-4 py-3">
                <span className={`flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-extrabold text-white ${cancelled ? 'bg-green-600' : 'border border-slate-300 bg-white text-slate-400'}`}>
                  {cancelled ? <FiCheckCircle className="h-3.5 w-3.5" /> : 2}
                </span>
                <h2 className="text-[13px] font-extrabold text-slate-900">Step 2 · Schedule fresh slot</h2>
              </header>
              <div className="p-4">
                <ol className="space-y-2 text-[11.5px] text-slate-600">
                  <li className="flex items-center gap-2"><FiCheckCircle className="h-3.5 w-3.5 text-green-600" /> 1. Cancel and send the reason {cancelled && <b className="text-green-700">(done)</b>}</li>
                  <li className="flex items-center gap-2"><FiArrowRight className="h-3.5 w-3.5 text-green-600" /> 2. Open the full Schedule Interview page</li>
                  <li className="flex items-center gap-2"><FiArrowRight className="h-3.5 w-3.5 text-green-600" /> 3. Select a new slot and panel</li>
                </ol>
                <p className="mt-2.5 text-[10.5px] leading-relaxed text-slate-500">
                  The new interview is a fresh booking. Panel members must accept again; the candidate receives the updated schedule only once every panel member has accepted.
                </p>
                <button className={`${BTN_PRI} mt-3`} onClick={goScheduleFresh} disabled={!cancelled}>
                  Open Schedule Interview for {iv.candidateName} →
                </button>
              </div>
            </section>
          </div>

          {/* what happens next rail */}
          <aside className="space-y-4 xl:sticky xl:top-4 xl:self-start">
            <div className={CARD_CLS}>
              <div className="border-b border-slate-100 px-4 py-3"><h3 className="text-[13px] font-extrabold text-slate-900">What happens next</h3></div>
              <div className="divide-y divide-slate-50">
                {[
                  { t: '1. Cancel and send the reason', d: 'The candidate and every panel member are notified with your cancellation reason.' },
                  { t: '2. Open the full Schedule Interview page', d: 'The candidate is pre-selected; department and round stay automatic from the job plan.' },
                  { t: '3. Select a new slot and panel', d: 'A fresh booking — panel acceptance gates the candidate email, exactly like a first schedule.' },
                ].map(x => (
                  <div key={x.t} className="px-4 py-3">
                    <p className="text-[11.5px] font-extrabold text-slate-800">{x.t}</p>
                    <p className="mt-0.5 text-[10.5px] leading-relaxed text-slate-500">{x.d}</p>
                  </div>
                ))}
              </div>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
