'use client';

/* ═══════════════════════════════════════════════════════════════════════════
   Candidate Profile — FULL SCREEN page (replaces the old cramped side drawer)

   Reported need: "when I click candidate profile and resume it is opening
   right side as modal, why so congested — keep it full screen so it will be
   better looking, keep back button so it will be back to previous screen."

   Reached from:
     • Interview Management — candidate name / "View Candidate Profile" /
       "Candidate profile & resume" links
     • My Interviews — "View profile" buttons
   The Back button returns to the previous screen (router.back()).

   Data:
     GET /api/interviews/[id]/candidate-profile   — full parsed profile
     GET /api/recruitment/applications/[id]/resume — raw resume file, streamed
     as a Blob (Chrome blocks PDF data: URLs in iframes / new tabs).
   ═══════════════════════════════════════════════════════════════════════════ */

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import {
  FiFileText, FiDownload, FiMail, FiPhone, FiMapPin, FiCalendar,
  FiBriefcase, FiStar, FiClock, FiBookOpen, FiAward, FiLoader,
  FiAlertCircle, FiArrowUp,
} from 'react-icons/fi';
import toast from 'react-hot-toast';
import { BackButton } from '@/components/hrms/BackButton';

function getAuthHeaders() {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

/* ── Candidate profile shape (GET /api/interviews/[id]/candidate-profile) ── */
interface CandidateProfile {
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  location?: string | null;
  appliedRole?: string | null;
  jobLocation?: string | null;
  employmentType?: string | null;
  applicationStatus?: string | null;
  appliedDate?: string | null;
  source?: string | null;
  rating?: number | null;
  notes?: string | null;
  expectedSalary?: string | null;
  currentTitle?: string | null;
  currentCompany?: string | null;
  totalExperience?: number | null;
  noticePeriodDays?: number | null;
  currentCTC?: number | null;
  expectedCTC?: number | null;
  currency?: string | null;
  highestQualification?: string | null;
  university?: string | null;
  graduationYear?: number | null;
  skills?: string[];
  summary?: string | null;
  experience?: Array<Record<string, unknown>>;
  education?: Array<Record<string, unknown>>;
  certifications?: Array<Record<string, unknown> | string>;
  applicationId?: string | null;
  resumeAvailable?: boolean;
  resumeName?: string | null;
  resumeFormat?: string | null;
  resumeParsedAt?: string | null;
  resumeConfidence?: number | null;
  coverLetter?: string | null;
}

/* ── Design tokens (Find-Candidates style — same family as the interview screens) ── */
const BTN_PRI = 'inline-flex items-center justify-center gap-1.5 h-[34px] px-4 rounded-[8px] bg-green-600 text-white text-[12px] font-bold hover:bg-green-700 transition disabled:opacity-50 disabled:cursor-not-allowed shrink-0';
const BTN_GHOST = 'inline-flex items-center justify-center gap-1.5 h-[34px] px-3.5 rounded-[8px] bg-white border border-slate-300 text-slate-600 text-[11.5px] font-bold hover:bg-slate-50 transition disabled:opacity-50 shrink-0';
const CARD_CLS = 'rounded-xl border border-slate-200 bg-white shadow-sm';
const SEC_TITLE = 'text-[10px] font-extrabold uppercase tracking-[0.8px] text-slate-400 mb-1.5';

/* ── Helpers ── */
const AVATAR_COLORS = [
  'from-violet-500 to-green-600', 'from-cyan-500 to-green-600', 'from-amber-500 to-orange-600',
  'from-green-500 to-emerald-600', 'from-rose-500 to-red-600', 'from-green-500 to-green-600',
];
function initials(name?: string | null): string {
  return (name || '?').split(' ').filter(Boolean).map(w => w[0]).slice(0, 2).join('').toUpperCase() || '?';
}
function avatarColor(seed?: string | null): string {
  const s = seed || '';
  let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}
function fmtDate(iso?: string | null): string {
  if (!iso) return 'TBD';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return 'TBD';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}
function str(v: unknown): string {
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number') return String(v);
  return '';
}
function fmtExp(years: number | null | undefined): string {
  if (years == null || isNaN(Number(years))) return '';
  const y = Math.floor(Number(years));
  const m = Math.round((Number(years) - y) * 12);
  if (y === 0 && m === 0) return 'Fresher';
  return [y ? `${y} yr${y > 1 ? 's' : ''}` : '', m ? `${m} mo` : ''].filter(Boolean).join(' ') || 'Fresher';
}
function fmtMoney(v: number | null | undefined, currency?: string | null): string {
  if (v == null || isNaN(Number(v))) return '';
  const cur = currency || 'INR';
  try {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: cur, maximumFractionDigits: 0 }).format(Number(v));
  } catch { return `${cur} ${Number(v).toLocaleString('en-IN')}`; }
}

export default function CandidateProfilePage() {
  const params = useParams<{ id: string }>();
  const interviewId = params?.id || '';

  const [profile, setProfile] = useState<CandidateProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  /* Resume streaming — Blob URL (Chrome blocks PDF data: URLs). */
  const [resumeBlobUrl, setResumeBlobUrl] = useState<string | null>(null);
  const [resumeLoading, setResumeLoading] = useState(false);
  const [resumeError, setResumeError] = useState('');
  const [resumeOpen, setResumeOpen] = useState(false);

  /* ── Load the profile ── */
  useEffect(() => {
    if (!interviewId) return;
    let cancelled = false;
    queueMicrotask(async () => {
      setLoading(true);
      setError('');
      try {
        const res = await fetch(`/api/interviews/${interviewId}/candidate-profile`, { headers: getAuthHeaders() });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Could not load candidate profile');
        if (!cancelled) setProfile(data.profile);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load candidate profile');
      } finally {
        if (!cancelled) setLoading(false);
      }
    });
    return () => {
      cancelled = true;
      setResumeBlobUrl(prev => { if (prev) URL.revokeObjectURL(prev); return null; });
    };
  }, [interviewId]);

  /* ── Fetch the resume file as a Blob ── */
  const loadResumeBlob = async (download: boolean): Promise<boolean> => {
    const appId = profile?.applicationId;
    if (!appId) return false;
    setResumeError('');
    try {
      const res = await fetch(`/api/recruitment/applications/${appId}/resume${download ? '?download=1' : ''}`, { headers: getAuthHeaders() });
      if (!res.ok) {
        let msg = 'Failed to load resume';
        try { const d = await res.json(); if (d?.error) msg = d.error; } catch { /* status only */ }
        setResumeError(msg);
        return false;
      }
      const blob = await res.blob();
      if (download) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = profile?.resumeName || 'resume.pdf';
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        toast.success('Resume downloaded');
        return true;
      }
      setResumeBlobUrl(prev => { if (prev) URL.revokeObjectURL(prev); return URL.createObjectURL(blob); });
      return true;
    } catch {
      setResumeError('Failed to load resume');
      return false;
    }
  };

  /* ── Auto-open the resume as soon as the profile loads (full screen page —
     the interviewer should see the document immediately, not hunt for it) ── */
  useEffect(() => {
    if (loading || !profile) return;
    if (!profile.resumeAvailable || !profile.applicationId) return;
    let cancelled = false;
    queueMicrotask(async () => {
      setResumeOpen(true);
      setResumeLoading(true);
      const ok = await loadResumeBlob(false);
      if (!cancelled && !ok) setResumeOpen(false);
      if (!cancelled) setResumeLoading(false);
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, profile?.applicationId, profile?.resumeAvailable]);

  const toggleResume = async () => {
    if (resumeOpen) { setResumeOpen(false); return; }
    setResumeOpen(true);
    if (resumeBlobUrl) return;
    setResumeLoading(true);
    await loadResumeBlob(false);
    setResumeLoading(false);
  };

  const displayName = profile?.name || 'Candidate';

  return (
    <div className="space-y-4">
      {/* Back — returns to the PREVIOUS screen (Interview Management list,
          My Interviews tab, or the standalone My Interviews page) */}
      <div>
        <BackButton fallbackHref="/interviews" />
      </div>

      {/* breadcrumb */}
      <div className="-mt-2 flex items-center gap-1.5 text-sm text-slate-500">
        <span>Recruitment</span><span className="text-slate-400">/</span>
        <span className="font-medium text-slate-700">Interview Management</span><span className="text-slate-400">/</span>
        <span className="font-medium text-slate-700">Candidate Profile</span>
      </div>

      {/* ── Header card — identity at a glance ── */}
      <div className={`${CARD_CLS} p-5`}>
        {loading ? (
          <div className="flex items-center gap-4">
            <span className="w-16 h-16 rounded-2xl bg-slate-100 animate-pulse" />
            <div className="space-y-2">
              <div className="h-5 w-56 rounded bg-slate-100 animate-pulse" />
              <div className="h-3.5 w-72 rounded bg-slate-100 animate-pulse" />
            </div>
          </div>
        ) : error ? (
          <div className="flex items-start gap-3">
            <FiAlertCircle className="w-6 h-6 text-red-500 shrink-0 mt-0.5" />
            <div>
              <p className="text-[13.5px] font-bold text-red-600">Could not load the candidate profile</p>
              <p className="text-[12px] text-slate-500 mt-1">{error}</p>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-center gap-4 min-w-0">
              <span className={`w-16 h-16 rounded-2xl bg-gradient-to-br ${avatarColor(profile?.name || interviewId)} text-white text-[20px] font-extrabold flex items-center justify-center shrink-0`}>
                {initials(profile?.name)}
              </span>
              <div className="min-w-0">
                <h1 className="text-[20px] font-extrabold text-slate-900 leading-tight truncate">{displayName}</h1>
                <p className="text-[13px] text-slate-500 mt-0.5">
                  {profile?.currentTitle || profile?.appliedRole || '—'}{profile?.currentCompany ? ` @ ${profile.currentCompany}` : ''}
                </p>
                <div className="flex flex-wrap items-center gap-1.5 mt-2">
                  {profile?.appliedRole && (
                    <span className="inline-flex items-center rounded-md border border-green-200 bg-green-50 px-2 py-0.5 text-[10.5px] font-extrabold text-green-700">Applied: {profile.appliedRole}</span>
                  )}
                  {profile?.totalExperience != null && Number(profile.totalExperience) >= 0 && (
                    <span className="inline-flex rounded-md border border-green-200 bg-green-50 px-2 py-0.5 text-[10.5px] font-extrabold text-green-700">{fmtExp(profile.totalExperience)}</span>
                  )}
                  {profile?.applicationStatus && (
                    <span className="inline-flex rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 text-[10.5px] font-extrabold text-slate-600 capitalize">{profile.applicationStatus}</span>
                  )}
                  {profile?.location && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[10.5px] font-bold text-slate-500"><FiMapPin className="w-3 h-3" />{profile.location}</span>
                  )}
                  {profile?.rating != null && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10.5px] font-extrabold text-amber-700"><FiStar className="w-3 h-3" />HR rating {profile.rating}/5</span>
                  )}
                </div>
              </div>
            </div>
            {/* resume actions — always visible in the header */}
            {profile?.resumeAvailable && profile?.applicationId ? (
              <div className="flex gap-2 shrink-0">
                <button onClick={toggleResume} disabled={resumeLoading} className={BTN_PRI}>
                  {resumeLoading ? <FiLoader className="w-3.5 h-3.5 animate-spin" /> : <FiFileText className="w-3.5 h-3.5" />}
                  {resumeOpen ? 'Hide Resume' : 'View Resume'}{profile.resumeFormat ? ` (${profile.resumeFormat})` : ''}
                </button>
                <button onClick={() => loadResumeBlob(true)} className={BTN_GHOST}>
                  <FiDownload className="w-3.5 h-3.5" /> Download
                </button>
              </div>
            ) : null}
          </div>
        )}
      </div>

      {loading ? (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <div className={`${CARD_CLS} h-64 animate-pulse`} />
          <div className={`${CARD_CLS} h-64 animate-pulse`} />
        </div>
      ) : error ? null : profile ? (
        /* ── Full-screen body: details on the left, resume on the right (sticky).
            On mobile the resume comes FIRST — it is the centerpiece. ── */
        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_minmax(420px,44%)] gap-4 items-start">

          {/* ═══ left column — the complete profile ═══ */}
          <div className="space-y-4 order-2 xl:order-1 min-w-0">

            {/* contact + application details */}
            {(() => {
              const rows = [
                { icon: FiMail, label: 'Email', value: profile.email },
                { icon: FiPhone, label: 'Phone', value: profile.phone },
                { icon: FiMapPin, label: 'Location', value: profile.location },
                { icon: FiCalendar, label: 'Applied on', value: profile.appliedDate ? fmtDate(profile.appliedDate) : null },
                { icon: FiBriefcase, label: 'Source', value: profile.source },
                { icon: FiClock, label: 'Notice period', value: profile.noticePeriodDays != null ? `${profile.noticePeriodDays} days` : null },
                { icon: FiBriefcase, label: 'Expected salary', value: profile.expectedSalary || (profile.expectedCTC != null ? fmtMoney(profile.expectedCTC, profile.currency) : null) },
                { icon: FiBriefcase, label: 'Current CTC', value: profile.currentCTC != null ? fmtMoney(profile.currentCTC, profile.currency) : null },
                { icon: FiBriefcase, label: 'Employment type', value: profile.employmentType },
                { icon: FiMapPin, label: 'Job location', value: profile.jobLocation },
              ].filter(r => r.value !== null && r.value !== undefined && String(r.value).trim() !== '');
              return rows.length > 0 ? (
                <div className={`${CARD_CLS} p-4`}>
                  <p className={SEC_TITLE}>Contact &amp; Application</p>
                  <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
                    {rows.map((row, idx) => (
                      <div key={idx} className="flex items-center gap-2 min-w-0">
                        <span className="w-7 h-7 rounded-lg bg-slate-100 flex items-center justify-center shrink-0">
                          <row.icon className="w-3.5 h-3.5 text-slate-500" />
                        </span>
                        <div className="min-w-0">
                          <p className="text-[9px] font-extrabold uppercase tracking-[0.6px] text-slate-400">{row.label}</p>
                          <p className="text-[12px] font-semibold text-slate-700 break-words">{String(row.value)}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null;
            })()}

            {/* summary */}
            {profile.summary ? (
              <div className={`${CARD_CLS} p-4`}>
                <p className={SEC_TITLE}>Profile Summary</p>
                <p className="text-[12.5px] text-slate-700 leading-relaxed whitespace-pre-line">{profile.summary}</p>
              </div>
            ) : null}

            {/* skills */}
            {profile.skills && profile.skills.length > 0 && (
              <div className={`${CARD_CLS} p-4`}>
                <p className={SEC_TITLE}>Skills</p>
                <div className="flex flex-wrap gap-1.5">
                  {profile.skills.map((s, idx) => (
                    <span key={`${s}-${idx}`} className="rounded-md border border-green-200 bg-green-50 px-2.5 py-1 text-[11px] font-bold text-green-700">{s}</span>
                  ))}
                </div>
              </div>
            )}

            {/* experience */}
            {profile.experience && profile.experience.length > 0 && (
              <div className={`${CARD_CLS} p-4`}>
                <p className={SEC_TITLE}>Experience</p>
                <div className="space-y-2.5">
                  {profile.experience.map((exp, idx) => {
                    const title = str(exp.title) || str(exp.role) || str(exp.position) || str(exp.jobTitle) || 'Role';
                    const org = str(exp.company) || str(exp.employer) || str(exp.organization) || str(exp.institution) || '';
                    const period = str(exp.period) || str(exp.duration) || (str(exp.startDate) ? `${str(exp.startDate)} – ${str(exp.endDate) || 'Present'}` : '');
                    const descRaw = exp.description ?? exp.summary ?? exp.highlights ?? exp.responsibilities;
                    const desc = Array.isArray(descRaw)
                      ? descRaw.map(d => str(d)).filter(Boolean).join(' • ')
                      : str(descRaw);
                    return (
                      <div key={idx} className="rounded-xl border border-slate-200 p-3.5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-[13px] font-extrabold text-slate-800 truncate">{title}</p>
                            {org && <p className="text-[11.5px] font-semibold text-slate-500 truncate">{org}</p>}
                          </div>
                          {period && <span className="text-[10.5px] font-bold text-slate-400 whitespace-nowrap shrink-0">{period}</span>}
                        </div>
                        {desc && <p className="text-[11.5px] text-slate-600 leading-relaxed mt-2">{desc}</p>}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* education — parsed resume first, candidate record as fallback */}
            {profile.education && profile.education.length > 0 ? (
              <div className={`${CARD_CLS} p-4`}>
                <p className={SEC_TITLE}>Education</p>
                <div className="space-y-2">
                  {profile.education.map((ed, idx) => {
                    const degree = str(ed.degree) || str(ed.qualification) || str(ed.field) || str(ed.fieldOfStudy) || 'Degree';
                    const school = str(ed.institution) || str(ed.school) || str(ed.university) || str(ed.college) || '';
                    const meta = [str(ed.year) || str(ed.graduationYear) || str(ed.period), str(ed.grade) || str(ed.score)].filter(Boolean).join(' · ');
                    return (
                      <div key={idx} className="flex items-start gap-2.5 rounded-xl border border-slate-200 p-3">
                        <span className="w-8 h-8 rounded-lg bg-slate-100 flex items-center justify-center shrink-0"><FiBookOpen className="w-4 h-4 text-slate-500" /></span>
                        <div className="min-w-0">
                          <p className="text-[12.5px] font-extrabold text-slate-800">{degree}</p>
                          <p className="text-[11px] text-slate-500">{[school, meta].filter(Boolean).join(' · ') || '—'}</p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (profile.highestQualification || profile.university) ? (
              <div className={`${CARD_CLS} p-4`}>
                <p className={SEC_TITLE}>Education</p>
                <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 p-3">
                  <span className="w-8 h-8 rounded-lg bg-slate-100 flex items-center justify-center shrink-0"><FiBookOpen className="w-4 h-4 text-slate-500" /></span>
                  <div className="min-w-0">
                    <p className="text-[12.5px] font-extrabold text-slate-800">{profile.highestQualification || '—'}</p>
                    <p className="text-[11px] text-slate-500">{[profile.university, profile.graduationYear].filter(Boolean).join(' · ') || '—'}</p>
                  </div>
                </div>
              </div>
            ) : null}

            {/* certifications */}
            {profile.certifications && profile.certifications.length > 0 && (
              <div className={`${CARD_CLS} p-4`}>
                <p className={SEC_TITLE}>Certifications</p>
                <div className="space-y-2">
                  {profile.certifications.map((c, idx) => {
                    const label = typeof c === 'string'
                      ? c
                      : str((c as Record<string, unknown>).name) || str((c as Record<string, unknown>).title) || str((c as Record<string, unknown>).credential);
                    return label ? (
                      <div key={idx} className="flex items-center gap-2 text-[12px] font-semibold text-slate-700">
                        <FiAward className="w-4 h-4 text-amber-500 shrink-0" /> {label}
                      </div>
                    ) : null;
                  })}
                </div>
              </div>
            )}

            {/* cover letter */}
            {profile.coverLetter ? (
              <div className={`${CARD_CLS} p-4`}>
                <p className={SEC_TITLE}>Cover Letter</p>
                <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 text-[12px] text-slate-700 leading-relaxed whitespace-pre-line">{profile.coverLetter}</div>
              </div>
            ) : null}

            {/* no resume uploaded */}
            {!profile.resumeAvailable && (profile.skills?.length || 0) === 0 && (profile.experience?.length || 0) === 0 && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center">
                <FiFileText className="w-10 h-10 text-slate-300 mx-auto mb-2" />
                <p className="text-[12.5px] font-bold text-slate-600">No resume uploaded yet</p>
                <p className="text-[11px] text-slate-400 mt-1 max-w-md mx-auto">The candidate has not attached a resume to this application — the details above come from the application form.</p>
              </div>
            )}
          </div>

          {/* ═══ right column — the resume, big and sticky ═══ */}
          <div className="space-y-4 order-1 xl:order-2 xl:sticky xl:top-4 min-w-0">
            {profile.resumeAvailable && profile.applicationId ? (
              <div className={`${CARD_CLS} overflow-hidden`}>
                <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-slate-200 bg-slate-50">
                  <div className="min-w-0 flex items-center gap-2">
                    <FiFileText className="w-4 h-4 text-green-700 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-[12.5px] font-extrabold text-slate-800 truncate">{profile.resumeName || 'Resume'}</p>
                      {profile.resumeParsedAt && (
                        <p className="text-[10px] text-slate-400">Parsed {fmtDate(profile.resumeParsedAt)}{profile.resumeConfidence != null ? ` · ${Math.round(profile.resumeConfidence)}% confidence` : ''}</p>
                      )}
                    </div>
                  </div>
                  <div className="flex gap-2 shrink-0">
                    <button onClick={toggleResume} disabled={resumeLoading} className="inline-flex items-center gap-1.5 h-[28px] px-2.5 rounded-[7px] border border-slate-300 bg-white text-[10.5px] font-bold text-slate-600 hover:bg-slate-100 transition disabled:opacity-50">
                      {resumeLoading ? <FiLoader className="w-3 h-3 animate-spin" /> : <FiFileText className="w-3 h-3" />}
                      {resumeOpen ? 'Hide' : 'View'}
                    </button>
                    <button onClick={() => loadResumeBlob(true)} className="inline-flex items-center gap-1.5 h-[28px] px-2.5 rounded-[7px] bg-green-50 border border-green-200 text-green-700 text-[10.5px] font-bold hover:bg-green-100 transition">
                      <FiDownload className="w-3 h-3" /> Download
                    </button>
                  </div>
                </div>
                {resumeError && (
                  <p className="px-4 py-2 text-[11.5px] font-semibold text-red-600 bg-red-50 border-b border-red-100">{resumeError}</p>
                )}
                <div className="p-3 bg-slate-50/50">
                  {resumeOpen ? (
                    resumeBlobUrl ? (
                      <iframe
                        src={resumeBlobUrl}
                        title={`${displayName} resume`}
                        className="h-[72vh] min-h-[420px] w-full rounded-xl border border-slate-200 bg-white"
                      />
                    ) : resumeLoading ? (
                      <div className="flex h-[420px] items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white text-[12.5px] font-semibold text-slate-500 gap-2">
                        <FiLoader className="w-4 h-4 animate-spin" /> Loading resume…
                      </div>
                    ) : (
                      <div className="flex h-[240px] items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white text-[12px] font-semibold text-slate-400">
                        Resume preview unavailable
                      </div>
                    )
                  ) : (
                    <button onClick={toggleResume} className="flex h-[160px] w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-white text-slate-500 hover:border-green-400 hover:text-green-700 transition">
                      <FiArrowUp className="w-3 h-3" />
                      <span className="text-[12.5px] font-bold">Click to view the resume</span>
                      <span className="text-[10.5px]">{profile.resumeFormat || 'PDF'}</span>
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className={`${CARD_CLS} p-6 text-center`}>
                <FiFileText className="w-10 h-10 text-slate-300 mx-auto mb-2" />
                <p className="text-[12.5px] font-bold text-slate-600">No resume attached</p>
                <p className="text-[11px] text-slate-400 mt-1">This application has no resume file — see the profile details on the left.</p>
              </div>
            )}

            {/* HR notes from the application, if any */}
            {profile.notes && !profile.notes.startsWith('{') && (
              <div className={`${CARD_CLS} p-4`}>
                <p className={SEC_TITLE}>HR Notes</p>
                <p className="text-[12px] text-slate-700 leading-relaxed whitespace-pre-line">{profile.notes}</p>
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
