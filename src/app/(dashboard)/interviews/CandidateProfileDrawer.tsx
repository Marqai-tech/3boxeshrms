'use client';

/* ═══════════════════════════════════════════════════════════════════════════
   CandidateProfileDrawer — shared slide-over used by BOTH interview screens:

     • Interview Management (/interviews)  — HR clicks the candidate row
     • My Interviews (/my-interviews)      — panel member preps before the call

   Reported need: "interviewer / HR must see the candidate profile clearly
   with his resume" — clicking a candidate must open the profile HERE, not
   navigate away to the recruitment/Jobs screen (the old "Candidate profile"
   external link took users to Create Jobs, which was wrong and confusing).

   Everything renders from one API call:
     GET /api/interviews/[id]/candidate-profile   (HR/admin or panel member)
   and the raw resume file is streamed as a Blob from
     GET /api/recruitment/applications/[id]/resume
   (Chrome blocks PDF data: URLs in iframes/new tabs, so Blob URLs are a must).
   ═══════════════════════════════════════════════════════════════════════════ */

import { useEffect, useState, useCallback } from 'react';
import {
  FiX, FiFileText, FiDownload, FiMail, FiPhone, FiMapPin, FiCalendar,
  FiBriefcase, FiStar, FiClock, FiBookOpen, FiAward, FiLoader,
} from 'react-icons/fi';
import toast from 'react-hot-toast';

function getAuthHeaders() {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

/* ── Candidate profile shape (GET /api/interviews/[id]/candidate-profile) ── */
export interface CandidateProfile {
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

/* The interview context the drawer is opened for. */
export interface ProfileTarget {
  id: string;
  candidateName?: string | null;
  type?: string | null;
  round?: number | null;
}

/* ── Design tokens (Find-Candidates style — same as both parent screens) ── */
const BTN_PRI = 'inline-flex items-center justify-center gap-1.5 h-[30px] px-3 rounded-[8px] bg-green-600 text-white text-[11px] font-bold hover:bg-green-700 transition disabled:opacity-50 disabled:cursor-not-allowed shrink-0';
const BTN_GHOST = 'inline-flex items-center justify-center gap-1.5 h-[30px] px-2.5 rounded-[8px] bg-white border border-slate-300 text-slate-600 text-[10.5px] font-bold hover:bg-slate-50 transition disabled:opacity-50 shrink-0';
const SEC_TITLE = 'text-[10px] font-extrabold uppercase tracking-[0.8px] text-slate-400 mb-1.5';

const TYPE_LABELS: Record<string, string> = {
  technical: 'Technical', hr: 'HR', managerial: 'Managerial', cultural: 'Cultural',
  final: 'Final', offline_panel: 'Panel', ai: 'AI', portfolio: 'Portfolio Review',
};

/* ── Helpers ── */
const AVATAR_COLORS = [
  'from-violet-500 to-indigo-600', 'from-cyan-500 to-teal-600', 'from-amber-500 to-orange-600',
  'from-green-500 to-emerald-600', 'from-rose-500 to-red-600', 'from-sky-500 to-blue-600',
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
function typeLabel(t?: string | null): string {
  return TYPE_LABELS[t || ''] || (t ? t.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()) : 'Interview');
}
/** Safe string for parsed-resume JSON values (null/objects collapse to ''). */
function str(v: unknown): string {
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number') return String(v);
  return '';
}
/** "6.5" → "6 yrs 6 mo" / "0" → "Fresher". */
function fmtExp(years: number | null | undefined): string {
  if (years == null || isNaN(Number(years))) return '';
  const y = Math.floor(Number(years));
  const m = Math.round((Number(years) - y) * 12);
  if (y === 0 && m === 0) return 'Fresher';
  return [y ? `${y} yr${y > 1 ? 's' : ''}` : '', m ? `${m} mo` : ''].filter(Boolean).join(' ') || 'Fresher';
}

export default function CandidateProfileDrawer({
  open,
  onClose,
  target,
}: {
  open: boolean;
  onClose: () => void;
  target: ProfileTarget | null;
}) {
  const [profile, setProfile] = useState<CandidateProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState('');

  /* Resume file streaming — Blob URL from /api/recruitment/applications/[id]/resume. */
  const [resumeBlobUrl, setResumeBlobUrl] = useState<string | null>(null);
  const [resumeLoading, setResumeLoading] = useState(false);
  const [resumeError, setResumeError] = useState('');
  const [resumePreviewOpen, setResumePreviewOpen] = useState(false);

  /* ── Load the profile whenever the drawer opens for a new interview ──
     (queueMicrotask per the repo convention — no synchronous setState
     directly inside the effect body). */
  useEffect(() => {
    if (!open || !target?.id) return;
    let cancelled = false;
    queueMicrotask(async () => {
      setProfileLoading(true);
      setProfileError('');
      setProfile(null);
      setResumePreviewOpen(false);
      setResumeLoading(false);
      setResumeError('');
      setResumeBlobUrl(prev => { if (prev) URL.revokeObjectURL(prev); return null; });
      try {
        const res = await fetch(`/api/interviews/${target.id}/candidate-profile`, { headers: getAuthHeaders() });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Could not load candidate profile');
        if (!cancelled) setProfile(data.profile);
      } catch (err) {
        if (!cancelled) setProfileError(err instanceof Error ? err.message : 'Could not load candidate profile');
      } finally {
        if (!cancelled) setProfileLoading(false);
      }
    });
    return () => { cancelled = true; };
  }, [open, target?.id]);

  /* ── Full cleanup on close (revoke any streamed Blob URL) ── */
  const closeDrawer = useCallback(() => {
    setResumeBlobUrl(prev => { if (prev) URL.revokeObjectURL(prev); return null; });
    setResumePreviewOpen(false);
    setResumeLoading(false);
    setResumeError('');
    onClose();
  }, [onClose]);

  /* Escape closes. */
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeDrawer(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, closeDrawer]);

  /* ── Fetch the resume file (Authorization header required) as a Blob ── */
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

  const toggleResumePreview = async () => {
    if (resumePreviewOpen) { setResumePreviewOpen(false); return; }
    setResumePreviewOpen(true);
    if (resumeBlobUrl) return; // already streamed for this profile
    setResumeLoading(true);
    await loadResumeBlob(false);
    setResumeLoading(false);
  };

  if (!open || !target) return null;

  const displayName = profile?.name || target.candidateName || 'Candidate';

  return (
    <div className="fixed inset-0 z-[80]">
      <div className="absolute inset-0 bg-slate-900/40" onClick={closeDrawer} aria-hidden="true" />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={`Candidate profile — ${displayName}`}
        className="absolute right-0 top-0 h-full w-full sm:max-w-[470px] bg-white border-l border-slate-200 shadow-2xl flex flex-col"
      >
        {/* header */}
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-200 bg-slate-50 shrink-0">
          <div className="min-w-0">
            <p className="text-[9.5px] font-extrabold uppercase tracking-[0.8px] text-slate-400">Candidate Profile</p>
            <p className="text-[13.5px] font-extrabold text-slate-800 truncate">
              {displayName}
              <span className="text-[11px] font-bold text-slate-400"> · {typeLabel(target.type)} R{target.round || 1}</span>
            </p>
          </div>
          <button onClick={closeDrawer} aria-label="Close profile" className="w-7 h-7 rounded-md border border-slate-300 bg-white text-slate-500 hover:text-slate-800 hover:border-slate-400 flex items-center justify-center shrink-0">
            <FiX className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {profileLoading ? (
            <div className="py-16 text-center text-[12px] font-semibold text-slate-400">Loading profile…</div>
          ) : profileError ? (
            <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-[11.5px] font-semibold text-red-600">{profileError}</div>
          ) : profile ? (
            <>
              {/* identity */}
              <div className="flex items-center gap-3">
                <span className={`w-12 h-12 rounded-2xl bg-gradient-to-br ${avatarColor(profile.name || target.id)} text-white text-[15px] font-extrabold flex items-center justify-center shrink-0`}>
                  {initials(profile.name)}
                </span>
                <div className="min-w-0">
                  <p className="text-[15px] font-extrabold text-slate-900 truncate">{profile.name || 'Candidate'}</p>
                  <p className="text-[11px] text-slate-500 truncate">
                    {profile.currentTitle || profile.appliedRole || '—'}{profile.currentCompany ? ` @ ${profile.currentCompany}` : ''}
                  </p>
                  <div className="flex flex-wrap gap-1.5 mt-1.5">
                    {profile.appliedRole && (
                      <span className="inline-flex rounded-md border border-teal-200 bg-teal-50 px-1.5 py-0.5 text-[9.5px] font-extrabold text-teal-700">Applied: {profile.appliedRole}</span>
                    )}
                    {profile.totalExperience != null && Number(profile.totalExperience) >= 0 && (
                      <span className="inline-flex rounded-md border border-green-200 bg-green-50 px-1.5 py-0.5 text-[9.5px] font-extrabold text-green-700">{fmtExp(profile.totalExperience)}</span>
                    )}
                    {profile.applicationStatus && (
                      <span className="inline-flex rounded-md border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[9.5px] font-extrabold text-slate-600 capitalize">{profile.applicationStatus}</span>
                    )}
                  </div>
                </div>
              </div>

              {/* resume actions — the file streams as a Blob (PDF data: URLs
                  are blocked by Chrome in new tabs and iframes) */}
              {profile.resumeAvailable && profile.applicationId ? (
                <>
                  <div className="flex gap-2">
                    <button
                      onClick={toggleResumePreview}
                      disabled={resumeLoading}
                      className={BTN_PRI + ' flex-1 disabled:opacity-60'}
                    >
                      {resumeLoading ? <FiLoader className="w-3 h-3 animate-spin" /> : <FiFileText className="w-3 h-3" />}
                      {resumePreviewOpen ? 'Hide Resume' : 'View Resume'}{profile.resumeFormat ? ` (${profile.resumeFormat})` : ''}
                    </button>
                    <button onClick={() => loadResumeBlob(true)} className={BTN_GHOST}>
                      <FiDownload className="w-3 h-3" /> Download
                    </button>
                  </div>
                  {resumeError && (
                    <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11.5px] font-semibold text-red-600">{resumeError}</p>
                  )}
                  {resumePreviewOpen && (
                    resumeBlobUrl ? (
                      <iframe
                        src={resumeBlobUrl}
                        title={`${profile.name || 'Candidate'} resume`}
                        className="h-[520px] w-full rounded-xl border border-slate-200 bg-white"
                      />
                    ) : resumeLoading ? (
                      <div className="flex h-40 items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 text-[12px] font-semibold text-slate-500">
                        Loading resume preview…
                      </div>
                    ) : null
                  )}
                </>
              ) : null}

              {/* contact + application details */}
              {(() => {
                const contactRows = [
                  { icon: FiMail, label: 'Email', value: profile.email },
                  { icon: FiPhone, label: 'Phone', value: profile.phone },
                  { icon: FiMapPin, label: 'Location', value: profile.location },
                  { icon: FiCalendar, label: 'Applied on', value: profile.appliedDate ? fmtDate(profile.appliedDate) : null },
                  { icon: FiBriefcase, label: 'Source', value: profile.source },
                  { icon: FiStar, label: 'HR rating', value: profile.rating != null ? `${profile.rating}/5` : null },
                  { icon: FiBriefcase, label: 'Expected salary', value: profile.expectedSalary },
                  { icon: FiClock, label: 'Notice period', value: profile.noticePeriodDays != null ? `${profile.noticePeriodDays} days` : null },
                ].filter(r => r.value !== null && r.value !== undefined && String(r.value).trim() !== '');
                return contactRows.length > 0 ? (
                  <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 grid gap-x-3 gap-y-2 sm:grid-cols-2">
                    {contactRows.map((row, idx) => (
                      <div key={idx} className="flex items-center gap-2 min-w-0">
                        <row.icon className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <div className="min-w-0">
                          <p className="text-[9px] font-extrabold uppercase tracking-[0.6px] text-slate-400">{row.label}</p>
                          <p className="text-[11.5px] font-semibold text-slate-700 break-words">{String(row.value)}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null;
              })()}

              {/* summary */}
              {profile.summary ? (
                <div>
                  <p className={SEC_TITLE}>Profile Summary</p>
                  <p className="text-[11.5px] text-slate-700 leading-relaxed whitespace-pre-line">{profile.summary}</p>
                </div>
              ) : null}

              {/* skills */}
              {profile.skills && profile.skills.length > 0 && (
                <div>
                  <p className={SEC_TITLE}>Skills</p>
                  <div className="flex flex-wrap gap-1.5">
                    {profile.skills.map((s, idx) => (
                      <span key={`${s}-${idx}`} className="rounded-md border border-green-200 bg-green-50 px-2 py-0.5 text-[10.5px] font-bold text-green-700">{s}</span>
                    ))}
                  </div>
                </div>
              )}

              {/* experience */}
              {profile.experience && profile.experience.length > 0 && (
                <div>
                  <p className={SEC_TITLE}>Experience</p>
                  <div className="space-y-2">
                    {profile.experience.map((exp, idx) => {
                      const title = str(exp.title) || str(exp.role) || str(exp.position) || str(exp.jobTitle) || 'Role';
                      const org = str(exp.company) || str(exp.employer) || str(exp.organization) || str(exp.institution) || '';
                      const period = str(exp.period) || str(exp.duration) || (str(exp.startDate) ? `${str(exp.startDate)} – ${str(exp.endDate) || 'Present'}` : '');
                      const descRaw = exp.description ?? exp.summary ?? exp.highlights ?? exp.responsibilities;
                      const desc = Array.isArray(descRaw)
                        ? descRaw.map(d => str(d)).filter(Boolean).join(' • ')
                        : str(descRaw);
                      return (
                        <div key={idx} className="rounded-xl border border-slate-200 p-3">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-[12px] font-extrabold text-slate-800 truncate">{title}</p>
                              {org && <p className="text-[11px] font-semibold text-slate-500 truncate">{org}</p>}
                            </div>
                            {period && <span className="text-[10px] font-bold text-slate-400 whitespace-nowrap shrink-0">{period}</span>}
                          </div>
                          {desc && <p className="text-[11px] text-slate-600 leading-relaxed mt-1.5">{desc}</p>}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* education — parsed resume first, candidate record as fallback */}
              {profile.education && profile.education.length > 0 ? (
                <div>
                  <p className={SEC_TITLE}>Education</p>
                  <div className="space-y-2">
                    {profile.education.map((ed, idx) => {
                      const degree = str(ed.degree) || str(ed.qualification) || str(ed.field) || str(ed.fieldOfStudy) || 'Degree';
                      const school = str(ed.institution) || str(ed.school) || str(ed.university) || str(ed.college) || '';
                      const meta = [str(ed.year) || str(ed.graduationYear) || str(ed.period), str(ed.grade) || str(ed.score)].filter(Boolean).join(' · ');
                      return (
                        <div key={idx} className="flex items-start gap-2.5 rounded-xl border border-slate-200 p-2.5">
                          <span className="w-7 h-7 rounded-lg bg-slate-100 flex items-center justify-center shrink-0"><FiBookOpen className="w-3.5 h-3.5 text-slate-500" /></span>
                          <div className="min-w-0">
                            <p className="text-[11.5px] font-extrabold text-slate-800">{degree}</p>
                            <p className="text-[10.5px] text-slate-500">{[school, meta].filter(Boolean).join(' · ') || '—'}</p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (profile.highestQualification || profile.university) ? (
                <div>
                  <p className={SEC_TITLE}>Education</p>
                  <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 p-2.5">
                    <span className="w-7 h-7 rounded-lg bg-slate-100 flex items-center justify-center shrink-0"><FiBookOpen className="w-3.5 h-3.5 text-slate-500" /></span>
                    <div className="min-w-0">
                      <p className="text-[11.5px] font-extrabold text-slate-800">{profile.highestQualification || '—'}</p>
                      <p className="text-[10.5px] text-slate-500">{[profile.university, profile.graduationYear].filter(Boolean).join(' · ') || '—'}</p>
                    </div>
                  </div>
                </div>
              ) : null}

              {/* certifications */}
              {profile.certifications && profile.certifications.length > 0 && (
                <div>
                  <p className={SEC_TITLE}>Certifications</p>
                  <div className="space-y-1.5">
                    {profile.certifications.map((c, idx) => {
                      const label = typeof c === 'string'
                        ? c
                        : str((c as Record<string, unknown>).name) || str((c as Record<string, unknown>).title) || str((c as Record<string, unknown>).credential);
                      return label ? (
                        <div key={idx} className="flex items-center gap-2 text-[11px] font-semibold text-slate-700">
                          <FiAward className="w-3.5 h-3.5 text-amber-500 shrink-0" /> {label}
                        </div>
                      ) : null;
                    })}
                  </div>
                </div>
              )}

              {/* cover letter */}
              {profile.coverLetter ? (
                <div>
                  <p className={SEC_TITLE}>Cover Letter</p>
                  <div className="rounded-xl border border-slate-200 bg-white p-3 text-[11px] text-slate-700 leading-relaxed whitespace-pre-line">{profile.coverLetter}</div>
                </div>
              ) : null}

              {/* no resume uploaded */}
              {!profile.resumeAvailable && (profile.skills?.length || 0) === 0 && (profile.experience?.length || 0) === 0 && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-center">
                  <FiFileText className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                  <p className="text-[11.5px] font-bold text-slate-600">No resume uploaded yet</p>
                  <p className="text-[10.5px] text-slate-400 mt-1">The candidate has not attached a resume to this application — contact details above come from the application form.</p>
                </div>
              )}
            </>
          ) : null}
        </div>
      </aside>
    </div>
  );
}
