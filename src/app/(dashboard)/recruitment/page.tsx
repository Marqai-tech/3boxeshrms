'use client';

import { useEffect, useState, useCallback, Fragment, useMemo, useRef } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { FindCandidates } from '@/components/hrms/find-candidates';
import {
  FiBriefcase,
  FiPlus,
  FiUsers,
  FiMapPin,
  FiCalendar,
  FiX,
  FiStar,
  FiChevronDown,
  FiChevronUp,
  FiEdit2,
  FiTrash2,
  FiFileText,
  FiRefreshCw,
  FiMove,
  FiUpload,
  FiActivity,
  FiMail,
  FiPhone,
  FiAward,
  FiBriefcase as FiWork,
  FiShield,
  FiLock,
  FiBarChart2,
  FiExternalLink,
  FiSearch,
  FiFilter,
  FiEye,
  FiCheckCircle,
  FiTarget,
  FiGrid,
  FiList,
  FiUserCheck,
  FiXCircle,
  FiClock,
  FiAlertTriangle,
  FiRotateCcw,
  FiCheck,
} from 'react-icons/fi';
import toast from 'react-hot-toast';
import { validateEmail, validatePhone, phoneInputFilter } from '@/lib/validators';
import { useAuthStore } from '@/store/authStore';
import { useCompanyContextStore } from '@/store/companyContextStore';
import {
  maskCandidateFields,
  buildPiiMaskTooltip,
  PiiPolicyEntry,
} from '@/lib/pii-mask';

/* ── Types ── */
interface JobPosting {
  id: string;
  title: string;
  position: string;
  location?: string | null;
  type: string;
  experience?: string | null;
  salary?: string | null;
  description: string;
  requirements?: string | null;
  status: string;
  postedDate: string;
  closingDate?: string | null;
  vacancies: number;
  interviewPlan?: string | null;
  jobApprovalStatus?: string | null;
  jobApprovalChain?: string | null;
  jobApprovalRemarks?: string | null;
  jobApprovedAt?: string | null;
  department?: { id: string; name: string } | null;
  applications?: JobApplication[];
  _count?: { applications: number };
}

interface JobApplication {
  id: string;
  candidateName: string;
  candidateEmail: string;
  candidatePhone?: string | null;
  source: string;
  status: string;
  appliedDate: string;
  rating?: number | null;
  expectedSalary?: string | null;
  notes?: string | null;
  resume?: string | null;
  coverLetter?: string | null;
  jobPosting?: { id: string; title: string; departmentId?: string; department?: { id: string; name: string } | null };
  jobPostingId: string;
}

interface ParsedResume {
  name: string;
  email: string;
  phone: string;
  location?: string;
  summary?: string;
  skills: string[];
  education: { institution: string; degree: string; year?: string }[];
  experience: { company: string; role: string; duration: string; description?: string }[];
  certifications: string[];
  languages: string[];
}

interface ResumeParseRow {
  id: string;
  language: string | null;
  parsedData: string;
  confidence: number;
  sourceFormat: string;
  parseError: string | null;
  createdAt: string;
  matchScore?: number | null;
  matchedSkills?: string[];
  unmatchedSkills?: string[];
}

interface SentimentRow {
  id: string;
  sentiment: 'positive' | 'neutral' | 'negative' | 'mixed';
  engagementScore: number;
  dropoffRisk: number;
  rationale: string | null;
  source: string;
  createdAt: string;
}

interface Department { id: string; name: string }

/* ── Helpers ── */
function getAuthHeaders() {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

function formatDate(d: string | null | undefined) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

function getJobStatusBadge(status: string) {
  const map: Record<string, string> = {
    open: 'thb-badge thb-badge-success',
    closed: 'thb-badge thb-badge-error',
    on_hold: 'thb-badge thb-badge-warning',
    filled: 'thb-badge thb-badge-info',
  };
  const labels: Record<string, string> = { open: 'Open', closed: 'Closed', on_hold: 'On Hold', filled: 'Filled' };
  return { className: map[status] || 'thb-badge thb-badge-info', label: labels[status] || status };
}

/* Approval badge for a job posting — mirrors the requisition approval
 * vocabulary: pending → tier_<n>_approved → approved | rejected | returned. */
function getJobApprovalBadge(job: { status?: string | null; jobApprovalStatus?: string | null }) {
  const s = String(job.jobApprovalStatus || '');
  const tierMatch = s.match(/^tier_(\d+)_approved$/);
  if (job.status !== 'pending_approval' && !['pending', 'returned', 'rejected', 'approved'].includes(s) && !tierMatch) return null;
  if (s === 'returned') return { className: 'thb-badge thb-badge-error', label: 'Returned' };
  if (s === 'rejected') return { className: 'thb-badge thb-badge-error', label: 'Rejected' };
  if (s === 'approved') return { className: 'thb-badge thb-badge-success', label: 'Approved' };
  if (tierMatch) return { className: 'thb-badge thb-badge-info', label: `Tier ${tierMatch[1]} approved` };
  return { className: 'thb-badge thb-badge-warning', label: 'Pending Approval' };
}

function getAppStatusBadge(status: string) {
  const map: Record<string, string> = {
    applied: 'thb-badge thb-badge-info',
    screening: 'bg-teal-50 text-teal-700 thb-badge',
    shortlisted: 'bg-violet-50 text-violet-700 thb-badge',
    interview: 'bg-amber-50 text-amber-700 thb-badge',
    interview_completed: 'bg-violet-50 text-violet-700 thb-badge',
    offered: 'thb-badge thb-badge-success',
    offer_accepted: 'bg-indigo-50 text-indigo-700 thb-badge',
    offer_declined: 'bg-red-50 text-red-700 thb-badge',
    offer_expired: 'bg-slate-100 text-slate-700 thb-badge',
    preboarding: 'bg-sky-50 text-sky-700 thb-badge',
    bgv_in_progress: 'bg-orange-50 text-orange-700 thb-badge',
    bgv_passed: 'bg-emerald-50 text-emerald-700 thb-badge',
    hired: 'bg-emerald-50 text-emerald-700 thb-badge',
    rejected: 'thb-badge thb-badge-error',
  };
  const labels: Record<string, string> = { applied: 'Applied', screening: 'Screening', shortlisted: 'Shortlisted', interview: 'Interview', interview_completed: 'Interview Completed', offered: 'Offered', offer_accepted: 'Offer Accepted', offer_declined: 'Offer Declined', offer_expired: 'Offer Expired', preboarding: 'Preboarding', bgv_in_progress: 'BGV In Progress', bgv_passed: 'BGV Passed', hired: 'Hired', rejected: 'Rejected' };
  return { className: map[status] || 'thb-badge thb-badge-info', label: labels[status] || status };
}

function getSentimentBadge(s: SentimentRow | null | undefined) {
  if (!s) return { className: 'bg-slate-100 text-slate-500 px-2 py-0.5 rounded-full text-[10px] font-semibold', label: 'No sentiment', title: 'No sentiment analysis run yet' };
  const map: Record<string, string> = {
    positive: 'bg-emerald-100 text-emerald-700',
    neutral: 'bg-slate-100 text-slate-600',
    negative: 'bg-red-100 text-red-700',
    mixed: 'bg-amber-100 text-amber-700',
  };
  const label = `${s.sentiment} · ${s.engagementScore}/100`;
  return {
    className: `${map[s.sentiment] || map.neutral} px-2 py-0.5 rounded-full text-[10px] font-semibold`,
    label,
    title: s.rationale || `Engagement ${s.engagementScore}, dropoff risk ${s.dropoffRisk}`,
  };
}

function formatTimestamp(sec: number | null | undefined) {
  if (sec === null || sec === undefined) return '—';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const _formatTimestamp = formatTimestamp;

function getJobTypeBadge(type: string) {
  const map: Record<string, { className: string; label: string }> = {
    'full-time': { className: 'bg-emerald-50 text-emerald-700 border border-emerald-200', label: 'Full-time' },
    'part-time': { className: 'bg-sky-50 text-sky-700 border border-sky-200', label: 'Part-time' },
    'contract': { className: 'bg-amber-50 text-amber-700 border border-amber-200', label: 'Contract' },
    'internship': { className: 'bg-teal-50 text-teal-700 border border-teal-200', label: 'Internship' },
  };
  return map[type] || { className: 'bg-slate-50 text-slate-700 border border-slate-200', label: type };
}

function getInitials(name: string) {
  return name.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2);
}

function getAvatarColor(name: string) {
  const colors = [
    'bg-rose-100 text-rose-700',
    'bg-emerald-100 text-emerald-700',
    'bg-amber-100 text-amber-700',
    'bg-sky-100 text-sky-700',
    'bg-teal-100 text-teal-700',
    'bg-pink-100 text-pink-700',
    'bg-teal-100 text-teal-700',
    'bg-orange-100 text-orange-700',
  ];
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
  return colors[Math.abs(hash) % colors.length];
}

function getAvatarGradient(name: string) {
  const gradients = [
    'from-rose-400 to-rose-600',
    'from-emerald-400 to-emerald-600',
    'from-amber-400 to-amber-600',
    'from-sky-400 to-sky-600',
    'from-teal-400 to-teal-600',
    'from-pink-400 to-pink-600',
    'from-teal-400 to-teal-600',
    'from-orange-400 to-orange-600',
  ];
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
  return gradients[Math.abs(hash) % gradients.length];
}

/* ── Sample / Demo Data removed — data comes from API only ── */

const initialJobForm = {
  title: '',
  departmentId: '',
  position: '',
  location: '',
  workMode: 'hybrid',
  type: 'full-time',
  experience: '',
  salary: '',
  description: '',
  requirements: '',
  vacancies: '1',
  closingDate: '',
  status: 'open',
  interviewPlan: '[{"name":"Technical Interview Round 1","type":"technical"},{"name":"Technical Interview Round 2","type":"technical"},{"name":"HR Interview Round 3","type":"hr"}]',
};

type InterviewPlanRow = { name: string; type: 'technical' | 'hr' | 'ai' | 'client' };
function parseInterviewPlan(value: string): InterviewPlanRow[] {
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed.map((r: any) => ({ name: String(r?.name || ''), type: r?.type === 'offline_panel' ? 'client' : ['technical', 'hr', 'ai', 'client'].includes(r?.type) ? r.type : 'technical' }));
  } catch { /* use default */ }
  return [];
}
function serializeInterviewPlan(rows: InterviewPlanRow[]) { return JSON.stringify(rows.map((row, i) => ({ sequence: i + 1, ...row }))); }

/* Shape of a fully-approved requisition row as returned by /api/requisitions.
   Used by the "From Requisition" sub-tab inside the Jobs tab. */
type ApprovedRequisition = {
  id: string;
  requisitionId: string;
  departmentId?: string;
  positionTitle?: string | null;
  department?: { id: string; name: string; code?: string | null } | null;
  designation?: { id: string; title: string } | null;
  numberOfOpenings: number;
  employmentType: string;
  priority: string;
  skillsRequired?: string | null;
  experienceRequired?: string | null;
  qualification?: string | null;
  salaryBudget?: string | null;
  expectedJoiningDate?: string | null;
  interviewPlan?: string | null;
  status: string;
  jobPostingId?: string | null;
};

/* Convert a requisition's interview plan JSON into the job form's plan JSON.
   Same round schema, but falls back to the default 3-round plan when the
   requisition has no usable rounds stored. */
function requisitionPlanToJobForm(value: string | null | undefined): string {
  try {
    const parsed = typeof value === 'string' && value.trim() ? JSON.parse(value) : null;
    if (Array.isArray(parsed) && parsed.length > 0) {
      const rows: InterviewPlanRow[] = parsed
        .map((r: any) => ({
          name: String(r?.name || ''),
          type: r?.type === 'offline_panel' ? 'client' : (['technical', 'hr', 'ai', 'client'].includes(r?.type) ? r.type : 'technical'),
        }))
        .filter((r: InterviewPlanRow) => r.name.trim().length > 0);
      if (rows.length > 0) return serializeInterviewPlan(rows);
    }
  } catch { /* fall through to the default plan */ }
  return initialJobForm.interviewPlan;
}

const initialAppForm = {
  jobPostingId: '',
  candidateName: '',
  candidateEmail: '',
  candidatePhone: '',
  expectedSalary: '',
  source: 'website',
};

/* ═══════════════════════════════════════════════════════════════ */
/* InterviewSyncView — candidates in 'interview' status synced    */
/* with the Interview table (round + type + panel + date).        */
/* ═══════════════════════════════════════════════════════════════ */
function InterviewSyncView({ applications, jobPostings, departments, loading }: {
  applications: JobApplication[];
  jobPostings: JobPosting[];
  departments: Department[];
  loading: boolean;
}) {
  const [interviews, setInterviews] = useState<any[]>([]);
  const [loadingInts, setLoadingInts] = useState(true);

  useEffect(() => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
    if (!token) { setLoadingInts(false); return; }
    fetch('/api/interviews?limit=100', { headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` } })
      .then(r => r.ok ? r.json() : { data: [] })
      .then(d => setInterviews(d.data || []))
      .catch(() => setInterviews([]))
      .finally(() => setLoadingInts(false));
  }, []);

  // Map of jobApplicationId → interviews array (latest first)
  const interviewsByApp = useMemo(() => {
    const m = new Map<string, any[]>();
    for (const i of interviews) {
      const arr = m.get(i.jobApplicationId) || [];
      arr.push(i);
      m.set(i.jobApplicationId, arr);
    }
    return m;
  }, [interviews]);

  // Candidates in 'interview' status
  const interviewCandidates = applications.filter(a => a.status === 'interview');

  const typeLabels: Record<string, string> = {
    ai: 'AI Interview', technical: 'Technical', hr: 'HR', offline_panel: 'Panel',
  };
  const interviewDisplayLabel = (type: string, round?: number | null) =>
    `${typeLabels[type] || type || 'Interview'} — Round ${round && round > 0 ? round : 1}`;
  const typeColors: Record<string, string> = {
    ai: 'bg-violet-50 text-violet-700 border-violet-200',
    technical: 'bg-blue-50 text-blue-700 border-blue-200',
    hr: 'bg-amber-50 text-amber-700 border-amber-200',
    offline_panel: 'bg-cyan-50 text-cyan-700 border-cyan-200',
  };

  return (
    <div className="thb-card p-4 space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-bold text-thb-text-primary">Interview Sync</h2>
          <p className="text-sm text-thb-text-secondary mt-0.5">
            Candidates currently in &quot;Interview&quot; stage — synced with the Interview table.
            Shows round number + interview type (HR / Technical / AI).
          </p>
        </div>
        <span className="text-xs font-semibold px-3 py-1.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">
          {interviewCandidates.length} in interview stage
        </span>
      </div>

      {loading || loadingInts ? (
        <div className="p-8 text-center text-sm text-thb-text-muted">Loading interviews...</div>
      ) : interviewCandidates.length === 0 ? (
        <div className="p-10 text-center">
          <FiCalendar className="w-10 h-10 text-thb-text-muted mx-auto mb-3" />
          <p className="text-thb-text-secondary font-medium">No candidates in interview stage</p>
          <p className="text-xs text-thb-text-muted mt-1">
            Move candidates to the &quot;Interview&quot; stage in the pipeline to see them here with their scheduled interview details.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-thb-border bg-slate-50/80">
                <th className="text-left px-4 py-3 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">Candidate</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">Applied Role</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">Department</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">Round</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">Type</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">Scheduled Date</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">Panel</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">Status</th>
              </tr>
            </thead>
            <tbody>
              {interviewCandidates.map(app => {
                const appInterviews = interviewsByApp.get(app.id) || [];
                const latest = appInterviews[0];
                const job = jobPostings.find(j => j.id === app.jobPostingId);
                const dept = departments.find(d => d.id === job?.department?.id);
                const initials = getInitials(app.candidateName);
                return (
                  <tr key={app.id} className="border-b border-thb-border/50 hover:bg-slate-50/50 transition-colors">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <div className="w-8 h-8 rounded-full bg-gradient-to-br from-amber-400 to-orange-500 flex items-center justify-center text-white text-xs font-bold">
                          {initials}
                        </div>
                        <div>
                          <p className="text-sm font-medium text-thb-text-primary">{app.candidateName || 'Unknown'}</p>
                          <p className="text-xs text-thb-text-muted">{app.candidateEmail}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-sm text-thb-text-secondary">{app.jobPosting?.title || '—'}</td>
                    <td className="px-4 py-3 text-sm text-thb-text-secondary">{dept?.name || '—'}</td>
                    <td className="px-4 py-3">
                      {latest?.round ? (
                        <span className="inline-flex px-2 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-700">
                          Round {latest.round}
                        </span>
                      ) : appInterviews.length > 0 ? (
                        <span className="inline-flex px-2 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-700">
                          Round {appInterviews.length}
                        </span>
                      ) : (
                        <span className="text-xs text-thb-text-muted">Not scheduled yet</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {latest?.type ? (
                        <span className={`inline-flex px-2 py-1 rounded-full text-xs font-semibold border ${typeColors[latest.type] || 'bg-slate-100 text-slate-700 border-slate-200'}`}>
                          {interviewDisplayLabel(latest.type, latest.round || appInterviews.length)}
                        </span>
                      ) : (
                        <span className="text-xs text-thb-text-muted">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-sm text-thb-text-secondary whitespace-nowrap">
                      {latest?.date ? (
                        <>
                          {new Date(latest.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                          {latest.time && <span className="text-thb-text-muted ml-1">{latest.time}</span>}
                        </>
                      ) : (
                        <span className="text-xs text-thb-text-muted">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-sm text-thb-text-secondary">
                      {latest?.panelMembers && latest.panelMembers.length > 0 ? (
                        <div className="flex items-center gap-1">
                          <span>{latest.panelMembers.length} panelist{latest.panelMembers.length !== 1 ? 's' : ''}</span>
                          <div className="flex -space-x-1">
                            {latest.panelMembers.slice(0, 3).map((pm: any, i: number) => (
                              <div key={i} className="w-6 h-6 rounded-full bg-teal-100 text-teal-700 flex items-center justify-center text-[10px] font-bold border-2 border-white" title={pm.name}>
                                {(pm.name || '?').charAt(0).toUpperCase()}
                              </div>
                            ))}
                          </div>
                        </div>
                      ) : (
                        <span className="text-xs text-thb-text-muted">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {latest ? (
                        <span className={`inline-flex px-2 py-1 rounded-full text-xs font-medium capitalize ${
                          latest.status === 'scheduled' ? 'bg-amber-50 text-amber-700' :
                          latest.status === 'completed' ? 'bg-emerald-50 text-emerald-700' :
                          latest.status === 'cancelled' ? 'bg-red-50 text-red-700' :
                          'bg-slate-100 text-slate-700'
                        }`}>
                          {latest.status}
                        </span>
                      ) : (
                        <span className="text-xs text-thb-text-muted">No interview scheduled</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════ */
/* ResumeFilterView — filter bar (type/role/department) + resume   */
/* list for all candidates who applied for jobs.                   */
/* ═══════════════════════════════════════════════════════════════ */
function ResumeFilterView({ applications, jobPostings, departments, loading, search, setSearch }: {
  applications: JobApplication[];
  jobPostings: JobPosting[];
  departments: Department[];
  loading: boolean;
  search: string;
  setSearch: (s: string) => void;
}) {
  const [typeFilter, setTypeFilter] = useState<string>('');
  const [roleFilter, setRoleFilter] = useState<string>('');
  const [deptFilter, setDeptFilter] = useState<string>('');
  const [resumeDataByApp, setResumeDataByApp] = useState<Record<string, { skills: string[]; matchScore: number; matchedSkills: string[]; unmatchedSkills: string[]; confidence: number; sourceFormat: string }>>({});
  const [loadingResumes, setLoadingResumes] = useState(true);
  const [expandedApp, setExpandedApp] = useState<string | null>(null);
  const [expandedDetails, setExpandedDetails] = useState<Record<string, any>>({});

  // Fetch parsed resume data for each application
  // Also fetch the raw resume file URL for apps that don't have a parsed resume.
  useEffect(() => {
    if (loading || applications.length === 0) {
      setLoadingResumes(false);
      return;
    }
    let cancelled = false;
    setLoadingResumes(true);
    const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
    const headers = { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
    Promise.all(
      applications.map(app =>
        fetch(`/api/ats/parse-resume?jobApplicationId=${app.id}`, { headers })
          .then(r => r.ok ? r.json() : null)
          .then(d => ({ appId: app.id, data: d, rawResume: app.resume }))
          .catch(() => ({ appId: app.id, data: null, rawResume: app.resume }))
      )
    ).then(results => {
      if (cancelled) return;
      const map: Record<string, any> = {};
      for (const r of results) {
        // Include apps that have EITHER a parsed resume OR a raw resume file URL
        const hasParse = r.data && r.data.parse;
        const hasRawResume = r.rawResume;
        if (hasParse || hasRawResume) {
          map[r.appId] = {
            skills: r.data?.parsedData?.skills || [],
            matchScore: r.data?.matchScore ?? 0,
            matchedSkills: r.data?.matchedSkills || [],
            unmatchedSkills: r.data?.unmatchedSkills || [],
            confidence: r.data?.parse?.confidence ?? 0,
            sourceFormat: r.data?.parse?.sourceFormat || (hasRawResume ? 'file' : 'unknown'),
            rawResumeUrl: r.rawResume || null,
            parseId: r.data?.parse?.id || null,
          };
        }
      }
      setResumeDataByApp(map);
      setLoadingResumes(false);
    });
    return () => { cancelled = true; };
  }, [applications, loading]);

  // Distinct list of roles (job titles) and types from jobPostings
  const roles = useMemo(() => {
    const s = new Set<string>();
    for (const j of jobPostings) if (j.title) s.add(j.title);
    return Array.from(s).sort();
  }, [jobPostings]);
  const types = useMemo(() => {
    const s = new Set<string>();
    for (const j of jobPostings) if (j.type) s.add(j.type);
    return Array.from(s).sort();
  }, [jobPostings]);

  // Only show applications that HAVE a parsed resume
  const filtered = useMemo(() => {
    return applications.filter(a => {
      // Must have a parsed resume to show in this view
      if (!resumeDataByApp[a.id]) return false;
      if (search) {
        const q = search.toLowerCase();
        const matches = (a.candidateName || '').toLowerCase().includes(q) ||
                        (a.candidateEmail || '').toLowerCase().includes(q) ||
                        (resumeDataByApp[a.id].skills || []).some(s => s.toLowerCase().includes(q));
        if (!matches) return false;
      }
      // Look up the full job posting to get type/department
      const job = jobPostings.find(j => j.id === a.jobPostingId);
      if (typeFilter && (job?.type || '') !== typeFilter) return false;
      if (roleFilter && (job?.title || '') !== roleFilter) return false;
      if (deptFilter && (job?.department?.id || '') !== deptFilter) return false;
      return true;
    });
  }, [applications, jobPostings, search, typeFilter, roleFilter, deptFilter, resumeDataByApp]);

  const getInitialsLocal = (name: string) =>
    (name || '?').split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2);

  const toggleExpand = async (appId: string) => {
    if (expandedApp === appId) {
      setExpandedApp(null);
      return;
    }
    setExpandedApp(appId);
    if (!expandedDetails[appId]) {
      const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
      const headers = { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
      try {
        const r = await fetch(`/api/ats/parse-resume?jobApplicationId=${appId}`, { headers });
        if (r.ok) {
          const d = await r.json();
          setExpandedDetails(prev => ({ ...prev, [appId]: d }));
        }
      } catch { /* non-fatal */ }
    }
  };

  return (
    <div className="space-y-4">
      {/* Filter Bar */}
      <div className="thb-card p-4">
        <div className="flex flex-col lg:flex-row lg:items-center gap-3">
          <div className="relative flex-1 min-w-0">
            <FiSearch className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-thb-text-muted" />
            <input
              type="text"
              placeholder="Search by candidate name, email, or skill..."
              value={search}
              onChange={e => setSearch(e.target.value)}
              className="w-full pl-10 pr-4 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400"
            />
          </div>
          <select
            value={typeFilter}
            onChange={e => setTypeFilter(e.target.value)}
            className="px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400 bg-white min-w-[140px]"
          >
            <option value="">All Types</option>
            {types.map(t => <option key={t} value={t}>{t}</option>)}
          </select>
          <select
            value={roleFilter}
            onChange={e => setRoleFilter(e.target.value)}
            className="px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400 bg-white min-w-[180px]"
          >
            <option value="">All Roles</option>
            {roles.map(r => <option key={r} value={r}>{r}</option>)}
          </select>
          <select
            value={deptFilter}
            onChange={e => setDeptFilter(e.target.value)}
            className="px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400 bg-white min-w-[160px]"
          >
            <option value="">All Departments</option>
            {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
          {(typeFilter || roleFilter || deptFilter) && (
            <button
              onClick={() => { setTypeFilter(''); setRoleFilter(''); setDeptFilter(''); }}
              className="px-3 py-2.5 rounded-lg border border-thb-border text-xs font-medium text-thb-text-secondary hover:bg-slate-50 transition-colors"
            >
              Clear
            </button>
          )}
          <span className="text-xs text-thb-text-muted ml-auto">
            {filtered.length} of {Object.keys(resumeDataByApp).length} parsed resumes
          </span>
        </div>
      </div>

      {/* Resume List */}
      <div className="thb-card overflow-hidden">
        {loading || loadingResumes ? (
          <div className="p-10 text-center text-sm text-thb-text-muted">Loading resumes...</div>
        ) : filtered.length === 0 ? (
          <div className="p-12 text-center">
            <FiFileText className="w-12 h-12 text-thb-text-muted mx-auto mb-3" />
            <p className="text-thb-text-secondary font-medium">
              {Object.keys(resumeDataByApp).length === 0
                ? 'No parsed resumes yet'
                : 'No resumes match your filters'}
            </p>
            <p className="text-sm text-thb-text-muted mt-1">
              {Object.keys(resumeDataByApp).length === 0
                ? 'Upload resumes from the Find Candidates view (expand a candidate row → Upload & Parse).'
                : 'Try adjusting your filters or search.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-thb-border bg-slate-50/80">
                  <th className="text-left px-4 py-3 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">Candidate</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">Applied Role</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">Department</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">Skills</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">Match</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">Status</th>
                  <th className="text-right px-4 py-3 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">Action</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map(app => {
                  const initials = getInitialsLocal(app.candidateName);
                  const job = jobPostings.find(j => j.id === app.jobPostingId);
                  const dept = departments.find(d => d.id === job?.department?.id);
                  const resume = resumeDataByApp[app.id];
                  const matchScore = resume?.matchScore ?? 0;
                  const skills = resume?.skills || [];
                  return (
                    <>
                      <tr key={app.id} className="border-b border-thb-border/50 hover:bg-slate-50/50 transition-colors">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <div className="w-8 h-8 rounded-full bg-gradient-to-br from-teal-400 to-cyan-500 flex items-center justify-center text-white text-xs font-bold">
                              {initials}
                            </div>
                            <div>
                              <p className="text-sm font-medium text-thb-text-primary">{app.candidateName || 'Unknown'}</p>
                              <p className="text-xs text-thb-text-muted">{app.candidateEmail}</p>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-sm text-thb-text-secondary">{job?.title || app.jobPosting?.title || '—'}</td>
                        <td className="px-4 py-3 text-sm text-thb-text-secondary">{dept?.name || job?.department?.name || '—'}</td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap gap-1 max-w-[300px]">
                            {skills.slice(0, 4).map((s, i) => {
                              const isMatched = (resume?.matchedSkills || []).some(m => m.toLowerCase() === s.toLowerCase());
                              return (
                                <span key={i} className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${isMatched ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>
                                  {s}
                                </span>
                              );
                            })}
                            {skills.length > 4 && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] text-thb-text-muted">+{skills.length - 4} more</span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <span className={`inline-flex px-2 py-1 rounded-full text-xs font-bold border ${
                            matchScore >= 75 ? 'bg-emerald-50 text-emerald-700 border-emerald-200' :
                            matchScore >= 50 ? 'bg-amber-50 text-amber-700 border-amber-200' :
                            'bg-rose-50 text-rose-700 border-rose-200'
                          }`}>
                            ★ {matchScore}%
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <span className="inline-flex px-2 py-1 rounded-full text-xs font-medium bg-slate-100 text-slate-700 capitalize">
                            {app.status || 'applied'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="flex items-center justify-end gap-2">
                            {/* Download raw resume file (PDF/DOCX) if available */}
                            {resume?.rawResumeUrl && (
                              <a
                                href={resume.rawResumeUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 text-xs font-medium hover:bg-emerald-100 transition-colors"
                                title="Download resume file (PDF/DOCX)"
                              >
                                <FiUpload className="w-3.5 h-3.5 rotate-180" />
                                Download
                              </a>
                            )}
                            {/* View parsed resume details */}
                            {resume?.parseId && (
                              <button
                                onClick={() => toggleExpand(app.id)}
                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-teal-50 text-teal-700 text-xs font-medium hover:bg-teal-100 transition-colors"
                              >
                                <FiFileText className="w-3.5 h-3.5" />
                                {expandedApp === app.id ? 'Hide' : 'View'}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                      {expandedApp === app.id && expandedDetails[app.id] && (
                        <tr className="bg-slate-50/40">
                          <td colSpan={7} className="px-6 py-5">
                            <div className="space-y-4">
                              {/* Match summary */}
                              <div className="flex items-center gap-4">
                                <div>
                                  <p className="text-xs font-semibold text-thb-text-muted uppercase">Match Score</p>
                                  <p className={`text-2xl font-bold ${matchScore >= 75 ? 'text-emerald-600' : matchScore >= 50 ? 'text-amber-600' : 'text-rose-600'}`}>{matchScore}%</p>
                                </div>
                                <div>
                                  <p className="text-xs font-semibold text-thb-text-muted uppercase">Confidence</p>
                                  <p className="text-sm font-medium text-thb-text-primary">{Math.round((expandedDetails[app.id].parse?.confidence ?? 0) * 100)}%</p>
                                </div>
                                <div>
                                  <p className="text-xs font-semibold text-thb-text-muted uppercase">Source</p>
                                  <p className="text-sm font-medium text-thb-text-primary capitalize">{expandedDetails[app.id].parse?.sourceFormat || '—'}</p>
                                </div>
                                <div>
                                  <p className="text-xs font-semibold text-thb-text-muted uppercase">Language</p>
                                  <p className="text-sm font-medium text-thb-text-primary">{expandedDetails[app.id].parse?.language || '—'}</p>
                                </div>
                              </div>
                              {/* All skills with match/unmatch tags */}
                              <div>
                                <p className="text-xs font-semibold text-thb-text-muted uppercase mb-2">All Skills ({skills.length})</p>
                                <div className="flex flex-wrap gap-1.5">
                                  {skills.map((s, i) => {
                                    const isMatched = (resume?.matchedSkills || []).some(m => m.toLowerCase() === s.toLowerCase());
                                    const isUnmatched = (resume?.unmatchedSkills || []).some(m => m.toLowerCase() === s.toLowerCase());
                                    return (
                                      <span key={i} className={`px-2 py-0.5 rounded-full text-xs font-medium border ${
                                        isMatched ? 'bg-emerald-50 text-emerald-700 border-emerald-200' :
                                        isUnmatched ? 'bg-rose-50 text-rose-600 border-rose-200' :
                                        'bg-sky-50 text-sky-700 border-sky-100'
                                      }`}>
                                        {isMatched && '✓ '}{isUnmatched && '✗ '}{s}
                                      </span>
                                    );
                                  })}
                                </div>
                                <p className="text-[11px] text-thb-text-muted mt-2">
                                  <span className="text-emerald-600 font-medium">{(resume?.matchedSkills || []).length} matched</span>
                                  {' · '}
                                  <span className="text-rose-600 font-medium">{(resume?.unmatchedSkills || []).length} not in job reqs</span>
                                </p>
                              </div>
                              {/* Job requirements */}
                              {job?.requirements && (
                                <div>
                                  <p className="text-xs font-semibold text-thb-text-muted uppercase mb-1">Job Requirements</p>
                                  <p className="text-sm text-thb-text-secondary bg-white p-3 rounded border border-thb-border">{job.requirements}</p>
                                </div>
                              )}
                              {/* Parsed summary */}
                              {expandedDetails[app.id].parsedData?.summary && (
                                <div>
                                  <p className="text-xs font-semibold text-thb-text-muted uppercase mb-1">Resume Summary</p>
                                  <p className="text-sm text-thb-text-secondary bg-white p-3 rounded border border-thb-border">{expandedDetails[app.id].parsedData.summary}</p>
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════ */
/* KanbanPipelineView — drag-and-drop candidate cards between     */
/* 6 funnel stages. Calls onMove(appId, newStatus) on drop, which */
/* routes to the existing PATCH /api/recruitment/[id] endpoint    */
/* (which fires email notifications + in-app notifications).      */
/* ═══════════════════════════════════════════════════════════════ */
function KanbanPipelineView({ applications, onMove, isAdmin, onSchedule }: {
  applications: JobApplication[];
  onMove: (appId: string, overrideStatus?: string) => Promise<void>;
  isAdmin: boolean;
  /** Opens the Schedule Interview modal in the parent — the department is auto-selected from the candidate's job there. */
  onSchedule: (app: JobApplication) => void;
}) {
  const [draggedAppId, setDraggedAppId] = useState<string | null>(null);
  const [dragOverCol, setDragOverCol] = useState<string | null>(null);
  const [pendingMove, setPendingMove] = useState<{ appId: string; fromStatus: string; toStatus: string; candidateName: string } | null>(null);
  const [moving, setMoving] = useState(false);

  const columns = [
    { key: 'applied', label: 'Sourced', color: 'bg-blue-500', headerBg: 'bg-blue-50', headerText: 'text-blue-700', border: 'border-blue-200', dragBorder: 'border-blue-400' },
    { key: 'screening', label: 'Screening', color: 'bg-cyan-500', headerBg: 'bg-cyan-50', headerText: 'text-cyan-700', border: 'border-cyan-200', dragBorder: 'border-cyan-400' },
    { key: 'shortlisted', label: 'Shortlisted', color: 'bg-violet-500', headerBg: 'bg-violet-50', headerText: 'text-violet-700', border: 'border-violet-200', dragBorder: 'border-violet-400' },
    { key: 'interview', label: 'Interview', color: 'bg-amber-500', headerBg: 'bg-amber-50', headerText: 'text-amber-700', border: 'border-amber-200', dragBorder: 'border-amber-400' },
    { key: 'offered', label: 'Offer', color: 'bg-emerald-500', headerBg: 'bg-emerald-50', headerText: 'text-emerald-700', border: 'border-emerald-200', dragBorder: 'border-emerald-400' },
    { key: 'hired', label: 'Hired', color: 'bg-green-600', headerBg: 'bg-green-50', headerText: 'text-green-700', border: 'border-green-200', dragBorder: 'border-green-400' },
  ];

  const handleDragStart = (e: React.DragEvent, appId: string) => {
    if (!isAdmin) { e.preventDefault(); return; }
    setDraggedAppId(appId);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', appId);
  };

  const handleDragOver = (e: React.DragEvent, colKey: string) => {
    if (!isAdmin) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverCol !== colKey) setDragOverCol(colKey);
  };

  const handleDragLeave = () => {
    setDragOverCol(null);
  };

  const handleDrop = (e: React.DragEvent, toStatus: string) => {
    if (!isAdmin) return;
    e.preventDefault();
    const appId = draggedAppId || e.dataTransfer.getData('text/plain');
    setDragOverCol(null);
    setDraggedAppId(null);
    if (!appId) return;
    const app = applications.find(a => a.id === appId);
    if (!app || app.status === toStatus) return;
    // Show confirmation dialog
    setPendingMove({
      appId,
      fromStatus: app.status,
      toStatus,
      candidateName: app.candidateName || 'Unknown',
    });
  };

  const confirmMove = async () => {
    if (!pendingMove) return;
    setMoving(true);
    try {
      await onMove(pendingMove.appId, pendingMove.toStatus);
      toast.success(`${pendingMove.candidateName} moved to ${columns.find(c => c.key === pendingMove.toStatus)?.label || pendingMove.toStatus}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to move candidate');
    } finally {
      setMoving(false);
      setPendingMove(null);
    }
  };

  const cancelMove = () => {
    setPendingMove(null);
  };

  const getStatusLabel = (key: string) => columns.find(c => c.key === key)?.label || key;

  return (
    <div className="thb-card p-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between mb-4 gap-2">
        <div>
          <h2 className="text-lg font-bold text-thb-text-primary">Recruitment Pipeline</h2>
          <p className="text-xs text-thb-text-secondary mt-0.5">
            {isAdmin
              ? 'Drag candidate cards between columns to change their stage. Email notifications fire automatically on move.'
              : 'View-only — only HR/Admins can move candidates between stages.'}
          </p>
        </div>
        <span className="text-xs text-thb-text-secondary">
          {applications.length} candidate{applications.length !== 1 ? 's' : ''} total
        </span>
      </div>
      <div className="overflow-x-auto pb-2">
        <div className="flex gap-3 min-w-max">
          {columns.map((col) => {
            const colCandidates = applications.filter(a => a.status === col.key);
            const isDragOver = dragOverCol === col.key;
            return (
              <div
                key={col.key}
                className={`w-64 shrink-0 rounded-xl border-2 bg-white transition-colors ${isDragOver ? col.dragBorder : col.border + ' border-dashed'}`}
                onDragOver={(e) => handleDragOver(e, col.key)}
                onDragLeave={handleDragLeave}
                onDrop={(e) => handleDrop(e, col.key)}
              >
                <div className={`px-3 py-2.5 rounded-t-xl ${col.headerBg} border-b ${col.border}`}>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className={`w-2 h-2 rounded-full ${col.color}`} />
                      <span className={`text-sm font-semibold ${col.headerText}`}>{col.label}</span>
                    </div>
                    <span className="text-xs font-bold text-thb-text-secondary bg-white px-2 py-0.5 rounded-full border border-thb-border">
                      {colCandidates.length}
                    </span>
                  </div>
                </div>
                <div className={`p-2 space-y-2 min-h-[200px] max-h-[60vh] overflow-y-auto ${isDragOver ? 'bg-slate-50' : ''}`}>
                  {colCandidates.length === 0 ? (
                    <p className="text-center text-xs text-thb-text-muted py-6">
                      {isDragOver ? 'Drop here' : 'No candidates'}
                    </p>
                  ) : (
                    colCandidates.map((app) => {
                      const initials = (app.candidateName || '?').split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2);
                      const isDragging = draggedAppId === app.id;
                      return (
                        <div
                          key={app.id}
                          draggable={isAdmin}
                          onDragStart={(e) => handleDragStart(e, app.id)}
                          onDragEnd={() => { setDraggedAppId(null); setDragOverCol(null); }}
                          className={`p-2.5 rounded-lg border bg-white hover:shadow-md transition-all ${isAdmin ? 'cursor-grab active:cursor-grabbing' : 'cursor-default'} ${isDragging ? 'opacity-40 border-teal-400' : 'border-thb-border hover:border-teal-300'}`}
                          title={isAdmin ? 'Drag to change stage' : ''}
                        >
                          <div className="flex items-center gap-2 mb-1.5">
                            <div className="w-7 h-7 rounded-full bg-gradient-to-br from-teal-400 to-cyan-500 flex items-center justify-center text-white text-[10px] font-bold flex-shrink-0">
                              {initials}
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-semibold text-thb-text-primary truncate">{app.candidateName || 'Unknown'}</p>
                              <p className="text-[10px] text-thb-text-secondary truncate">{app.jobPosting?.title || '—'}</p>
                            </div>
                          </div>
                          {app.expectedSalary && (
                            <p className="text-[10px] text-thb-text-muted">Expected: {app.expectedSalary}</p>
                          )}
                          {isAdmin && (
                            <div className="mt-1.5 flex items-center gap-1.5">
                              <p className="text-[9px] text-thb-text-muted/60 flex items-center gap-0.5 flex-1">
                                <FiMove className="w-2.5 h-2.5" /> drag to move
                              </p>
                              {app.status === 'interview' && (
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    // Delegated to the parent: auto-selects the job's department
                                    // and loads the department dropdown + panel list.
                                    onSchedule(app);
                                  }}
                                  onDragStart={(e) => e.preventDefault()}
                                  className="text-[9px] font-semibold text-teal-600 hover:text-teal-700 hover:bg-teal-50 px-1.5 py-0.5 rounded transition-colors flex items-center gap-0.5"
                                  title="Schedule an interview for this candidate"
                                >
                                  <FiClock className="w-2.5 h-2.5" /> Schedule
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Confirmation Modal */}
      {pendingMove && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-md w-full p-6">
            <h3 className="text-lg font-bold text-thb-text-primary mb-2">Confirm Stage Change</h3>
            <p className="text-sm text-thb-text-secondary mb-4">
              Move <span className="font-semibold text-thb-text-primary">{pendingMove.candidateName}</span> from{' '}
              <span className="font-medium text-thb-text-primary">{getStatusLabel(pendingMove.fromStatus)}</span> to{' '}
              <span className="font-medium text-teal-600">{getStatusLabel(pendingMove.toStatus)}</span>?
            </p>
            <p className="text-xs text-thb-text-muted mb-4 bg-slate-50 p-3 rounded-lg">
              ℹ️ Email notifications will be sent to the candidate automatically.
            </p>
            <div className="flex gap-2 justify-end">
              <button
                onClick={cancelMove}
                disabled={moving}
                className="px-4 py-2 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50 disabled:opacity-50 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={confirmMove}
                disabled={moving}
                className="px-4 py-2 rounded-lg bg-teal-600 text-white text-sm font-medium hover:bg-teal-700 disabled:opacity-50 transition-colors flex items-center gap-2"
              >
                {moving ? (
                  <>
                    <FiRefreshCw className="w-3.5 h-3.5 animate-spin" />
                    Moving...
                  </>
                ) : (
                  'Confirm Move'
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════ */
/* ApprovedRequisitionsPanel — sub-tab inside the Jobs tab: fully    */
/* approved requisitions that don't have a job posting yet. Clicking */
/* one opens the Create Job form auto-filled from the requisition.   */
/* ═══════════════════════════════════════════════════════════════ */
function ApprovedRequisitionsPanel({ requisitions, loading, onConvert, onRefresh }: {
  requisitions: ApprovedRequisition[];
  loading: boolean;
  onConvert: (req: ApprovedRequisition) => void;
  onRefresh: () => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      <div className="thb-card p-3">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-thb-text-primary">Approved Requisitions</h2>
            <p className="text-[11px] text-thb-text-muted">Fully approved requisitions ready to become job postings — click one and the job form auto-fills.</p>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-thb-text-muted">{requisitions.length} waiting</span>
            <button type="button" onClick={onRefresh} className="px-3 py-1.5 rounded-lg border border-thb-border text-xs font-semibold text-slate-700 hover:bg-slate-50">Refresh</button>
          </div>
        </div>
      </div>
      {loading ? (
        <div className="thb-card p-10 text-center text-sm text-thb-text-muted">Loading approved requisitions…</div>
      ) : requisitions.length === 0 ? (
        <div className="thb-card p-10 text-center">
          <p className="text-sm font-semibold text-thb-text-primary">No approved requisitions waiting</p>
          <p className="mt-1 text-xs text-thb-text-muted">Requisitions appear here once they are fully approved in the Requisitions module and don't have a job posting yet.</p>
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {requisitions.map((req) => {
            const role = req.positionTitle || req.designation?.title || 'Untitled position';
            return (
              <div key={req.id} className="thb-card flex flex-col gap-3 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold tracking-wide text-teal-700">{req.requisitionId}</p>
                    <h3 className="truncate text-sm font-bold text-thb-text-primary">{role}</h3>
                    <p className="truncate text-xs text-thb-text-muted">{req.department?.name || 'Department'}{req.designation?.title ? ` · ${req.designation.title}` : ''}</p>
                  </div>
                  <span className="shrink-0 rounded-full bg-emerald-50 px-2.5 py-1 text-[10px] font-bold text-emerald-700 ring-1 ring-emerald-200">Approved</span>
                </div>
                <div className="flex flex-wrap gap-1.5 text-[10px] font-semibold">
                  <span className="rounded-full bg-slate-100 px-2 py-1 text-slate-700">{req.numberOfOpenings} opening(s)</span>
                  <span className="rounded-full bg-slate-100 px-2 py-1 capitalize text-slate-700">{req.employmentType}</span>
                  <span className="rounded-full bg-amber-50 px-2 py-1 capitalize text-amber-700">{req.priority} priority</span>
                  {req.experienceRequired && <span className="rounded-full bg-slate-100 px-2 py-1 text-slate-700">Exp: {req.experienceRequired}</span>}
                  {req.salaryBudget && <span className="rounded-full bg-slate-100 px-2 py-1 text-slate-700">Budget: {req.salaryBudget}</span>}
                  {req.expectedJoiningDate && <span className="rounded-full bg-slate-100 px-2 py-1 text-slate-700">Join by {String(req.expectedJoiningDate).split('T')[0]}</span>}
                </div>
                {req.skillsRequired && <p className="text-xs leading-5 text-slate-600"><b className="text-slate-800">Skills:</b> {req.skillsRequired}</p>}
                <button type="button" onClick={() => onConvert(req)} className="mt-auto inline-flex items-center justify-center gap-2 rounded-lg bg-teal-600 px-3 py-2 text-xs font-bold text-white transition hover:bg-teal-700">
                  Create Job from Requisition
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ── Component ── */
export default function RecruitmentPage() {
  const { user } = useAuthStore();
  // HR/admin roles — matches the canonical HR_ROLES list (src/lib/preboarding.ts)
  // and roleAccess isHRRole(). The previous narrow list hid the Create Job /
  // Create Job Posting buttons from company_hr_admin, hr_admin and hrhead, so
  // real HR users could not open the posting wizard at all.
  const isAdmin = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin', 'hrhead'].includes(user?.role || '');
  const scopeQuery = useCompanyContextStore(s => s.scopeQuery);
  const selectedTenantId = useCompanyContextStore(s => s.selectedTenantId);

  // ── URL-driven tab + visibility (sidebar deep links) ──
  // ?tab=jobs|candidates|analytics → initial active tab
  // ?single=jobs|candidates|analytics → show ONLY that tab button (hide others)
  // ?view=kanban|resumes|submissions → hint for the candidates view mode
  const searchParams = useSearchParams();
  const urlTab = (searchParams?.get('tab') as 'jobs' | 'candidates' | 'analytics' | null) || null;
  const urlSingle = (searchParams?.get('single') as 'jobs' | 'candidates' | 'analytics' | null) || null;
  const urlView = searchParams?.get('view') || null; // 'kanban' | 'resumes' | 'submissions'

  const [activeTab, setActiveTab] = useState<'jobs' | 'candidates' | 'analytics'>(
    urlTab === 'candidates' ? 'candidates' : urlTab === 'analytics' ? 'analytics' : 'jobs'
  );

  // Sync activeTab when URL ?tab= changes (e.g. user clicks a different sidebar item)
  useEffect(() => {
    if (urlTab === 'candidates') setActiveTab('candidates');
    else if (urlTab === 'analytics') setActiveTab('analytics');
    else if (urlTab === 'jobs') setActiveTab('jobs');
  }, [urlTab]);

  // Determine which tab buttons to render.
  // - If ?single=X is set → render ONLY that tab.
  // - Else (Recruitment sidebar, default) → render jobs + analytics (candidates is hidden,
  //   it's now reached via the dedicated "Find Candidates" sidebar item).
  const visibleTabs: Array<{ key: 'jobs' | 'candidates' | 'analytics'; label: string; icon: typeof FiBriefcase }> = useMemo(() => {
    if (urlSingle === 'jobs') {
      return [{ key: 'jobs', label: 'Jobs', icon: FiBriefcase }];
    }
    if (urlSingle === 'candidates') {
      return [{ key: 'candidates', label: 'Candidates', icon: FiUsers }];
    }
    if (urlSingle === 'analytics') {
      return [{ key: 'analytics', label: 'Analytics', icon: FiBarChart2 }];
    }
    // Default (Recruitment sidebar item): jobs + analytics only (no candidates)
    return [
      { key: 'jobs', label: 'Jobs', icon: FiBriefcase },
      { key: 'analytics', label: 'Analytics', icon: FiBarChart2 },
    ];
  }, [urlSingle]);
  const [jobPostings, setJobPostings] = useState<JobPosting[]>([]);
  const [applications, setApplications] = useState<JobApplication[]>([]);
  const [loading, setLoading] = useState(true);
  const [departments, setDepartments] = useState<Department[]>([]);

  // "From Requisition" sub-tab inside the Jobs tab
  const [jobsSubTab, setJobsSubTab] = useState<'list' | 'requisitions'>('list');
  const [approvedRequisitions, setApprovedRequisitions] = useState<ApprovedRequisition[]>([]);
  const [loadingApprovedReqs, setLoadingApprovedReqs] = useState(false);
  // Requisition driving the open job form (set by "Create Job from Requisition")
  const [jobRequisitionId, setJobRequisitionId] = useState<string | null>(null);

  // Filters
  const [jobSearch, setJobSearch] = useState('');
  const [jobTypeFilter, setJobTypeFilter] = useState('');
  const [jobStatusFilter, setJobStatusFilter] = useState('');
  const [jobDeptFilter, setJobDeptFilter] = useState('');
  const [candidateSearch, setCandidateSearch] = useState('');
  const [candidateStatusFilter, setCandidateStatusFilter] = useState('');
  const [candidateViewMode, setCandidateViewMode] = useState<'list' | 'grid'>('list');

  // Job form state
  const [showJobForm, setShowJobForm] = useState(false);
  const [editingJobId, setEditingJobId] = useState<string | null>(null);
  const [jobForm, setJobForm] = useState(initialJobForm);
  const [jobFormStep, setJobFormStep] = useState(1);
  const [hiringTeamEnabled, setHiringTeamEnabled] = useState(true);
  const [hiringTeam, setHiringTeam] = useState<Array<{ id: string; name: string; role: string; round?: number }>>([]);
  // Employees of the job form's selected department — the Hiring Team picker's
  // source. (The old picker read `panelMembers`, which is only populated by the
  // Schedule Interview modal, so inside the job form the dropdown was empty.)
  const [jobTeamMembers, setJobTeamMembers] = useState<Array<{ id: string; name: string; department: string }>>([]);
  // ─── Simplified job form (Description & Requirements step) ───
  // Skills are kept as editable chips; on save they are written as the first
  // "Key Skills:" line of the requirements field (single column, no schema
  // change) and parsed back out when the posting is opened for editing.
  const [jobSkills, setJobSkills] = useState<string[]>([]);
  const [skillInput, setSkillInput] = useState('');
  // Full-screen candidate-view preview opened from step 4 ("Apply Now (Preview)").
  const [showJobPreview, setShowJobPreview] = useState(false);
  // ─── Job posting approval (mirrors the requisition approval flow) ───
  // GET /api/recruitment/job-approval returns the approver queue with a
  // per-row canApprove flag; it drives the inline Approve / Reject /
  // Return for Changes buttons on pending postings.
  const [jobApprovalQueue, setJobApprovalQueue] = useState<Array<{ id: string; canApprove: boolean; jobApprovalStatus: string; currentTier: { label?: string; approverType?: string; index: number; total: number } | null }>>([]);
  const [jobActionBusy, setJobActionBusy] = useState(false);
  // Approval context of the posting open in the edit form — when it was
  // returned for correction the form shows the reason banner and
  // "Resubmit for Approval" (same UX as the requisition return flow).
  const [editingJobApproval, setEditingJobApproval] = useState<{ status: string | null; remarks: string | null }>({ status: null, remarks: null });

  const parseSkillsFromRequirements = (requirements: string): { skills: string[]; rest: string } => {
    const lines = String(requirements || '').split('\n');
    const first = (lines[0] || '').trim();
    if (/^key skills\s*:/i.test(first)) {
      const skills = first.replace(/^key skills\s*:/i, '').split(',').map(s => s.trim()).filter(Boolean);
      return { skills, rest: lines.slice(1).join('\n').replace(/^\n+/, '') };
    }
    return { skills: [], rest: String(requirements || '') };
  };
  const buildRequirementsWithSkills = (skills: string[], requirements: string): string => {
    const { rest } = parseSkillsFromRequirements(requirements);
    return skills.length > 0 ? `Key Skills: ${skills.join(', ')}\n${rest}`.trim() : rest;
  };
  const addSkill = () => {
    const value = skillInput.trim();
    if (!value) return;
    setJobSkills(list => (list.some(s => s.toLowerCase() === value.toLowerCase()) ? list : [...list, value]));
    setSkillInput('');
  };

  // Load the department's employees for the Hiring Team picker whenever the
  // job form is open AND a department is chosen. Clearing on close / empty
  // department keeps the dropdown from showing stale options. The employees
  // API supports ?departmentId= and requires the same Bearer auth as every
  // other call in this file (getAuthHeaders). Response: { employees: [...] }
  // with firstName/lastName/email and department: { id, name } per row.
  useEffect(() => {
    if (!showJobForm || !jobForm.departmentId) { setJobTeamMembers([]); return; }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/employees?departmentId=${encodeURIComponent(jobForm.departmentId)}&limit=200`, { headers: getAuthHeaders() });
        if (!res.ok) throw new Error(`Employees fetch failed with status ${res.status}`);
        const data = await res.json();
        const rows: any[] = Array.isArray(data?.employees) ? data.employees : [];
        if (cancelled) return;
        setJobTeamMembers(rows.map((e: any) => ({
          id: e.id,
          name: e.name || [e.firstName, e.lastName].filter(Boolean).join(' ') || e.email,
          department: e.department?.name || e.department || '',
        })));
      } catch (err) {
        console.warn('[recruitment] Failed to load department employees for hiring team:', err);
        if (!cancelled) setJobTeamMembers([]);
      }
    })();
    return () => { cancelled = true; };
  }, [showJobForm, jobForm.departmentId]);

  const [submittingJob, setSubmittingJob] = useState(false);
  const [resettingCandidate, setResettingCandidate] = useState(false);

  const handleResetTestCandidate = async () => {
    const email = window.prompt('Enter the test candidate email whose recruitment, offer, preboarding, employee and user data must be deleted:')?.trim().toLowerCase();
    if (!email) return;
    const confirmation = window.prompt(`This permanently deletes ALL data for ${email} (applications, offers, preboarding, BGV, interviews, employee record, HR history and the login user). Type DELETE ${email} to confirm:`);
    if (confirmation !== `DELETE ${email}`) { toast.error('Confirmation did not match. Nothing was deleted.'); return; }
    setResettingCandidate(true);
    try {
      // Carry the company-switcher scope so a super admin wipes the SAME
      // tenant database the data lives in (mirrors the departments route).
      const sq = scopeQuery();
      const res = await fetch(`/api/recruitment/test-candidate-reset${sq ? `?${sq}` : ''}`, { method: 'DELETE', headers: getAuthHeaders(), body: JSON.stringify({ email, confirmation }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Reset failed');
      const deleted: Record<string, number> = data.deleted || {};
      const failed: Record<string, string> = data.failed || {};
      const total = Object.values(deleted).reduce((a, b) => a + Number(b), 0);
      const summary = Object.entries(deleted).map(([t, n]) => `${t}×${n}`).join(', ');
      const failedTables = Object.keys(failed);
      if (failedTables.length) {
        toast.error(`${total} records deleted for ${email}, but these tables failed: ${failedTables.join(', ')}. Run the delete again to retry.`);
      } else if (summary) {
        toast.success(`Deleted ${total} records for ${email} (${summary})`);
      } else {
        toast.success(`No records found for ${email} — nothing to delete`);
      }
      fetchData();
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Reset failed'); }
    finally { setResettingCandidate(false); }
  };

  // Application form state
  const [showAppForm, setShowAppForm] = useState(false);
  const [appForm, setAppForm] = useState(initialAppForm);
  const [submittingApp, setSubmittingApp] = useState(false);

  // Application edit state (inline status change)
  const [editingAppId, setEditingAppId] = useState<string | null>(null);
  const [editAppStatus, setEditAppStatus] = useState('');

  // Task 167: Interview scheduling state
  const [scheduleAppId, setScheduleAppId] = useState<string | null>(null);
  const [scheduleAppDept, setScheduleAppDept] = useState<string>('');
  // Department-dropdown list for the schedule-interview modal. Lets the user
  // switch which department to draw panel members from (defaults to the job's
  // own department). Loaded on first modal open.
  const [modalDepartments, setModalDepartments] = useState<Array<{ id: string; name: string; companyName?: string }>>([]);
  const [modalDepartmentsLoaded, setModalDepartmentsLoaded] = useState(false);
  const [interviewForm, setInterviewForm] = useState({
    type: 'technical', date: '', time: '10:00', duration: 60, location: '', meetingUrl: '',
  });
  const [panelMembers, setPanelMembers] = useState<Array<{id: string; userId: string; name: string; email: string; designation: string; department: string; role: string; availability: string; reason: string; conflictTime: string}>>([]);
  const [selectedPanelIds, setSelectedPanelIds] = useState<string[]>([]); // user IDs
  const [loadingPanel, setLoadingPanel] = useState(false);
  const [schedulingInterview, setSchedulingInterview] = useState(false);

  // Task 167: Schedule interview handler
  const handleScheduleInterview = async () => {
    if (!scheduleAppId || !interviewForm.date) { toast.error('Date is required'); return; }
    // RD-018 fix: Validate date is not in the past
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const selectedDate = new Date(interviewForm.date);
    if (selectedDate < today) { toast.error('Interview date cannot be in the past'); return; }
    if (!scheduleAppDept) { toast.error('Please select a department'); return; }
    if (selectedPanelIds.length === 0) { toast.error('Select at least one panel member'); return; }
    // Task 167: BLOCK Busy/On Leave from being selected (not just warn)
    const unavailableMembers = selectedPanelIds.filter(uid => {
      const m = panelMembers.find(p => p.userId === uid);
      return m && (m.availability === 'Busy' || m.availability === 'On Leave');
    });
    if (unavailableMembers.length > 0) {
      const names = unavailableMembers.map(uid => panelMembers.find(p => p.userId === uid)?.name).join(', ');
      toast.error(`Cannot select unavailable members: ${names}. Please remove them and try again.`);
      return;
    }
    setSchedulingInterview(true);
    try {
      const res = await fetch('/api/interviews', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          jobApplicationId: scheduleAppId,
          type: interviewForm.type,
          date: interviewForm.date,
          time: interviewForm.time,
          duration: Number(interviewForm.duration) || 60,
          location: interviewForm.location || undefined,
          meetingUrl: interviewForm.meetingUrl || undefined,
          panelMemberIds: selectedPanelIds, // send user IDs, not emails
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to schedule interview');
      toast.success(`Interview scheduled — ${selectedPanelIds.length} panel member(s) notified`);
      setScheduleAppId(null);
      setSelectedPanelIds([]);
      setPanelMembers([]);
      setInterviewForm({ type: 'technical', date: '', time: '10:00', duration: 60, location: '', meetingUrl: '' });
      fetchData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to schedule interview');
    } finally {
      setSchedulingInterview(false);
    }
  };

  // Task 167: Fetch panel members with availability when date/time changes.
  // Date is now OPTIONAL — the list populates as soon as a department is
  // selected, and date/time changes only refresh availability badges.
  const fetchPanelAvailability = useCallback(async () => {
    if (!scheduleAppDept) { setPanelMembers([]); return; }
    setLoadingPanel(true);
    try {
      const params = new URLSearchParams({
        departmentId: scheduleAppDept,
        duration: String(interviewForm.duration || 60),
        interviewType: interviewForm.type,
      });
      // Date and time are optional — when omitted, the API returns the
      // department's employees with availability='No Date Set' so the user
      // can see the list before picking a date.
      if (interviewForm.date) {
        params.set('date', interviewForm.date);
        if (interviewForm.time) params.set('time', interviewForm.time);
      }
      const res = await fetch(`/api/interviews/panel-availability?${params}`, { headers: getAuthHeaders() });
      if (res.ok) {
        const data = await res.json();
        setPanelMembers(data.employees || []);
      }
    } catch { /* non-fatal */ }
    finally { setLoadingPanel(false); }
  }, [scheduleAppDept, interviewForm.date, interviewForm.time, interviewForm.duration, interviewForm.type]);

  useEffect(() => {
    if (scheduleAppId && scheduleAppDept) {
      fetchPanelAvailability();
    } else {
      setPanelMembers([]);
    }
  }, [scheduleAppId, scheduleAppDept, interviewForm.date, interviewForm.time, interviewForm.duration, interviewForm.type, fetchPanelAvailability]);

  // Load the full department list for the modal dropdown. Fires once per
  // recruitment-page mount (idempotent — `modalDepartmentsLoaded` guards a
  // refetch). Falls back to the in-page `departments` state already built
  // from jobPostings if the API call fails.
  //
  // C-31: pass scopeQuery() so non-admins (or admins who have picked a
  // company in the switcher) only see their own company's departments. For
  // tenant_admins with NO company selected, scopeQuery is empty — in that
  // case we also pass `noDedupe=1` so ALL departments from ALL companies
  // are returned (the dropdown shows "Department — CompanyName" labels,
  // so duplicates are visually distinguishable). Without `noDedupe`, the
  // server-side dedup would silently keep only the first row per name —
  // which might NOT be the company HR is trying to schedule panel members
  // for (e.g. "Software Development — Acme Global" would be hidden behind
  // "Software Development — Marqaitech"). With noDedupe, HR sees all of
  // them and can pick the right one. The panel-availability API then
  // filters by the selected dept's ID, so only employees of THAT
  // company's department are returned (Manoj + Siraj for Acme Global's
  // Software Development, for example).
  const fetchModalDepartments = useCallback(async () => {
    if (modalDepartmentsLoaded) return;
    try {
      const sq = scopeQuery();
      const scopeParam = sq ? `&${sq}` : '';
      // Same request as the Employee module: company scope + server-side
      // name-dedupe. Other companies' same-named departments must not leak
      // into this dropdown (they caused wrong-department panel links).
      const res = await fetch(`/api/departments?limit=200${scopeParam}`, { headers: getAuthHeaders() });
      if (res.ok) {
        const data = await res.json();
        const list = (data.data || []).map((d: { id: string; name: string; company?: { name?: string } }) => ({
          id: d.id,
          name: d.name,
          companyName: d.company?.name,
        }));
        if (list.length > 0) {
          setModalDepartments(list);
          setModalDepartmentsLoaded(true);
          return;
        }
      }
    } catch { /* non-fatal — fall back to the in-page departments state */ }
    // Fallback: reuse the departments already in scope from jobPostings.
    setModalDepartments(departments.map(d => ({ id: d.id, name: d.name })));
    setModalDepartmentsLoaded(true);
  }, [modalDepartmentsLoaded, departments, scopeQuery]);

  // Delete confirmation
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [expandedJob, setExpandedJob] = useState<string | null>(null);

  /* ─── Job Search Matrix (talent-acquisition candidate shortlisting) ─── */
  const [searchFilters, setSearchFilters] = useState({
    skills: '',
    minExperienceYears: '',
    maxExperienceYears: '',
    minSalary: '',
    maxSalary: '',
    status: '',
    jobPostingId: '',
    q: '',
  });
  const [searchResults, setSearchResults] = useState<{
    candidates: Record<string, unknown>[];
    summary: { totalMatches: number; avgExperienceYears: number; avgExpectedSalaryLpa: number | null; uniqueSkills: string[] };
    filters: Record<string, unknown>;
  } | null>(null);
  const [searching, setSearching] = useState(false);

  const runCandidateSearch = useCallback(async () => {
    setSearching(true);
    try {
      const params = new URLSearchParams();
      if (searchFilters.skills) params.set('skills', searchFilters.skills);
      if (searchFilters.minExperienceYears) params.set('minExperienceYears', searchFilters.minExperienceYears);
      if (searchFilters.maxExperienceYears) params.set('maxExperienceYears', searchFilters.maxExperienceYears);
      if (searchFilters.minSalary) params.set('minSalary', searchFilters.minSalary);
      if (searchFilters.maxSalary) params.set('maxSalary', searchFilters.maxSalary);
      if (searchFilters.status) params.set('status', searchFilters.status);
      if (searchFilters.jobPostingId) params.set('jobPostingId', searchFilters.jobPostingId);
      if (searchFilters.q) params.set('q', searchFilters.q);
      params.set('limit', '100');
      const r = await fetch(`/api/recruitment/candidate-search?${params.toString()}`, { headers: getAuthHeaders() });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Search failed');
      setSearchResults(d);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Search failed');
      setSearchResults(null);
    } finally {
      setSearching(false);
    }
  }, [searchFilters]);

  /* ─── WAVE2-A: PII masking policies (REQ-SEC-REC-03) ─── */
  const [piiPolicies, setPiiPolicies] = useState<PiiPolicyEntry[]>([]);

  const isRecruiterOrAdmin = ['super_admin', 'tenant_admin', 'ceo', 'recruiter', 'recruiter_admin'].includes(user?.role || '');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch('/api/ats/pii-policy', { headers: getAuthHeaders() });
        if (!r.ok) {
          if (!cancelled) setPiiPolicies([]);
          return;
        }
        const d = await r.json();
        if (!cancelled) setPiiPolicies(d.policies || []);
      } catch {
        if (!cancelled) setPiiPolicies([]);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const maskedApplications = useMemo(() => {
    const source = applications;
    if (!source || source.length === 0) return [];
    return source.map(a =>
      maskCandidateFields(
        a as unknown as Record<string, unknown>,
        user?.role,
        piiPolicies,
      ) as unknown as JobApplication & { __piiMaskedFields?: string[] }
    );
  }, [applications, loading, piiPolicies, user?.role]);

  /* ─── WAVE2-C: Resume parser + sentiment state ─── */
  const [expandedAppId, setExpandedAppId] = useState<string | null>(null);
  const [parseByApp, setParseByApp] = useState<Record<string, { parse: ResumeParseRow | null; parsed: ParsedResume | null; loading: boolean }>>({});
  const [sentimentByApp, setSentimentByApp] = useState<Record<string, SentimentRow | null>>({});
  const [parsingAppId, setParsingAppId] = useState<string | null>(null);
  const [runningSentimentAppId, setRunningSentimentAppId] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    try {
      setLoading(true);
      const headers = getAuthHeaders();
      const sq = scopeQuery();
      const [jobsRes] = await Promise.allSettled([
        fetch(`/api/recruitment?limit=50${sq ? `&${sq}` : ''}`, { headers }),
      ]);

      if (jobsRes.status === 'fulfilled' && jobsRes.value.ok) {
        const data = await jobsRes.value.json();
        setJobPostings(data.jobPostings || []);
        // Approver queue for job postings (who can Approve / Reject / Return).
        fetch('/api/recruitment/job-approval', { headers })
          .then(r => (r.ok ? r.json() : null))
          .then(j => setJobApprovalQueue(Array.isArray(j?.pending) ? j.pending : []))
          .catch(() => setJobApprovalQueue([]));
        // NOTE: departments are NOT derived from job postings here — the
        // department dropdowns (Create Job wizard + page filter) load from
        // company master data in the dedicated effect below, exactly like
        // the Employee module.

        const allApps: JobApplication[] = [];
        (data.jobPostings || []).forEach((j: JobPosting) => {
          if (j.applications) {
            // Carry the job's department onto every flattened application — the
            // Schedule Interview modal auto-selects the department from it.
            allApps.push(...j.applications.map(a => ({
              ...a,
              jobPosting: {
                id: j.id,
                title: j.title,
                departmentId: (j as unknown as { departmentId?: string }).departmentId,
                department: (j as unknown as { department?: { id: string; name: string } | null }).department,
              },
            })));
          }
        });
        setApplications(allApps);

        Promise.all(
          allApps.slice(0, 30).map(async (a) => {
            try {
              const r = await fetch(`/api/ats/sentiment?jobApplicationId=${a.id}`, { headers });
              if (!r.ok) return [a.id, null] as const;
              const d = await r.json();
              return [a.id, d.sentiment || null] as const;
            } catch {
              return [a.id, null] as const;
            }
          }),
        ).then((entries) => {
          const map: Record<string, SentimentRow | null> = {};
          entries.forEach(([id, s]) => { map[id] = s; });
          setSentimentByApp(map);
        }).catch(() => { /* ignore */ });
      }
    } catch (err) {
      console.error(err);
      toast.error('Failed to load recruitment data');
    } finally {
      setLoading(false);
    }
  }, [scopeQuery, selectedTenantId]);

  useEffect(() => { queueMicrotask(() => fetchData()); }, [fetchData]);

  /* Departments come ONLY from company master data (Company → Departments)
     via /api/departments — same source, company scope (scopeQuery) and
     server-side name-dedupe as the Employee module dropdown. Never derive
     this list from job postings or employees: those only cover departments
     that already have a posting or a hire, so they diverge from master data
     (that was the source of the "Finance"/"Accounts" mismatch). */
  useEffect(() => {
    queueMicrotask(async () => {
      try {
        const sq = scopeQuery();
        const deptRes = await fetch(`/api/departments?limit=500${sq ? `&${sq}` : ''}`, { headers: getAuthHeaders() });
        if (deptRes.ok) {
          const data = await deptRes.json();
          const list: Department[] = ((data.data || data.departments || []) as Array<{ id: string; name: string }>)
            .filter(d => d?.id && d?.name)
            .map(d => ({ id: d.id, name: d.name }));
          if (list.length > 0) setDepartments(list);
        }
      } catch { /* ignore */ }
    });
  }, [scopeQuery, selectedTenantId]);

  /* Approved requisitions for the "From Requisition" sub-tab inside the Jobs
     tab. Fully approved = approvalStatus 'budget_approved' AND status 'approved'
     (both set together by the approval engine on the final tier). Requisitions
     that already have a jobPostingId were converted — they live in My Jobs. */
  const fetchApprovedRequisitions = useCallback(async () => {
    setLoadingApprovedReqs(true);
    try {
      const sq = scopeQuery();
      const res = await fetch(`/api/requisitions?approvalStatus=budget_approved&status=approved&limit=100${sq ? `&${sq}` : ''}`, { headers: getAuthHeaders() });
      if (res.ok) {
        const data = await res.json();
        const rows: ApprovedRequisition[] = (data.requisitions || []).filter((r: any) => r?.status === 'approved' && !r?.jobPostingId);
        setApprovedRequisitions(rows);
      } else {
        setApprovedRequisitions([]);
      }
    } catch {
      setApprovedRequisitions([]);
    } finally {
      setLoadingApprovedReqs(false);
    }
  }, [scopeQuery, selectedTenantId]);
  // Refresh when the Jobs tab mounts and again whenever the job form closes
  // (a successful save converts one requisition → it disappears from the list).
  useEffect(() => {
    queueMicrotask(() => { fetchApprovedRequisitions(); });
  }, [fetchApprovedRequisitions, showJobForm]);

  // Deep-link from the Requisitions screen: /recruitment?fromRequisition=<id>
  // opens the NEW create-job wizard pre-filled from the approved requisition
  // (replaces the old /job-portal redirect). Runs once per requisition id.
  const fromRequisitionParam = searchParams?.get('fromRequisition') || '';
  useEffect(() => {
    if (!fromRequisitionParam) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/requisitions/${encodeURIComponent(fromRequisitionParam)}`, { headers: getAuthHeaders() });
        if (!res.ok) { toast.error('Requisition not found — open it from Requisitions again'); return; }
        const data = await res.json();
        const r = data?.requisition;
        if (!r || cancelled) return;
        if ((r.approvalStatus || '') !== 'budget_approved' || (r.status || '') !== 'approved') {
          toast.error('Requisition must be fully approved before creating a job posting');
          return;
        }
        if (r.jobPostingId) { toast.error('A job posting was already created from this requisition'); return; }
        setActiveTab('jobs');
        handleCreateJobFromRequisition({
          id: r.id,
          requisitionId: r.requisitionId,
          departmentId: r.departmentId || undefined,
          positionTitle: r.designation?.title || null,
          department: r.department ? { id: r.department.id, name: r.department.name, code: r.department.code ?? null } : null,
          designation: r.designation ? { id: r.designation.id, title: r.designation.title } : null,
          numberOfOpenings: r.numberOfOpenings ?? 1,
          employmentType: r.employmentType || 'full-time',
          priority: r.priority || 'medium',
          skillsRequired: r.skillsRequired ?? null,
          experienceRequired: r.experienceRequired ?? null,
          qualification: r.qualification ?? null,
          salaryBudget: r.salaryBudget ?? null,
          expectedJoiningDate: r.expectedJoiningDate ?? null,
          interviewPlan: r.interviewPlan ?? null,
          status: r.status,
          jobPostingId: r.jobPostingId ?? null,
        });
      } catch {
        toast.error('Failed to load requisition details');
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromRequisitionParam]);

  /* Open Job Form - Add */
  const handleOpenAddJobForm = () => {
    setEditingJobId(null);
    setJobRequisitionId(null);
    setJobForm(initialJobForm);
    setJobFormStep(1);
    setHiringTeam([]);
    setHiringTeamEnabled(true);
    setJobSkills([]);
    setSkillInput('');
    setShowJobForm(true);
    setShowAppForm(false);
    setDeleteConfirmId(null);
    setTimeout(() => document.getElementById('crud-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
  };

  /* Open Job Form - Edit */
  const handleOpenEditJobForm = (job: JobPosting) => {
    setEditingJobId(job.id);
    // Resubmission context: if the posting was returned for correction, the
    // form shows the approver's reason banner and "Resubmit for Approval" —
    // same UX as the requisition return flow.
    setEditingJobApproval({ status: job.jobApprovalStatus || null, remarks: job.jobApprovalRemarks || null });
    // "Key Skills:" chips were stored as the first requirements line — parse
    // them back into the chip editor and keep the remainder as requirements.
    const parsedSkills = parseSkillsFromRequirements(job.requirements || '');
    setJobSkills(parsedSkills.skills);
    setSkillInput('');
    setJobForm({
      title: job.title,
      departmentId: job.department?.id || '',
      position: job.position,
      location: job.location || '',
      workMode: (job as JobPosting & { workMode?: string }).workMode || 'hybrid',
      type: job.type,
      experience: job.experience || '',
      salary: job.salary || '',
      description: job.description,
      requirements: parsedSkills.rest,
      vacancies: String(job.vacancies),
      closingDate: job.closingDate ? job.closingDate.split('T')[0] : '',
      status: job.status || 'open',
      interviewPlan: job.interviewPlan || initialJobForm.interviewPlan,
    });
    // Prefill the saved hiring team (stored as a JSON string column) so the
    // picker shows the existing members and the "Configure team" toggle
    // reflects whether a team was set.
    let parsedHiringTeam: Array<{ id: string; name: string; role: string; round?: number }> = [];
    try {
      const rawTeam = (job as JobPosting & { hiringTeam?: string | null }).hiringTeam;
      const parsed = rawTeam ? (typeof rawTeam === 'string' ? JSON.parse(rawTeam) : rawTeam) : [];
      if (Array.isArray(parsed)) parsedHiringTeam = parsed;
    } catch { /* keep default [] */ }
    setHiringTeam(parsedHiringTeam);
    setHiringTeamEnabled(Array.isArray(parsedHiringTeam) && parsedHiringTeam.length > 0);
    setJobFormStep(1);
    setShowJobForm(true);
    setShowAppForm(false);
    setDeleteConfirmId(null);
    setTimeout(() => document.getElementById('crud-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
  };

  /* Create Job from an approved requisition: auto-fill everything the
     requisition already knows (department, role, skills, experience,
     interview rounds, openings, employment type, salary budget). HR only
     completes the remaining fields (description, location, closing date…).
     The payload carries requisitionId so /api/recruitment links the new
     posting back to the requisition (jobPostingId + status in_progress). */
  const handleCreateJobFromRequisition = (req: ApprovedRequisition) => {
    setEditingJobId(null);
    setJobRequisitionId(req.id);
    const role = req.positionTitle || req.designation?.title || '';
    const experience = req.experienceRequired
      ? (/^\d+(\.\d+)?$/.test(String(req.experienceRequired).trim()) ? `${String(req.experienceRequired).trim()} years` : String(req.experienceRequired))
      : '';
    const requirementParts: string[] = [];
    if (req.qualification) requirementParts.push(`Qualification: ${req.qualification}`);
    const requisitionSkills = String(req.skillsRequired || '')
      .split(/[,;]/).map(s => s.trim()).filter(Boolean);
    setJobSkills(requisitionSkills);
    setSkillInput('');
    setJobForm({
      ...initialJobForm,
      title: role || `${req.department?.name || 'New'} Opening (${req.requisitionId})`,
      departmentId: req.departmentId || req.department?.id || '',
      position: role,
      type: ['full-time', 'part-time', 'contract', 'internship'].includes(req.employmentType) ? req.employmentType : 'full-time',
      experience,
      salary: req.salaryBudget || '',
      vacancies: String(req.numberOfOpenings || 1),
      requirements: requirementParts.join('\n'),
      interviewPlan: requisitionPlanToJobForm(req.interviewPlan),
    });
    setHiringTeam([]);
    setHiringTeamEnabled(true);
    setJobFormStep(1);
    setShowJobForm(true);
    setShowAppForm(false);
    setDeleteConfirmId(null);
    toast.success(`Auto-filled from ${req.requisitionId} — review and complete the remaining fields`);
    setTimeout(() => document.getElementById('crud-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
  };

  const handleCancelJobForm = () => {
    setShowJobForm(false);
    setEditingJobId(null);
    setJobRequisitionId(null);
    setJobForm(initialJobForm);
    setJobFormStep(1);
    setJobSkills([]);
    setSkillInput('');
    setShowJobPreview(false);
    setEditingJobApproval({ status: null, remarks: null });
  };

  const goToNextJobStep = () => {
    if (jobFormStep === 1 && (!jobForm.title.trim() || !jobForm.departmentId)) {
      toast.error('Job title and department are required');
      return;
    }
    if (jobFormStep === 2 && !jobForm.description.trim()) {
      toast.error('Role summary is required');
      return;
    }
    if (jobFormStep === 3) {
      const rounds = parseInterviewPlan(jobForm.interviewPlan);
      if (rounds.length === 0 || rounds.some((round) => !round.name.trim())) {
        toast.error('Add at least one named interview round');
        return;
      }
    }
    setJobFormStep((step) => Math.min(5, step + 1));
  };

  /* Create / Update Job Posting */
  const handleSaveJob = async (statusOverride?: string) => {
    if (!jobForm.title || !jobForm.departmentId || !jobForm.description) {
      toast.error('Please fill in required fields: title, department, description');
      return;
    }
    const interviewRounds = parseInterviewPlan(jobForm.interviewPlan);
    if (interviewRounds.length === 0 || interviewRounds.some(round => !round.name.trim())) {
      toast.error('Add at least one interview round and enter a name for every round');
      return;
    }
    try {
      setSubmittingJob(true);
      // Skills chips are persisted as the leading "Key Skills:" line of the
      // requirements field so the candidate portal shows them without any
      // schema change.
      const payload = { ...jobForm, requirements: buildRequirementsWithSkills(jobSkills, jobForm.requirements), status: statusOverride || jobForm.status, vacancies: parseInt(jobForm.vacancies) || 1, hiringTeam: hiringTeamEnabled ? JSON.stringify(hiringTeam) : '[]', requisitionId: jobRequisitionId || undefined };

      if (editingJobId) {
        const res = await fetch(`/api/recruitment/${editingJobId}`, {
          method: 'PUT',
          headers: getAuthHeaders(),
          body: JSON.stringify(payload),
        });
        if (!res.ok) { const d = await res.json(); throw new Error(d.error || 'Failed'); }
        const saved = await res.json().catch(() => null);
        // Editing a returned/rejected/pending posting resubmits it into the
        // approval chain (API guard) — surface that to the requester.
        toast.success(saved?.resubmitted
          ? 'Job posting resubmitted for approval'
          : (statusOverride === 'on_hold' ? 'Job saved for later' : 'Job posting updated successfully'));
      } else {
        const res = await fetch('/api/recruitment', {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify(payload),
        });
        if (!res.ok) { const d = await res.json(); throw new Error(d.error || 'Failed'); }
        toast.success(statusOverride === 'on_hold' ? 'Job saved for later' : 'Job posting created successfully');
      }
      handleCancelJobForm();
      fetchData();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to save job posting');
    } finally {
      setSubmittingJob(false);
    }
  };

  /* Delete Job Posting */
  const handleDeleteJob = async (id: string) => {
    try {
      setDeleting(true);
      const res = await fetch(`/api/recruitment/${id}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      if (!res.ok) { const d = await res.json(); throw new Error(d.error || 'Failed'); }
      toast.success('Job posting deleted successfully');
      setDeleteConfirmId(null);
      fetchData();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete job posting');
    } finally {
      setDeleting(false);
    }
  };

  /* Approve / Reject / Return a job posting at its current approval tier —
   * same interaction as the requisition approval actions (prompt for the
   * mandatory reason on reject/return). */
  const handleJobApprovalAction = async (jobId: string, action: 'approve' | 'reject' | 'return') => {
    let remarks = '';
    if (action === 'reject') {
      remarks = window.prompt('Rejection reason (required):') || '';
      if (!remarks.trim()) { toast.error('Rejection reason is required'); return; }
    } else if (action === 'return') {
      remarks = window.prompt('Reason for returning (required):') || '';
      if (!remarks.trim()) { toast.error('Reason is required'); return; }
    }
    try {
      setJobActionBusy(true);
      const res = await fetch('/api/recruitment/job-approval', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ jobId, action, remarks: remarks.trim() || undefined }),
      });
      if (!res.ok) { const d = await res.json(); throw new Error(d.error || 'Failed'); }
      const approvalToasts: Record<string, string> = {
        approve: 'Job posting approved',
        reject: 'Job posting rejected',
        return: 'Job posting returned to the requester with your reason',
      };
      toast.success(approvalToasts[action] || `Job posting ${action}`);
      fetchData();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setJobActionBusy(false);
    }
  };

  /* Row-level approval lookup: can the signed-in user act on this posting? */
  const jobApprovalRow = (jobId: string) => jobApprovalQueue.find(x => x.id === jobId) || null;

  /* Open Application Form */
  const handleOpenApplyForm = (jobId: string) => {
    setAppForm(prev => ({ ...prev, jobPostingId: jobId }));
    setShowAppForm(true);
    setShowJobForm(false);
    setDeleteConfirmId(null);
    setTimeout(() => document.getElementById('crud-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
  };

  const handleCancelAppForm = () => {
    setShowAppForm(false);
    setAppForm(initialAppForm);
  };

  /* Submit Application */
  const handleSubmitApp = async () => {
    if (!appForm.candidateName || !appForm.candidateEmail || !appForm.jobPostingId) {
      toast.error('Please fill in required fields');
      return;
    }
    { const r = validateEmail(appForm.candidateEmail); if (!r.valid) { toast.error(r.error); return } }
    if (appForm.candidatePhone) { const r = validatePhone(appForm.candidatePhone); if (!r.valid) { toast.error(r.error); return } }
    try {
      setSubmittingApp(true);
      // Phase 7 fix: Check response.ok before showing success
      const res = await fetch('/api/recruitment', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ action: 'apply', ...appForm }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Failed to submit application');
      }
      toast.success('Application submitted successfully');
      handleCancelAppForm();
      fetchData();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to submit application');
    } finally {
      setSubmittingApp(false);
    }
  };

  /* Update Application Status (inline) */
  const handleOpenAppEdit = (app: JobApplication) => {
    setEditingAppId(app.id);
    setEditAppStatus(app.status);
  };

  const handleCancelAppEdit = () => {
    setEditingAppId(null);
    setEditAppStatus('');
  };

  const handleSaveAppStatus = async (appId: string, overrideStatus?: string) => {
    // Phase 7 fix: accept optional overrideStatus to avoid React async state race
    const statusToSend = overrideStatus || editAppStatus;
    if (!statusToSend) { toast.error('No status selected'); return; }
    try {
      const res = await fetch(`/api/recruitment/${appId}`, {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ status: statusToSend }),
      });
      if (!res.ok) { const d = await res.json(); throw new Error(d.error || 'Failed'); }
      toast.success('Application status updated');
      handleCancelAppEdit();
      fetchData();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to update status');
    }
  };

  /* ─────────────────────────────────────────────────────────── */
  /* WAVE2-C: Parsed resume + sentiment actions                  */
  /* ─────────────────────────────────────────────────────────── */

  const fetchParsedResume = useCallback(async (appId: string) => {
    setParseByApp(prev => ({ ...prev, [appId]: { parse: prev[appId]?.parse ?? null, parsed: prev[appId]?.parsed ?? null, loading: true } }));
    try {
      const r = await fetch(`/api/ats/parse-resume?jobApplicationId=${appId}`, { headers: getAuthHeaders() });
      const d = r.ok ? await r.json() : { parse: null, parsedData: null };
      let parsed: ParsedResume | null = null;
      if (d.parsedData && typeof d.parsedData === 'string') {
        try { parsed = JSON.parse(d.parsedData); } catch { parsed = null; }
      } else if (d.parsedData && typeof d.parsedData === 'object') {
        parsed = d.parsedData as ParsedResume;
      }
      // Augment the parse row with match score fields from the API response
      const parseRow = d.parse ? { ...d.parse, matchScore: d.matchScore ?? d.parse.matchScore ?? null, matchedSkills: d.matchedSkills ?? d.parse.matchedSkills ?? [], unmatchedSkills: d.unmatchedSkills ?? d.parse.unmatchedSkills ?? [] } : null;
      setParseByApp(prev => ({ ...prev, [appId]: { parse: parseRow as ResumeParseRow | null, parsed, loading: false } }));
    } catch {
      setParseByApp(prev => ({ ...prev, [appId]: { parse: null, parsed: null, loading: false } }));
    }
  }, []);

  const handleToggleAppExpand = (appId: string) => {
    const next = expandedAppId === appId ? null : appId;
    setExpandedAppId(next);
    if (next && !parseByApp[appId]) {
      fetchParsedResume(appId);
    }
  };

  const handleUploadResume = async (appId: string, file: File) => {
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = reader.result as string;
      if (!dataUrl) { toast.error('Failed to read file'); return; }
      try {
        setParsingAppId(appId);
        const r = await fetch('/api/ats/parse-resume', {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify({ jobApplicationId: appId, resumeDataUrl: dataUrl }),
        });
        const d = await r.json();
        if (!r.ok) throw new Error(d?.error || 'Parse failed');
        toast.success(`Resume parsed (confidence ${Math.round((d.confidence || 0) * 100)}%, ${d.language || 'en'})`);
        await fetchParsedResume(appId);
      } catch (err: unknown) {
        toast.error(err instanceof Error ? err.message : 'Failed to parse resume');
      } finally {
        setParsingAppId(null);
      }
    };
    reader.onerror = () => toast.error('Failed to read file');
    reader.readAsDataURL(file);
  };

  const handleReparse = async (appId: string) => {
    const existing = parseByApp[appId]?.parse;
    if (!existing) {
      toast.error('No prior parse — upload a resume first');
      return;
    }
    const input = document.getElementById(`resume-upload-${appId}`) as HTMLInputElement | null;
    if (input) {
      input.click();
      return;
    }
  };

  const handleRunSentiment = async (appId: string) => {
    try {
      setRunningSentimentAppId(appId);
      const r = await fetch('/api/ats/sentiment', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ jobApplicationId: appId, source: 'chat_screening' }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d?.error || 'Sentiment failed');
      setSentimentByApp(prev => ({ ...prev, [appId]: d }));
      toast.success(`Sentiment: ${d.sentiment} (engagement ${d.engagementScore}/100)`);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to compute sentiment');
    } finally {
      setRunningSentimentAppId(null);
    }
  };

  /* ─── Computed Stats ─── */
  const displayJobs = useMemo(() => {
    return jobPostings;
  }, [jobPostings]);

  const displayApplications = useMemo(() => {
    return applications;
  }, [applications]);

  // Phase 15 fix: Correct counter calculations
  const openPositions = displayJobs.filter(j => j.status === 'open').length;
  const totalApplications = displayApplications.length;
  // Count ACTUAL scheduled Interview rows, not just application status=interview
  const interviewsScheduled = displayApplications.filter(a => a.status === 'interview').length;
  // Offers Pending = applications with 'offered' status (awaiting candidate response)
  const offersPending = displayApplications.filter(a => a.status === 'offered').length;
  // Shortlisted = only 'shortlisted' status (was incorrectly including 'screening')
  const shortlisted = displayApplications.filter(a => a.status === 'shortlisted').length;
  const hired = displayApplications.filter(a => a.status === 'hired').length;
  // Phase 15 fix: Add separate "Interviewed" counter (completed interviews, not just scheduled)
  const interviewed = displayApplications.filter(a => a.status === 'interview' || a.status === 'offered' || a.status === 'hired' || a.status === 'rejected').length;

  /* ─── Filtered Data ─── */
  const filteredJobs = useMemo(() => {
    return displayJobs.filter(job => {
      if (jobSearch && !job.title.toLowerCase().includes(jobSearch.toLowerCase()) && !job.position.toLowerCase().includes(jobSearch.toLowerCase())) return false;
      if (jobTypeFilter && job.type !== jobTypeFilter) return false;
      if (jobStatusFilter && job.status !== jobStatusFilter) return false;
      if (jobDeptFilter && job.department?.id !== jobDeptFilter) return false;
      return true;
    });
  }, [displayJobs, jobSearch, jobTypeFilter, jobStatusFilter, jobDeptFilter]);
  const selectedJob = useMemo(() => displayJobs.find(job => job.id === expandedJob) || filteredJobs[0] || null, [displayJobs, expandedJob, filteredJobs]);

  const filteredCandidates = useMemo(() => {
    return maskedApplications.filter(app => {
      if (candidateSearch) {
        const s = candidateSearch.toLowerCase();
        if (!app.candidateName.toLowerCase().includes(s) && !app.candidateEmail.toLowerCase().includes(s) && !(app.jobPosting?.title || '').toLowerCase().includes(s)) return false;
      }
      if (candidateStatusFilter && app.status !== candidateStatusFilter) return false;
      return true;
    });
  }, [maskedApplications, candidateSearch, candidateStatusFilter]);

  /* ─── Stats Cards ─── */
  const statsCards = [
    { label: 'Open Positions', value: openPositions, icon: FiBriefcase, color: 'text-emerald-600', bg: 'bg-emerald-50', border: 'border-emerald-200' },
    { label: 'Total Applications', value: totalApplications, icon: FiUsers, color: 'text-sky-600', bg: 'bg-sky-50', border: 'border-sky-200' },
    { label: 'Interviews Scheduled', value: interviewsScheduled, icon: FiCalendar, color: 'text-amber-600', bg: 'bg-amber-50', border: 'border-amber-200' },
    { label: 'Offers Pending', value: offersPending, icon: FiTarget, color: 'text-teal-600', bg: 'bg-teal-50', border: 'border-teal-200' },
  ];

  const candidateStatsCards = [
    { label: 'Total Candidates', value: totalApplications, icon: FiUsers, color: 'text-sky-600', bg: 'bg-sky-50', border: 'border-sky-200' },
    { label: 'Shortlisted', value: shortlisted, icon: FiFilter, color: 'text-teal-600', bg: 'bg-teal-50', border: 'border-teal-200' },
    { label: 'Interviewed', value: interviewed, icon: FiCalendar, color: 'text-amber-600', bg: 'bg-amber-50', border: 'border-amber-200' },
    { label: 'Hired', value: hired, icon: FiCheckCircle, color: 'text-emerald-600', bg: 'bg-emerald-50', border: 'border-emerald-200' },
  ];

  // Find Candidates — dedicated screening screen. The sidebar entry links to
  // /recruitment?tab=candidates&single=candidates; in that single mode render
  // the redesigned full-screen candidate discovery/review/shortlist flow
  // instead of the ATS candidates table. The ATS tab itself is unchanged for
  // inline tab-switching use.
  if (urlSingle === 'candidates') {
    return <FindCandidates />;
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-thb-text-primary flex items-center gap-2">
            <FiBriefcase className="w-6 h-6 text-teal-500" />
            {activeTab === 'jobs' ? 'Jobs' : activeTab === 'candidates' ? 'Candidates' : 'Recruitment'}
          </h1>
          <p className="text-thb-text-secondary mt-1">{activeTab === 'jobs' ? 'Create, manage, and publish job openings in one place' : 'Manage job postings and applications'}</p>
          {/* REQ-SEC-REC-03 PII masked indicator */}
          {!isRecruiterOrAdmin ? (
            <span className="inline-flex items-center gap-1.5 mt-2 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 text-[11px] font-semibold ring-1 ring-emerald-200" title="PII is masked for your role per REQ-SEC-REC-03.">
              <FiShield className="w-3 h-3" /> PII masked for hiring panel
            </span>
          ) : (
            <Link href="/recruitment/pii-policy" className="inline-flex items-center gap-1.5 mt-2 text-[11px] font-semibold text-teal-600 hover:text-teal-700">
              <FiLock className="w-3 h-3" /> Configure PII masking policy
            </Link>
          )}
        </div>
        {isAdmin && (
          <div className="flex items-center gap-2">
            <button onClick={handleOpenAddJobForm} className="inline-flex items-center gap-2 px-4 py-2.5 bg-teal-600 text-white rounded-lg hover:bg-teal-700 font-medium text-sm shadow-sm shadow-teal-500/25 transition-colors">
              <FiPlus className="w-4 h-4" />
              Create Job
            </button>
            <button onClick={handleResetTestCandidate} disabled={resettingCandidate} className="inline-flex items-center gap-2 px-3 py-2.5 border border-red-200 text-red-700 rounded-lg hover:bg-red-50 font-medium text-sm disabled:opacity-50" title="Testing only: permanently remove one candidate's complete flow data">
              {resettingCandidate ? <FiRefreshCw className="w-4 h-4 animate-spin" /> : <FiTrash2 className="w-4 h-4" />}
              <span className="hidden xl:inline">Reset Test Candidate</span>
            </button>
          </div>
        )}
      </div>

      {/* Embedded Job Posting Form (Add/Edit) */}
      {showJobForm && (
        <div id="crud-form" className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-lg shadow-slate-200/40 transition-all duration-300">
          <div className="border-b border-slate-200 px-5 py-4 sm:px-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <h2 className="text-2xl font-bold tracking-tight text-slate-950">{editingJobId ? (editingJobApproval.status === 'returned' ? 'Resubmit Job Posting' : 'Edit Job Posting') : 'Create Job Posting'}</h2>
                  {editingJobId && (
                    <span className="inline-flex h-6 items-center gap-1 rounded-md bg-green-100 px-2 text-xs font-bold text-green-700"><FiFileText className="h-3 w-3" />{editingJobApproval.status === 'returned' ? 'Resubmission' : 'Editing'}</span>
                  )}
                </div>
                <p className="mt-1 text-sm text-slate-500">Complete the posting details and review exactly what candidates will see.</p>
              </div>
              <button onClick={handleCancelJobForm} className="p-2 rounded-lg text-thb-text-muted hover:text-thb-text-primary hover:bg-slate-100 transition-colors">
                <FiX className="w-5 h-5" />
              </button>
            </div>
            {/* Return reason banner: when an approver returned this posting the
                requester must see WHY before they fix and resubmit — mirrors the
                requisition return flow. */}
            {editingJobId && editingJobApproval.status === 'returned' && (
              <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 shadow-sm">
                <div className="flex items-start gap-2">
                  <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-red-100 text-red-600"><FiAlertTriangle className="h-3.5 w-3.5" /></span>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-red-700">This job posting was returned for correction — please update it and resubmit.</p>
                    <p className="mt-0.5 break-words text-xs text-red-600"><span className="font-semibold">Approver’s reason:</span> {editingJobApproval.remarks || 'No reason was provided.'}</p>
                  </div>
                </div>
              </div>
            )}
            {jobRequisitionId && !editingJobId && (
              <div className="mt-3 flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">
                <FiCheckCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>Auto-filled from approved requisition — department, role, skills, experience, openings and interview rounds came from the requisition. Complete the remaining fields (description, location, closing date…) and publish.</span>
              </div>
            )}
          </div>
          <div className="border-b border-slate-200 bg-slate-50 px-4 py-4 sm:px-6"><div className="grid grid-cols-5 gap-2">{['Basics', 'Description & Requirements', 'Compensation & Team', 'Review & Approvals', 'Publish to Portals'].map((label, index) => { const number = index + 1; const complete = number < jobFormStep; const active = number === jobFormStep; return <button type="button" key={label} onClick={() => number < jobFormStep && setJobFormStep(number)} className={`relative flex min-w-0 flex-col items-center gap-1 text-center ${number < jobFormStep ? 'cursor-pointer' : 'cursor-default'}`}><span className={`relative z-10 flex h-8 w-8 items-center justify-center rounded-full border-2 text-xs font-bold ${complete ? 'border-emerald-600 bg-emerald-600 text-white' : active ? 'border-emerald-600 bg-white text-emerald-700' : 'border-slate-300 bg-white text-slate-400'}`}>{complete ? <FiCheckCircle className="h-4 w-4" /> : number}</span><span className={`hidden text-[11px] font-semibold leading-4 sm:block ${active ? 'text-emerald-700' : complete ? 'text-slate-700' : 'text-slate-400'}`}>{label}</span>{index < 4 && <span className={`absolute left-[60%] top-4 h-0.5 w-[80%] ${complete ? 'bg-emerald-500' : 'bg-slate-200'}`} />}</button>; })}</div></div>
          <div className={`grid gap-5 p-4 xl:p-5 ${jobFormStep === 4 ? 'xl:grid-cols-[minmax(0,1.12fr)_minmax(360px,0.88fr)]' : 'xl:grid-cols-[minmax(0,1fr)_280px]'}`}>
            <div className="space-y-4">
              {jobFormStep === 1 && (
              <section className="rounded-xl border border-emerald-100 bg-white p-4 shadow-sm">
                <div className="mb-3 flex items-center justify-between rounded-lg bg-emerald-50 px-3 py-2.5">
                  <div className="flex items-center gap-2"><FiBriefcase className="h-4 w-4 text-emerald-700" /><div><h3 className="text-sm font-bold text-slate-900">Job basics</h3><p className="text-[11px] text-slate-500">Add the details candidates will see on the job posting.</p></div></div>
                  <span className="hidden rounded-full bg-white px-2 py-1 text-[10px] font-bold text-emerald-700 ring-1 ring-emerald-200 sm:inline">Step 1 of 5</span>
                </div>
              <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Job Title <span className="text-red-500">*</span></label>
                  <input type="text" value={jobForm.title} onChange={e => setJobForm(p => ({ ...p, title: e.target.value }))} placeholder="e.g. Senior Software Engineer" className="w-full rounded-lg border border-thb-border px-3 py-2.5 text-sm focus:border-teal-400 focus:outline-none focus:ring-2 focus:ring-teal-500/20" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Department <span className="text-red-500">*</span></label>
                  <select value={jobForm.departmentId} onChange={e => setJobForm(p => ({ ...p, departmentId: e.target.value }))} className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400">
                    <option value="">Select Department</option>
                    {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Position / Designation</label>
                  <input type="text" value={jobForm.position} onChange={e => setJobForm(p => ({ ...p, position: e.target.value }))} className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Location</label>
                  <input type="text" value={jobForm.location} onChange={e => setJobForm(p => ({ ...p, location: e.target.value }))} className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Work Type <span className="text-red-500">*</span></label>
                  <div className="grid grid-cols-3 overflow-hidden rounded-lg border border-thb-border">
                    {(['on-site', 'hybrid', 'remote'] as const).map(mode => <button key={mode} type="button" onClick={() => setJobForm(p => ({ ...p, workMode: mode }))} className={`px-2 py-2.5 text-xs font-semibold capitalize transition-colors ${jobForm.workMode === mode ? 'bg-emerald-600 text-white' : 'bg-white text-slate-600 hover:bg-emerald-50'}`}>{mode === 'on-site' ? 'On-site' : mode}</button>)}
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Employment Type</label>
                  <select value={jobForm.type} onChange={e => setJobForm(p => ({ ...p, type: e.target.value }))} className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400">
                    <option value="full-time">Full-time</option>
                    <option value="part-time">Part-time</option>
                    <option value="contract">Contract</option>
                    <option value="internship">Internship</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Experience (Years)</label>
                  <input type="text" value={jobForm.experience} onChange={e => setJobForm(p => ({ ...p, experience: e.target.value }))} placeholder="e.g., 3-5 years" className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Number of Openings <span className="text-red-500">*</span></label>
                  <input type="number" min="1" value={jobForm.vacancies} onChange={e => setJobForm(p => ({ ...p, vacancies: e.target.value }))} className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Position Closing Date <span className="text-red-500">*</span></label>
                  <input type="date" value={jobForm.closingDate} onChange={e => setJobForm(p => ({ ...p, closingDate: e.target.value }))} className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400" />
                </div>
              </div>
              </section>
              )}
              {jobFormStep === 2 && (
              <section className="rounded-xl border border-emerald-100 bg-white p-4 shadow-sm">
                <div className="mb-4 flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2"><FiFileText className="h-4 w-4 text-emerald-700" /><div><h3 className="font-bold text-slate-900">Description &amp; Requirements</h3><p className="text-[11px] text-slate-500">Write once — this content is reused on the candidate job portal.</p></div></div>
                <label className="block text-xs font-medium text-thb-text-secondary mb-1">Job Description <span className="text-red-500 font-bold">*</span></label>
                <textarea rows={8} value={jobForm.description} placeholder="Describe the role: about the role, what the person will do, and what you are looking for…" onChange={e => setJobForm(p => ({ ...p, description: e.target.value }))} className="w-full rounded-lg border border-thb-border px-3 py-2.5 text-sm leading-6 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400 resize-y" aria-label="Job Description" />
                <div className="mt-5"><h4 className="font-bold text-slate-900">Skills &amp; Requirements</h4><p className="text-[11px] text-slate-500">Add the key skills for this role — type a skill and press Enter.</p><div className="mt-2 flex flex-wrap items-center gap-2">{jobSkills.map(skill => <span key={skill} className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">{skill}<button type="button" onClick={() => setJobSkills(list => list.filter(item => item !== skill))} className="text-emerald-500 hover:text-red-600" aria-label={`Remove skill ${skill}`}>×</button></span>)}<input value={skillInput} onChange={e => setSkillInput(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addSkill(); } }} onBlur={addSkill} placeholder="+ Add skill" className="w-40 rounded-full border border-dashed border-emerald-300 bg-white px-3 py-1 text-xs font-semibold text-emerald-700 placeholder-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-200" aria-label="Add a skill" /></div></div>
                <label className="mt-5 block text-xs font-medium text-thb-text-secondary mb-1">Requirements <span className="text-red-500 font-bold">*</span></label>
                <textarea rows={5} value={jobForm.requirements} placeholder="List qualifications, required skills, and experience criteria..." onChange={e => setJobForm(p => ({ ...p, requirements: e.target.value }))} className="w-full rounded-lg border border-thb-border px-3 py-2.5 text-sm leading-6 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400 resize-y" />
              </section>
              )}
              {jobFormStep === 3 && (
              <section className="rounded-xl border border-emerald-100 bg-white p-4 shadow-sm">
                <div className="mb-5 flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2"><FiBriefcase className="h-4 w-4 text-emerald-700" /><div><h3 className="font-bold text-slate-900">Compensation & Team</h3><p className="text-[11px] text-slate-500">Set the approved range and assign the people who will run this hire.</p></div></div>
                <div className="mb-5 grid gap-4 border-b border-slate-100 pb-5 sm:grid-cols-2"><div><label className="block text-xs font-medium text-thb-text-secondary mb-1">Salary range (annual)</label><input type="text" value={jobForm.salary} onChange={e => setJobForm(p => ({ ...p, salary: e.target.value }))} placeholder="e.g., ₹18,00,000 – ₹24,00,000" className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400" /><p className="mt-1 text-[11px] text-slate-500">Currency & pay period: INR · Annual</p></div><div className="rounded-lg bg-emerald-50 p-3 text-xs text-emerald-800"><b>Budget check</b><p className="mt-1">This range is checked against the requisition budget before publishing.</p></div></div>
                <div className="space-y-3 border-b border-slate-100 pb-5"><label className="flex items-center gap-3 text-sm"><input type="checkbox" defaultChecked className="h-4 w-4 accent-emerald-600" /> Show salary range to candidates</label><label className="flex items-center gap-3 text-sm"><input type="checkbox" defaultChecked className="h-4 w-4 accent-emerald-600" /> Show salary range to internal employees</label></div>
                <div className="mt-5 mb-4"><div className="flex items-center justify-between"><div><h4 className="font-bold text-slate-900">Interviewer's</h4><p className="text-xs text-slate-500">Everyone who will screen, interview, or approve this job.</p></div><label className="flex items-center gap-2 text-xs font-semibold text-slate-600"><input type="checkbox" checked={hiringTeamEnabled} onChange={e => setHiringTeamEnabled(e.target.checked)} className="h-4 w-4 accent-emerald-600" /> Configure team</label></div>{hiringTeamEnabled && <div className="mt-3 rounded-lg border border-slate-200 p-3"><select className="w-full rounded-md border border-slate-200 px-2 py-2 text-xs" defaultValue="" onChange={e => { const employee = jobTeamMembers.find((member: any) => member.id === e.target.value); if (employee) setHiringTeam(team => [...team.filter(item => item.id !== employee.id), { id: employee.id, name: employee.name || 'Employee', role: 'interviewer' }]); }}><option value="">{jobForm.departmentId ? 'Add employee from selected department…' : 'Pick a department first'}</option>{jobTeamMembers.map((member: any) => <option key={member.id} value={member.id}>{member.name} · {member.department || 'Selected department'}</option>)}</select><p className="mt-2 text-[11px] text-slate-500">Only employees from the selected department are shown.</p>{hiringTeam.map(member => <div key={member.id} className="mt-2 flex items-center gap-2 rounded-md bg-slate-50 p-2 text-xs"><span className="min-w-0 flex-1 font-semibold">{member.name}</span><select value={member.role} onChange={e => setHiringTeam(team => team.map(item => item.id === member.id ? { ...item, role: e.target.value } : item))} className="rounded border border-slate-200 px-2 py-1"><option value="hiring_manager">Hiring manager</option><option value="recruiter">Recruiter</option><option value="interviewer">Interviewer</option><option value="sourcer">Sourcer</option></select><button type="button" onClick={() => setHiringTeam(team => team.filter(item => item.id !== member.id))} className="font-bold text-red-600">Remove</button></div>)}</div>}</div>
                <div className="flex items-center justify-between mb-3"><div><label className="block text-sm font-semibold text-thb-text-primary">Number of Interview Rounds for This Role <span className="text-red-500">*</span></label><p className="text-[11px] text-thb-text-muted mt-0.5">{parseInterviewPlan(jobForm.interviewPlan).length} round(s) configured.</p></div><button type="button" onClick={() => { const rows = parseInterviewPlan(jobForm.interviewPlan); setJobForm(p => ({ ...p, interviewPlan: serializeInterviewPlan([...rows, { name: '', type: 'technical' }]) })); }} className="px-3 py-1.5 rounded-lg bg-teal-600 text-white text-xs font-semibold hover:bg-teal-700">+ Add Round</button></div>
                <div className="space-y-2">{parseInterviewPlan(jobForm.interviewPlan).map((row, i, rows) => <div key={i} className="flex items-center gap-2 rounded-lg bg-white border border-teal-100 p-2"><span className="w-7 h-7 rounded-full bg-teal-100 text-teal-700 flex items-center justify-center text-xs font-bold">{i + 1}</span><input required value={row.name} placeholder="Enter your own round name" onChange={e => { const next = [...rows]; next[i] = { ...row, name: e.target.value }; setJobForm(p => ({ ...p, interviewPlan: serializeInterviewPlan(next) })); }} className="flex-1 min-w-0 px-2.5 py-2 rounded-md border border-thb-border text-sm" aria-label={`Round ${i + 1} name`} /><select value={row.type} onChange={e => { const next = [...rows]; next[i] = { ...row, type: e.target.value as InterviewPlanRow['type'] }; setJobForm(p => ({ ...p, interviewPlan: serializeInterviewPlan(next) })); }} className="w-36 px-2.5 py-2 rounded-md border border-thb-border text-sm" aria-label={`Round ${i + 1} type`}><option value="technical">Technical</option><option value="hr">HR</option><option value="client">Client</option><option value="ai">AI</option></select><button type="button" onClick={() => { const next = rows.filter((_, index) => index !== i); setJobForm(p => ({ ...p, interviewPlan: serializeInterviewPlan(next) })); }} className="px-2 py-2 rounded-md text-xs text-red-600 hover:bg-red-50" aria-label={`Remove round ${i + 1}`}>Remove</button></div>)}</div>
                {parseInterviewPlan(jobForm.interviewPlan).length === 0 && <p className="rounded-lg border border-dashed border-red-200 bg-red-50 p-3 text-center text-xs text-red-700">At least one named interview round is required.</p>}
              </section>
              )}
              {jobFormStep === 4 && <section className="space-y-3"><div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-semibold text-emerald-800"><FiCheckCircle className="mr-2 inline h-4 w-4" />All checks passed · requisition details and required fields are ready.</div>{[{ label: 'Basics', value: `${jobForm.title || 'No title'} · ${departments.find(d => d.id === jobForm.departmentId)?.name || 'No department'} · ${jobForm.location || 'No location'} · ${jobForm.vacancies} opening(s)`, step: 1 }, { label: 'Description & Requirements', value: `${jobForm.description.trim().split(/\s+/).filter(Boolean).length} description words · ${jobForm.requirements ? 'Skills and requirements added' : 'Requirements missing'}`, step: 2 }, { label: 'Compensation & Team', value: `${jobForm.salary || 'Salary not specified'} · Hiring manager assigned · ${parseInterviewPlan(jobForm.interviewPlan).length} interview round(s)`, step: 3 }].map((item) => <div key={item.label} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><div className="flex items-start justify-between gap-3"><div><h3 className="font-bold text-slate-900">{item.label}</h3><p className="mt-1 text-sm text-slate-500">{item.value}</p></div><button type="button" onClick={() => setJobFormStep(item.step)} className="text-xs font-bold text-emerald-700 hover:text-emerald-800">Edit</button></div></div>)}<div className="rounded-xl border border-slate-200 bg-white p-4"><h3 className="font-bold text-slate-900">Approval flow</h3><div className="mt-3 flex flex-wrap items-center gap-2 text-xs"><span className="rounded-full bg-emerald-50 px-3 py-1 font-semibold text-emerald-700">✓ HR review</span><span className="text-slate-400">→</span><span className="rounded-full bg-amber-50 px-3 py-1 font-semibold text-amber-700">Finance review</span><span className="text-slate-400">→</span><span className="rounded-full bg-slate-100 px-3 py-1 font-semibold text-slate-600">Job posting</span></div></div></section>}
              {jobFormStep === 5 && <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"><h3 className="text-lg font-bold text-slate-900">Publish to Portals</h3><p className="mt-1 text-sm text-slate-500">Choose where this approved job should appear. Candidate applications will sync back into Find Candidates.</p><div className="mt-5 grid gap-3 sm:grid-cols-2"><div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4"><div className="flex items-center justify-between"><div><p className="font-bold text-emerald-900">Company Careers Site</p><p className="mt-1 text-xs text-emerald-700">Always on · Browse Jobs</p></div><FiCheckCircle className="h-6 w-6 text-emerald-600" /></div></div>{['LinkedIn', 'Indeed', 'Naukri', 'Glassdoor', 'Monster'].map(name => <label key={name} className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-4 text-sm"><span><b>{name}</b><small className="ml-2 text-slate-500">Ready to connect</small></span><input type="checkbox" className="h-4 w-4 accent-emerald-600" /></label>)}</div><div className="mt-5 rounded-xl border border-slate-200 p-4"><h4 className="font-bold text-slate-900">Publishing settings</h4><label className="mt-3 flex items-center gap-3 text-sm"><input type="radio" name="publish-mode" defaultChecked className="accent-emerald-600" /> Publish immediately</label><label className="mt-2 flex items-center gap-3 text-sm"><input type="radio" name="publish-mode" className="accent-emerald-600" /> Schedule for later</label><label className="mt-3 flex items-center gap-3 text-sm"><input type="checkbox" defaultChecked className="h-4 w-4 accent-emerald-600" /> Auto-sync applications into HRMS</label></div></section>}
            </div>
            {jobFormStep === 4 ? <aside className="h-fit rounded-xl border border-slate-200 bg-slate-50 p-3 xl:sticky xl:top-20">
              <div className="mb-3 flex items-center justify-between"><div className="flex items-center gap-2"><FiEye className="h-4 w-4 text-emerald-700" /><h3 className="font-bold text-slate-900">Candidate Preview</h3></div><span className="text-[11px] text-slate-500">Desktop preview</span></div>
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                <div className="bg-gradient-to-r from-emerald-900 to-emerald-600 px-5 py-5 text-lg font-bold text-white">3Boxes Careers</div>
                <div className="space-y-4 p-5"><div><h3 className="text-2xl font-extrabold text-slate-950">{jobForm.title || 'Job title'}</h3><p className="mt-1 text-sm text-slate-500">{departments.find(d => d.id === jobForm.departmentId)?.name || 'Department'} · {jobForm.location || 'Location'} · <span className="capitalize">{jobForm.type}</span></p></div><div className="flex flex-wrap gap-2 text-xs"><span className="rounded-full bg-emerald-50 px-3 py-1 font-semibold text-emerald-700">{jobForm.experience || 'Experience'}</span><span className="rounded-full bg-emerald-50 px-3 py-1 font-semibold text-emerald-700">{jobForm.salary || 'Salary not specified'}</span><span className="rounded-full bg-emerald-50 px-3 py-1 font-semibold text-emerald-700">{jobForm.vacancies || 1} opening(s)</span></div><div><h4 className="font-bold text-slate-900">About the Role</h4><p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-slate-600">{jobForm.description || 'Add a role summary to preview the candidate-facing description.'}</p></div><div><h4 className="font-bold text-slate-900">Requirements</h4><p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-slate-600">{jobForm.requirements || 'Add role requirements to preview them here.'}</p></div><div><h4 className="font-bold text-slate-900">Interview Process</h4><div className="mt-2 flex flex-wrap gap-2">{parseInterviewPlan(jobForm.interviewPlan).map((round, index) => <span key={`${round.name}-${index}`} className="rounded-lg border border-emerald-100 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800">{index + 1}. {round.name || 'Unnamed round'}</span>)}</div></div><button type="button" onClick={() => setShowJobPreview(true)} className="w-full rounded-lg bg-emerald-600 py-2.5 text-sm font-bold text-white hover:bg-emerald-700">Apply Now (Preview)</button></div>
              </div>
            </aside> : <aside className="h-fit space-y-3 xl:sticky xl:top-20"><div className="rounded-xl border border-slate-200 bg-white p-4"><h3 className="font-bold text-slate-900">Step {jobFormStep} of 5</h3><div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-emerald-600 transition-all" style={{ width: `${jobFormStep * 20}%` }} /></div><p className="mt-2 text-xs text-slate-500">Your entries remain available while moving between steps.</p></div><div className="rounded-xl border border-emerald-100 bg-emerald-50 p-4 text-xs leading-5 text-emerald-800">Required fields are validated before you can continue. You can return to a completed step using the progress bar.</div></aside>}
          </div>
          <div className="sticky bottom-0 z-10 flex flex-col-reverse justify-end gap-3 border-t border-slate-200 bg-white/95 px-5 py-4 backdrop-blur sm:flex-row">
            <button onClick={handleCancelJobForm} className="px-4 py-2.5 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50 transition-colors">Cancel</button>
            {jobFormStep > 1 && <button type="button" onClick={() => setJobFormStep((step) => Math.max(1, step - 1))} className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">Back</button>}
            <button type="button" onClick={() => handleSaveJob('on_hold')} disabled={submittingJob} className="rounded-lg border border-emerald-300 px-4 py-2.5 text-sm font-semibold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50">Save as Draft</button>
            {jobFormStep < 5 ? <button type="button" onClick={goToNextJobStep} className="rounded-lg bg-emerald-600 px-6 py-2.5 text-sm font-bold text-white shadow-sm shadow-emerald-500/25 hover:bg-emerald-700">Continue</button> : <button type="button" onClick={() => handleSaveJob()} disabled={submittingJob} className="rounded-lg bg-emerald-600 px-6 py-2.5 text-sm font-bold text-white shadow-sm shadow-emerald-500/25 hover:bg-emerald-700 disabled:opacity-50">{submittingJob ? 'Publishing...' : editingJobId ? (editingJobApproval.status === 'returned' ? 'Resubmit for Approval' : 'Update & Publish') : 'Publish Job'}</button>}
          </div>
        </div>
      )}

      {/* Candidate-view preview modal — "Apply Now (Preview)" on step 4 */}
      {showJobPreview && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/60 p-4" onClick={() => setShowJobPreview(false)}>
          <div className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white shadow-2xl" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Candidate job preview">
            <div className="bg-gradient-to-r from-emerald-900 to-emerald-600 px-6 py-6 text-white">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-emerald-100">3Boxes Careers — candidate view</p>
                  <h3 className="mt-1 text-2xl font-extrabold">{jobForm.title || 'Job title'}</h3>
                  <p className="mt-1 text-sm text-emerald-50">{departments.find(d => d.id === jobForm.departmentId)?.name || 'Department'} · {jobForm.location || 'Location'} · <span className="capitalize">{jobForm.type || 'full-time'}</span>{jobForm.workMode ? ` · ${jobForm.workMode}` : ''}</p>
                </div>
                <button onClick={() => setShowJobPreview(false)} className="rounded-lg p-2 text-white/80 hover:bg-white/10" aria-label="Close preview"><FiX className="h-5 w-5" /></button>
              </div>
            </div>
            <div className="space-y-5 p-6">
              <div className="flex flex-wrap gap-2 text-xs">
                <span className="rounded-full bg-emerald-50 px-3 py-1 font-semibold text-emerald-700">{jobForm.experience || 'Experience'}</span>
                <span className="rounded-full bg-emerald-50 px-3 py-1 font-semibold text-emerald-700">{jobForm.salary || 'Salary not specified'}</span>
                <span className="rounded-full bg-emerald-50 px-3 py-1 font-semibold text-emerald-700">{jobForm.vacancies || 1} opening(s)</span>
                {jobForm.closingDate && <span className="rounded-full bg-slate-100 px-3 py-1 font-semibold text-slate-600">Apply by {jobForm.closingDate}</span>}
              </div>
              <div>
                <h4 className="font-bold text-slate-900">About the Role</h4>
                <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-slate-600">{jobForm.description || 'Add a role summary to preview the candidate-facing description.'}</p>
              </div>
              {jobSkills.length > 0 && (
                <div>
                  <h4 className="font-bold text-slate-900">Key Skills</h4>
                  <div className="mt-2 flex flex-wrap gap-2">{jobSkills.map(skill => <span key={skill} className="rounded-full bg-teal-50 px-3 py-1 text-xs font-semibold text-teal-700">{skill}</span>)}</div>
                </div>
              )}
              <div>
                <h4 className="font-bold text-slate-900">Requirements</h4>
                <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-slate-600">{jobForm.requirements || 'Add role requirements to preview them here.'}</p>
              </div>
              <div>
                <h4 className="font-bold text-slate-900">Interview Process</h4>
                <div className="mt-2 flex flex-wrap gap-2">{parseInterviewPlan(jobForm.interviewPlan).map((round, index) => <span key={`${round.name}-${index}`} className="rounded-lg border border-emerald-100 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800">{index + 1}. {round.name || 'Unnamed round'}</span>)}</div>
              </div>
              <div className="rounded-xl bg-slate-50 p-4 text-center">
                <button type="button" disabled className="w-full rounded-lg bg-emerald-600 py-2.5 text-sm font-bold text-white opacity-60">Apply Now</button>
                <p className="mt-2 text-[11px] text-slate-500">This is exactly how candidates will see the job. Apply opens after the posting is published.</p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Embedded Application Form */}
      {showAppForm && (
        <div id="crud-form" className="thb-card border-l-4 border-l-sky-500 transition-all duration-300 ease-in-out">
          <div className="p-6">
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-lg font-semibold text-thb-text-primary">Submit Application</h2>
              <button onClick={handleCancelAppForm} className="p-2 rounded-lg text-thb-text-muted hover:text-thb-text-primary hover:bg-slate-100 transition-colors">
                <FiX className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-4">
              {appForm.jobPostingId && (
                <div className="p-3 rounded-lg bg-sky-50 border border-sky-100">
                  <p className="text-sm text-sky-700 font-medium">
                    <FiBriefcase className="w-4 h-4 inline mr-1" />
                    Applying for: {displayJobs.find(j => j.id === appForm.jobPostingId)?.title || 'Selected Job'}
                  </p>
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-thb-text-secondary mb-1">Job Posting <span className="text-red-500 font-bold">*</span></label>
                <select value={appForm.jobPostingId} onChange={e => setAppForm(p => ({ ...p, jobPostingId: e.target.value }))} className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-400">
                  <option value="">Select Job</option>
                  {displayJobs.filter(j => j.status === 'open').map(j => <option key={j.id} value={j.id}>{j.title}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-thb-text-secondary mb-1">Candidate Name <span className="text-red-500 font-bold">*</span></label>
                  <input type="text" value={appForm.candidateName} onChange={e => setAppForm(p => ({ ...p, candidateName: e.target.value }))} className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-400" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-thb-text-secondary mb-1">Email <span className="text-red-500 font-bold">*</span></label>
                  <input type="email" placeholder="e.g., name@domain.com" value={appForm.candidateEmail} onChange={e => setAppForm(p => ({ ...p, candidateEmail: e.target.value }))} className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-400" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-thb-text-secondary mb-1">Phone</label>
                  <input type="tel" placeholder="10-digit Indian mobile" value={appForm.candidatePhone} onChange={e => setAppForm(p => ({ ...p, candidatePhone: phoneInputFilter(e.target.value) }))} className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-400" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-thb-text-secondary mb-1">Expected Salary</label>
                  <input type="text" value={appForm.expectedSalary} onChange={e => setAppForm(p => ({ ...p, expectedSalary: e.target.value }))} className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-400" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-thb-text-secondary mb-1">Source</label>
                <select value={appForm.source} onChange={e => setAppForm(p => ({ ...p, source: e.target.value }))} className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-400">
                  <option value="website">Website</option>
                  <option value="referral">Referral</option>
                  <option value="linkedin">LinkedIn</option>
                  <option value="indeed">Indeed</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div className="flex items-center justify-end gap-3 pt-4 border-t border-thb-border">
                <button onClick={handleCancelAppForm} className="px-4 py-2.5 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50 transition-colors">Cancel</button>
                <button onClick={handleSubmitApp} disabled={submittingApp} className="px-6 py-2.5 rounded-lg bg-sky-600 text-white text-sm font-medium hover:bg-sky-700 disabled:opacity-50 shadow-sm shadow-sky-500/25 transition-colors">
                  {submittingApp ? 'Submitting...' : 'Submit Application'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Stats Row */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {(activeTab === 'jobs' ? statsCards : activeTab === 'candidates' ? candidateStatsCards : statsCards).map((card) => (
          <div key={card.label} className="thb-card border border-thb-border p-3.5 hover:shadow-md transition-shadow">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-semibold text-thb-text-muted uppercase tracking-wider">{card.label}</p>
                <p className={`text-2xl font-bold mt-1 ${card.color}`}>{card.value}</p>
              </div>
              <div className={`rounded-xl border p-2.5 ${card.bg} ${card.border}`}>
                <card.icon className={`w-5 h-5 ${card.color}`} />
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Tab Navigation — hidden when ?view=resumes or ?view=interviews or ?view=kanban
          (these views are dedicated single-purpose screens, no tab switching needed) */}
      {!urlView && !urlSingle && (
        <div className="thb-card p-1.5">
          <div className="flex gap-1">
            {visibleTabs.map((tab) => (
              <button
                key={tab.key}
                onClick={() => setActiveTab(tab.key)}
                className={`flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-medium transition-all duration-200 ${
                  activeTab === tab.key
                    ? 'bg-teal-600 text-white shadow-sm shadow-teal-500/25'
                    : 'text-thb-text-secondary hover:bg-slate-100 hover:text-thb-text-primary'
                }`}
              >
              <tab.icon className="w-4 h-4" />
              {tab.label}
            </button>
          ))}
        </div>
      </div>
      )}

      {/* ═══════════════════════════════════════════════════════════ */}
      {/* JOBS TAB                                                    */}
      {/* ═══════════════════════════════════════════════════════════ */}
      {activeTab === 'jobs' && (
        <>
        {/* Sub-tabs: My Jobs | From Requisition (approved requisitions → job) */}
        <div className="thb-card p-1.5">
          <div className="flex gap-1">
            <button
              onClick={() => setJobsSubTab('list')}
              className={`flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-medium transition-all duration-200 ${jobsSubTab === 'list' ? 'bg-teal-600 text-white shadow-sm shadow-teal-500/25' : 'text-thb-text-secondary hover:bg-slate-100 hover:text-thb-text-primary'}`}
            >
              <FiBriefcase className="w-4 h-4" />
              My Jobs
            </button>
            <button
              onClick={() => setJobsSubTab('requisitions')}
              className={`flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-medium transition-all duration-200 ${jobsSubTab === 'requisitions' ? 'bg-teal-600 text-white shadow-sm shadow-teal-500/25' : 'text-thb-text-secondary hover:bg-slate-100 hover:text-thb-text-primary'}`}
            >
              <FiFileText className="w-4 h-4" />
              From Requisition
              {approvedRequisitions.length > 0 && <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-700">{approvedRequisitions.length}</span>}
            </button>
          </div>
        </div>
        {jobsSubTab === 'list' && (
        <div className="flex flex-col gap-4">
          <div className="flex min-h-0 h-full flex-col gap-4">
          {/* Filter Bar */}
          <div className="thb-card p-3">
            <div className="mb-2 flex items-center justify-between"><h2 className="text-base font-bold text-thb-text-primary">Job Posting List</h2><span className="text-[11px] text-thb-text-muted">{filteredJobs.length} of {displayJobs.length}</span></div>
            <div className="flex flex-col lg:flex-row lg:items-center gap-3">
              <div className="relative flex-1 min-w-0">
                <FiSearch className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-thb-text-muted" />
                <input
                  type="text"
                  placeholder="Search jobs by title or position..."
                  value={jobSearch}
                  onChange={e => setJobSearch(e.target.value)}
                  className="w-full pl-10 pr-4 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={jobTypeFilter}
                  onChange={e => setJobTypeFilter(e.target.value)}
                  className="px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400 bg-white min-w-[130px]"
                >
                  <option value="">All Types</option>
                  <option value="full-time">Full-time</option>
                  <option value="part-time">Part-time</option>
                  <option value="contract">Contract</option>
                  <option value="internship">Internship</option>
                </select>
                <select
                  value={jobStatusFilter}
                  onChange={e => setJobStatusFilter(e.target.value)}
                  className="px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400 bg-white min-w-[130px]"
                >
                  <option value="">All Status</option>
                  <option value="open">Open</option>
                  <option value="closed">Closed</option>
                  <option value="on_hold">On Hold</option>
                  <option value="filled">Filled</option>
                </select>
                <select
                  value={jobDeptFilter}
                  onChange={e => setJobDeptFilter(e.target.value)}
                  className="px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400 bg-white min-w-[150px]"
                >
                  <option value="">All Departments</option>
                  {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
                {(jobSearch || jobTypeFilter || jobStatusFilter || jobDeptFilter) && (
                  <button
                    onClick={() => { setJobSearch(''); setJobTypeFilter(''); setJobStatusFilter(''); setJobDeptFilter(''); }}
                    className="px-3 py-2.5 rounded-lg border border-thb-border text-xs font-medium text-thb-text-secondary hover:bg-slate-50 transition-colors"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Jobs Table */}
          <div className="thb-card min-h-[520px] flex-1 overflow-hidden">
            <div className="h-full max-h-[calc(100vh-20rem)] overflow-auto">
              <table className="w-full min-w-[720px]">
                <thead>
                  <tr className="border-b border-thb-border bg-slate-50/80">
                    <th className="px-4 py-2.5 text-left text-[10px] font-semibold uppercase tracking-wider text-thb-text-secondary">Job Title</th>
                    <th className="px-4 py-2.5 text-left text-[10px] font-semibold uppercase tracking-wider text-thb-text-secondary">Job Type</th>
                    <th className="px-4 py-2.5 text-center text-[10px] font-semibold uppercase tracking-wider text-thb-text-secondary">Openings</th>
                    <th className="px-4 py-2.5 text-center text-[10px] font-semibold uppercase tracking-wider text-thb-text-secondary">Applications</th>
                    <th className="px-4 py-2.5 text-left text-[10px] font-semibold uppercase tracking-wider text-thb-text-secondary">Posted</th>
                    <th className="px-4 py-2.5 text-left text-[10px] font-semibold uppercase tracking-wider text-thb-text-secondary">Status</th>
                    <th className="px-4 py-2.5 text-right text-[10px] font-semibold uppercase tracking-wider text-thb-text-secondary">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    Array.from({ length: 4 }).map((_, i) => (
                      <tr key={i} className="border-b border-thb-border/50 animate-pulse">
                        <td className="px-5 py-4"><div className="h-4 w-40 bg-slate-200 rounded" /></td>
                        <td className="px-5 py-4"><div className="h-5 w-16 bg-slate-200 rounded-full" /></td>
                        <td className="px-5 py-4"><div className="h-4 w-8 bg-slate-200 rounded mx-auto" /></td>
                        <td className="px-5 py-4"><div className="h-4 w-8 bg-slate-200 rounded mx-auto" /></td>
                        <td className="px-5 py-4"><div className="h-4 w-24 bg-slate-200 rounded" /></td>
                        <td className="px-5 py-4"><div className="h-5 w-14 bg-slate-200 rounded-full" /></td>
                        <td className="px-5 py-4"><div className="h-4 w-20 bg-slate-200 rounded ml-auto" /></td>
                      </tr>
                    ))
                  ) : filteredJobs.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-5 py-16 text-center">
                        <FiBriefcase className="w-12 h-12 text-thb-text-muted mx-auto mb-3" />
                        <p className="text-thb-text-secondary font-medium">{displayJobs.length === 0 ? 'No job postings yet' : 'No jobs match your filters'}</p>
                        <p className="text-sm text-thb-text-muted mt-1">{displayJobs.length === 0 ? 'Create your first job posting to start hiring' : 'Try adjusting your search or filter criteria'}</p>
                      </td>
                    </tr>
                  ) : (
                    filteredJobs.map(job => {
                      const badge = getJobStatusBadge(job.status);
                      const typeBadge = getJobTypeBadge(job.type);
                      const isDeleting = deleteConfirmId === job.id;
                      const isExpanded = expandedJob === job.id;
                      return (
                        <Fragment key={job.id}>
                          {isDeleting ? (
                            <tr className="bg-red-50/80">
                              <td colSpan={7} className="px-5 py-4">
                                <div className="flex items-center justify-between">
                                  <div className="flex items-center gap-3">
                                    <div className="w-8 h-8 rounded-full bg-red-100 flex items-center justify-center">
                                      <FiTrash2 className="w-4 h-4 text-red-500" />
                                    </div>
                                    <span className="text-sm text-red-700 font-medium">Delete &quot;{job.title}&quot;? This action cannot be undone.</span>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <button onClick={() => handleDeleteJob(job.id)} disabled={deleting} className="px-3 py-1.5 bg-red-500 text-white text-xs font-medium rounded-lg hover:bg-red-600 disabled:opacity-50 transition-colors">
                                      {deleting ? 'Deleting...' : 'Confirm Delete'}
                                    </button>
                                    <button onClick={() => setDeleteConfirmId(null)} className="px-3 py-1.5 border border-thb-border text-xs font-medium rounded-lg hover:bg-slate-50 transition-colors">
                                      Cancel
                                    </button>
                                  </div>
                                </div>
                              </td>
                            </tr>
                          ) : (
                            <>
                              <tr onClick={() => setExpandedJob(job.id)} className={`cursor-pointer border-b border-thb-border/50 hover:bg-slate-50/50 transition-colors ${isExpanded ? 'bg-teal-50/30' : ''}`}>
                                <td className="px-5 py-4">
                                  <div className="min-w-0">
                                    <p className="text-sm font-semibold text-thb-text-primary">{job.title}</p>
                                    <div className="flex items-center gap-2 mt-1">
                                      {job.department && (
                                        <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                                          <FiUsers className="w-2.5 h-2.5" />{job.department.name}
                                        </span>
                                      )}
                                      {job.location && (
                                        <span className="text-[11px] text-thb-text-muted flex items-center gap-0.5">
                                          <FiMapPin className="w-2.5 h-2.5" />{job.location}
                                        </span>
                                      )}
                                      {job.status === 'pending_approval' && (
                                        <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">
                                          <FiClock className="w-2.5 h-2.5" />Awaiting approval
                                        </span>
                                      )}
                                    </div>
                                    {job.jobApprovalStatus === 'returned' && job.jobApprovalRemarks && (
                                      <span className="mt-1 block max-w-[280px] truncate text-[10px] font-medium text-red-600" title={job.jobApprovalRemarks}>Returned: {job.jobApprovalRemarks}</span>
                                    )}
                                  </div>
                                </td>
                                <td className="px-5 py-4">
                                  <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${typeBadge.className}`}>
                                    {typeBadge.label}
                                  </span>
                                </td>
                                <td className="px-5 py-4 text-center">
                                  <span className="text-sm font-semibold text-thb-text-primary">{job.vacancies}</span>
                                </td>
                                <td className="px-5 py-4 text-center">
                                  <span className="text-sm font-semibold text-teal-600">{job._count?.applications || job.applications?.length || 0}</span>
                                </td>
                                <td className="px-5 py-4">
                                  <span className="text-sm text-thb-text-secondary">{formatDate(job.postedDate)}</span>
                                </td>
                                <td className="px-5 py-4">
                                  {(() => {
                                    const approvalBadge = getJobApprovalBadge(job);
                                    return approvalBadge
                                      ? <span className={approvalBadge.className} title={job.jobApprovalRemarks || undefined}>{approvalBadge.label}</span>
                                      : <span className={badge.className}>{badge.label}</span>;
                                  })()}
                                </td>
                                <td className="px-5 py-4">
                                  <div className="flex items-center justify-end gap-1">
                                    {jobApprovalRow(job.id)?.canApprove && job.status === 'pending_approval' && (
                                      <>
                                        <button onClick={(e) => { e.stopPropagation(); handleJobApprovalAction(job.id, 'approve'); }} disabled={jobActionBusy} className="p-2 rounded-lg text-emerald-600 hover:bg-emerald-50 transition-colors disabled:opacity-50" title="Approve (current tier)">
                                          <FiCheck className="w-4 h-4" />
                                        </button>
                                        <button onClick={(e) => { e.stopPropagation(); handleJobApprovalAction(job.id, 'reject'); }} disabled={jobActionBusy} className="p-2 rounded-lg text-red-600 hover:bg-red-50 transition-colors disabled:opacity-50" title="Reject">
                                          <FiXCircle className="w-4 h-4" />
                                        </button>
                                        <button onClick={(e) => { e.stopPropagation(); handleJobApprovalAction(job.id, 'return'); }} disabled={jobActionBusy} className="p-2 rounded-lg text-amber-600 hover:bg-amber-50 transition-colors disabled:opacity-50" title="Return for Changes">
                                          <FiRotateCcw className="w-4 h-4" />
                                        </button>
                                      </>
                                    )}
                                    <Link
                                      href={`/recruitment/${job.id}`}
                                      className="p-2 rounded-lg text-thb-text-muted hover:text-teal-600 hover:bg-teal-50 transition-colors"
                                      title="View Detail"
                                    >
                                      <FiEye className="w-4 h-4" />
                                    </Link>
                                    {isAdmin && (
                                      <>
                                        <button onClick={() => handleOpenEditJobForm(job)} className="p-2 rounded-lg text-thb-text-muted hover:text-amber-600 hover:bg-amber-50 transition-colors" title="Edit">
                                          <FiEdit2 className="w-4 h-4" />
                                        </button>
                                        <button onClick={() => setDeleteConfirmId(job.id)} className="p-2 rounded-lg text-thb-text-muted hover:text-red-600 hover:bg-red-50 transition-colors" title="Delete">
                                          <FiTrash2 className="w-4 h-4" />
                                        </button>
                                      </>
                                    )}
                                    <button onClick={() => setExpandedJob(isExpanded ? null : job.id)} className={`p-2 rounded-lg transition-colors ${isExpanded ? 'text-teal-600 bg-teal-50' : 'text-thb-text-muted hover:bg-slate-100'}`}>
                                      {isExpanded ? <FiChevronUp className="w-4 h-4" /> : <FiChevronDown className="w-4 h-4" />}
                                    </button>
                                  </div>
                                </td>
                              </tr>
                              {/* Expanded Content */}
                              {false && isExpanded && (
                                <tr className="bg-slate-50/50">
                                  <td colSpan={7} className="px-5 py-5">
                                    <div className="space-y-4">
                                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                                        <div>
                                          <h4 className="text-sm font-semibold text-thb-text-primary mb-2">Description</h4>
                                          <p className="text-sm text-thb-text-secondary whitespace-pre-wrap">{job.description}</p>
                                        </div>
                                        <div className="space-y-3">
                                          {job.requirements && (
                                            <div>
                                              <h4 className="text-sm font-semibold text-thb-text-primary mb-2">Requirements</h4>
                                              <p className="text-sm text-thb-text-secondary whitespace-pre-wrap">{job.requirements}</p>
                                            </div>
                                          )}
                                          {(job.experience || job.salary) && (
                                            <div className="flex gap-4">
                                              {job.experience && <span className="text-sm text-thb-text-secondary">Experience: <strong>{job.experience}</strong></span>}
                                              {job.salary && <span className="text-sm text-thb-text-secondary">Salary: <strong>{job.salary}</strong></span>}
                                            </div>
                                          )}
                                          {job.closingDate && (
                                            <span className="text-sm text-thb-text-secondary flex items-center gap-1">
                                              <FiCalendar className="w-3.5 h-3.5" />Closes {formatDate(job.closingDate)}
                                            </span>
                                          )}
                                        </div>
                                      </div>
                                      {/* Applications for this job */}
                                      {job.applications && job.applications.length > 0 && (
                                        <div>
                                          <div className="flex items-center justify-between mb-2">
                                            <h4 className="text-sm font-semibold text-thb-text-primary">Applications ({job.applications.length})</h4>
                                            {!isRecruiterOrAdmin && (
                                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-semibold ring-1 ring-emerald-200" title="PII is masked for your role per REQ-SEC-REC-03.">
                                                <FiShield className="w-2.5 h-2.5" /> PII masked
                                              </span>
                                            )}
                                          </div>
                                          <div className="space-y-2 max-h-64 overflow-y-auto">
                                            {job.applications.map(rawApp => {
                                              const app = maskCandidateFields(
                                                rawApp as unknown as Record<string, unknown>,
                                                user?.role,
                                                piiPolicies,
                                              ) as unknown as JobApplication & { __piiMaskedFields?: string[] };
                                              const appBadge = getAppStatusBadge(app.status);
                                              const isEditing = editingAppId === app.id;
                                              const maskedFields = app.__piiMaskedFields || [];
                                              return (
                                                <div key={app.id} className={`flex items-center justify-between p-3 bg-white rounded-lg border transition-colors ${isEditing ? 'border-teal-300 bg-teal-50/50' : 'border-thb-border'}`}>
                                                  <div className="min-w-0">
                                                    <div className="flex items-center gap-1.5">
                                                      <p className="text-sm font-medium text-thb-text-primary">{app.candidateName}</p>
                                                      {maskedFields.length > 0 && (
                                                        <span
                                                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-semibold ring-1 ring-emerald-200"
                                                          title={buildPiiMaskTooltip(maskedFields)}
                                                        >
                                                          <FiShield className="w-2.5 h-2.5" /> PII masked
                                                        </span>
                                                      )}
                                                    </div>
                                                    <p className="text-xs text-thb-text-muted">{app.candidateEmail} · Applied {formatDate(app.appliedDate)}</p>
                                                  </div>
                                                  {isEditing ? (
                                                    <div className="flex items-center gap-2">
                                                      <select
                                                        value={editAppStatus}
                                                        onChange={e => setEditAppStatus(e.target.value)}
                                                        className="px-2 py-1 rounded border border-thb-border text-xs focus:outline-none focus:ring-2 focus:ring-teal-500/20"
                                                      >
                                                        <option value="applied">Applied</option>
                                                        <option value="screening">Screening</option>
                                                        <option value="shortlisted">Shortlisted</option>
                                                        <option value="interview">Interview</option>
                                                        <option value="rejected">Rejected</option>
                                                      </select>
                                                      <button onClick={() => handleSaveAppStatus(app.id)} className="px-2.5 py-1 bg-teal-600 text-white text-xs font-medium rounded hover:bg-teal-700 transition-colors">
                                                        Save
                                                      </button>
                                                      <button onClick={handleCancelAppEdit} className="px-2.5 py-1 border border-thb-border text-xs font-medium rounded hover:bg-slate-50 transition-colors">
                                                        Cancel
                                                      </button>
                                                    </div>
                                                  ) : (
                                                    <div className="flex items-center gap-2">
                                                      <span className={appBadge.className}>{appBadge.label}</span>
                                                      {isAdmin && ['applied', 'screening', 'shortlisted', 'interview'].includes(app.status) && (
                                                        <button onClick={() => handleOpenAppEdit(app)} className="p-1 rounded text-thb-text-muted hover:text-amber-500 hover:bg-amber-50 transition-colors" title="Change Hiring Stage">
                                                          <FiEdit2 className="w-3.5 h-3.5" />
                                                        </button>
                                                      )}
                                                    </div>
                                                  )}
                                                </div>
                                              );
                                            })}
                                          </div>
                                        </div>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </>
                          )}
                        </Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
          </div>
          <section className="thb-card flex min-h-0 h-full flex-col overflow-hidden border border-thb-border">
            <div className="border-b border-thb-border px-4 py-3"><h2 className="text-lg font-bold text-thb-text-primary">Job Details</h2><p className="mt-0.5 text-xs text-thb-text-muted">Select a job to view its posting details.</p></div>
            {selectedJob ? <div className="flex h-[calc(100%-4.5rem)] flex-col gap-3 overflow-y-auto p-4">
              <div className="flex items-start justify-between gap-3"><div><h3 className="text-xl font-bold text-slate-950">{selectedJob.title}</h3><p className="mt-1 text-xs text-slate-500">{selectedJob.position || 'Job posting'} · {selectedJob.department?.name || 'Department'}</p></div><span className={getJobApprovalBadge(selectedJob) ? getJobApprovalBadge(selectedJob)!.className : getJobStatusBadge(selectedJob.status).className}>{getJobApprovalBadge(selectedJob) ? getJobApprovalBadge(selectedJob)!.label : getJobStatusBadge(selectedJob.status).label}</span></div>
              {/* Job approval chain — mirrors the requisition approval panel:
                  tier progress + Approve / Reject / Return for Changes for the
                  current-tier approver, return reason for the requester. */}
              {(() => {
                const approvalBadge = getJobApprovalBadge(selectedJob);
                const qRow = jobApprovalRow(selectedJob.id);
                let chain: Array<{ tier?: number; label?: string; approverType?: string }> = [];
                try {
                  const raw = selectedJob.jobApprovalChain ? JSON.parse(selectedJob.jobApprovalChain) : [];
                  if (Array.isArray(raw)) chain = raw;
                } catch { /* keep [] */ }
                const s = String(selectedJob.jobApprovalStatus || 'pending');
                const tierMatch = s.match(/^tier_(\d+)_approved$/);
                const doneCount = s === 'approved' ? chain.length : tierMatch ? parseInt(tierMatch[1], 10) : 0;
                if (!approvalBadge && chain.length === 0) return null;
                return (
                  <div className="rounded-lg border border-slate-200 bg-white p-3">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-xs font-bold text-slate-800">Approval {qRow?.currentTier ? <span className="font-normal text-slate-500">· waiting on {qRow.currentTier.label || qRow.currentTier.approverType} ({(qRow.currentTier.index ?? 0) + 1}/{qRow.currentTier.total})</span> : null}</h4>
                      {approvalBadge && <span className={approvalBadge.className}>{approvalBadge.label}</span>}
                    </div>
                    {chain.length > 0 && (
                      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px] font-semibold">
                        {chain.map((t, i) => (
                          <span key={i} className="inline-flex items-center gap-1">
                            <span className={`rounded-full px-2 py-1 ${i < doneCount ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' : i === doneCount && s !== 'rejected' && s !== 'returned' ? 'bg-amber-50 text-amber-700 ring-1 ring-amber-200' : 'bg-slate-100 text-slate-500 ring-1 ring-slate-200'}`}>
                              {i < doneCount ? '✓ ' : ''}{t.label || String(t.approverType || '').replace(/_/g, ' ')}
                            </span>
                            {i < chain.length - 1 && <span className="text-slate-300">→</span>}
                          </span>
                        ))}
                      </div>
                    )}
                    {qRow?.canApprove && selectedJob.status === 'pending_approval' && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button type="button" onClick={() => handleJobApprovalAction(selectedJob.id, 'approve')} disabled={jobActionBusy} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-50"><FiCheck className="h-3.5 w-3.5" />Approve{qRow.currentTier ? ` (${qRow.currentTier.label || qRow.currentTier.approverType})` : ''}</button>
                        <button type="button" onClick={() => handleJobApprovalAction(selectedJob.id, 'reject')} disabled={jobActionBusy} className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-2 text-xs font-bold text-red-600 transition hover:bg-red-50 disabled:opacity-50"><FiXCircle className="h-3.5 w-3.5" />Reject</button>
                        <button type="button" onClick={() => handleJobApprovalAction(selectedJob.id, 'return')} disabled={jobActionBusy} className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs font-bold text-amber-700 transition hover:bg-amber-50 disabled:opacity-50"><FiRotateCcw className="h-3.5 w-3.5" />Return for Changes</button>
                      </div>
                    )}
                    {s === 'returned' && selectedJob.jobApprovalRemarks && (
                      <div className="mt-3 rounded-md border border-red-200 bg-red-50 p-2.5">
                        <p className="text-xs font-bold text-red-700">Returned for correction — please review the approver’s reason, update the posting and resubmit.</p>
                        <p className="mt-0.5 break-words text-xs text-red-600"><span className="font-semibold">Approver’s reason:</span> {selectedJob.jobApprovalRemarks}</p>
                      </div>
                    )}
                    {s === 'rejected' && selectedJob.jobApprovalRemarks && (
                      <div className="mt-3 rounded-md border border-red-200 bg-red-50 p-2.5">
                        <p className="text-xs font-bold text-red-700">Rejected during approval.</p>
                        <p className="mt-0.5 break-words text-xs text-red-600"><span className="font-semibold">Reason:</span> {selectedJob.jobApprovalRemarks}</p>
                      </div>
                    )}
                  </div>
                );
              })()}
              <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-slate-50/60 px-3 text-xs"><div className="flex items-center justify-between gap-4 py-2"><span className="text-slate-500">Employment type</span><b className="capitalize text-slate-900">{selectedJob.type}</b></div><div className="flex items-center justify-between gap-4 py-2"><span className="text-slate-500">Openings</span><b className="text-slate-900">{selectedJob.vacancies}</b></div><div className="flex items-center justify-between gap-4 py-2"><span className="text-slate-500">Location</span><b className="text-right text-slate-900">{selectedJob.location || 'Not specified'}</b></div><div className="flex items-center justify-between gap-4 py-2"><span className="text-slate-500">Closing date</span><b className="text-slate-900">{selectedJob.closingDate ? formatDate(selectedJob.closingDate) : 'Not specified'}</b></div><div className="flex items-center justify-between gap-4 py-2"><span className="text-slate-500">Salary budget</span><b className="text-right text-slate-900">{selectedJob.salary || 'Not specified'}</b></div></div>
              <div><h4 className="text-xs font-bold text-slate-800">Interview Rounds</h4><div className="mt-1 flex flex-wrap gap-1.5">{parseInterviewPlan(selectedJob.interviewPlan || '').map((round, index) => <span key={`${round.name}-${index}`} className="rounded-full bg-emerald-50 px-2 py-1 text-[10px] font-semibold text-emerald-700">{index + 1}. {round.name || 'Unnamed round'}</span>)}</div></div>
              <div className="rounded-lg border border-emerald-100 bg-emerald-50/60 p-3"><h4 className="text-xs font-bold text-emerald-900">Applications</h4><p className="mt-1 text-2xl font-bold text-emerald-700">{selectedJob._count?.applications || selectedJob.applications?.length || 0}</p></div>
              <div className="space-y-3"><div><h4 className="text-xs font-bold text-slate-800">Description</h4><p className="mt-1 line-clamp-3 whitespace-pre-wrap rounded-lg bg-slate-50 p-2.5 text-xs leading-5 text-slate-600">{selectedJob.description || 'No description added.'}</p></div><div><h4 className="text-xs font-bold text-slate-800">Requirements</h4><p className="mt-1 line-clamp-3 whitespace-pre-wrap rounded-lg bg-slate-50 p-2.5 text-xs leading-5 text-slate-600">{selectedJob.requirements || 'No requirements added.'}</p></div></div>
              <div className="mt-auto flex flex-wrap gap-2 border-t border-slate-100 pt-3"><button type="button" onClick={() => handleOpenEditJobForm(selectedJob)} className="rounded-lg border border-thb-border px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">Edit Job</button><Link href={`/recruitment/${selectedJob.id}`} className="rounded-lg border border-teal-200 px-3 py-2 text-xs font-semibold text-teal-700 hover:bg-teal-50">View Applications</Link><button type="button" onClick={() => setDeleteConfirmId(selectedJob.id)} className="rounded-lg border border-red-200 px-3 py-2 text-xs font-semibold text-red-600 hover:bg-red-50">Delete</button></div>
            </div> : <div className="flex h-[420px] items-center justify-center p-6 text-center text-sm text-slate-500">No job postings available.</div>}
          </section>
        </div>
        )}
        {jobsSubTab === 'requisitions' && (
          <ApprovedRequisitionsPanel
            requisitions={approvedRequisitions}
            loading={loadingApprovedReqs}
            onConvert={handleCreateJobFromRequisition}
            onRefresh={fetchApprovedRequisitions}
          />
        )}
        </>
      )}

      {/* ═══════════════════════════════════════════════════════════ */}
      {/* CANDIDATES TAB                                              */}
      {/* ═══════════════════════════════════════════════════════════ */}
      {activeTab === 'candidates' && (
        <div className="space-y-4">
          {/* Candidate Filter Bar */}
          <div className="thb-card p-4">
            <div className="flex flex-col sm:flex-row sm:items-center gap-3">
              <div className="relative flex-1 min-w-0">
                <FiSearch className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-thb-text-muted" />
                <input
                  type="text"
                  placeholder="Search candidates by name, email, or role..."
                  value={candidateSearch}
                  onChange={e => setCandidateSearch(e.target.value)}
                  className="w-full pl-10 pr-4 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400"
                />
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={candidateStatusFilter}
                  onChange={e => setCandidateStatusFilter(e.target.value)}
                  className="px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400 bg-white min-w-[140px]"
                >
                  <option value="">All Status</option>
                  <option value="applied">Applied</option>
                  <option value="screening">Screening</option>
                  <option value="interview">Interview</option>
                  <option value="offered">Offered</option>
                  <option value="hired">Hired</option>
                  <option value="rejected">Rejected</option>
                </select>
                {candidateStatusFilter && (
                  <button
                    onClick={() => { setCandidateSearch(''); setCandidateStatusFilter(''); }}
                    className="px-3 py-2.5 rounded-lg border border-thb-border text-xs font-medium text-thb-text-secondary hover:bg-slate-50 transition-colors"
                  >
                    Clear
                  </button>
                )}
                {/* View Toggle */}
                <div className="flex items-center gap-1 ml-1 border-l border-thb-border pl-2">
                  <button
                    onClick={() => setCandidateViewMode('list')}
                    className={`p-2 rounded-lg transition-colors ${candidateViewMode === 'list' ? 'bg-teal-500 text-white shadow-sm' : 'bg-white text-thb-text-secondary hover:bg-slate-50 border border-thb-border'}`}
                    title="List View"
                  >
                    <FiList className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => setCandidateViewMode('grid')}
                    className={`p-2 rounded-lg transition-colors ${candidateViewMode === 'grid' ? 'bg-teal-500 text-white shadow-sm' : 'bg-white text-thb-text-secondary hover:bg-slate-50 border border-thb-border'}`}
                    title="Grid View"
                  >
                    <FiGrid className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* ═══ Kanban Pipeline View (triggered by ?view=kanban) ═══ */}
          {/* 6-column funnel: Sourced → Screening → Shortlisted → Interview → Offer → Hired */}
          {/* Matches the Pipeline sidebar item's reference screenshot */}
          {urlView === 'kanban' ? (
            <KanbanPipelineView
              applications={displayApplications}
              onMove={handleSaveAppStatus}
              isAdmin={isAdmin}
              onSchedule={(app) => {
                setScheduleAppId(app.id);
                // Department auto-selected from the job the candidate applied to.
                setScheduleAppDept(app.departmentId || app.jobPosting?.departmentId || '');
                setSelectedPanelIds([]);
                queueMicrotask(() => fetchModalDepartments());
              }}
            />
          ) : urlView === 'interviews' ? (
            /* ═══ Interview Sync View (?view=interviews) ═══ */
            /* Shows candidates in 'interview' status with their interview round +
               type (HR/Technical/AI) — synced with the Interview table. */
            <InterviewSyncView applications={displayApplications} jobPostings={jobPostings} departments={departments} loading={loading} />
          ) : urlView === 'resumes' ? (
            /* ═══ Resume Filter View (?view=resumes) ═══ */
            /* Filter bar (type/role/department) + resume list for all candidates
               who applied for jobs. */
            <ResumeFilterView
              applications={displayApplications}
              jobPostings={jobPostings}
              departments={departments}
              loading={loading}
              search={candidateSearch}
              setSearch={setCandidateSearch}
            />
          ) : candidateViewMode === 'list' ? (
          <div className="thb-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-thb-border bg-slate-50/80">
                    <th className="text-left px-5 py-3.5 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">Cand ID</th>
                    <th className="text-left px-5 py-3.5 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">Candidate</th>
                    <th className="text-left px-5 py-3.5 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">Applied Role</th>
                    <th className="text-left px-5 py-3.5 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">Applied Date</th>
                    <th className="text-left px-5 py-3.5 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">Sentiment</th>
                    <th className="text-left px-5 py-3.5 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">Status</th>
                    <th className="text-right px-5 py-3.5 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    Array.from({ length: 5 }).map((_, i) => (
                      <tr key={i} className="border-b border-thb-border/50 animate-pulse">
                        <td className="px-5 py-3"><div className="h-3 w-16 bg-slate-200 rounded" /></td>
                        <td className="px-5 py-3"><div className="h-3 w-32 bg-slate-200 rounded" /></td>
                        <td className="px-5 py-3"><div className="h-3 w-28 bg-slate-200 rounded" /></td>
                        <td className="px-5 py-3"><div className="h-3 w-20 bg-slate-200 rounded" /></td>
                        <td className="px-5 py-3"><div className="h-5 w-20 bg-slate-200 rounded-full" /></td>
                        <td className="px-5 py-3"><div className="h-5 w-16 bg-slate-200 rounded-full" /></td>
                        <td className="px-5 py-3"><div className="h-3 w-12 bg-slate-200 rounded ml-auto" /></td>
                      </tr>
                    ))
                  ) : filteredCandidates.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-5 py-16 text-center">
                        <FiUsers className="w-12 h-12 text-thb-text-muted mx-auto mb-3" />
                        <p className="text-thb-text-secondary font-medium">No candidates found</p>
                        <p className="text-sm text-thb-text-muted mt-1">{displayApplications.length === 0 ? 'Applications will appear here once candidates apply' : 'Try adjusting your search or filter'}</p>
                      </td>
                    </tr>
                  ) : (
                    filteredCandidates.map(app => {
                      const badge = getAppStatusBadge(app.status);
                      const isEditing = editingAppId === app.id;
                      const isAppExpanded = expandedAppId === app.id;
                      const sentiment = sentimentByApp[app.id];
                      const parseState = parseByApp[app.id];
                      const sentimentBadge = getSentimentBadge(sentiment);
                      const maskedFields = app.__piiMaskedFields || [];
                      const piiTooltip = buildPiiMaskTooltip(maskedFields);
                      const initials = getInitials(app.candidateName);
                      const avatarColor = getAvatarColor(app.candidateName);
                      const candId = `CAN-${app.id.slice(0, 6).toUpperCase()}`;
                      return (
                        <Fragment key={app.id}>
                          <tr className={`border-b border-thb-border/50 transition-colors ${isEditing ? 'bg-teal-50/50' : 'hover:bg-slate-50/50'}`}>
                            <td className="px-5 py-3">
                              <span className="text-xs font-mono text-thb-text-muted">{candId}</span>
                            </td>
                            <td className="px-5 py-3">
                              <div className="flex items-center gap-3">
                                <div className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold flex-shrink-0 ${avatarColor}`}>
                                  {initials}
                                </div>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <p className="text-sm font-medium text-thb-text-primary truncate">{app.candidateName}</p>
                                    {maskedFields.length > 0 && (
                                      <span
                                        className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[9px] font-semibold ring-1 ring-emerald-200 flex-shrink-0"
                                        title={piiTooltip}
                                      >
                                        <FiShield className="w-2 h-2" />
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-xs text-thb-text-muted truncate">{app.candidateEmail}</p>
                                </div>
                              </div>
                            </td>
                            <td className="px-5 py-3 text-sm text-thb-text-secondary truncate max-w-[200px]">{app.jobPosting?.title || '—'}</td>
                            <td className="px-5 py-3 text-sm text-thb-text-secondary">{formatDate(app.appliedDate)}</td>
                            <td className="px-5 py-3">
                              <div className="flex items-center gap-1">
                                <span className={sentimentBadge.className} title={sentimentBadge.title}>{sentimentBadge.label}</span>
                                {isAdmin && (
                                  <button
                                    onClick={() => handleRunSentiment(app.id)}
                                    disabled={runningSentimentAppId === app.id}
                                    className="p-1 rounded text-thb-text-muted hover:text-teal-600 hover:bg-teal-50 transition-colors disabled:opacity-50"
                                    title="Run sentiment analysis"
                                  >
                                    {runningSentimentAppId === app.id ? <FiRefreshCw className="w-3 h-3 animate-spin" /> : <FiActivity className="w-3 h-3" />}
                                  </button>
                                )}
                              </div>
                            </td>
                            <td className="px-5 py-3">
                              {isEditing ? (
                                <select
                                  value={editAppStatus}
                                  onChange={e => setEditAppStatus(e.target.value)}
                                  className="px-2 py-1 rounded border border-thb-border text-xs focus:outline-none focus:ring-2 focus:ring-teal-500/20"
                                >
                                  <option value="applied">Applied</option>
                                  <option value="screening">Screening</option>
                                  <option value="shortlisted">Shortlisted</option>
                                  <option value="interview">Interview</option>
                                  <option value="rejected">Rejected</option>
                                </select>
                              ) : (
                                <span className={badge.className}>{badge.label}</span>
                              )}
                            </td>
                            <td className="px-5 py-3">
                              {isEditing ? (
                                <div className="flex items-center justify-end gap-1">
                                  <button onClick={() => handleSaveAppStatus(app.id)} className="px-2.5 py-1 bg-teal-600 text-white text-xs font-medium rounded hover:bg-teal-700 transition-colors">
                                    Save
                                  </button>
                                  <button onClick={handleCancelAppEdit} className="px-2.5 py-1 border border-thb-border text-xs font-medium rounded hover:bg-slate-50 transition-colors">
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <div className="flex items-center justify-end gap-1">
                                  {isAdmin && app.status === 'interview' && (
                                    <button onClick={() => {
                                      setScheduleAppId(app.id);
                                      // Find the job posting's department — pass the ID (not the name)
                                      // so the panel-availability API can resolve it directly.
                                      const job = jobPostings.find(j => j.id === app.jobPostingId);
                                      setScheduleAppDept(job?.department?.id || '');
                                      // Prime the department dropdown — fires once per page mount
                                      // (idempotent via the modalDepartmentsLoaded guard inside).
                                      fetchModalDepartments();
                                    }} className="p-2 rounded-lg text-thb-text-muted hover:text-teal-600 hover:bg-teal-50 transition-colors" title="Schedule Interview">
                                      <FiCalendar className="w-4 h-4" />
                                    </button>
                                  )}
                                  {/* Reschedule Interview — fetches the latest scheduled interview for this app and reschedules it */}
                                  {isAdmin && app.status === 'interview' && (
                                    <button
                                      onClick={async () => {
                                        try {
                                          const res = await fetch(`/api/interviews?jobApplicationId=${app.id}&status=scheduled&limit=1`, { headers: getAuthHeaders() });
                                          if (res.ok) {
                                            const data = await res.json();
                                            const ints = data.data || [];
                                            if (ints.length > 0) {
                                              const iid = ints[0].id;
                                              const newDate = prompt('Enter new date (YYYY-MM-DD):');
                                              if (!newDate) return;
                                              const newTime = prompt('Enter new time (HH:MM):', '10:00') || '10:00';
                                              const patchRes = await fetch('/api/interviews', {
                                                method: 'PATCH',
                                                headers: getAuthHeaders(),
                                                body: JSON.stringify({ id: iid, action: 'reschedule', newDate, newTime, newDuration: 60 }),
                                              });
                                              if (patchRes.ok) {
                                                toast.success(`Interview rescheduled to ${newDate} ${newTime}`);
                                              } else {
                                                const d = await patchRes.json();
                                                toast.error(d.error || 'Reschedule failed');
                                              }
                                            } else {
                                              toast.error('No scheduled interview found for this candidate. Use the Schedule Interview button first.');
                                            }
                                          }
                                        } catch { toast.error('Failed to reschedule'); }
                                      }}
                                      className="p-2 rounded-lg text-thb-text-muted hover:text-blue-600 hover:bg-blue-50 transition-colors"
                                      title="Reschedule Interview"
                                    >
                                      <FiRefreshCw className="w-4 h-4" />
                                    </button>
                                  )}
                                  {/* GAP FIX #6: "Extend Offer" button — opens the offers page pre-filled with the candidate's data */}
                                  {isAdmin && (app.status === 'interview' || app.status === 'shortlisted') && (
                                    <button onClick={() => {
                                      const params = new URLSearchParams({
                                        candidateId: app.id,
                                        candidateName: app.candidateName || '',
                                        candidateEmail: app.candidateEmail || '',
                                        jobApplicationId: app.id,
                                        position: jobPostings.find(j => j.id === app.jobPostingId)?.title || '',
                                      });
                                      window.location.href = `/offers?${params.toString()}`;
                                    }} className="p-2 rounded-lg text-thb-text-muted hover:text-emerald-600 hover:bg-emerald-50 transition-colors" title="Extend Offer">
                                      <FiFileText className="w-4 h-4" />
                                    </button>
                                  )}
                                  {isAdmin && ['applied', 'screening', 'shortlisted', 'interview'].includes(app.status) && (
                                    <button onClick={() => handleOpenAppEdit(app)} className="p-2 rounded-lg text-thb-text-muted hover:text-amber-600 hover:bg-amber-50 transition-colors" title="Change Hiring Stage">
                                      <FiEdit2 className="w-4 h-4" />
                                    </button>
                                  )}
                                  <button onClick={() => handleToggleAppExpand(app.id)} className={`p-2 rounded-lg border transition-colors ${isAppExpanded ? 'bg-teal-50 text-teal-600 border-teal-200' : 'text-thb-text-secondary border-thb-border hover:bg-slate-50'}`} title="View parsed resume">
                                    {isAppExpanded ? <FiChevronUp className="w-4 h-4" /> : <FiChevronDown className="w-4 h-4" />}
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                          {isAppExpanded && (
                            <tr className="bg-slate-50/40">
                              <td colSpan={7} className="px-6 py-5">
                                <ParsedResumePanel
                                  appId={app.id}
                                  state={parseState}
                                  parsing={parsingAppId === app.id}
                                  onUpload={handleUploadResume}
                                  onReparse={handleReparse}
                                />
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
          ) : (
          /* ── Candidate Grid View ── */
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {filteredCandidates.length === 0 ? (
              <div className="col-span-full text-center py-16">
                <div className="flex flex-col items-center">
                  <div className="w-16 h-16 rounded-2xl bg-slate-100 flex items-center justify-center mb-4">
                    <FiUsers className="w-8 h-8 text-thb-text-muted" />
                  </div>
                  <p className="text-thb-text-secondary font-medium">No candidates found</p>
                  <p className="text-sm text-thb-text-muted mt-1">Try adjusting your search or filters</p>
                </div>
              </div>
            ) : (
              filteredCandidates.map(app => {
                const badge = getAppStatusBadge(app.status);
                const initials = getInitials(app.candidateName);
                const avatarGradient = getAvatarGradient(app.candidateName);
                const rating = app.rating ?? 0;
                const isDemo = app.id.startsWith('demo-');
                return (
                  <div key={app.id} className="thb-card overflow-hidden group transition-all duration-200 hover:shadow-lg">
                    {/* Card Header with Avatar */}
                    <div className="p-5 pb-3">
                      <div className="flex items-start gap-3.5">
                        <div className={`w-12 h-12 rounded-full bg-gradient-to-br ${avatarGradient} flex items-center justify-center text-white text-sm font-bold flex-shrink-0 shadow-sm`}>
                          {initials}
                        </div>
                        <div className="min-w-0 flex-1">
                          <h3 className="font-semibold text-thb-text-primary text-sm truncate">{app.candidateName}</h3>
                          <p className="text-xs text-thb-text-secondary truncate mt-0.5">{app.jobPosting?.title || '—'}</p>
                        </div>
                      </div>
                    </div>

                    {/* Card Details */}
                    <div className="px-5 pb-3 space-y-2">
                      {/* Rating Stars */}
                      <div className="flex items-center gap-1">
                        {Array.from({ length: 5 }).map((_, i) => (
                          <FiStar key={i} className={`w-3.5 h-3.5 ${i < rating ? 'text-amber-400 fill-amber-400' : 'text-slate-200'}`} />
                        ))}
                        {rating === 0 && <span className="text-[10px] text-thb-text-muted ml-1">Not rated</span>}
                      </div>
                      {/* Email */}
                      <div className="flex items-center gap-2 text-xs text-thb-text-secondary">
                        <FiMail className="w-3.5 h-3.5 text-thb-text-muted flex-shrink-0" />
                        <span className="truncate">{app.candidateEmail}</span>
                      </div>
                      {/* Salary */}
                      {app.expectedSalary && (
                        <div className="flex items-center gap-2 text-xs text-thb-text-secondary">
                          <FiAward className="w-3.5 h-3.5 text-thb-text-muted flex-shrink-0" />
                          <span>{app.expectedSalary}</span>
                        </div>
                      )}
                      {/* Applied Date */}
                      <div className="flex items-center gap-2 text-xs text-thb-text-secondary">
                        <FiCalendar className="w-3.5 h-3.5 text-thb-text-muted flex-shrink-0" />
                        <span>{formatDate(app.appliedDate)}</span>
                      </div>
                    </div>

                    {/* Card Footer */}
                    <div className="px-5 py-3 border-t border-thb-border bg-slate-50/50 flex items-center justify-between">
                      <span className={badge.className}>{badge.label}</span>
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => { if (!isDemo) handleToggleAppExpand(app.id); }}
                          className="p-1.5 rounded-lg text-thb-text-muted hover:text-teal-600 hover:bg-teal-50 transition-colors"
                          title="View"
                        >
                          <FiEye className="w-3.5 h-3.5" />
                        </button>
                        {isAdmin && !isDemo && (
                          <>
                            <button
                              onClick={() => { handleSaveAppStatus(app.id, 'shortlisted'); }}
                              className="p-1.5 rounded-lg text-thb-text-muted hover:text-emerald-600 hover:bg-emerald-50 transition-colors"
                              title="Shortlist"
                            >
                              <FiUserCheck className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => { handleSaveAppStatus(app.id, 'rejected'); }}
                              className="p-1.5 rounded-lg text-thb-text-muted hover:text-red-600 hover:bg-red-50 transition-colors"
                              title="Reject"
                            >
                              <FiXCircle className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
          )}
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════ */}
      {/* ANALYTICS TAB (Candidate Search / Job Search Matrix)        */}
      {/* ═══════════════════════════════════════════════════════════ */}
      {activeTab === 'analytics' && (
        <div className="space-y-4">
          {/* Filter panel */}
          <div className="thb-card p-5">
            <div className="flex items-center gap-2 mb-4">
              <FiUsers className="w-4 h-4 text-teal-600" />
              <h3 className="text-sm font-semibold text-thb-text-primary">Candidate Shortlist Filters</h3>
              <span className="text-[11px] text-thb-text-muted ml-2">
                Filter candidates across all applications by skill, experience, salary, and more
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="text-[11px] font-medium text-thb-text-secondary uppercase tracking-wider">Skills (comma-separated)</label>
                <input
                  type="text"
                  value={searchFilters.skills}
                  onChange={(e) => setSearchFilters({ ...searchFilters, skills: e.target.value })}
                  placeholder="react, nodejs, aws"
                  className="mt-1 w-full px-3 py-2 border border-thb-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
                <p className="text-[10px] text-thb-text-muted mt-0.5">Candidate must have ALL listed skills</p>
              </div>

              <div>
                <label className="text-[11px] font-medium text-thb-text-secondary uppercase tracking-wider">Experience (years)</label>
                <div className="mt-1 flex gap-1.5">
                  <input
                    type="number"
                    min="0"
                    value={searchFilters.minExperienceYears}
                    onChange={(e) => setSearchFilters({ ...searchFilters, minExperienceYears: e.target.value })}
                    placeholder="Min"
                    className="w-full px-2 py-2 border border-thb-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                  <input
                    type="number"
                    min="0"
                    value={searchFilters.maxExperienceYears}
                    onChange={(e) => setSearchFilters({ ...searchFilters, maxExperienceYears: e.target.value })}
                    placeholder="Max"
                    className="w-full px-2 py-2 border border-thb-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                </div>
              </div>

              <div>
                <label className="text-[11px] font-medium text-thb-text-secondary uppercase tracking-wider">Expected Salary (LPA)</label>
                <div className="mt-1 flex gap-1.5">
                  <input
                    type="number"
                    min="0"
                    value={searchFilters.minSalary}
                    onChange={(e) => setSearchFilters({ ...searchFilters, minSalary: e.target.value })}
                    placeholder="Min"
                    className="w-full px-2 py-2 border border-thb-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                  <input
                    type="number"
                    min="0"
                    value={searchFilters.maxSalary}
                    onChange={(e) => setSearchFilters({ ...searchFilters, maxSalary: e.target.value })}
                    placeholder="Max"
                    className="w-full px-2 py-2 border border-thb-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                </div>
              </div>

              <div>
                <label className="text-[11px] font-medium text-thb-text-secondary uppercase tracking-wider">Status</label>
                <select
                  value={searchFilters.status}
                  onChange={(e) => setSearchFilters({ ...searchFilters, status: e.target.value })}
                  className="mt-1 w-full px-3 py-2 border border-thb-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500 bg-white"
                >
                  <option value="">All (excl. rejected)</option>
                  <option value="applied">Applied</option>
                  <option value="screening">Screening</option>
                  <option value="interview">Interview</option>
                  <option value="offered">Offered</option>
                  <option value="offer_accepted">Offer Accepted</option>
                  <option value="offer_declined">Offer Declined</option>
                  <option value="offer_expired">Offer Expired</option>
                  <option value="preboarding">Preboarding</option>
                  <option value="bgv_in_progress">BGV In Progress</option>
                  <option value="bgv_passed">BGV Passed</option>
                  <option value="hired">Hired</option>
                  <option value="talent_pool">Talent Pool</option>
                  <option value="rejected">Rejected</option>
                </select>
              </div>

              <div>
                <label className="text-[11px] font-medium text-thb-text-secondary uppercase tracking-wider">Job Posting</label>
                <select
                  value={searchFilters.jobPostingId}
                  onChange={(e) => setSearchFilters({ ...searchFilters, jobPostingId: e.target.value })}
                  className="mt-1 w-full px-3 py-2 border border-thb-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500 bg-white"
                >
                  <option value="">All jobs</option>
                  {displayJobs.map(j => (
                    <option key={j.id} value={j.id}>{j.title}</option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="text-[11px] font-medium text-thb-text-secondary uppercase tracking-wider">Search name / email / skill</label>
                <input
                  type="text"
                  value={searchFilters.q}
                  onChange={(e) => setSearchFilters({ ...searchFilters, q: e.target.value })}
                  placeholder="e.g. alice@example.com or python"
                  className="mt-1 w-full px-3 py-2 border border-thb-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                  onKeyDown={(e) => { if (e.key === 'Enter') runCandidateSearch(); }}
                />
              </div>
            </div>

            <div className="mt-4 flex items-center gap-2">
              <button
                onClick={runCandidateSearch}
                disabled={searching}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-teal-600 hover:bg-teal-700 disabled:bg-slate-300 text-white text-sm font-medium transition-colors"
              >
                {searching ? (
                  <><div className="w-3.5 h-3.5 border-2 border-white/40 border-t-white rounded-full animate-spin" /> Searching…</>
                ) : (
                  <><FiBarChart2 className="w-3.5 h-3.5" /> Search Candidates</>
                )}
              </button>
              <button
                onClick={() => {
                  setSearchFilters({ skills: '', minExperienceYears: '', maxExperienceYears: '', minSalary: '', maxSalary: '', status: '', jobPostingId: '', q: '' });
                  setSearchResults(null);
                }}
                className="px-3 py-2 rounded-lg border border-thb-border text-xs font-medium text-thb-text-secondary hover:bg-slate-50 transition-colors"
              >
                Clear filters
              </button>
            </div>
          </div>

          {/* Results */}
          {searchResults && (
            <>
              {/* Summary stats */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="thb-card p-3">
                  <p className="text-[10px] uppercase tracking-wider text-thb-text-muted font-medium">Total Matches</p>
                  <p className="text-2xl font-bold text-teal-600 mt-0.5">{searchResults.summary.totalMatches}</p>
                </div>
                <div className="thb-card p-3">
                  <p className="text-[10px] uppercase tracking-wider text-thb-text-muted font-medium">Avg Experience</p>
                  <p className="text-2xl font-bold text-thb-text-primary mt-0.5">
                    {searchResults.summary.avgExperienceYears}<span className="text-xs font-medium ml-1 text-thb-text-muted">yrs</span>
                  </p>
                </div>
                <div className="thb-card p-3">
                  <p className="text-[10px] uppercase tracking-wider text-thb-text-muted font-medium">Avg Expected Salary</p>
                  <p className="text-2xl font-bold text-thb-text-primary mt-0.5">
                    {searchResults.summary.avgExpectedSalaryLpa !== null ? (
                      <>{searchResults.summary.avgExpectedSalaryLpa}<span className="text-xs font-medium ml-1 text-thb-text-muted">LPA</span></>
                    ) : '—'}
                  </p>
                </div>
                <div className="thb-card p-3">
                  <p className="text-[10px] uppercase tracking-wider text-thb-text-muted font-medium">Unique Skills Found</p>
                  <p className="text-2xl font-bold text-thb-text-primary mt-0.5">{searchResults.summary.uniqueSkills.length}</p>
                </div>
              </div>

              {/* Unique skills cloud */}
              {searchResults.summary.uniqueSkills.length > 0 && (
                <div className="thb-card p-3">
                  <p className="text-[11px] font-semibold text-thb-text-secondary uppercase tracking-wider mb-2">Skills found in matching candidates (click to filter)</p>
                  <div className="flex flex-wrap gap-1.5">
                    {searchResults.summary.uniqueSkills.slice(0, 40).map(s => (
                      <button
                        key={s}
                        onClick={() => {
                          const current = searchFilters.skills.split(',').map(x => x.trim()).filter(Boolean);
                          if (!current.includes(s)) {
                            setSearchFilters({ ...searchFilters, skills: [...current, s].join(', ') });
                          }
                        }}
                        className="text-[10px] px-2 py-0.5 rounded bg-teal-50 text-teal-700 border border-teal-200 hover:bg-teal-100 transition-colors"
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Candidate cards */}
              {searchResults.candidates.length === 0 ? (
                <div className="thb-card text-center py-12">
                  <FiUsers className="w-12 h-12 text-thb-text-muted mx-auto mb-3" />
                  <p className="text-thb-text-secondary font-medium">No candidates match your filters</p>
                  <p className="text-sm text-thb-text-muted mt-1">Try widening the experience / salary range or removing some skills</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {searchResults.candidates.map((c: Record<string, unknown>, idx: number) => {
                    const cAny = c as Record<string, unknown>;
                    const masked = !isRecruiterOrAdmin ? maskCandidateFields({
                      candidateName: cAny.candidateName as string,
                      candidateEmail: cAny.candidateEmail as string,
                      candidatePhone: cAny.candidatePhone as string | null,
                    }, user?.role, piiPolicies) : null;
                    const displayName = (masked?.candidateName ?? cAny.candidateName) as string;
                    const displayEmail = (masked?.candidateEmail ?? cAny.candidateEmail) as string;
                    const displayPhone = (masked?.candidatePhone ?? cAny.candidatePhone) as string | null;
                    const cSkills = (cAny.skills || []) as string[];
                    const cApplications = (cAny.applications || []) as Record<string, unknown>[];
                    const totalExpYears = cAny.totalExperienceYears as number;
                    const expSalaryLpa = cAny.expectedSalaryLpa as number | null;
                    const latestStatus = cAny.latestStatus as string;
                    const matchScore = cAny.matchScore as number | null;
                    return (
                      <div key={displayEmail} className="thb-card p-4 hover:shadow-md transition-shadow">
                        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-[10px] font-mono text-thb-text-muted">#{idx + 1}</span>
                              <h4 className="text-sm font-semibold text-thb-text-primary">{displayName}</h4>
                              <span className={`text-[10px] px-2 py-0.5 rounded border ${getAppStatusBadge(latestStatus).className}`}>
                                {latestStatus}
                              </span>
                              {matchScore !== null && (
                                <span className={`text-[10px] px-2 py-0.5 rounded font-medium ${
                                  matchScore >= 75 ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' :
                                  matchScore >= 50 ? 'bg-amber-50 text-amber-700 border border-amber-200' :
                                  'bg-rose-50 text-rose-700 border border-rose-200'
                                }`}>
                                  ★ Match: {Math.round(matchScore)}%
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-3 mt-1.5 text-xs text-thb-text-secondary">
                              <span className="flex items-center gap-1"><FiMail className="w-3 h-3" />{displayEmail}</span>
                              {displayPhone && <span className="flex items-center gap-1"><FiPhone className="w-3 h-3" />{displayPhone}</span>}
                              <span className="flex items-center gap-1"><FiBriefcase className="w-3 h-3" />{totalExpYears > 0 ? `${totalExpYears.toFixed(1)} yrs exp` : 'Exp unknown'}</span>
                              {expSalaryLpa !== null && (
                                <span className="flex items-center gap-1"><FiStar className="w-3 h-3" />₹{expSalaryLpa} LPA</span>
                              )}
                            </div>
                            {cSkills.length > 0 && (
                              <div className="flex flex-wrap gap-1 mt-2">
                                {cSkills.slice(0, 15).map((s: string, i: number) => (
                                  <span key={`${s}-${i}`} className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                                    {s}
                                  </span>
                                ))}
                                {cSkills.length > 15 && (
                                  <span className="text-[10px] px-1.5 py-0.5 text-slate-500">+{cSkills.length - 15} more</span>
                                )}
                              </div>
                            )}
                            {cApplications.length > 0 && (
                              <div className="mt-2 text-[11px] text-thb-text-muted">
                                <span className="font-medium">Applied to:</span>{' '}
                                {cApplications.slice(0, 3).map((a: Record<string, unknown>, i: number) => (
                                  <span key={a.id as string}>
                                    {i > 0 && ' · '}
                                    <span className="text-thb-text-secondary">{a.jobTitle as string}</span>
                                    {a.company && <span className="text-thb-text-muted"> ({a.company as string})</span>}
                                  </span>
                                ))}
                                {cApplications.length > 3 && <span className="text-thb-text-muted"> +{cApplications.length - 3} more</span>}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      )}
      {/* Task 167: Interview Scheduling Modal */}
      {scheduleAppId && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between p-5 border-b border-thb-border">
              <h2 className="text-lg font-bold text-thb-text-primary">Schedule Interview</h2>
              <button onClick={() => setScheduleAppId(null)} className="p-2 rounded-lg text-thb-text-muted hover:text-thb-text-primary hover:bg-slate-100">
                <FiX className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-thb-text-secondary mb-1">Interview Type *</label>
                <select value={interviewForm.type} onChange={(e) => setInterviewForm({ ...interviewForm, type: e.target.value })} className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm">
                  <option value="technical">Technical Interview</option>
                  <option value="hr">HR Interview</option>
                  <option value="ai">AI Interview</option>
                  <option value="offline_panel">Panel Interview (Offline)</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-thb-text-secondary mb-1">Date *</label>
                  <input type="date" value={interviewForm.date} onChange={(e) => setInterviewForm(prev => ({ ...prev, date: e.target.value }))} onInput={(e) => setInterviewForm(prev => ({ ...prev, date: (e.target as HTMLInputElement).value }))} className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-thb-text-secondary mb-1">Time</label>
                  <input type="time" value={interviewForm.time} onChange={(e) => setInterviewForm({ ...interviewForm, time: e.target.value })} className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-thb-text-secondary mb-1">Duration (mins)</label>
                  <input type="number" value={interviewForm.duration} onChange={(e) => setInterviewForm({ ...interviewForm, duration: Number(e.target.value) })} className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-thb-text-secondary mb-1">Location</label>
                  <input value={interviewForm.location} onChange={(e) => setInterviewForm({ ...interviewForm, location: e.target.value })} placeholder="e.g. Conference Room A" className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-thb-text-secondary mb-1">Meeting Link (optional)</label>
                <input value={interviewForm.meetingUrl} onChange={(e) => setInterviewForm({ ...interviewForm, meetingUrl: e.target.value })} placeholder="e.g. https://meet.google.com/..." className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium text-thb-text-secondary mb-1">Department (panel members will be drawn from this department) *</label>
                <select
                  value={scheduleAppDept}
                  onChange={(e) => {
                    setScheduleAppDept(e.target.value);
                    // Reset any prior selections — the list will be refetched
                    // for the newly chosen department.
                    setSelectedPanelIds([]);
                  }}
                  className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm bg-white"
                >
                  <option value="">Select a department…</option>
                  {modalDepartments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}{d.companyName ? ` — ${d.companyName}` : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-thb-text-secondary mb-1">Select Panel Members *</label>
                <p className="text-xs text-thb-text-muted mb-2">
                  Employees from the selected department are listed below.
                  {!interviewForm.date && ' Pick a date above to see availability badges.'}
                </p>
                {loadingPanel ? (
                  <div className="py-4 text-center text-sm text-thb-text-muted">Loading panel members…</div>
                ) : !scheduleAppDept ? (
                  <div className="py-4 text-center text-sm text-thb-text-muted">Select a department to load available panel members</div>
                ) : panelMembers.length === 0 ? (
                  <div className="py-4 text-center text-sm text-thb-text-muted">No employees found in this department</div>
                ) : (
                  <div className="space-y-2 max-h-48 overflow-y-auto border border-thb-border rounded-lg p-2">
                    {panelMembers.map((m) => {
                      const isSelected = selectedPanelIds.includes(m.userId);
                      // Only block selection on hard conflicts (Busy / On Leave).
                      // 'No Date Set' and 'Tentative' stay selectable — the user
                      // can still add them and pick a date afterwards.
                      const isBlocked = m.availability === 'Busy' || m.availability === 'On Leave';
                      const availBadge: Record<string, string> = {
                        Available: 'bg-emerald-50 text-emerald-700',
                        Busy: 'bg-red-50 text-red-700',
                        'On Leave': 'bg-amber-50 text-amber-700',
                        Tentative: 'bg-blue-50 text-blue-700',
                        'No Date Set': 'bg-slate-50 text-slate-500',
                      };
                      return (
                        <label key={m.id} className={`flex items-center gap-3 p-2 rounded-lg transition-colors ${isBlocked ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'} ${isSelected ? 'bg-teal-50 ring-1 ring-teal-200' : 'hover:bg-slate-50'}`}>
                          <input
                            type="checkbox"
                            checked={isSelected}
                            disabled={isBlocked}
                            onChange={(e) => {
                              if (e.target.checked) setSelectedPanelIds([...selectedPanelIds, m.userId]);
                              else setSelectedPanelIds(selectedPanelIds.filter(uid => uid !== m.userId));
                            }}
                            className="w-4 h-4 rounded text-teal-600"
                          />
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium text-thb-text-primary truncate">{m.name}</p>
                            <p className="text-xs text-thb-text-muted truncate">{m.designation} · {m.email}</p>
                            {/* Phase 8 fix: Show workload (previous interview assignments count) */}
                            {m.availability === 'Available' && (
                              <p className="text-[10px] text-slate-400">Workload: {m.reason || 'No conflicts'}</p>
                            )}
                            {m.availability === 'No Date Set' && (
                              <p className="text-[10px] text-slate-400">{m.reason}</p>
                            )}
                          </div>
                          <span className={`thb-badge text-xs whitespace-nowrap ${availBadge[m.availability] || 'bg-slate-50 text-slate-600'}`} title={m.reason}>
                            {m.availability}{m.conflictTime ? ` (${m.conflictTime})` : ''}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
                {selectedPanelIds.length > 0 && (
                  <p className="text-xs text-teal-600 mt-1">{selectedPanelIds.length} member(s) selected</p>
                )}
              </div>
            </div>
            <div className="flex items-center justify-end gap-3 p-5 border-t border-thb-border">
              <button onClick={() => setScheduleAppId(null)} className="px-4 py-2.5 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50">
                Cancel
              </button>
              <button onClick={handleScheduleInterview} disabled={schedulingInterview} className="px-6 py-2.5 rounded-lg bg-teal-600 text-white text-sm font-medium hover:bg-teal-700 disabled:opacity-50">
                {schedulingInterview ? 'Scheduling...' : 'Schedule Interview'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────────── */
/* Parsed Resume expandable panel                                              */
/* ─────────────────────────────────────────────────────────────────────────── */

function ParsedResumePanel({
  appId,
  state,
  parsing,
  onUpload,
  onReparse,
}: {
  appId: string;
  state: { parse: ResumeParseRow | null; parsed: ParsedResume | null; loading: boolean } | undefined;
  parsing: boolean;
  onUpload: (appId: string, file: File) => void;
  onReparse: (appId: string) => void;
}) {
  const parse = state?.parse || null;
  const parsed = state?.parsed || null;
  const loading = state?.loading || parsing;

  return (
    <div className="space-y-4">
      {/* Header row */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-center gap-2">
          <FiFileText className="w-5 h-5 text-teal-500" />
          <h4 className="text-sm font-semibold text-thb-text-primary">Parsed Resume</h4>
          {parse && (
            <div className="flex items-center gap-2 ml-2">
              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-600 uppercase">{parse.language || '—'}</span>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${parse.confidence >= 0.8 ? 'bg-emerald-100 text-emerald-700' : parse.confidence >= 0.5 ? 'bg-amber-100 text-amber-700' : 'bg-red-100 text-red-700'}`}>
                {Math.round(parse.confidence * 100)}% conf
              </span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-sky-50 text-sky-700 uppercase">{parse.sourceFormat}</span>
              {parse.matchScore != null && (
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${parse.matchScore >= 75 ? 'bg-emerald-100 text-emerald-700 border border-emerald-300' : parse.matchScore >= 50 ? 'bg-amber-100 text-amber-700 border border-amber-300' : 'bg-rose-100 text-rose-700 border border-rose-300'}`} title={`Matched: ${(parse.matchedSkills || []).join(', ') || 'none'}\nMissing: ${(parse.unmatchedSkills || []).join(', ') || 'none'}`}>
                  ★ Match: {Math.round(parse.matchScore)}%
                </span>
              )}
            </div>
          )}
        </div>
        <div className="flex items-center gap-2">
          <input
            id={`resume-upload-${appId}`}
            type="file"
            accept=".pdf,.docx,.doc,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword,text/plain"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onUpload(appId, f);
              e.target.value = '';
            }}
          />
          <label
            htmlFor={`resume-upload-${appId}`}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-teal-600 text-white text-xs font-medium rounded-lg hover:bg-teal-700 cursor-pointer transition-colors"
          >
            <FiUpload className="w-3.5 h-3.5" />
            Upload &amp; Parse
          </label>
          {parse && (
            <button
              onClick={() => onReparse(appId)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-thb-border text-xs font-medium rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors"
            >
              {loading ? <FiRefreshCw className="w-3.5 h-3.5 animate-spin" /> : <FiRefreshCw className="w-3.5 h-3.5" />}
              Re-parse
            </button>
          )}
        </div>
      </div>

      {/* Body */}
      {loading ? (
        <div className="flex items-center gap-2 text-sm text-thb-text-muted py-6">
          <FiRefreshCw className="w-4 h-4 animate-spin" />
          Parsing resume…
        </div>
      ) : !parse ? (
        <div className="py-6 text-center">
          <FiFileText className="w-8 h-8 text-thb-text-muted mx-auto mb-2" />
          <p className="text-sm text-thb-text-secondary font-medium">No parsed resume yet</p>
          <p className="text-xs text-thb-text-muted mt-1">Upload a PDF, DOCX, DOC, or TXT resume to extract structured data via ZAI.</p>
        </div>
      ) : parse.parseError && !parsed ? (
        <div className="p-4 rounded-lg bg-red-50 border border-red-200">
          <p className="text-sm font-semibold text-red-700">Parse failed</p>
          <p className="text-xs text-red-600 mt-1">{parse.parseError}</p>
        </div>
      ) : !parsed ? (
        <div className="p-4 rounded-lg bg-amber-50 border border-amber-200">
          <p className="text-sm text-amber-700">Resume was parsed but structured data is unavailable.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Top-level identity */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-3 rounded-lg bg-white border border-thb-border">
              <p className="text-xs font-semibold text-thb-text-muted uppercase mb-1">Name</p>
              <p className="text-sm font-medium text-thb-text-primary">{parsed.name || '—'}</p>
            </div>
            <div className="p-3 rounded-lg bg-white border border-thb-border">
              <p className="text-xs font-semibold text-thb-text-muted uppercase mb-1">Contact</p>
              <div className="text-sm text-thb-text-secondary space-y-0.5">
                {parsed.email && <p className="flex items-center gap-1.5"><FiMail className="w-3 h-3" /> {parsed.email}</p>}
                {parsed.phone && <p className="flex items-center gap-1.5"><FiPhone className="w-3 h-3" /> {parsed.phone}</p>}
                {parsed.location && <p className="flex items-center gap-1.5"><FiMapPin className="w-3 h-3" /> {parsed.location}</p>}
              </div>
            </div>
          </div>

          {/* Summary */}
          {parsed.summary && (
            <div className="p-3 rounded-lg bg-white border border-thb-border">
              <p className="text-xs font-semibold text-thb-text-muted uppercase mb-1">Summary</p>
              <p className="text-sm text-thb-text-secondary">{parsed.summary}</p>
            </div>
          )}

          {/* Skills */}
          {parsed.skills && parsed.skills.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-thb-text-muted uppercase mb-2">Skills ({parsed.skills.length})</p>
              <div className="flex flex-wrap gap-1.5">
                {parsed.skills.map((s, i) => {
                  const isMatched = (parse?.matchedSkills || []).some(m => m.toLowerCase() === s.toLowerCase());
                  const isUnmatched = (parse?.unmatchedSkills || []).some(m => m.toLowerCase() === s.toLowerCase());
                  return (
                    <span
                      key={`${s}-${i}`}
                      className={`px-2 py-0.5 rounded-full text-xs font-medium border ${
                        isMatched
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : isUnmatched
                          ? 'bg-rose-50 text-rose-600 border-rose-200'
                          : 'bg-sky-50 text-sky-700 border-sky-100'
                      }`}
                      title={isMatched ? 'Matches job requirements' : isUnmatched ? 'Not in job requirements' : ''}
                    >
                      {isMatched && '✓ '}{isUnmatched && '✗ '}{s}
                    </span>
                  );
                })}
              </div>
              {parse?.matchScore != null && (parse.matchedSkills || []).length + (parse.unmatchedSkills || []).length > 0 && (
                <p className="text-[11px] text-thb-text-muted mt-2">
                  <span className="text-emerald-600 font-medium">{(parse.matchedSkills || []).length} matched</span>
                  {' · '}
                  <span className="text-rose-600 font-medium">{(parse.unmatchedSkills || []).length} not in job reqs</span>
                  {' · '}
                  <span className="font-medium">Match score: {Math.round(parse.matchScore)}%</span>
                </p>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Experience */}
            <div>
              <p className="text-xs font-semibold text-thb-text-muted uppercase mb-2 flex items-center gap-1.5"><FiWork className="w-3 h-3" /> Experience ({(parsed.experience || []).length})</p>
              <div className="space-y-2">
                {(parsed.experience || []).map((x, i) => (
                  <div key={i} className="p-3 rounded-lg bg-white border border-thb-border">
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-medium text-thb-text-primary">{x.role || '—'} · {x.company || '—'}</p>
                      <span className="text-[10px] text-thb-text-muted">{x.duration || ''}</span>
                    </div>
                    {x.description && <p className="text-xs text-thb-text-secondary mt-1">{x.description}</p>}
                  </div>
                ))}
                {(parsed.experience || []).length === 0 && <p className="text-xs text-thb-text-muted">No experience extracted.</p>}
              </div>
            </div>

            {/* Education */}
            <div>
              <p className="text-xs font-semibold text-thb-text-muted uppercase mb-2 flex items-center gap-1.5"><FiAward className="w-3 h-3" /> Education ({(parsed.education || []).length})</p>
              <div className="space-y-2">
                {(parsed.education || []).map((e, i) => (
                  <div key={i} className="p-3 rounded-lg bg-white border border-thb-border">
                    <p className="text-sm font-medium text-thb-text-primary">{e.degree || '—'}</p>
                    <p className="text-xs text-thb-text-secondary">{e.institution || '—'}{e.year ? ` · ${e.year}` : ''}</p>
                  </div>
                ))}
                {(parsed.education || []).length === 0 && <p className="text-xs text-thb-text-muted">No education extracted.</p>}
              </div>
            </div>
          </div>

          {/* Certifications + Languages */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <p className="text-xs font-semibold text-thb-text-muted uppercase mb-2">Certifications ({(parsed.certifications || []).length})</p>
              {(parsed.certifications || []).length > 0 ? (
                <ul className="text-sm text-thb-text-secondary list-disc list-inside space-y-0.5">
                  {parsed.certifications.map((c, i) => <li key={i}>{c}</li>)}
                </ul>
              ) : <p className="text-xs text-thb-text-muted">None extracted.</p>}
            </div>
            <div>
              <p className="text-xs font-semibold text-thb-text-muted uppercase mb-2">Languages ({(parsed.languages || []).length})</p>
              {(parsed.languages || []).length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {parsed.languages.map((l, i) => <span key={i} className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-xs font-medium uppercase">{l}</span>)}
                </div>
              ) : <p className="text-xs text-thb-text-muted">None extracted.</p>}
            </div>
          </div>

          {/* Parse error (non-fatal) */}
          {parse.parseError && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-700">
              <strong>Note:</strong> {parse.parseError}
            </div>
          )}

          {/* Raw text preview */}
          <details className="group">
            <summary className="cursor-pointer text-xs font-semibold text-thb-text-muted hover:text-thb-text-primary flex items-center gap-1">
              <FiFileText className="w-3 h-3" /> Show raw extracted text
            </summary>
            <pre className="mt-2 p-3 rounded-lg bg-slate-50 border border-thb-border text-xs text-thb-text-secondary whitespace-pre-wrap max-h-48 overflow-y-auto">
              Raw resume text is stored on the server (ResumeParse.rawText). Open this record via /api/ats/parse-resume/{`{id}`} to view it.
            </pre>
          </details>
        </div>
      )}


    </div>
  );
}
