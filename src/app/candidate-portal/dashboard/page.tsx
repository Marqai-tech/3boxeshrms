'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  FiBriefcase, FiCheckCircle, FiClock, FiXCircle, FiTrendingUp,
  FiCalendar, FiTarget, FiZap, FiBookOpen, FiAlertCircle, FiActivity,
  FiArrowRight, FiStar, FiMapPin, FiBarChart2,
  FiUpload, FiExternalLink, FiSearch, FiGlobe, FiShield,
  FiFileText, FiCheck, FiMessageCircle,
} from 'react-icons/fi';
import toast from 'react-hot-toast';
import CandidatePortalNav, { fetchPortalState, type PortalState } from '@/components/candidate-portal/CandidatePortalNav';

interface DashboardData {
  profile: { name: string; email: string };
  stats: {
    applied: number; shortlisted: number; interviewing: number;
    offered: number; hired: number; rejected: number; talentPool: number; total: number;
  };
  pendingOffer?: { accessToken: string; position: string; joiningDate?: string; offerStatus: string } | null;
  applications: Array<{
    id: string; jobTitle: string; position: string; department?: string;
    companyName?: string | null; companyLogo?: string | null;
    location?: string; type: string; status: string; appliedDate: string;
    rating?: number; interviewDate?: string; expectedSalary?: string;
    matchScore?: number | null;
    optimizationVersion?: number | null;
    aiFeedback?: { text: string; publishedAt: string } | null;
    // ISSUE-2: screening-progress fields (derived server-side, no new tables)
    resumeConfidence?: number | null;
    resumeParseError?: string | null;
    completedInterviews?: number;
    nextInterviewAt?: string | null;
    nextInterviewType?: string | null;
  }>;
  interviews: {
    upcoming: any[]; attended: any[]; missed: any[];
  };
  aiInterviews: {
    total: number; completed: number; missed: number;
    recent: any[];
  };
  resumeInsights: any[];
  sentiments: any[];
  skillMatrix: Array<{ skill: string; frequency: number }>;
  aiSuggestions: Array<{
    type: string; severity: string; message: string;
    jobTitle?: string; interviewType?: string; interviewDate?: string;
  }>;
  learningSuggestions: Array<{ title: string; provider: string; url: string; level: string }>;
  // Candidate Portal addendum sections
  talentPool: Array<{
    id: string; companyName: string; companyLogo?: string | null;
    placedAt: string; notes?: string | null; message: string;
  }>;
  savedJobs: Array<{
    id: string; jobPostingId: string; matchScore?: number | null;
    savedAt: string; lastViewedAt?: string | null;
    job: any;
  }>;
  jobAlerts: Array<{
    id: string; matchScore: number; createdAt: string; job: any;
  }>;
}

interface MatchingJob {
  id: string;
  title: string;
  position: string;
  location: string | null;
  type: string;
  experience: string | null;
  salary: string | null;
  company: string;
  matchScore: number;
  matchedSkills: string[];
}

interface ExternalBoard {
  board: string;
  url: string;
  description: string;
}

interface MatchingJobsData {
  candidateSkills: string[];
  candidateLocation: string | null;
  internal: MatchingJob[];
  external: ExternalBoard[];
}

const STATUS_COLORS: Record<string, string> = {
  applied: 'bg-sky-50 text-sky-700 border-sky-200',
  screening: 'bg-teal-50 text-teal-700 border-teal-200',
  interview: 'bg-amber-50 text-amber-700 border-amber-200',
  offered: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  offer_accepted: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  preboarding: 'bg-violet-50 text-violet-700 border-violet-200',
  bgv_in_progress: 'bg-violet-50 text-violet-700 border-violet-200',
  hired: 'bg-green-50 text-green-700 border-green-200',
  rejected: 'bg-rose-50 text-rose-700 border-rose-200',
  talent_pool: 'bg-emerald-50 text-emerald-700 border-emerald-200',
};

// human-readable status labels (same statuses, friendlier words)
const STATUS_LABELS: Record<string, string> = {
  applied: 'Submitted',
  screening: 'Screening',
  shortlisted: 'Shortlisted',
  interview: 'Interview Stage',
  offered: 'Offer Received',
  offer_accepted: 'Offer Accepted',
  preboarding: 'Preboarding',
  bgv_in_progress: 'BGV In Progress',
  bgv_passed: 'BGV Passed',
  hired: 'Hired',
  rejected: 'Not Selected',
  talent_pool: 'Talent Pool',
};

// which filter tab an application belongs to
function appBucket(status: string): 'all' | 'active' | 'interviewing' | 'offers' | 'closed' {
  if (['offered', 'offer_accepted', 'hired', 'preboarding', 'bgv_in_progress', 'bgv_passed'].includes(status)) return 'offers';
  if (['rejected'].includes(status)) return 'closed';
  if (status === 'interview') return 'interviewing';
  if (['applied', 'screening', 'shortlisted', 'talent_pool'].includes(status)) return 'active';
  return 'active';
}

// tiny grey meta chip
function MetaChip({ children, icon }: { children: React.ReactNode; icon?: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 bg-slate-100/80 rounded-full px-2.5 py-1">
      {icon}{children}
    </span>
  );
}

// job-type labels (display only)
const JOB_TYPE_LABELS: Record<string, string> = {
  'full-time': 'Full-time',
  'part-time': 'Part-time',
  contract: 'Contract',
  internship: 'Internship',
  temporary: 'Temporary',
  freelance: 'Freelance',
};

// Visual status tracker — Applied → AI Screening → Interview → Offer
const STATUS_STEPS = ['applied', 'screening', 'interview', 'offered', 'hired'];

/* ═══ Application progress — redesigned stepper ═══
 * 1 Applied   → application date
 * 2 Resume    → AI parse confidence (or waiting / failed)
 * 3 AI Match  → match score % (or "pending HR")
 * 4 HR Review → screening → shortlisted
 * 5 Interview → N completed · next scheduled
 * 6 Offer     → offer out / accepted / preboarding
 * Terminal states show a compact banner.
 */
type StageState = 'done' | 'current' | 'pending' | 'fail';
interface ProgressStage {
  key: string;
  label: string;
  state: StageState;
  detail?: string;
}

function MatchRing({ score }: { score: number }) {
  const r = 15;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, score));
  const color = pct >= 70 ? '#059669' : pct >= 40 ? '#d97706' : '#e11d48';
  return (
    <div className="relative w-11 h-11 shrink-0" title={`${pct}% match`}>
      <svg viewBox="0 0 36 36" className="w-11 h-11 -rotate-90">
        <circle cx="18" cy="18" r={r} fill="none" stroke="#e2e8f0" strokeWidth="3.2" />
        <circle cx="18" cy="18" r={r} fill="none" stroke={color} strokeWidth="3.2"
          strokeDasharray={`${(pct / 100) * c} ${c}`} strokeLinecap="round" />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-[10px] font-extrabold text-slate-700">{pct}%</span>
    </div>
  );
}

function ApplicationProgress({ app }: { app: DashboardData['applications'][number] }) {
  const s = app.status;

  // Terminal states — the story is over, show one clear line instead of steps.
  if (s === 'rejected') {
    return (
      <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 flex items-center gap-2.5">
        <FiXCircle className="w-4 h-4 text-rose-500 shrink-0" />
        <div className="min-w-0">
          <p className="text-xs font-bold text-rose-700">Application closed — not selected this time</p>
          {app.aiFeedback?.text && <p className="text-[11px] text-rose-600/90 mt-0.5 line-clamp-2">Feedback from the team is shown below.</p>}
        </div>
      </div>
    );
  }
  if (s === 'talent_pool') {
    return (
      <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 flex items-center gap-2.5">
        <FiTarget className="w-4 h-4 text-emerald-600 shrink-0" />
        <p className="text-xs font-bold text-emerald-700">Kept in the Talent Pool — we&apos;ll reach out when a matching role opens.</p>
      </div>
    );
  }
  if (s === 'hired') {
    return (
      <div className="mt-4 rounded-xl border border-green-200 bg-green-50 px-4 py-3 flex items-center gap-2.5">
        <FiCheckCircle className="w-4 h-4 text-green-600 shrink-0" />
        <p className="text-xs font-bold text-green-700">Congratulations — you were hired! Check the Preboarding tab for your joining steps.</p>
      </div>
    );
  }

  const idxOf = (st: string) => STATUS_STEPS.indexOf(st);
  const currentIdx = idxOf(s) === -1 ? 0 : idxOf(s);
  const at = (i: number): StageState => (i < currentIdx ? 'done' : i === currentIdx ? 'current' : 'pending');
  const fmt = (d?: string | null) => d ? new Date(d).toLocaleDateString('en-US', { day: 'numeric', month: 'short' }) : '';

  const stages: ProgressStage[] = [
    { key: 'applied', label: 'Applied', state: 'done', detail: fmt(app.appliedDate) ? `on ${fmt(app.appliedDate)}` : undefined },
    {
      key: 'resume', label: 'Resume Scan',
      state: app.resumeParseError ? 'fail' : app.resumeConfidence != null ? 'done' : (currentIdx === 0 ? 'current' : 'done'),
      detail: app.resumeParseError ? 'parse issue — re-upload'
        : app.resumeConfidence != null ? `${Math.round(app.resumeConfidence * 100)}% scanned`
        : 'scanning your resume…',
    },
    {
      key: 'match', label: 'AI Match',
      state: app.matchScore != null ? 'done' : 'pending',
      detail: app.matchScore != null ? `${app.matchScore}% fit` : 'pending review',
    },
    {
      key: 'hr', label: 'HR Review', state: at(1),
      detail: s === 'screening' ? 'in review' : s === 'shortlisted' ? 'shortlisted' : s === 'applied' ? 'after AI match' : 'cleared',
    },
    {
      key: 'interview', label: 'Interviews', state: at(2),
      detail: app.nextInterviewAt ? `next: ${fmt(app.nextInterviewAt)}${app.nextInterviewType ? ` · ${app.nextInterviewType}` : ''}`
        : (app.completedInterviews || 0) > 0 ? `${app.completedInterviews} completed`
        : 'not scheduled yet',
    },
    {
      key: 'offer', label: 'Offer', state: at(3),
      detail: ['offered', 'offer_accepted', 'preboarding', 'bgv_in_progress', 'bgv_passed'].includes(s) ? 'in offer stage' : 'final step',
    },
  ];

  const dotCls: Record<StageState, string> = {
    done: 'bg-emerald-500 border-emerald-500 text-white',
    current: 'bg-white border-emerald-500 text-emerald-600 ring-4 ring-emerald-100',
    pending: 'bg-white border-slate-200 text-slate-300',
    fail: 'bg-rose-50 border-rose-300 text-rose-500',
  };
  const lineCls = (i: number) => {
    const nextState = stages[i + 1]?.state;
    return nextState === 'done' || nextState === 'current' ? 'bg-emerald-500' : 'bg-slate-200';
  };

  return (
    <div className="mt-4 rounded-2xl bg-slate-50/80 border border-slate-100 px-4 pt-3.5 pb-3">
      <p className="text-[10px] font-extrabold uppercase tracking-[1px] text-slate-400 mb-3">Application progress</p>
      <ol className="flex items-start" aria-label="Application progress">
        {stages.map((st, i) => (
          <li key={st.key} className="flex-1 min-w-0 relative">
            {i > 0 && <span aria-hidden className={`absolute top-[11px] right-1/2 left-0 h-[2px] ${lineCls(i - 1)}`} />}
            <div className="relative flex flex-col items-center text-center gap-1.5">
              <span className={`w-[24px] h-[24px] rounded-full border-2 flex items-center justify-center z-10 ${dotCls[st.state]}`}>
                {st.state === 'done' ? <FiCheck className="w-3 h-3" /> : st.state === 'fail' ? '!' : st.state === 'current' ? <span className="w-1.5 h-1.5 rounded-full bg-current" /> : null}
              </span>
              <p className={`text-[10.5px] font-bold leading-tight ${st.state === 'pending' ? 'text-slate-400' : st.state === 'fail' ? 'text-rose-500' : 'text-slate-700'}`}>{st.label}</p>
              <p className={`text-[9.5px] leading-tight max-w-[92px] truncate ${st.state === 'pending' ? 'text-slate-300' : 'text-slate-500'}`} title={st.detail}>{st.detail}</p>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

function getAuthHeaders() {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_candidate_token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

function fmtDate(d: string) {
  return new Date(d).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
}

function fmtDateTime(d: string) {
  return new Date(d).toLocaleString('en-US', {
    day: 'numeric', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}

type PortalTab = 'applications' | 'interviews' | 'insights' | 'discover';

export default function CandidateDashboardPage() {
  const router = useRouter();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [portalState, setPortalState] = useState<PortalState | null>(null);
  const [matchingJobs, setMatchingJobs] = useState<MatchingJobsData | null>(null);
  const [matchingJobsLoading, setMatchingJobsLoading] = useState(false);
  const [reuploadingAppId, setReuploadingAppId] = useState<string | null>(null);
  // client-side status filter for the applications list
  const [appFilter, setAppFilter] = useState<'all' | 'active' | 'interviewing' | 'offers' | 'closed'>('all');
  const resumeInputRef = useRef<HTMLInputElement | null>(null);
  // Page-level tabs — keeps the screen focused instead of one endless wall.
  const [tab, setTab] = useState<PortalTab>('applications');
  // Candidate interview acceptance (LOCKED-5) — dashboard quick action
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  const handleAcceptInterview = async (interviewId: string) => {
    setAcceptingId(interviewId);
    try {
      const res = await fetch(`/api/candidate-portal/interviews/${interviewId}/respond`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ action: 'confirm' }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Failed');
      toast.success('Interview accepted! You are confirmed.');
      queueMicrotask(() => { fetchData(); });
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to accept');
    } finally {
      setAcceptingId(null);
    }
  };
  // Scraped external jobs from job portals
  const [scrapedJobs, setScrapedJobs] = useState<Array<{
    id: string;
    title: string;
    company: string;
    location: string;
    source: string;
    url: string;
    matchScore: number;
    postedDate: string;
    description: string;
  }>>([]);
  const [, setScrapedJobsLoading] = useState(false);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch('/api/candidate-portal/dashboard', { headers: getAuthHeaders() });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Failed');
      setData(d);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to load');
      // If unauthorized, send back to login
      if (e instanceof Error && /token|unauthorized|invalid/i.test(e.message)) {
        router.push('/candidate-portal/login');
      }
    } finally {
      setLoading(false);
    }
  }, [router]);

  const fetchMatchingJobs = useCallback(async () => {
    setMatchingJobsLoading(true);
    try {
      const r = await fetch('/api/candidate-portal/matching-jobs', { headers: getAuthHeaders() });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Failed');
      setMatchingJobs(d);
    } catch {
      // Silent — matching jobs is a "nice to have" side section
    } finally {
      setMatchingJobsLoading(false);
    }
  }, []);

  // ─── Fetch scraped external jobs ───
  const fetchScrapedJobs = useCallback(async () => {
    setScrapedJobsLoading(true);
    try {
      const r = await fetch('/api/candidate-portal/matching-jobs?scrape=true', { headers: getAuthHeaders() });
      const d = await r.json();
      if (r.ok && d.scrapedJobs) {
        setScrapedJobs(d.scrapedJobs);
      }
    } catch {
      // Silent — scraped jobs is a "nice to have"
    } finally {
      setScrapedJobsLoading(false);
    }
  }, []);

  useEffect(() => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('tb_candidate_token') : null;
    if (!token) {
      router.push('/candidate-portal/login');
      return;
    }
    queueMicrotask(() => { fetchData(); });
    // Portal shell state (drives the Preboarding tab + awaiting-HR card).
    queueMicrotask(() => { fetchPortalState().then(setPortalState); });
    // Load matching jobs + scraped jobs in parallel
    queueMicrotask(() => { fetchMatchingJobs(); });
    queueMicrotask(() => { fetchScrapedJobs(); });
    // Restore last selected tab (best effort)
    queueMicrotask(() => {
      try {
        const t = window.location.hash.replace('#', '');
        if (['applications', 'interviews', 'insights', 'discover'].includes(t)) setTab(t as PortalTab);
      } catch { /* ignore */ }
    });
  }, [fetchData, fetchMatchingJobs, fetchScrapedJobs, router]);

  const selectTab = (t: PortalTab) => {
    setTab(t);
    try { window.history.replaceState(null, '', `#${t}`); } catch { /* ignore */ }
  };

  // Applications are completed on the job page, where the candidate must
  // explicitly upload a resume and review the form before submission.
  const openJobApplication = (job: MatchingJob) => router.push(`/careers?jobId=${encodeURIComponent(job.id)}`);

  // ─── Resume re-upload ─────────────────────────────────────────────────
  // Triggered by the "Re-upload resume" button on each application row.
  // Opens the file picker, reads the file as a data URL, and POSTs it to
  // /api/candidate-portal/resume/re-upload. On success we refresh both the
  // dashboard data (so insights/skill matrix update) and the matching-jobs
  // data (so internal/external recommendations pick up the new skills).
  const handleReUploadClick = (appId: string) => {
    setReuploadingAppId(appId);
    if (resumeInputRef.current) {
      resumeInputRef.current.dataset.appId = appId;
      resumeInputRef.current.click();
    }
  };

  const handleResumeFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const appId = resumeInputRef.current?.dataset.appId;
    // Reset input value so the same file can be re-selected later
    if (e.target) e.target.value = '';
    if (!file || !appId) {
      setReuploadingAppId(null);
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error('Resume must be under 5 MB');
      setReuploadingAppId(null);
      return;
    }
    const allowed = ['.pdf', '.doc', '.docx', '.rtf', '.txt'];
    if (!allowed.some((ext) => file.name.toLowerCase().endsWith(ext))) {
      toast.error('Resume must be a PDF, DOC, DOCX, RTF, or TXT file');
      setReuploadingAppId(null);
      return;
    }
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(new Error('Failed to read file'));
        reader.readAsDataURL(file);
      });
      const r = await fetch('/api/candidate-portal/resume/re-upload', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          jobApplicationId: appId,
          resumeDataUrl: dataUrl,
          resumeFileName: file.name,
        }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Failed');
      toast.success(d.message || 'Resume updated');
      // Refresh dashboard + matching jobs in parallel
      fetchData();
      fetchMatchingJobs();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to upload resume');
    } finally {
      setReuploadingAppId(null);
    }
  };

  if (loading || !data) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="text-center">
          <div className="w-10 h-10 border-[3px] border-emerald-200 border-t-emerald-600 rounded-full animate-spin mx-auto mb-3" />
          <p className="text-sm text-slate-500">Loading your applications…</p>
        </div>
      </div>
    );
  }

  const { profile, stats, applications, interviews, aiInterviews, resumeInsights, sentiments, skillMatrix, aiSuggestions, learningSuggestions, talentPool, savedJobs, jobAlerts } = data;

  // applications visible under the active status filter
  const filteredApplications = appFilter === 'all'
    ? applications
    : applications.filter(a => appBucket(a.status) === appFilter);

  // Compute interview progress chart data (attended by score)
  const interviewProgress = interviews.attended
    .filter(i => i.score != null || i.aiScore != null)
    .map(i => ({
      label: i.jobTitle.slice(0, 20),
      score: i.score ?? i.aiScore ?? 0,
      type: i.type,
    }))
    .slice(0, 10);

  const TABS: Array<{ key: PortalTab; label: string; icon: React.ReactNode; badge?: number }> = [
    { key: 'applications', label: 'My Applications', icon: <FiBriefcase className="w-3.5 h-3.5" />, badge: applications.length },
    { key: 'interviews', label: 'Interviews', icon: <FiCalendar className="w-3.5 h-3.5" />, badge: interviews.upcoming.length + interviews.attended.length },
    { key: 'insights', label: 'Insights', icon: <FiActivity className="w-3.5 h-3.5" /> },
    { key: 'discover', label: 'Job Matches', icon: <FiSearch className="w-3.5 h-3.5" />, badge: (matchingJobs?.internal.length || 0) + savedJobs.length + jobAlerts.length || undefined },
  ];

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Hidden file input for resume re-upload (one shared input for all apps) */}
      <input
        ref={resumeInputRef}
        type="file"
        accept=".pdf,.doc,.docx,.rtf,.txt,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/rtf,text/plain"
        className="hidden"
        onChange={handleResumeFileChange}
      />
      {/* Shared portal navigation */}
      <CandidatePortalNav state={portalState} active="applications" />

      {/* State banners */}
      {portalState?.preboarding && (
        <div className="max-w-6xl mx-auto w-full px-4 sm:px-6 mt-4">
          <Link href="/candidate-portal/preboarding" className="block rounded-2xl border border-emerald-200 bg-gradient-to-r from-emerald-50 to-teal-50 px-5 py-4 hover:shadow-md transition-shadow">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div>
                <p className="text-sm font-bold text-emerald-800">Your preboarding has been initiated{portalState.preboarding.jobTitle ? ` — ${portalState.preboarding.jobTitle}` : ''}</p>
                <p className="text-xs text-emerald-700 mt-0.5">
                  {portalState.preboarding.submittedAt
                    ? 'Submitted — awaiting HR review. You can track the status in the Preboarding tab.'
                    : portalState.preboarding.correctionPending
                      ? 'HR requested a correction. Please open the Preboarding tab to update the requested details.'
                      : `Complete your joining details${portalState.preboarding.joiningDate ? ` before ${new Date(portalState.preboarding.joiningDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}.`}
                </p>
              </div>
              <span className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold whitespace-nowrap">
                {portalState.preboarding.submittedAt ? 'View status →' : 'Continue preboarding →'}
              </span>
            </div>
          </Link>
        </div>
      )}
      {!portalState?.preboarding && (portalState?.awaitingHR?.length ?? 0) > 0 && (
        <div className="max-w-6xl mx-auto w-full px-4 sm:px-6 mt-4">
          {portalState.awaitingHR.map((aw) => (
            <div key={aw.applicationId} className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-5 mb-3">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                {/* Left: accepted offer summary */}
                <div className="flex items-start gap-4">
                  <span className="w-11 h-11 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                    <FiCheckCircle className="w-5 h-5" />
                  </span>
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">Offer accepted</p>
                    <p className="text-base font-bold text-slate-800 mt-0.5">{aw.jobTitle || aw.position}</p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {aw.acceptedAt ? `Accepted ${new Date(aw.acceptedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}` : 'Offer accepted'}
                      {' · '}<span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-medium"><FiClock className="w-3 h-3" /> Awaiting HR initiation</span>
                    </p>
                    <p className="text-xs text-slate-500 mt-1.5">HR will notify you when preboarding is ready.</p>
                    <Link href="/candidate-portal/offers" className="mt-2.5 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700">
                      <FiFileText className="w-3.5 h-3.5" /> View accepted offer
                    </Link>
                  </div>
                </div>
                {/* Right: What's next stepper */}
                <div className="bg-white rounded-xl border border-slate-200 p-4">
                  <p className="text-xs font-semibold text-slate-700 mb-3">What&apos;s next?</p>
                  <ol className="space-y-3">
                    <li className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded-full bg-emerald-500 text-white flex items-center justify-center shrink-0"><FiCheck className="w-3 h-3" /></span>
                      <div className="min-w-0">
                        <p className="text-[13px] font-medium text-slate-800">Offer accepted</p>
                        <p className="text-[11px] text-slate-500">You have accepted the offer for {aw.jobTitle || aw.position}.</p>
                      </div>
                      <span className="ml-auto text-[10px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 font-semibold shrink-0">Complete</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded-full border-2 border-slate-300 bg-white shrink-0" />
                      <div className="min-w-0">
                        <p className="text-[13px] font-medium text-slate-800">HR initiates preboarding</p>
                        <p className="text-[11px] text-slate-500">Our HR team will set up your preboarding and share the next steps.</p>
                      </div>
                      <span className="ml-auto text-[10px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-semibold shrink-0">Pending</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded-full border-2 border-slate-300 bg-white shrink-0" />
                      <div className="min-w-0">
                        <p className="text-[13px] font-medium text-slate-800">Complete joining information</p>
                        <p className="text-[11px] text-slate-500">Provide your joining details (employment information, documents, and other required details).</p>
                      </div>
                      <span className="ml-auto text-[10px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-semibold shrink-0">Pending</span>
                    </li>
                  </ol>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      {data?.pendingOffer && (
        <div className="max-w-6xl mx-auto w-full px-4 sm:px-6 mt-4">
          <a href={`/offer/${data.pendingOffer.accessToken}`} className="block rounded-2xl border border-emerald-200 bg-gradient-to-r from-emerald-50 to-teal-50 px-5 py-4 hover:shadow-md transition-shadow">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div>
                <p className="text-sm font-bold text-emerald-800">You have an offer for the {data.pendingOffer.position} position!</p>
                <p className="text-xs text-emerald-700 mt-0.5">Review the details and accept securely online{data.pendingOffer.joiningDate ? ` — proposed joining: ${new Date(data.pendingOffer.joiningDate).toLocaleDateString()}` : ''}.</p>
              </div>
              <span className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold">View &amp; Respond →</span>
            </div>
          </a>
        </div>
      )}

      <main className="max-w-6xl mx-auto w-full px-4 sm:px-6 py-6 space-y-6 flex-1 flex flex-col">
        {/* Compact welcome band */}
        <section className="flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3.5 min-w-0">
            <span className="w-11 h-11 rounded-2xl bg-emerald-600 text-white flex items-center justify-center text-base font-bold shrink-0">
              {profile.name.split(/\s+/).map((p) => p[0]).filter(Boolean).slice(0, 2).join('').toUpperCase() || 'C'}
            </span>
            <div className="min-w-0">
              <h1 className="text-lg font-bold text-slate-800 truncate">My Applications</h1>
              <p className="text-xs text-slate-500 truncate">
                {applications.length === 0
                  ? 'Track everything you have applied to.'
                  : `${applications.length} application${applications.length > 1 ? 's' : ''} · ${stats.interviewing} interviewing · ${stats.offered + stats.hired} offer stage`}
              </p>
            </div>
          </div>
          <Link href="/careers" className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 transition-colors shrink-0">
            <FiSearch className="w-3.5 h-3.5" /> Browse Open Jobs
          </Link>
        </section>

        {/* Tab strip */}
        <section>
          <div className="bg-white rounded-2xl border border-slate-200 p-1.5 flex flex-wrap gap-1" role="tablist" aria-label="Dashboard sections">
            {TABS.map(t => (
              <button
                key={t.key}
                role="tab"
                aria-selected={tab === t.key}
                onClick={() => selectTab(t.key)}
                className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                  tab === t.key
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-slate-500 hover:text-emerald-700 hover:bg-emerald-50'
                }`}
              >
                {t.icon}{t.label}
                {typeof t.badge === 'number' && t.badge > 0 && (
                  <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-extrabold ${tab === t.key ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-500'}`}>{t.badge}</span>
                )}
              </button>
            ))}
          </div>
        </section>

        {/* ═══ TAB: My Applications ═══ */}
        {tab === 'applications' && (
          <section className="space-y-4">
            {/* status filter chips */}
            <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter applications">
              {([
                ['all', 'All'],
                ['active', 'In Progress'],
                ['interviewing', 'Interviews'],
                ['offers', 'Offers & Hiring'],
                ['closed', 'Closed'],
              ] as const).map(([key, label]) => {
                const n = applications.filter(a => appBucket(a.status) === key).length;
                if (key !== 'all' && n === 0) return null;
                return (
                  <button
                    key={key}
                    role="tab"
                    aria-selected={appFilter === key}
                    onClick={() => setAppFilter(key)}
                    className={`px-3.5 py-1.5 rounded-full text-[11px] font-bold border transition ${
                      appFilter === key
                        ? 'bg-slate-800 border-slate-800 text-white'
                        : 'bg-white border-slate-200 text-slate-500 hover:border-slate-400'
                    }`}
                  >
                    {label}{key !== 'all' ? ` · ${n}` : ''}
                  </button>
                );
              })}
            </div>

            {applications.length === 0 ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center">
                <span className="w-14 h-14 rounded-2xl bg-emerald-50 text-emerald-500 flex items-center justify-center mx-auto mb-3">
                  <FiBriefcase className="w-6 h-6" />
                </span>
                <p className="text-sm font-bold text-slate-700">No applications yet</p>
                <p className="text-xs text-slate-500 mt-1 mb-4">When you apply to a job it will show up here with live status tracking.</p>
                <Link href="/careers" className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700">
                  Browse open positions <FiArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            ) : filteredApplications.length === 0 ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center">
                <p className="text-xs text-slate-500">No applications in this view.</p>
              </div>
            ) : (
              <div className="space-y-4">
                {filteredApplications.map(app => {
                  const companyInitial = (app.companyName || app.jobTitle || 'J').charAt(0).toUpperCase();
                  return (
                    <div key={app.id} className="bg-white rounded-2xl border border-slate-200 p-5 hover:shadow-md transition-shadow">
                      {/* ── header: company avatar · role · status ── */}
                      <div className="flex items-start gap-4">
                        {app.companyLogo ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={app.companyLogo} alt={`${app.companyName || 'Company'} logo`} className="w-12 h-12 rounded-xl object-cover border border-slate-200 shrink-0" />
                        ) : (
                          <span className="w-12 h-12 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white text-base font-bold flex items-center justify-center shrink-0" aria-hidden>{companyInitial}</span>
                        )}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-start justify-between gap-3 flex-wrap">
                            <div className="min-w-0">
                              <h3 className="text-[15px] font-bold text-slate-800 truncate">{app.jobTitle}</h3>
                              <p className="text-xs text-slate-500 mt-0.5">
                                {app.companyName ? `${app.companyName} · ` : ''}{app.position || app.type}
                              </p>
                            </div>
                            <div className="flex items-center gap-3 shrink-0">
                              {app.matchScore != null && <MatchRing score={app.matchScore} />}
                              <span className={`text-[11px] font-bold px-3 py-1.5 rounded-full border ${STATUS_COLORS[app.status] || 'bg-slate-50 text-slate-600 border-slate-200'}`}>
                                {STATUS_LABELS[app.status] || app.status}
                              </span>
                            </div>
                          </div>
                          {/* meta chips */}
                          <div className="flex flex-wrap items-center gap-1.5 mt-2.5">
                            {app.department && <MetaChip>{app.department}</MetaChip>}
                            {app.location && <MetaChip icon={<FiMapPin className="w-3 h-3" />}>{app.location}</MetaChip>}
                            <MetaChip>{JOB_TYPE_LABELS[app.type] || app.type}</MetaChip>
                            <MetaChip icon={<FiClock className="w-3 h-3" />}>Applied {fmtDate(app.appliedDate)}</MetaChip>
                            {app.expectedSalary && <MetaChip>{app.expectedSalary}</MetaChip>}
                          </div>
                        </div>
                      </div>

                      {/* progress monitor */}
                      <ApplicationProgress app={app} />

                      {/* published AI feedback */}
                      {app.aiFeedback && (
                        <div className="mt-4 bg-emerald-50/70 border border-emerald-200 rounded-xl p-3.5">
                          <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-emerald-700 mb-1.5">
                            <FiMessageCircle /> Feedback from the hiring team
                          </div>
                          <div className="text-xs text-slate-700 whitespace-pre-wrap">{app.aiFeedback.text}</div>
                          <div className="text-[10px] text-slate-400 mt-1.5">{fmtDate(app.aiFeedback.publishedAt)}</div>
                        </div>
                      )}

                      {/* Action row */}
                      <div className="mt-4 pt-3.5 border-t border-slate-100 flex flex-wrap items-center gap-x-5 gap-y-2">
                        <button
                          onClick={() => handleReUploadClick(app.id)}
                          disabled={reuploadingAppId === app.id}
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-emerald-700 disabled:text-slate-400 disabled:cursor-wait transition-colors"
                          title="Replace the resume on file for this application"
                        >
                          <FiUpload className="w-3.5 h-3.5" />
                          {reuploadingAppId === app.id ? 'Uploading…' : 'Re-upload resume'}
                        </button>
                        {!['hired', 'rejected'].includes(app.status) && app.matchScore == null && (
                          <Link href={`/candidate-portal/resume-optimizer?applicationId=${app.id}`} className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 hover:text-emerald-800 transition-colors">
                            <FiZap className="w-3.5 h-3.5" /> Optimize Resume with AI
                          </Link>
                        )}
                        {app.matchScore != null && (
                          <Link href={`/candidate-portal/resume-optimizer?applicationId=${app.id}`} className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 hover:text-emerald-800 transition-colors">
                            <FiZap className="w-3.5 h-3.5" /> Re-optimize Resume (v{app.optimizationVersion || 1})
                          </Link>
                        )}
                        {Boolean(portalState?.preboarding || (portalState?.awaitingHR?.length ?? 0) > 0) && (
                          <Link href="/candidate-portal/preboarding" className="inline-flex items-center gap-1.5 text-xs font-semibold text-violet-700 hover:text-violet-800 transition-colors">
                            <FiShield className="w-3.5 h-3.5" /> Preboarding status
                          </Link>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* ═══ TAB: Interviews ═══ */}
        {tab === 'interviews' && (
          <section className="space-y-5">
            {/* stat cards */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <MiniStat label="Upcoming" value={interviews.upcoming.length} icon={<FiCalendar className="w-4 h-4" />} tone="sky" />
              <MiniStat label="Attended" value={interviews.attended.length} icon={<FiCheckCircle className="w-4 h-4" />} tone="emerald" />
              <MiniStat label="Missed (Manual)" value={interviews.missed.length} icon={<FiXCircle className="w-4 h-4" />} tone="rose" />
              <MiniStat label="AI Interviews Done" value={aiInterviews.completed} icon={<FiZap className="w-4 h-4" />} tone="violet" />
            </div>
            {aiInterviews.missed > 0 && (
              <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 px-4 py-2.5 rounded-xl">
                {aiInterviews.missed} AI interview(s) expired or were disqualified. Check your spam folder for invitations.
              </p>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Upcoming */}
              <div className="bg-white rounded-2xl border border-slate-200 p-5">
                <h3 className="text-sm font-bold text-slate-800 mb-3 flex items-center gap-2"><FiCalendar className="w-4 h-4 text-emerald-600" /> Upcoming Interviews</h3>
                <div className="space-y-2.5">
                  {interviews.upcoming.length === 0 ? (
                    <p className="text-xs text-slate-400 text-center py-6">No upcoming interviews scheduled.</p>
                  ) : (
                    interviews.upcoming.map(iv => (
                      <div key={iv.id} className="rounded-xl border border-slate-200 p-3.5">
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-[13px] font-bold text-slate-800">{iv.jobTitle}</p>
                          {['scheduled', 'rescheduled'].includes(iv.status) && (
                            <span className={`shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full border ${iv.candidateStatus === 'confirmed' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-amber-50 text-amber-700 border-amber-200'}`}>
                              {iv.candidateStatus === 'confirmed' ? 'Accepted' : 'Action needed'}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 uppercase mt-0.5">{iv.type} Interview</p>
                        <p className="text-xs text-slate-700 mt-1">{fmtDateTime(iv.date)}</p>
                        {iv.candidateStatus !== 'confirmed' && ['scheduled', 'rescheduled'].includes(iv.status) && (
                          <div className="mt-2.5">
                            <button
                              onClick={() => handleAcceptInterview(iv.id)}
                              disabled={acceptingId === iv.id}
                              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-50"
                            >
                              <FiCheck className="w-3.5 h-3.5" /> {acceptingId === iv.id ? 'Accepting…' : 'Accept Interview'}
                            </button>
                            <p className="text-[10px] text-amber-600 mt-1">Accept before the deadline — unaccepted interviews are auto-cancelled.</p>
                          </div>
                        )}
                        {iv.meetingUrl && (
                          <a href={iv.meetingUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[11px] text-emerald-600 hover:text-emerald-700 font-semibold mt-1.5">
                            Join meeting <FiArrowRight className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Attended table */}
              <div className="bg-white rounded-2xl border border-slate-200 p-5 overflow-hidden">
                <h3 className="text-sm font-bold text-slate-800 mb-3 flex items-center gap-2"><FiCheckCircle className="w-4 h-4 text-emerald-600" /> Attended Interviews</h3>
                {interviews.attended.length === 0 ? (
                  <p className="text-xs text-slate-400 text-center py-6">No interviews attended yet.</p>
                ) : (
                  <div className="overflow-x-auto -mx-1">
                    <table className="w-full text-xs">
                      <thead className="text-slate-400">
                        <tr>
                          <th className="text-left px-1.5 py-1.5 font-semibold uppercase tracking-wide text-[10px]">Job</th>
                          <th className="text-left px-1.5 py-1.5 font-semibold uppercase tracking-wide text-[10px]">Type</th>
                          <th className="text-left px-1.5 py-1.5 font-semibold uppercase tracking-wide text-[10px]">Date</th>
                          <th className="text-left px-1.5 py-1.5 font-semibold uppercase tracking-wide text-[10px]">Score</th>
                          <th className="text-left px-1.5 py-1.5 font-semibold uppercase tracking-wide text-[10px]">AI</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {interviews.attended.map(iv => (
                          <tr key={iv.id} className="hover:bg-slate-50">
                            <td className="px-1.5 py-2 text-slate-800 font-medium">{iv.jobTitle}</td>
                            <td className="px-1.5 py-2 text-slate-500 uppercase text-[10px]">{iv.type}</td>
                            <td className="px-1.5 py-2 text-slate-600">{fmtDate(iv.date)}</td>
                            <td className="px-1.5 py-2">
                              {iv.score != null ? (
                                <span className={`font-bold ${iv.score >= 80 ? 'text-emerald-600' : iv.score >= 60 ? 'text-amber-600' : 'text-rose-600'}`}>{iv.score}</span>
                              ) : '—'}
                            </td>
                            <td className="px-1.5 py-2">
                              {iv.aiScore != null ? (
                                <span className={`font-bold ${iv.aiScore >= 80 ? 'text-emerald-600' : iv.aiScore >= 60 ? 'text-amber-600' : 'text-rose-600'}`}>{iv.aiScore}</span>
                              ) : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>

            {/* Performance bars */}
            {interviewProgress.length > 0 && (
              <div className="bg-white rounded-2xl border border-slate-200 p-5">
                <h3 className="text-sm font-bold text-slate-800 mb-3.5 flex items-center gap-2"><FiBarChart2 className="w-4 h-4 text-emerald-600" /> Interview Performance</h3>
                <div className="space-y-2.5">
                  {interviewProgress.map((p, i) => (
                    <div key={i} className="flex items-center gap-3">
                      <div className="w-36 text-xs text-slate-600 truncate">{p.label}</div>
                      <div className="flex-1 bg-slate-100 rounded-full h-6 relative overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            p.score >= 80 ? 'bg-emerald-500' :
                            p.score >= 60 ? 'bg-amber-500' : 'bg-rose-500'
                          }`}
                          style={{ width: `${Math.min(100, p.score)}%` }}
                        />
                        <span className="absolute inset-0 flex items-center justify-end pr-2.5 text-[10px] font-bold text-white mix-blend-luminosity">
                          {p.score} · {p.type}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}

        {/* ═══ TAB: Insights ═══ */}
        {tab === 'insights' && (
          <section className="space-y-5">
            {/* AI Suggestions */}
            {aiSuggestions.length > 0 && (
              <div>
                <h3 className="text-sm font-bold text-slate-800 mb-3 flex items-center gap-2"><FiZap className="w-4 h-4 text-emerald-600" /> AI Suggestions</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {aiSuggestions.map((s, i) => (
                    <div key={i} className={`rounded-xl border p-3.5 text-sm ${
                      s.severity === 'warning' ? 'bg-amber-50 border-amber-200' :
                      s.severity === 'error' ? 'bg-rose-50 border-rose-200' :
                      'bg-sky-50 border-sky-200'
                    }`}>
                      <div className="flex items-start gap-2">
                        <FiAlertCircle className={`w-4 h-4 mt-0.5 flex-shrink-0 ${
                          s.severity === 'warning' ? 'text-amber-600' :
                          s.severity === 'error' ? 'text-rose-600' : 'text-sky-600'
                        }`} />
                        <div className="flex-1">
                          {s.jobTitle && <p className="font-bold text-slate-800 text-xs mb-0.5">{s.jobTitle}</p>}
                          <p className="text-slate-700 text-xs leading-relaxed">{s.message}</p>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Resume Insights */}
              <div className="bg-white rounded-2xl border border-slate-200 p-5">
                <h3 className="text-sm font-bold text-slate-800 mb-3 flex items-center gap-2"><FiFileText className="w-4 h-4 text-emerald-600" /> Resume Insights</h3>
                <div className="space-y-2.5">
                  {resumeInsights.length === 0 ? (
                    <p className="text-xs text-slate-400 text-center py-6">No resume parsed yet — re-upload a resume on an application.</p>
                  ) : (
                    resumeInsights.map((ri: any, i) => (
                      <div key={i} className="rounded-xl border border-slate-200 p-3.5">
                        <div className="flex items-center justify-between">
                          <p className="text-xs font-bold text-slate-800">{ri.jobTitle}</p>
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                            ri.confidence > 0.8 ? 'bg-emerald-50 text-emerald-700' :
                            ri.confidence > 0.5 ? 'bg-amber-50 text-amber-700' :
                            'bg-rose-50 text-rose-700'
                          }`}>
                            {(ri.confidence * 100).toFixed(0)}% confidence
                          </span>
                        </div>
                        <div className="mt-2 text-[11px] text-slate-600 space-y-0.5">
                          {ri.parsed?.name && <p><strong>Name:</strong> {ri.parsed.name}</p>}
                          {ri.parsed?.email && <p><strong>Email:</strong> {ri.parsed.email}</p>}
                          {ri.language && <p><strong>Detected language:</strong> {ri.language}</p>}
                          {ri.parsed?.skills && Array.isArray(ri.parsed.skills) && ri.parsed.skills.length > 0 && (
                            <div>
                              <strong>Detected skills:</strong>
                              <div className="flex flex-wrap gap-1 mt-1">
                                {ri.parsed.skills.slice(0, 8).map((s: string, j: number) => (
                                  <span key={j} className="text-[10px] bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded">{s}</span>
                                ))}
                                {ri.parsed.skills.length > 8 && (
                                  <span className="text-[10px] text-slate-500">+{ri.parsed.skills.length - 8} more</span>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                        {ri.parseError && (
                          <p className="text-[10px] text-rose-600 mt-1">Parse error: {ri.parseError}</p>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Skill matrix + sentiment */}
              <div className="space-y-5">
                <div className="bg-white rounded-2xl border border-slate-200 p-5">
                  <h3 className="text-sm font-bold text-slate-800 mb-3 flex items-center gap-2"><FiTarget className="w-4 h-4 text-emerald-600" /> Skill Matrix</h3>
                  {skillMatrix.length === 0 ? (
                    <p className="text-xs text-slate-400 text-center py-6">No skills detected yet. Upload a resume to see your skill matrix.</p>
                  ) : (
                    <div className="space-y-2">
                      {skillMatrix.slice(0, 12).map((s, i) => (
                        <div key={i} className="flex items-center gap-2.5">
                          <div className="w-28 text-[11px] text-slate-700 capitalize truncate">{s.skill.replace(/-/g, ' ')}</div>
                          <div className="flex-1 bg-slate-100 rounded-full h-2.5">
                            <div className="h-full bg-gradient-to-r from-emerald-500 to-teal-500 rounded-full" style={{ width: `${Math.min(100, s.frequency * 25)}%` }} />
                          </div>
                          <span className="text-[10px] text-slate-500 w-8 text-right">{s.frequency}x</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {sentiments.length > 0 && (
                  <div className="bg-white rounded-2xl border border-slate-200 p-5">
                    <h3 className="text-sm font-bold text-slate-800 mb-3">Engagement</h3>
                    <div className="space-y-2.5">
                      {sentiments.map((s, i) => (
                        <div key={i} className="rounded-xl border border-slate-200 p-3.5">
                          <p className="text-xs font-bold text-slate-800">{s.jobTitle}</p>
                          <div className="grid grid-cols-3 gap-2 mt-2 text-center">
                            <div>
                              <p className="text-[9px] uppercase text-slate-400 font-bold">Sentiment</p>
                              <p className={`text-xs font-bold ${s.sentiment === 'positive' ? 'text-emerald-600' : s.sentiment === 'negative' ? 'text-rose-600' : 'text-slate-600'}`}>{s.sentiment}</p>
                            </div>
                            <div>
                              <p className="text-[9px] uppercase text-slate-400 font-bold">Engagement</p>
                              <p className="text-xs font-bold text-slate-800">{s.engagementScore}/100</p>
                            </div>
                            <div>
                              <p className="text-[9px] uppercase text-slate-400 font-bold">Drop-off Risk</p>
                              <p className={`text-xs font-bold ${s.dropoffRisk > 70 ? 'text-rose-600' : s.dropoffRisk > 40 ? 'text-amber-600' : 'text-emerald-600'}`}>{s.dropoffRisk}/100</p>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Learning suggestions */}
            {learningSuggestions.length > 0 && (
              <div>
                <h3 className="text-sm font-bold text-slate-800 mb-3 flex items-center gap-2">
                  <FiBookOpen className="w-4 h-4 text-emerald-600" /> Recommended Learning
                  <span className="text-[10px] font-medium text-slate-400 normal-case">— based on missing skills for jobs you applied to</span>
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {learningSuggestions.map((course, i) => (
                    <a key={i} href={course.url} target="_blank" rel="noopener noreferrer" className="bg-white rounded-xl border border-slate-200 p-3.5 hover:border-emerald-300 hover:shadow-md transition-all">
                      <div className="flex items-start justify-between">
                        <div className="flex-1">
                          <p className="text-xs font-bold text-slate-800">{course.title}</p>
                          <p className="text-[10px] text-slate-500 mt-0.5">{course.provider} · {course.level}</p>
                        </div>
                        <FiTrendingUp className="w-3.5 h-3.5 text-emerald-500 flex-shrink-0" />
                      </div>
                    </a>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}

        {/* ═══ TAB: Job Matches ═══ */}
        {tab === 'discover' && (
          <section className="space-y-5">
            {/* Talent pool / saved / alerts */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {talentPool.length > 0 && (
                <div className="bg-white rounded-2xl border border-slate-200 p-4">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500 mb-2.5 flex items-center gap-1.5"><FiTarget className="w-3.5 h-3.5 text-emerald-500" /> Talent Pool</h3>
                  <div className="space-y-2 max-h-56 overflow-y-auto">
                    {talentPool.map(tp => (
                      <div key={tp.id} className="rounded-xl bg-emerald-50/60 border border-emerald-100 p-3">
                        <div className="text-xs font-bold text-slate-800">{tp.companyName}</div>
                        <p className="text-[11px] text-slate-600 mt-1 line-clamp-2 italic">{tp.message}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {savedJobs.length > 0 && (
                <div className="bg-white rounded-2xl border border-slate-200 p-4">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500 mb-2.5 flex items-center gap-1.5"><FiStar className="w-3.5 h-3.5 text-amber-500" /> Saved Jobs</h3>
                  <div className="space-y-2 max-h-56 overflow-y-auto">
                    {savedJobs.map(s => (
                      <Link key={s.id} href="/careers" className="block rounded-xl border border-slate-200 p-3 hover:border-emerald-300 transition-colors">
                        <div className="text-xs font-bold text-slate-800 truncate">{s.job?.title}</div>
                        <div className="text-[10px] text-slate-500 mt-0.5">{s.job?.department?.company?.name} • {s.job?.location || 'Remote'}</div>
                      </Link>
                    ))}
                  </div>
                </div>
              )}
              {jobAlerts.length > 0 && (
                <div className="bg-white rounded-2xl border border-slate-200 p-4">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500 mb-2.5 flex items-center gap-1.5"><FiZap className="w-3.5 h-3.5 text-amber-500" /> New Job Alerts</h3>
                  <div className="space-y-2 max-h-56 overflow-y-auto">
                    {jobAlerts.map(ja => (
                      <Link key={ja.id} href="/careers" className="block rounded-xl border border-slate-200 p-3 hover:border-emerald-300 transition-colors">
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-slate-800 truncate">{ja.job?.title}</div>
                            <div className="text-[10px] text-slate-500 mt-0.5">{ja.job?.department?.company?.name} • {ja.job?.location || 'Remote'}</div>
                          </div>
                          <span className="text-xs font-extrabold text-emerald-600 shrink-0">{ja.matchScore}%</span>
                        </div>
                      </Link>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Internal matching jobs */}
            <div>
              <h3 className="text-sm font-bold text-slate-800 mb-1.5 flex items-center gap-2">
                <FiBriefcase className="w-4 h-4 text-emerald-600" /> Matching Jobs
                <span className="text-[10px] font-medium text-slate-400 normal-case">— based on the skills detected on your resume</span>
              </h3>
              {matchingJobs && matchingJobs.candidateSkills.length > 0 && (
                <div className="bg-white rounded-xl border border-slate-200 p-3 mb-3 mt-3">
                  <p className="text-[11px] uppercase tracking-wider text-slate-400 font-bold mb-1.5">Your top skills</p>
                  <div className="flex flex-wrap gap-1.5">
                    {matchingJobs.candidateSkills.map((s, i) => (
                      <span key={i} className="text-[11px] bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 rounded-full capitalize">{s}</span>
                    ))}
                  </div>
                  {matchingJobs.candidateLocation && (
                    <p className="text-[10px] text-slate-500 mt-2">Detected location: <span className="font-semibold">{matchingJobs.candidateLocation}</span></p>
                  )}
                </div>
              )}
              {matchingJobsLoading ? (
                <div className="bg-white rounded-xl border border-slate-200 p-6 text-center text-xs text-slate-400">
                  <div className="w-5 h-5 border-2 border-emerald-200 border-t-emerald-600 rounded-full animate-spin mx-auto mb-2" />
                  Finding matching jobs…
                </div>
              ) : matchingJobs && matchingJobs.internal.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 mt-3">
                  {matchingJobs.internal.map((job) => (
                    <div key={job.id} className="bg-white rounded-xl border border-slate-200 p-3.5 hover:shadow-md transition-shadow">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-bold text-slate-800 truncate">{job.title}</p>
                          <p className="text-[11px] text-slate-500 mt-0.5">{job.company} · {job.position}</p>
                          <div className="flex items-center gap-2 mt-1 text-[10px] text-slate-500">
                            {job.location && <span className="flex items-center gap-0.5"><FiMapPin className="w-3 h-3" />{job.location}</span>}
                            <span className="capitalize">· {job.type}</span>
                            {job.experience && <span>· {job.experience}</span>}
                          </div>
                        </div>
                        <div className="text-center flex-shrink-0">
                          <div className="text-[9px] uppercase text-slate-400 font-bold">Match</div>
                          <div className={`text-base font-extrabold ${job.matchScore >= 60 ? 'text-emerald-600' : 'text-amber-600'}`}>{job.matchScore}%</div>
                        </div>
                      </div>
                      {job.matchedSkills.length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-2">
                          {job.matchedSkills.slice(0, 5).map((s, i) => (
                            <span key={i} className="text-[10px] bg-emerald-50 text-emerald-700 px-1.5 py-0.5 rounded capitalize">{s}</span>
                          ))}
                        </div>
                      )}
                      <button
                        onClick={() => openJobApplication(job)}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-white bg-emerald-600 hover:bg-emerald-700 px-3 py-1.5 rounded-lg mt-2.5 transition-colors"
                      >
                        <FiBriefcase className="w-3 h-3" /> View &amp; Apply
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="bg-white rounded-xl border border-slate-200 p-6 text-center text-xs text-slate-500 mt-3">
                  {matchingJobs && matchingJobs.candidateSkills.length === 0
                    ? 'Upload a resume to see matching jobs from our portal.'
                    : 'No new matching jobs from our portal right now. Check the external boards below.'}
                </div>
              )}
            </div>

            {/* Scraped external jobs */}
            {scrapedJobs.length > 0 && (
              <div>
                <h3 className="text-sm font-bold text-slate-800 mb-3 flex items-center gap-2">
                  <FiGlobe className="w-4 h-4 text-sky-500" /> AI-Found External Jobs
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {scrapedJobs.slice(0, 6).map((extJob) => (
                    <div key={extJob.id} className="bg-white rounded-xl border border-sky-200 p-3.5 hover:shadow-md transition-shadow">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-bold text-slate-800 truncate">{extJob.title}</p>
                          <p className="text-[11px] text-slate-500 mt-0.5">{extJob.company}</p>
                          <div className="flex items-center gap-2 mt-1 text-[10px] text-slate-500">
                            {extJob.location && <span className="flex items-center gap-0.5"><FiMapPin className="w-3 h-3" />{extJob.location}</span>}
                            <span>· via {extJob.source}</span>
                          </div>
                        </div>
                        <div className="text-center flex-shrink-0">
                          <div className="text-[9px] uppercase text-slate-400 font-bold">Match</div>
                          <div className={`text-base font-extrabold ${extJob.matchScore >= 60 ? 'text-emerald-600' : 'text-amber-600'}`}>{extJob.matchScore}%</div>
                        </div>
                      </div>
                      <p className="text-[10px] text-slate-600 mt-2 line-clamp-2">{extJob.description}</p>
                      <a href={extJob.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[11px] text-sky-600 hover:text-sky-700 font-bold mt-2.5">
                        View &amp; Apply <FiExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* External job-board deep links */}
            {matchingJobs && matchingJobs.external.length > 0 && (
              <div>
                <h3 className="text-sm font-bold text-slate-800 mb-3 flex items-center gap-2">
                  <FiExternalLink className="w-4 h-4 text-sky-500" /> From other job portals
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {matchingJobs.external.map((board) => (
                    <a key={board.board} href={board.url} target="_blank" rel="noopener noreferrer" className="bg-white rounded-xl border border-slate-200 p-3.5 hover:border-sky-300 hover:shadow-md transition-all flex items-start justify-between gap-2">
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-bold text-slate-800">{board.board}</p>
                        <p className="text-[10px] text-slate-500 mt-0.5">{board.description}</p>
                      </div>
                      <FiExternalLink className="w-3.5 h-3.5 text-sky-500 flex-shrink-0 mt-0.5" />
                    </a>
                  ))}
                </div>
                <p className="text-[10px] text-slate-400 mt-2">
                  These links open directly on each job board&apos;s site with your top skills pre-filled as the search query.
                </p>
              </div>
            )}
          </section>
        )}

      </main>

      {/* Footer — sibling of main so mt-auto pins it to the viewport bottom */}
      <footer className="mt-auto pt-2 pb-4 text-center">
        <p className="text-[11px] text-slate-400">
          Candidate Portal · Powered by 3Boxes HRMS · <Link href="/privacy-policy" className="underline">Privacy Policy</Link>
        </p>
      </footer>
    </div>
  );
}

function MiniStat({ label, value, icon, tone }: { label: string; value: number; icon: React.ReactNode; tone: 'sky' | 'emerald' | 'rose' | 'violet' | 'amber' }) {
  const tones: Record<string, string> = {
    sky: 'bg-sky-50 text-sky-700 border-sky-200',
    emerald: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    rose: 'bg-rose-50 text-rose-700 border-rose-200',
    violet: 'bg-violet-50 text-violet-700 border-violet-200',
    amber: 'bg-amber-50 text-amber-700 border-amber-200',
  };
  return (
    <div className={`rounded-2xl border p-4 ${tones[tone]}`}>
      <div className="flex items-center justify-between">
        <span className="text-2xl font-extrabold">{value}</span>
        <span className="opacity-70">{icon}</span>
      </div>
      <p className="text-[10px] uppercase tracking-wider opacity-80 mt-1 font-bold">{label}</p>
    </div>
  );
}
