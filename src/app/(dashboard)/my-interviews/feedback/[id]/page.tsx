'use client';

/* ═══════════════════════════════════════════════════════════════════════════
   Technical Interview Feedback — per technical-feedback.html (2026-12).

   The interviewer's PRIVATE panel assessment for one completed round:
     • Overall rating (1–5, required) + recommendation (required):
       Strong Hire / Hire / Next Round / Hold / Reject
     • Six evaluation areas: Technical skills, Problem solving, Experience
       depth, Communication (Poor/Average/Good/Excellent), Role suitability
       (Not a fit/Partial/Fit/Strong fit), Cultural fit
     • Strengths, Concerns, Additional notes
     • Custom fields (name/value rows)
   PRIVATE: visible to HR and the panel lead only — never the candidate.
   HR writes the candidate-facing summary separately (/interviews/feedback/[id]).

   Full-page route inside the existing shell. Endpoint (unchanged):
     POST /api/interviews/[id]/feedback   (structured; rating, recommendation,
     six eval fields, strengths, concerns, comments, customFields)
   ═══════════════════════════════════════════════════════════════════════════ */

import { useEffect, useState, useCallback } from 'react';
import { useParams, useRouter } from 'next/navigation';
import {
  FiChevronRight, FiLoader, FiAlertCircle, FiCheckCircle, FiStar, FiPlus,
  FiX, FiLock, FiUser, FiSend, FiArrowRight,
} from 'react-icons/fi';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/store/authStore';
import { BackButton } from '@/components/hrms/BackButton';

function getAuthHeaders() {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

interface PanelMember { id: string; userId: string; name: string; email: string; confirmationStatus: string; hasFeedback?: boolean; feedbackRating?: number | null; }
interface InterviewRow {
  id: string; jobApplicationId: string; type: string; date: string; time: string | null;
  status: string; candidateName: string | null; jobTitle: string | null;
  round?: number | null; planTotal?: number | null; panelMembers?: PanelMember[];
  feedbackDeadline?: string | null;
}

const CARD_CLS = 'rounded-xl border border-slate-200 bg-white shadow-sm';
const INPUT = 'h-[34px] w-full rounded-[8px] border border-slate-300 bg-white px-2.5 text-[12px] text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-green-500 focus:ring-2 focus:ring-green-500/15';
const TEXTAREA = 'w-full rounded-[8px] border border-slate-300 bg-white px-2.5 py-2 text-[12px] text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-green-500 focus:ring-2 focus:ring-green-500/15';
const BTN_PRI = 'inline-flex items-center justify-center gap-1.5 h-[34px] px-4 rounded-[8px] bg-green-600 text-white text-[12px] font-bold hover:bg-green-700 transition disabled:opacity-50';
const BTN_GHOST = 'inline-flex items-center justify-center gap-1.5 h-[34px] px-3.5 rounded-[8px] border border-slate-300 bg-white text-slate-600 text-[12px] font-bold hover:bg-slate-50 transition disabled:opacity-50';

const RECOMMENDATIONS = [
  { key: 'strong_hire', label: 'Strong Hire' },
  { key: 'hire', label: 'Hire' },
  { key: 'next_round', label: 'Next Round' },
  { key: 'hold', label: 'Hold' },
  { key: 'reject', label: 'Reject' },
];

const EVAL_SCALES: Record<string, Array<{ key: string; label: string }>> = {
  quality: [
    { key: 'poor', label: 'Poor' }, { key: 'average', label: 'Average' },
    { key: 'good', label: 'Good' }, { key: 'excellent', label: 'Excellent' },
  ],
  fit: [
    { key: 'not_a_fit', label: 'Not a fit' }, { key: 'partial', label: 'Partial' },
    { key: 'fit', label: 'Fit' }, { key: 'strong_fit', label: 'Strong fit' },
  ],
};

/* The six evaluation fields (technical-feedback.html) */
const EVAL_AREAS = [
  { key: 'technicalSkills', label: 'Technical skills', scale: 'quality' },
  { key: 'problemSolving', label: 'Problem solving', scale: 'quality' },
  { key: 'experience', label: 'Experience depth', scale: 'quality' },
  { key: 'communication', label: 'Communication', scale: 'quality' },
  { key: 'roleSuitability', label: 'Role suitability', scale: 'fit' },
  { key: 'culturalFit', label: 'Cultural fit', scale: 'quality' },
] as const;

const fmtDate = (d?: string | null) => d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

export default function TechnicalFeedbackPage() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const interviewId = params?.id || '';
  const { user } = useAuthStore();

  const [iv, setIv] = useState<InterviewRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  /* form state */
  const [rating, setRating] = useState<number>(0);
  const [recommendation, setRecommendation] = useState('');
  const [evals, setEvals] = useState<Record<string, string>>({});
  const [strengths, setStrengths] = useState('');
  const [concerns, setConcerns] = useState('');
  const [notes, setNotes] = useState('');
  const [customFields, setCustomFields] = useState<Array<{ name: string; value: string }>>([]);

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

  const myRow = (iv?.panelMembers || []).find(p => p.email === user?.email || p.userId === user?.id);

  const submit = async () => {
    if (!rating) { toast.error('Overall rating is required'); return; }
    if (!recommendation) { toast.error('Recommendation is required'); return; }
    setSubmitting(true);
    try {
      const res = await fetch(`/api/interviews/${interviewId}/feedback`, {
        method: 'POST', headers: getAuthHeaders(),
        body: JSON.stringify({
          userId: user?.id,
          rating,
          recommendation,
          technicalSkills: evals.technicalSkills || undefined,
          problemSolving: evals.problemSolving || undefined,
          experience: evals.experience || undefined,
          communication: evals.communication || undefined,
          roleSuitability: evals.roleSuitability || undefined,
          culturalFit: evals.culturalFit || undefined,
          strengths: strengths || undefined,
          concerns: concerns || undefined,
          comments: notes || undefined,
          customFields: customFields.filter(f => f.name.trim() && f.value.trim()),
          isFinal: true,
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Submit failed');
      toast.success('Feedback submitted — visible to HR and the panel lead only');
      setSubmitted(true);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Submit failed'); }
    finally { setSubmitting(false); }
  };

  if (loading) {
    return <div className="flex items-center gap-2 py-16 text-slate-400"><FiLoader className="h-4 w-4 animate-spin" /> <span className="text-[12px] font-semibold">Loading the interview…</span></div>;
  }

  if (!iv) {
    return (
      <div className="min-w-0 flex-1">
        <div className="mb-3 flex items-center gap-2 text-[11px] font-semibold text-slate-400"><BackButton fallback="/my-interviews" /> Recruitment <FiChevronRight className="h-3 w-3" /> My Interviews <FiChevronRight className="h-3 w-3" /> Interviewer feedback</div>
        <div className={`${CARD_CLS} p-8 text-center`}>
          <FiAlertCircle className="mx-auto h-8 w-8 text-amber-400" />
          <p className="mt-2 text-[13px] font-bold text-amber-700">This interview is not in your assignments</p>
          <button className={`${BTN_GHOST} mt-4`} onClick={() => router.push('/my-interviews')}>Back to My Interviews</button>
        </div>
      </div>
    );
  }

  if (submitted || (myRow?.hasFeedback && myRow?.confirmationStatus === 'accepted')) {
    return (
      <div className="min-w-0 flex-1">
        <div className="mb-3 flex items-center gap-2 text-[11px] font-semibold text-slate-400"><BackButton fallback="/my-interviews" /> Recruitment <FiChevronRight className="h-3 w-3" /> My Interviews <FiChevronRight className="h-3 w-3" /> Interviewer feedback</div>
        <div className={`${CARD_CLS} p-8 text-center`}>
          <FiCheckCircle className="mx-auto h-10 w-10 text-green-500" />
          <p className="mt-3 text-[14px] font-extrabold text-slate-900">Feedback submitted</p>
          <p className="mx-auto mt-1.5 max-w-md text-[12px] leading-relaxed text-slate-500">
            Your assessment for {iv.candidateName} · {iv.type} Round {iv.round} is recorded. It is visible to HR and the panel lead only — never to the candidate. HR writes a separate consolidated summary for the candidate.
          </p>
          <button className={`${BTN_PRI} mt-4`} onClick={() => router.push('/my-interviews')}>Back to My Interviews</button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-w-0 flex-1">
      {/* header */}
      <div className="mb-4">
        <div className="mb-1 flex items-center gap-2 text-[11px] font-semibold text-slate-400">
          <BackButton fallback="/my-interviews" /> Recruitment <FiChevronRight className="h-3 w-3" /> My Interviews <FiChevronRight className="h-3 w-3" /> Interviewer feedback
        </div>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-extrabold tracking-tight text-slate-900">Technical interview feedback</h1>
            <p className="mt-1 text-[12px] text-slate-500">Submit your individual panel assessment for this round.</p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-[10.5px] font-extrabold text-amber-700">
            <FiLock className="h-3 w-3" /> Private panel feedback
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
                { l: 'Interview', v: `${iv.type} · Round ${iv.round}${iv.planTotal ? ` of ${iv.planTotal}` : ''}` },
                { l: 'Completed', v: `${fmtDate(iv.date)}${iv.feedbackDeadline ? ` · due ${fmtDate(iv.feedbackDeadline)}` : ''}` },
              ].map(x => (
                <div key={x.l} className="rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-2">
                  <p className="text-[9px] font-extrabold uppercase tracking-wide text-slate-400">{x.l}</p>
                  <p className="text-[11.5px] font-bold text-slate-800">{x.v}</p>
                </div>
              ))}
            </div>
          </section>

          {/* overall assessment */}
          <section className={CARD_CLS}>
            <header className="border-b border-slate-100 px-4 py-3">
              <h2 className="text-[13px] font-extrabold text-slate-900">Overall assessment</h2>
              <p className="text-[10.5px] text-slate-500">Your rating and recommendation are required before submission.</p>
            </header>
            <div className="space-y-4 p-4">
              <div>
                <p className="mb-1.5 text-[10px] font-extrabold uppercase tracking-wide text-slate-400">Overall rating *</p>
                <div className="flex items-center gap-1.5">
                  {[1, 2, 3, 4, 5].map(n => (
                    <button key={n} onClick={() => setRating(n)} title={`${n} of 5`} className="transition hover:scale-110">
                      <FiStar className={`h-6 w-6 ${n <= rating ? 'fill-amber-400 text-amber-400' : 'text-slate-300'}`} />
                    </button>
                  ))}
                  <span className="ml-2 text-[11.5px] font-bold text-slate-600">{rating ? `${rating} of 5` : 'Click to rate'}</span>
                </div>
              </div>
              <div>
                <p className="mb-1.5 text-[10px] font-extrabold uppercase tracking-wide text-slate-400">Recommendation *</p>
                <div className="flex flex-wrap gap-2">
                  {RECOMMENDATIONS.map(r => (
                    <button key={r.key} onClick={() => setRecommendation(r.key)}
                      className={`rounded-lg border px-3 py-1.5 text-[11.5px] font-bold transition ${recommendation === r.key ? 'border-green-500 bg-green-600 text-white' : 'border-slate-300 bg-white text-slate-600 hover:border-green-300'}`}>
                      {r.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* evaluation areas */}
          <section className={CARD_CLS}>
            <header className="border-b border-slate-100 px-4 py-3">
              <h2 className="text-[13px] font-extrabold text-slate-900">Evaluation areas</h2>
              <p className="text-[10.5px] text-slate-500">Use the same scale for each competency: Poor, Average, Good, or Excellent. Role suitability uses its own fit scale.</p>
            </header>
            <div className="divide-y divide-slate-50">
              {EVAL_AREAS.map(area => {
                const scale = EVAL_SCALES[area.scale];
                const current = evals[area.key] || '';
                return (
                  <div key={area.key} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                    <p className="text-[12px] font-bold text-slate-800">{area.label}</p>
                    <div className="flex flex-wrap gap-1.5">
                      {scale.map(s => (
                        <button key={s.key} onClick={() => setEvals(prev => ({ ...prev, [area.key]: s.key }))}
                          className={`rounded-md border px-2.5 py-1 text-[11px] font-bold transition ${current === s.key ? 'border-green-500 bg-green-600 text-white' : 'border-slate-300 bg-white text-slate-600 hover:border-green-300'}`}>
                          {s.label}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* written feedback */}
          <section className={CARD_CLS}>
            <header className="border-b border-slate-100 px-4 py-3">
              <h2 className="text-[13px] font-extrabold text-slate-900">Written feedback</h2>
            </header>
            <div className="space-y-3 p-4">
              <label className="block">
                <span className="mb-1 block text-[10px] font-extrabold uppercase tracking-wide text-slate-400">Strengths</span>
                <textarea rows={3} value={strengths} onChange={e => setStrengths(e.target.value)} className={TEXTAREA} placeholder="What did the candidate do well?" />
              </label>
              <label className="block">
                <span className="mb-1 block text-[10px] font-extrabold uppercase tracking-wide text-slate-400">Concerns</span>
                <textarea rows={3} value={concerns} onChange={e => setConcerns(e.target.value)} className={TEXTAREA} placeholder="Where could the candidate improve?" />
              </label>
              <label className="block">
                <span className="mb-1 block text-[10px] font-extrabold uppercase tracking-wide text-slate-400">Additional notes</span>
                <textarea rows={3} value={notes} onChange={e => setNotes(e.target.value)} className={TEXTAREA} placeholder="Anything else HR and the panel lead should know." />
              </label>
            </div>
          </section>

          {/* custom fields */}
          <section className={CARD_CLS}>
            <header className="border-b border-slate-100 px-4 py-3">
              <h2 className="text-[13px] font-extrabold text-slate-900">Custom fields</h2>
              <p className="text-[10.5px] text-slate-500">Add an additional evaluation item if needed.</p>
            </header>
            <div className="p-4">
              {customFields.map((f, i) => (
                <div key={i} className="mb-2 grid grid-cols-[1fr_1.6fr_auto] items-center gap-2">
                  <input value={f.name} onChange={e => setCustomFields(prev => prev.map((x, j) => j === i ? { ...x, name: e.target.value } : x))} className={INPUT} placeholder="Field name" />
                  <input value={f.value} onChange={e => setCustomFields(prev => prev.map((x, j) => j === i ? { ...x, value: e.target.value } : x))} className={INPUT} placeholder="Value" />
                  <button onClick={() => setCustomFields(prev => prev.filter((_, j) => j !== i))} className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-400 hover:bg-red-50 hover:text-red-500" title="Remove"><FiX className="h-3.5 w-3.5" /></button>
                </div>
              ))}
              <button onClick={() => setCustomFields(prev => [...prev, { name: '', value: '' }])} className={BTN_GHOST}>
                <FiPlus className="h-3.5 w-3.5" /> Add custom field
              </button>
            </div>
          </section>

          {/* actions */}
          <div className="flex flex-wrap items-center gap-2">
            <button className={BTN_GHOST} onClick={() => router.push('/my-interviews')}>Cancel</button>
            <button className={BTN_PRI} onClick={submit} disabled={submitting || !rating || !recommendation}>
              {submitting ? <><FiLoader className="h-3.5 w-3.5 animate-spin" /> Submitting…</> : <><FiSend className="h-3.5 w-3.5" /> Submit feedback</>}
            </button>
          </div>
        </div>

        {/* rails */}
        <aside className="space-y-4 xl:sticky xl:top-4 xl:self-start">
          <div className={CARD_CLS}>
            <div className="border-b border-slate-100 px-4 py-3"><h3 className="text-[12.5px] font-extrabold text-slate-900">Who sees this?</h3></div>
            <div className="px-4 py-3 text-[10.5px] leading-relaxed text-slate-500">
              <p className="mb-1 font-bold text-slate-700">Visible to HR and the panel lead</p>
              Your individual feedback is <b>not shown to the candidate</b>. HR reviews the panel responses and writes a separate round summary for the candidate.
            </div>
          </div>
          <div className={CARD_CLS}>
            <div className="border-b border-slate-100 px-4 py-3"><h3 className="text-[12.5px] font-extrabold text-slate-900">Next step</h3></div>
            <div className="px-4 py-3 text-[10.5px] leading-relaxed text-slate-500">
              After interviewers submit feedback, HR can send the candidate-facing round feedback. The round closes once feedback is submitted.
            </div>
          </div>
          <div className={CARD_CLS}>
            <div className="px-4 py-3">
              <button className="flex w-full items-center justify-between text-[11.5px] font-bold text-green-700 hover:underline" onClick={() => router.push(`/interviews/candidate/${iv.jobApplicationId}`)}>
                <span className="inline-flex items-center gap-1.5"><FiUser className="h-3.5 w-3.5" /> View candidate profile</span> <FiArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
