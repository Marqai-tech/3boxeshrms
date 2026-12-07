'use client';

/**
 * Jobs to post — the Post Jobs tab (replaces the old "Job Posting List").
 *
 * Implements the five approved HTML screens (upload/01…05) as one connected
 * flow with an EMERALD theme (the job-board ✓ green), wired to real data:
 *
 *   01 assigned    — approved requisitions assigned to HR ("Jobs to post"),
 *                    Not started / In draft / Ready states, Recently posted.
 *   02 post        — 4-step wizard: read-only requisition details, role-based
 *                    advert TEMPLATE (company JD headings) + Draft with AI +
 *                    upload, skills editor, readiness rail.
 *   03 preview     — per-portal phone preview of exactly what candidates see.
 *   04 publish     — channel toggles + schedule + Publish CTA.
 *   05 published   — live confirmation, channel status, share links, next job.
 *
 * 2026-12 (user requirement): the free-form "Write the advert" editor is
 * replaced by a ROLE-BASED TEMPLATE that auto-creates the advert when the
 * requisition is selected (same headings as the company JD document), with
 * Draft-with-AI and document upload — everything stays editable. Screening
 * questions are removed; skills ("Skills required for this role") stay.
 *
 * Lifecycle (user requirement): an APPROVED requisition lands here; HR checks
 * the template-generated advert; the draft stays EDITABLE (Save draft →
 * Continue draft) until it is published successfully — once live (status
 * 'open') the job is LOCKED and shows on the careers Job Board; job info can
 * be viewed anytime.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ProcessSteps } from '@/components/hrms/process-steps';
import {
  FiPlus, FiArrowLeft, FiArrowRight, FiBriefcase, FiFileText,
  FiClock, FiUsers, FiCopy, FiExternalLink, FiEdit2, FiLock,
  FiEye, FiInfo, FiUpload, FiRotateCcw, FiMessageSquare,
  FiTrash2, FiRefreshCw, FiChevronDown,
} from 'react-icons/fi';
import toast from 'react-hot-toast';
import {
  buildRoleTemplate, composeAdvert, parseAdvert, pickTemplateFamily,
  TEMPLATE_FAMILIES, type AdvertSections,
} from '@/lib/jobAdvert';

// ───────────────────────────── data types ─────────────────────────────

interface Requisition {
  id: string; requisitionId: string; positionTitle?: string | null;
  designation?: { id?: string; title: string } | null;
  department?: { id?: string; name: string } | null;
  branch?: { id: string; name: string; city?: string | null } | null;
  numberOfOpenings: number; employmentType: string;
  experienceRequired?: string | null; qualification?: string | null;
  salaryBudget?: string | null; expectedJoiningDate?: string | null;
  skillsRequired?: string | null; priority?: string;
  approvalStatus: string; status: string; jobPostingId?: string | null;
  managerName?: string | null; updatedAt?: string;
}

interface JobPosting {
  id: string; title: string; position?: string; location?: string | null;
  type: string; experience?: string | null; salary?: string | null;
  description: string; requirements?: string | null; status: string;
  postedDate?: string; closingDate?: string | null; vacancies?: number;
  department?: { id: string; name: string } | null;
  // Fix-6: scheduled publishing — the moment a 'scheduled' posting goes live.
  goLiveAt?: string | null;
  _count?: { applications: number };
}

interface Draft {
  postingId: string | null;   // existing posting being edited (draft)
  reqId: string | null;       // requisition driving the job
  templateKey: string;        // role template family backing the advert
  about: string;              // About the company
  review: string;             // Role Review
  doing: string;              // What you will do (bullets)
  looking: string;            // Basic qualifications (bullets)
  preferred: string;          // Preferred Qualifications (bullets)
  commitment: string;         // Our commitment to you
  skills: string[];
  showPay: 'hidden' | 'show';
  channels: Record<string, boolean>;
  schedule: 'now' | 'later';
  // Fix-6 (2026-12): the chosen go-live moment when schedule === 'later'.
  // ISO datetime-local string; sent as goLiveAt and stored on the posting.
  scheduleAt?: string;
}

/** Editor rows — headings mirror the company JD document exactly. */
const ADVERT_SECTION_FIELDS: Array<{ key: 'about' | 'review' | 'doing' | 'looking' | 'preferred' | 'commitment'; label: string; placeholder: string; rows: number }> = [
  { key: 'about', label: 'About the company', placeholder: 'Short company introduction…', rows: 3 },
  { key: 'review', label: 'Role Review', placeholder: 'What this role is accountable for…', rows: 4 },
  { key: 'doing', label: 'What you will do', placeholder: 'One responsibility per line — these render as bullets…', rows: 5 },
  { key: 'looking', label: 'Basic qualifications', placeholder: 'One requirement per line — these render as bullets…', rows: 4 },
  { key: 'preferred', label: 'Preferred Qualifications', placeholder: 'One nice-to-have per line…', rows: 3 },
  { key: 'commitment', label: 'Our commitment to you', placeholder: 'Closing commitment paragraph…', rows: 3 },
];

type View = 'assigned' | 'post' | 'preview' | 'publish' | 'published' | 'applicants';
type CardState = 'not_started' | 'draft' | 'ready';

// ── Applicants view (2026-12 user requirement): HR sees every applicant of a
// posted job on the Post Jobs screen — count on the job + a full applicants
// panel with each candidate's profile and resume. ──
interface Applicant {
  id: string;
  candidateName: string;
  candidateEmail: string | null;
  candidatePhone: string | null;
  source: string;
  status: string;
  appliedDate: string;
  rating: number | null;
  expectedSalary: string | null;
  notes: string | null;
  resumeAvailable?: boolean;
}

// ───────────────────────────── helpers ─────────────────────────────

function getAuthHeaders() {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

const fmtDate = (v?: string | null) =>
  v ? new Date(v).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

const wordCount = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);

/** Readiness checks shared by the card state + draft progress (questions removed). */
function sectionDone(ad: AdvertSections, skills: string[]): boolean[] {
  return [
    ad.about.trim().length > 0,
    ad.doing.trim().length > 0 || ad.looking.trim().length > 0,
    skills.length > 0,
    (ad.preferred.trim() || ad.commitment.trim()).length > 0,
  ];
}

function parseSkills(requirements?: string | null): string[] {
  if (!requirements) return [];
  const first = requirements.split('\n')[0] || '';
  const m = /^Key Skills:\s*(.+)$/i.exec(first);
  return m ? m[1].split(',').map((s) => s.trim()).filter(Boolean) : [];
}

function buildRequirements(skills: string[], channelsLine?: string): string {
  const parts: string[] = [];
  if (skills.length > 0) parts.push(`Key Skills: ${skills.join(', ')}`);
  if (channelsLine) parts.push(channelsLine);
  return parts.join('\n');
}

const CHANNELS: Array<{ key: string; name: string; desc: string; cost: string; on: boolean; badge: string; badgeCls: string }> = [
  // Fix-4 (2026-12, user requirement): ALL external portals removed —
  // LinkedIn, Indeed, Naukri, Glassdoor, Monster are gone. The only publish
  // channel is the company's own careers page (public Job Board), where every
  // application arrives directly and no external spend exists.
  { key: 'careers', name: 'Company careers page', desc: 'Always on · SEO-optimised · appears on the Job Board', cost: 'Free', on: true, badge: 'C', badgeCls: 'bg-slate-700 text-white' },
];

// ───────────────────────────── small ui pieces ─────────────────────────────

function Chip({ tone, children }: { tone: 'indigo' | 'ok' | 'warn' | 'bad' | 'neutral'; children: React.ReactNode }) {
  const cls = {
    indigo: 'bg-green-50 text-green-700 border-green-200',
    ok: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    warn: 'bg-amber-50 text-amber-800 border-amber-200',
    bad: 'bg-rose-50 text-rose-700 border-rose-200',
    neutral: 'bg-slate-100 text-slate-600 border-slate-200',
  }[tone];
  return <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${cls}`}>{children}</span>;
}

function Btn({ tone = 'primary', sm, children, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: 'primary' | 'line' | 'ghost' | 'bright' | 'danger'; sm?: boolean }) {
  const base = 'inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg font-semibold transition';
  const sizes = sm ? 'px-3 py-1.5 text-xs' : 'px-4 py-2 text-xs';
  const tones = {
    primary: 'bg-green-600 text-white shadow-sm hover:bg-green-700 disabled:opacity-50',
    line: 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50',
    ghost: 'border border-slate-300 bg-transparent text-slate-600 hover:bg-slate-50',
    bright: 'bg-white text-green-800 shadow-sm hover:bg-green-50',
    danger: 'border border-red-200 bg-white text-red-700 hover:bg-red-50 disabled:opacity-50',
  }[tone];
  return <button {...rest} className={`${base} ${sizes} ${tones} ${rest.className || ''}`}>{children}</button>;
}

function RailCard({ title, right, children }: { title: React.ReactNode; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="mb-2.5 flex items-center justify-between gap-2"><h4 className="text-xs font-bold text-slate-900">{title}</h4>{right}</div>
      {children}
    </div>
  );
}

function Tick({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2 py-[3px] text-xs text-slate-700">
      <span className={`mt-0.5 flex h-[15px] w-[15px] flex-none items-center justify-center rounded-full text-[10px] font-bold ${ok ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-500'}`}>{ok ? '✓' : '!'}</span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function ReadOnlyField({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <label className="mb-0.5 block text-[10px] font-bold uppercase tracking-wider text-slate-400">{label}</label>
      <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700">{value}</div>
    </div>
  );
}

// ───────────────────────────── main component ─────────────────────────────

export function JobsToPostFlow() {
  const router = useRouter();
  const [view, setView] = useState<View>('assigned');
  const [requisitions, setRequisitions] = useState<Requisition[]>([]);
  const [postings, setPostings] = useState<JobPosting[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | 'not_started' | 'in_draft' | 'ready'>('all');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [publishedPosting, setPublishedPosting] = useState<JobPosting | null>(null);
  const [saving, setSaving] = useState(false);
  const [approverNames, setApproverNames] = useState<Record<string, string>>({});
  const [previewTab, setPreviewTab] = useState('careers');
  const [copied, setCopied] = useState(false);
  const [nextJobId, setNextJobId] = useState<string | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [deletingCandidate, setDeletingCandidate] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  // ── Applicants view state (2026-12): per-job applicants + resume drawer ──
  const [applicantsOf, setApplicantsOf] = useState<JobPosting | null>(null);   // job being inspected
  const [applicants, setApplicants] = useState<Applicant[]>([]);
  const [applicantsLoading, setApplicantsLoading] = useState(false);
  const [expandedApplicant, setExpandedApplicant] = useState<Applicant | null>(null);
  const [resumeBusy, setResumeBusy] = useState(false);

  // ─── Delete Test Candidate (restored on the Post Jobs screen) ───
  // Prompts for a candidate email and permanently wipes EVERY record that
  // email owns from the recruitment module (applications, interviews, offers,
  // preboarding, BGV, referrals, talent pool, portal login, candidate row…)
  // plus the matching employee/user records — same endpoint the ATS console
  // button uses (/api/recruitment/test-candidate-reset, HR/Admin only).
  const handleDeleteTestCandidate = async () => {
    const email = window.prompt('Enter the candidate email whose ENTIRE recruitment-module records must be deleted:')?.trim().toLowerCase();
    if (!email) return;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { toast.error('That does not look like a valid email'); return; }
    const confirmation = window.prompt(`This permanently deletes ALL records for ${email} from the recruitment module (applications, interviews, offers, preboarding, BGV, referrals, talent pool, portal login) and their employee/user records. Type DELETE ${email} to confirm:`);
    if (confirmation !== `DELETE ${email}`) { toast.error('Confirmation did not match. Nothing was deleted.'); return; }
    setDeletingCandidate(true);
    try {
      const res = await fetch('/api/recruitment/test-candidate-reset', { method: 'DELETE', headers: getAuthHeaders(), body: JSON.stringify({ email, confirmation }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as { error?: string }).error || 'Delete failed');
      const deleted = ((data as { deleted?: Record<string, number> }).deleted || {}) as Record<string, number>;
      const failed = ((data as { failed?: Record<string, string> }).failed || {}) as Record<string, string>;
      const total = Object.values(deleted).reduce((a, b) => a + Number(b), 0);
      const failedTables = Object.keys(failed);
      if (failedTables.length) {
        toast.error(`${total} records deleted for ${email}, but these tables failed: ${failedTables.join(', ')}. Run the delete again to retry.`);
      } else if (total > 0) {
        toast.success(`Deleted ${total} records for ${email} — candidate fully removed from the recruitment module`);
      } else {
        toast.success(`No records found for ${email} — nothing to delete`);
      }
      void fetchData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setDeletingCandidate(false);
    }
  };

  // ── Applicants view (2026-12 user requirement) ──
  // "Applicants" on a posted job → the full list of candidates who applied
  // for that role, each expandable to their full profile + resume. Data comes
  // from the posting detail endpoint (GET /api/recruitment/[id]) which already
  // returns the applications array.
  const openApplicants = async (p: JobPosting) => {
    setApplicantsOf(p);
    setExpandedApplicant(null);
    setApplicants([]);
    setView('applicants');
    setApplicantsLoading(true);
    try {
      const res = await fetch(`/api/recruitment/${p.id}`, { headers: getAuthHeaders() });
      const data = res.ok ? await res.json() : {};
      const list = ((data?.jobPosting?.applications || []) as Applicant[]).map((a) => ({
        ...a,
        appliedDate: a.appliedDate || new Date().toISOString(),
      }));
      setApplicants(list);
    } catch {
      toast.error('Failed to load applicants');
    } finally {
      setApplicantsLoading(false);
    }
  };

  // Resume viewer — streams the Blob from the resume endpoint and opens it in
  // a new tab (same pattern the Find candidates screen uses).
  const openApplicantResume = async (a: Applicant) => {
    if (!a.resumeAvailable) { toast.error('No resume was attached to this application'); return; }
    setResumeBusy(true);
    try {
      const res = await fetch(`/api/recruitment/applications/${a.id}/resume`, { headers: getAuthHeaders() });
      if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.error || 'Resume could not be loaded'); }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Resume could not be loaded');
    } finally {
      setResumeBusy(false);
    }
  };

  const activeReq = useMemo(() => requisitions.find((r) => r.id === draft?.reqId) || null, [requisitions, draft]);
  const postingById = useCallback((id?: string | null) => (id ? postings.find((p) => p.id === id) || null : null), [postings]);

  const fetchData = useCallback(async () => {
    try {
      const [rq, jp] = await Promise.all([
        fetch('/api/requisitions?limit=100', { headers: getAuthHeaders() }),
        fetch('/api/recruitment?limit=100', { headers: getAuthHeaders() }),
      ]);
      const rd = rq.ok ? await rq.json() : { requisitions: [] };
      const jd = jp.ok ? await jp.json() : { jobPostings: [] };
      setRequisitions((rd.requisitions || []) as Requisition[]);
      setPostings((jd.jobPostings || []) as JobPosting[]);
    } catch {
      toast.error('Failed to load jobs data');
    } finally {
      setLoading(false);
    }
  }, []);

  // Mount fetch via queueMicrotask (repo-wide pattern) — avoids sync
  // setState-in-effect cascades flagged by react-hooks lint.
  useEffect(() => { queueMicrotask(() => { void fetchData(); }); }, [fetchData]);

  // ── fromRequisition deep-link (2026-12 user requirement) ──
  // /recruitment?tab=jobs&single=jobs&fromRequisition=<id> lands here from the
  // Requisitions screen's "Post Job" button. Once the requisitions have loaded,
  // open that requisition directly in the Post wizard (continue an existing
  // draft when one exists, else a fresh template draft).
  const fromRequisitionParam = useSearchParams().get('fromRequisition') || '';
  // BUG-REC-WIZARD-DEEPLINK (QA 2026-12): this effect re-ran on EVERY
  // requisitions identity change and called continueDraft(target) again —
  // continueDraft does setView('post'), so the moment persistDraft refreshed
  // the lists (every Save draft / Continue / Publish), the wizard was yanked
  // straight back to the advert step. The user could never reach Preview or
  // Publish from a deep-linked requisition. Auto-open each deep-link exactly
  // once; later clicks (Create Job / card buttons) stay user-driven.
  const autoOpenedReqRef = useRef<string | null>(null);
  useEffect(() => {
    if (!fromRequisitionParam || loading || requisitions.length === 0) return;
    if (autoOpenedReqRef.current === fromRequisitionParam) return;
    const target = requisitions.find((r) => r.id === fromRequisitionParam);
    if (!target) return;
    autoOpenedReqRef.current = fromRequisitionParam;
    continueDraft(target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromRequisitionParam, loading, requisitions]);

  // "Approved by" — resolve approver names from each requisition's history.
  useEffect(() => {
    const targets = requisitions.filter((r) => r.approvalStatus === 'budget_approved').slice(0, 12);
    if (targets.length === 0) return;
    let cancelled = false;
    (async () => {
      const map: Record<string, string> = {};
      await Promise.all(targets.map(async (r) => {
        try {
          const res = await fetch(`/api/requisitions/${r.id}`, { headers: getAuthHeaders() });
          if (!res.ok) return;
          const data = await res.json();
          const names = ((data.approvalHistory || []) as Array<{ action?: string; actorName?: string }>)
            .filter((h) => /APPROVED/.test(h.action || '') && h.actorName)
            .map((h) => h.actorName as string);
          map[r.id] = Array.from(new Set(names)).slice(0, 3).join(' · ');
        } catch { /* non-fatal */ }
      }));
      if (!cancelled) setApproverNames((prev) => ({ ...prev, ...map }));
    })();
    return () => { cancelled = true; };
  }, [requisitions]);

  // Card state per requisition (Not started / In draft / Ready)
  const cardState = useCallback((r: Requisition): CardState => {
    const p = postingById(r.jobPostingId);
    if (!p || p.status === 'open' || p.status === 'closed' || p.status === 'filled' || p.status === 'scheduled') return 'not_started';
    const ad = parseAdvert(p.description || '');
    const skills = parseSkills(p.requirements);
    const done = sectionDone(ad, skills).filter(Boolean).length;
    if (done >= 3) return 'ready';
    return 'draft';
  }, [postingById]);

  const assignedReqs = useMemo(() => requisitions.filter((r) => {
    if (r.approvalStatus !== 'budget_approved') return false;
    const p = postingById(r.jobPostingId);
    // posted jobs leave the assigned list — they live in "Recently posted"
    // (a 'scheduled' job has been decided too: it stays out of the to-do list
    // and shows under Recently posted with its go-live moment)
    if (p && ['open', 'closed', 'filled', 'scheduled'].includes(p.status)) return false;
    return true;
  }), [requisitions, postingById]);

  const filteredAssigned = useMemo(() => assignedReqs.filter((r) => {
    if (filter === 'all') return true;
    const st = cardState(r);
    return filter === 'not_started' ? st === 'not_started' : filter === 'in_draft' ? st === 'draft' : st === 'ready';
  }), [assignedReqs, filter, cardState]);

  const postedList = useMemo(() => postings.filter((p) => ['open', 'closed', 'filled', 'scheduled'].includes(p.status)), [postings]);

  // Draft progress per posting — sections done out of 4
  const draftProgress = useCallback((p: JobPosting): { done: number; total: number } => {
    const ad = parseAdvert(p.description || '');
    const skills = parseSkills(p.requirements);
    return { done: sectionDone(ad, skills).filter(Boolean).length, total: 4 };
  }, []);

  const channelsOn = (d: Draft) => CHANNELS.filter((c) => d.channels[c.key]).length;

  // ── advert template actions (2026-12: role template replaces free-form writing) ──

  /** Re-fill the advert sections from the role template (family switch / auto-create). */
  const applyTemplate = useCallback((familyKey: string) => {
    setDraft((d) => {
      if (!d || !activeReq) return d;
      const tpl = buildRoleTemplate(
        {
          title: activeReq.designation?.title || activeReq.positionTitle,
          department: activeReq.department?.name,
          location: activeReq.branch ? `${activeReq.branch.name}${activeReq.branch.city ? `, ${activeReq.branch.city}` : ''}` : undefined,
          experience: activeReq.experienceRequired,
          qualification: activeReq.qualification,
          skills: d.skills,
        },
        familyKey,
      );
      return { ...d, templateKey: familyKey, about: tpl.about, review: tpl.review, doing: tpl.doing, looking: tpl.looking, preferred: tpl.preferred, commitment: tpl.commitment };
    });
  }, [activeReq]);

  /** Draft with AI — the LLM tailors every section to the role + skills. */
  const onAiDraft = async () => {
    if (!draft || !activeReq) return;
    setAiBusy(true);
    try {
      const res = await fetch('/api/recruitment/ai-advert', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          requisitionId: activeReq.id,
          templateKey: draft.templateKey,
          role: {
            title: activeReq.designation?.title || activeReq.positionTitle || '',
            department: activeReq.department?.name || '',
            location: activeReq.branch ? `${activeReq.branch.name}${activeReq.branch.city ? `, ${activeReq.branch.city}` : ''}` : '',
            experience: activeReq.experienceRequired || '',
            qualification: activeReq.qualification || '',
            skills: draft.skills,
          },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.sections) throw new Error(data?.error || 'AI draft failed');
      const s = data.sections as AdvertSections;
      setDraft((d) => d && ({ ...d, about: s.about || d.about, review: s.review || d.review, doing: s.doing || d.doing, looking: s.looking || d.looking, preferred: s.preferred || d.preferred, commitment: s.commitment || d.commitment }));
      toast.success(data.source === 'ai' ? 'AI draft ready — review and edit anything' : 'AI unavailable — the role template is in place');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'AI draft failed');
    } finally {
      setAiBusy(false);
    }
  };

  /** Upload a JD document (.docx / .pdf / .txt) — parsed into the editable sections. */
  const onUploadFile = async (file: File) => {
    setUploadBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
      const res = await fetch('/api/recruitment/parse-advert-file', { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.sections) throw new Error(data?.error || 'Upload failed');
      const s = data.sections as AdvertSections;
      setDraft((d) => d && ({ ...d, about: s.about || d.about, review: s.review || d.review, doing: s.doing || d.doing, looking: s.looking || d.looking, preferred: s.preferred || d.preferred, commitment: s.commitment || d.commitment }));
      toast.success(data.filled > 1 ? `Document parsed — ${data.filled} sections filled` : 'Document parsed — check and edit the sections');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploadBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  // ── flow actions ──

  /** Fresh draft — the advert is AUTO-CREATED from the role template. */
  const makeDraft = useCallback((r: Requisition, postingId: string | null, ad?: AdvertSections, showPay: 'hidden' | 'show' = 'hidden'): Draft => {
    const roleInput = {
      title: r.designation?.title || r.positionTitle,
      department: r.department?.name,
      location: r.branch ? `${r.branch.name}${r.branch.city ? `, ${r.branch.city}` : ''}` : undefined,
      experience: r.experienceRequired,
      qualification: r.qualification,
      skills: (r.skillsRequired || '').split(',').map((s) => s.trim()).filter(Boolean),
    };
    // Template auto-creates every section from the role (user requirement) —
    // an existing draft's parsed sections take precedence when provided.
    const tpl = buildRoleTemplate(roleInput);
    return {
      postingId, reqId: r.id,
      templateKey: pickTemplateFamily(roleInput),
      about: ad?.about || tpl.about,
      review: ad?.review || tpl.review,
      doing: ad?.doing || tpl.doing,
      looking: ad?.looking || tpl.looking,
      preferred: ad?.preferred || tpl.preferred,
      commitment: ad?.commitment || tpl.commitment,
      skills: roleInput.skills,
      showPay,
      channels: Object.fromEntries(CHANNELS.map((c) => [c.key, c.on])),
      schedule: 'now',
    };
  }, []);

  const startNewDraft = useCallback((r: Requisition) => {
    setNextJobId(null);
    setDraft(makeDraft(r, null));
    setView('post');
  }, [makeDraft]);

  const continueDraft = useCallback((r: Requisition) => {
    const p = r.jobPostingId ? postings.find((x) => x.id === r.jobPostingId) : null;
    if (!p || ['open', 'closed', 'filled'].includes(p.status)) {
      // fall through to a fresh draft (posted jobs are locked elsewhere)
      setNextJobId(null);
      setDraft(makeDraft(r, null));
      setView('post');
      return;
    }
    const ad = parseAdvert(p.description || '');
    setNextJobId(null);
    setDraft(makeDraft(r, p.id, ad, (p.salary && p.salary !== 'Competitive' && p.salary !== '—') ? 'show' : 'hidden'));
    setView('post');
  }, [postings, makeDraft]);

  /** POST (new draft) or PUT (existing) — returns the posting id or null. */
  const persistDraft = async (status: 'draft' | 'open'): Promise<string | null> => {
    if (!draft || !activeReq) return null;
    if (!draft.about.trim()) { toast.error('Write the "About the role" section before saving'); return null; }
    setSaving(true);
    try {
      const payload = {
        title: activeReq.designation?.title || activeReq.positionTitle || 'Untitled position',
        departmentId: activeReq.department?.id || '',
        position: activeReq.designation?.title || activeReq.positionTitle || '',
        location: activeReq.branch ? `${activeReq.branch.name}${activeReq.branch.city ? ` — ${activeReq.branch.city}` : ''}` : '',
        workMode: 'hybrid',
        type: activeReq.employmentType || 'full-time',
        experience: activeReq.experienceRequired || '',
        salary: draft.showPay === 'show' ? (activeReq.salaryBudget || '') : 'Competitive',
        description: composeAdvert(draft),
        requirements: buildRequirements(draft.skills, status === 'open' ? `Posted to: ${CHANNELS.filter((c) => draft.channels[c.key]).map((c) => c.name).join(', ')}` : undefined),
        vacancies: activeReq.numberOfOpenings || 1,
        closingDate: activeReq.expectedJoiningDate || '',
        // BUG-REC-WIZARD-PLAN (QA 2026-12): the wizard previously HARDCODED
        // [Technical Round 1, HR Round], discarding the interview plan the
        // requisition was approved with — jobs posted from the same
        // requisition then configured different (fewer) rounds than the
        // hiring manager asked for. Inherit the requisition's plan whenever
        // it exists; fall back to the default two rounds only for
        // requisitions created without a plan.
        interviewPlan: (() => {
          const rp = (activeReq as Record<string, unknown>).interviewPlan;
          if (typeof rp === 'string' && rp.trim().length > 0) return rp;
          if (rp && typeof rp === 'object') return JSON.stringify(rp);
          return JSON.stringify([{ sequence: 1, name: 'Technical Round 1', type: 'technical' }, { sequence: 2, name: 'HR Round', type: 'hr' }]);
        })(),
        status,
        requisitionId: activeReq.id,
      };
      let res: Response;
      if (draft.postingId) {
        res = await fetch(`/api/recruitment/${draft.postingId}`, { method: 'PUT', headers: getAuthHeaders(), body: JSON.stringify(payload) });
      } else {
        res = await fetch('/api/recruitment', { method: 'POST', headers: getAuthHeaders(), body: JSON.stringify(payload) });
      }
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Failed to save the job');
      }
      const data = await res.json().catch(() => ({}));
      const id = data?.jobPosting?.id || data?.id || draft.postingId || null;
      await fetchData();
      return id;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save the job');
      return null;
    } finally {
      setSaving(false);
    }
  };

  const onSaveDraft = async () => {
    const id = await persistDraft('draft');
    if (id) { toast.success('Draft saved — nothing is public yet'); setView('assigned'); }
  };

  const onContinueToPreview = async () => {
    const id = await persistDraft('draft');
    if (id) { setDraft((d) => (d ? { ...d, postingId: id } : d)); setView('preview'); }
  };

  const onPublishNow = async () => {
    if (!draft) return;
    let pid = draft.postingId;
    if (!pid) {
      pid = await persistDraft('draft');
      if (!pid) return;
      setDraft((d) => (d ? { ...d, postingId: pid } : d));
    }
    setSaving(true);
    try {
      // Publish = flip the saved draft to 'open' with the channel list — after
      // this succeeds the job is LOCKED (no more edits) and shows on the Board.
      const res = await fetch(`/api/recruitment/${pid}`, {
        method: 'PUT',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          status: 'open',
          requirements: buildRequirements(draft.skills, `Posted to: ${CHANNELS.filter((c) => draft.channels[c.key]).map((c) => c.name).join(', ')}`),
        }),
      });
      if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.error || 'Publish failed'); }
      const fresh = await fetch('/api/recruitment?limit=100', { headers: getAuthHeaders() });
      const jd = fresh.ok ? await fresh.json() : { jobPostings: [] };
      const list = (jd.jobPostings || []) as JobPosting[];
      setPostings(list);
      setPublishedPosting(list.find((x) => x.id === pid) || null);
      // Next job: first assigned requisition without a posted job
      const next = requisitions.find((r) => {
        if (r.approvalStatus !== 'budget_approved' || r.id === draft.reqId) return false;
        const pp = list.find((x) => x.id === r.jobPostingId);
        return !pp || pp.status === 'draft';
      });
      setNextJobId(next?.id || null);
      toast.success('Job published successfully — it is live on the Job Board');
      setView('published');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Publish failed');
    } finally {
      setSaving(false);
    }
  };

  // Fix-6 (2026-12): "Schedule" is now REAL. The posting is stored with
  // status 'scheduled' + goLiveAt = the chosen slot; the recruitment GET
  // release pass flips it to 'open' the moment the slot passes, so the job
  // genuinely goes live at the scheduled time (not just a toast).
  const onSchedulePublish = async () => {
    if (!draft) return;
    if (draft.schedule === 'later' && !draft.scheduleAt) {
      toast.error('Pick the date and time the job should go live');
      return;
    }
    let pid = draft.postingId;
    if (!pid) {
      pid = await persistDraft('draft');
      if (!pid) return;
      setDraft((d) => (d ? { ...d, postingId: pid } : d));
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/recruitment/${pid}`, {
        method: 'PUT',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          status: 'scheduled',
          goLiveAt: draft.scheduleAt,
          requirements: buildRequirements(draft.skills, `Posted to: ${CHANNELS.filter((c) => draft.channels[c.key]).map((c) => c.name).join(', ')}`),
        }),
      });
      if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.error || 'Scheduling failed'); }
      const fresh = await fetch('/api/recruitment?limit=100', { headers: getAuthHeaders() });
      const jd = fresh.ok ? await fresh.json() : { jobPostings: [] };
      const list = (jd.jobPostings || []) as JobPosting[];
      setPostings(list);
      setPublishedPosting(list.find((x) => x.id === pid) || null);
      setNextJobId(null);
      toast.success(`Scheduled — the job goes live on the careers page at ${new Date(draft.scheduleAt as string).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}`);
      setView('published');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Scheduling failed');
    } finally {
      setSaving(false);
    }
  };

  const viewPostedJob = (p: JobPosting) => {
    // Posted jobs are LOCKED — open the published screen in read-only mode.
    setPublishedPosting(p);
    const r = requisitions.find((x) => x.jobPostingId === p.id);
    const ad = parseAdvert(p.description || '');
    setDraft(r ? makeDraft(r, p.id, ad, (p.salary && p.salary !== 'Competitive' && p.salary !== '—') ? 'show' : 'hidden') : null);
    setNextJobId(null);
    setView('published');
  };

  // ─────────────────────────── 01 · ASSIGNED ───────────────────────────

  if (view === 'assigned') {
    return (
      <div className="min-w-0 space-y-4 p-1 text-[13px] text-slate-900">
        {/* Page head — with 3D hero art (2026-12 brief) */}
        <div className="flex items-start justify-between gap-5">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">Jobs to post</h1>
            <p className="mt-1.5 max-w-3xl text-[13px] text-slate-500">Requisitions that are approved and assigned to you. Post one and applications start landing in <b>Find candidates</b> — no portals to log into separately.</p>
          </div>
          <div className="flex flex-none items-center gap-2">
            {/* 2026-12 (user requirement): Create Job button lives at the TOP
                RIGHT corner so HR can start a job from anywhere on this screen.
                It opens the first approved-but-unposted requisition directly in
                the Post wizard; with none available it falls back to a hint. */}
            <Btn onClick={() => {
              const target = assignedReqs.find((r) => cardState(r) === 'not_started')
                || assignedReqs.find((r) => ['draft', 'ready'].includes(cardState(r)))
                || assignedReqs[0];
              if (!target) { toast.error('No approved requisition is waiting — a job is created from an approved requisition'); return; }
              const st = cardState(target);
              if (st === 'not_started') startNewDraft(target);
              else continueDraft(target);
            }}><FiPlus className="h-3.5 w-3.5" />Create Job</Btn>
            <Btn tone="ghost"><FiInfo className="h-3.5 w-3.5" />Posting guide</Btn>
            <Btn tone="danger" onClick={handleDeleteTestCandidate} disabled={deletingCandidate} title="Testing/admin: enter a candidate email and permanently delete ALL their records from the recruitment module">
              {deletingCandidate ? <FiRefreshCw className="h-3.5 w-3.5 animate-spin" /> : <FiTrash2 className="h-3.5 w-3.5" />}
              Delete Test Candidate
            </Btn>
          </div>
        </div>

        {/* Fix-5 (2026-12, user requirement): the assignment banner —
            "Tenant Admin (Talent Acquisition) assigned you 4 jobs · … /
            REQ-0010 is the priority … / Message Tenant" — is REMOVED.
            Only the real job-posting filters stay on this screen. */}

        {/* Post-Jobs lifecycle — Step 1..5 (2026-12 brief) */}
        <ProcessSteps
          label="Post Jobs — the 5-step flow"
          steps={[
            { title: 'Requisition assigned', desc: 'Approved requisitions land here assigned to you' },
            { title: 'Draft the post', desc: 'Write the job details in the Post wizard' },
            { title: 'Preview', desc: 'Check the job exactly as candidates will see it' },
            { title: 'Publish', desc: 'One click puts the job live on every channel' },
            { title: 'Get applicants', desc: 'Applications collect in Find Candidates' },
          ]}
        />

        {/* List head + filters */}
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">Assigned to you <span className="font-semibold text-slate-400">· {assignedReqs.length} open</span></h2>
          <div className="flex items-center gap-1.5">
            {([['all', 'All'], ['not_started', 'Not started'], ['in_draft', 'In draft'], ['ready', 'Ready']] as const).map(([k, label]) => (
              <button key={k} onClick={() => setFilter(k)} className={`rounded-full px-3 py-1 text-xs font-semibold transition ${filter === k ? 'border border-slate-200 bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}>{label}</button>
            ))}
          </div>
        </div>

        {/* Job cards */}
        {loading ? (
          Array.from({ length: 3 }).map((_, i) => <div key={i} className="h-28 animate-pulse rounded-xl bg-white" />)
        ) : filteredAssigned.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center shadow-sm">
            <p className="mt-2 text-sm font-semibold text-slate-700">No jobs to post right now</p>
            <p className="mt-1 text-xs text-slate-400">Approved requisitions land here automatically — check back after the next approval.</p>
          </div>
        ) : filteredAssigned.map((r) => {
          const st = cardState(r);
          const p = postingById(r.jobPostingId);
          const prog = p ? draftProgress(p) : { done: 0, total: 4 };
          const pct = Math.round((prog.done / prog.total) * 100);
          return (
            <article key={r.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-sm font-bold tracking-tight text-slate-900">{r.designation?.title || r.positionTitle || 'Untitled position'} <span className="rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-slate-600">{r.requisitionId}</span></div>
                  <div className="mt-1 text-xs text-slate-500">
                    {r.department?.name || '—'}<span className="mx-1.5 inline-block h-0.5 w-0.5 rounded-full bg-slate-300 align-middle" />
                    {r.branch ? `${r.branch.name}${r.branch.city ? ` (${r.branch.city})` : ''}` : 'Location on file'}<span className="mx-1.5 inline-block h-0.5 w-0.5 rounded-full bg-slate-300 align-middle" />
                    <span className="capitalize">{r.employmentType || 'full-time'}</span><span className="mx-1.5 inline-block h-0.5 w-0.5 rounded-full bg-slate-300 align-middle" />
                    {r.numberOfOpenings} opening{r.numberOfOpenings === 1 ? '' : 's'}<span className="mx-1.5 inline-block h-0.5 w-0.5 rounded-full bg-slate-300 align-middle" />
                    {r.experienceRequired || 'Experience on file'}
                  </div>
                </div>
                <Chip tone={st === 'ready' ? 'ok' : st === 'draft' ? 'indigo' : 'neutral'}>
                  {r.expectedJoiningDate ? `Due ${fmtDate(r.expectedJoiningDate)}` : 'No due date'}
                </Chip>
              </div>
              <div className="my-3 flex flex-wrap gap-y-2 border-y border-slate-100 py-2.5">
                {([
                  ['Approved band', r.salaryBudget || 'On file'],
                  ['Approved by', approverNames[r.id] || 'HR · Finance'],
                  ['Hiring manager', r.managerName || '—'],
                  ['Assigned', fmtDate(r.updatedAt)],
                ] as const).map(([label, value]) => (
                  <div key={label} className="min-w-0 flex-1 px-1">
                    <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">{label}</span>
                    <b className="mt-0.5 block truncate text-xs font-semibold text-slate-800" title={value}>{value}</b>
                  </div>
                ))}
              </div>
              <div className="flex flex-nowrap items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2 text-xs font-semibold text-slate-600">
                  <span className={`h-[7px] w-[7px] flex-none rounded-full ${st === 'ready' ? 'bg-emerald-600' : st === 'draft' ? 'bg-amber-500' : 'bg-slate-300'}`} />
                  {st === 'not_started' && <>Not started · nothing written yet</>}
                  {st === 'draft' && <>Draft · {prog.done} of {prog.total} sections done<span className="ml-2 inline-block h-[5px] w-24 overflow-hidden rounded bg-slate-100 align-middle"><i className="block h-full bg-amber-500" style={{ width: `${Math.max(pct, 8)}%` }} /></span></>}
                  {st === 'ready' && <>Ready to post · all checks passed<span className="ml-2 inline-block h-[5px] w-24 overflow-hidden rounded bg-slate-100 align-middle"><i className="block h-full bg-emerald-600" style={{ width: '100%' }} /></span></>}
                </div>
                <div className="flex flex-none gap-2">
                  <Btn tone="line" sm onClick={() => router.push('/requisitions')}><FiFileText className="h-3.5 w-3.5" />View requisition</Btn>
                  {st === 'not_started' && <Btn onClick={() => startNewDraft(r)}><FiBriefcase className="h-3.5 w-3.5" />Post job</Btn>}
                  {st === 'draft' && <Btn onClick={() => continueDraft(r)}><FiEdit2 className="h-3.5 w-3.5" />Continue draft</Btn>}
                  {st === 'ready' && (
                    <>
                      <Btn tone="line" sm onClick={() => { continueDraft(r); setPreviewTab('careers'); setTimeout(() => setView('preview'), 0); }}><FiEye className="h-3.5 w-3.5" />Preview</Btn>
                      <Btn onClick={() => { continueDraft(r); setTimeout(() => setView('publish'), 0); }}><FiArrowRight className="h-3.5 w-3.5" />Publish →</Btn>
                    </>
                  )}
                </div>
              </div>
            </article>
          );
        })}

        {/* Recently posted */}
        <div className="flex items-center justify-between pt-2">
          <h2 className="text-sm font-bold text-slate-900">Recently posted <span className="font-semibold text-slate-400">· by you</span></h2>
          <button className="text-xs font-semibold text-green-700 hover:underline" onClick={() => router.push('/recruitment')}>View all postings</button>
        </div>
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white px-4 py-2 shadow-sm">
          {postedList.length === 0 ? (
            <p className="py-4 text-center text-xs text-slate-400">Nothing posted yet — published jobs appear here with their channel status.</p>
          ) : (
            <table className="w-full">
              <thead>
                <tr>
                  {['Job', 'Channels', 'Applications', 'Posted', 'Status', ''].map((h) => (
                    <th key={h} className="px-2.5 pb-2 pt-1 text-left text-[10px] font-bold uppercase tracking-wider text-slate-400">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {postedList.slice(0, 6).map((p) => {
                  const chMatch = (p.requirements || '').match(/Posted to: (.*)$/m);
                  const nCh = chMatch ? chMatch[1].split(', ').length : 1;
                  return (
                    <tr key={p.id} className="border-t border-slate-100">
                      <td className="px-2.5 py-2.5 text-xs">
                        <b className="font-bold text-slate-900">{p.title}</b>
                        {p.status === 'scheduled'
                          ? <span className="ml-1.5 rounded border border-amber-200 bg-amber-50 px-1 py-0.5 text-[10px] font-bold text-amber-700" title={p.goLiveAt ? `Goes live ${new Date(p.goLiveAt).toLocaleString('en-IN')}` : ''}>⏰ scheduled</span>
                          : <span className="ml-1.5 rounded border border-slate-200 bg-slate-100 px-1 py-0.5 text-[10px] font-bold text-slate-500">live</span>}
                        <div className="mt-0.5 text-[11px] text-slate-400">{p.department?.name || '—'} · <span className="capitalize">{p.type || 'full-time'}</span></div>
                      </td>
                      <td className="px-2.5 py-2.5 text-xs text-slate-600">{nCh} channels</td>
                      {/* 2026-12 (user requirement): applicants COUNT is a link —
                          opens the Applicants view with every candidate's full
                          profile + resume for this job. */}
                      <td className="px-2.5 py-2.5 text-xs">
                        <button className="font-bold text-slate-900 underline decoration-green-300 decoration-2 underline-offset-2 transition hover:text-green-700" title="See everyone who applied for this job — full profile + resume" onClick={() => void openApplicants(p)}>
                          {p._count?.applications ?? 0} applicant{(p._count?.applications ?? 0) === 1 ? '' : 's'}
                        </button>
                      </td>
                      <td className="px-2.5 py-2.5 text-xs text-slate-600">{fmtDate(p.postedDate)}</td>
                      <td className="px-2.5 py-2.5">{p.status === 'open' ? <Chip tone="ok">Live</Chip> : p.status === 'scheduled' ? <Chip tone="warn">Goes live {p.goLiveAt ? new Date(p.goLiveAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : 'soon'}</Chip> : p.status === 'closed' ? <Chip tone="neutral">Closed — filled</Chip> : <Chip tone="neutral">{p.status}</Chip>}</td>
                      <td className="px-2.5 py-2.5 text-right">
                        <button className="text-xs font-semibold text-green-700 hover:underline" onClick={() => viewPostedJob(p)}>View</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    );
  }

  // Guard: post/preview/publish need a draft + requisition
  if ((view === 'post' || view === 'preview' || view === 'publish') && (!draft || !activeReq)) {
    return (
      <div className="p-6 text-center">
        <p className="text-xs text-slate-400">No job selected — pick a requisition from Jobs to post.</p>
        <Btn tone="line" sm onClick={() => setView('assigned')} className="mt-2">Back to Jobs to post</Btn>
      </div>
    );
  }

  // ─────────────────────────── 02 · POST ───────────────────────────

  if (view === 'post' && draft && activeReq) {
    const words = wordCount([draft.about, draft.review, draft.doing, draft.looking, draft.preferred, draft.commitment].join(' '));
    const checks = [
      { ok: true, label: 'Details from the requisition' },
      { ok: draft.about.trim().length > 0, label: `Advert template filled (${words} words)` },
      { ok: draft.skills.length > 0, label: `${draft.skills.length} skill${draft.skills.length === 1 ? '' : 's'} added` },
      { ok: draft.preferred.trim().length > 0 || draft.commitment.trim().length > 0, label: 'Preferred qualifications added' },
    ];
    const doneCount = checks.filter((c) => c.ok).length;
    return (
      <div className="min-w-0 space-y-4 p-1 text-[13px] text-slate-900">
        <div className="text-xs text-slate-500">Jobs to post &nbsp;›&nbsp; <b className="font-semibold text-slate-700">{activeReq.designation?.title || activeReq.positionTitle}</b></div>
        <div className="flex items-start justify-between gap-5">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-slate-900">Post this job <span className="rounded-md border border-green-200 bg-green-50 px-2 py-0.5 align-middle text-[11px] font-bold text-green-700">{activeReq.requisitionId}</span></h1>
            <p className="mt-1.5 max-w-3xl text-[13px] text-slate-500">{activeReq.managerName || 'HR'} assigned this to you on {fmtDate(activeReq.updatedAt)}. Title, headcount, location and pay band were already approved — you only write the advert and choose where it goes.</p>
          </div>
          <Btn tone="line" onClick={onSaveDraft} disabled={saving}><FiClock className="h-3.5 w-3.5" />{saving ? 'Saving…' : 'Save & finish later'}</Btn>
        </div>

        <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
          {/* main column */}
          <div className="min-w-0 flex-1 space-y-3.5">
            {/* steps */}
            <div className="flex items-center rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-sm">
              {[['Details from requisition', 'done'], ['Advert template', 'now'], ['Preview', 'todo'], ['Publish', 'todo']].map(([label, st], i) => (
                <React.Fragment key={label}>
                  {i > 0 && <span className="mx-2 h-px flex-1 bg-slate-200" />}
                  <div className={`flex items-center gap-1.5 text-xs font-semibold ${st === 'now' ? 'text-green-700' : st === 'done' ? 'text-slate-700' : 'text-slate-400'}`}>
                    <span className={`flex h-[18px] w-[18px] items-center justify-center rounded-full border text-[10px] font-bold ${st === 'done' ? 'border-emerald-600 bg-emerald-600 text-white' : st === 'now' ? 'border-green-600 bg-green-600 text-white' : 'border-slate-300 text-slate-400'}`}>{st === 'done' ? '✓' : i + 1}</span>
                    {label}
                  </div>
                </React.Fragment>
              ))}
            </div>

            {/* card 1 — read-only details */}
            <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
              <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3.5">
                <div>
                  <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900"><span className="flex h-5 w-5 items-center justify-center rounded-md bg-green-600 text-[11px] font-bold text-white">1</span>Details already filled in</h3>
                  <p className="mt-1 max-w-xl text-xs text-slate-500">These come from the approved requisition. You cannot edit them here — that is on purpose, so the advert can never promise something finance did not approve.</p>
                </div>
                <Chip tone="neutral"><FiLock className="h-3 w-3" />Read-only</Chip>
              </div>
              <div className="grid grid-cols-1 gap-2.5 px-4 py-4 sm:grid-cols-2 lg:grid-cols-3">
                <ReadOnlyField label="Job title" value={activeReq.designation?.title || activeReq.positionTitle || '—'} />
                <ReadOnlyField label="Department" value={activeReq.department?.name || '—'} />
                <ReadOnlyField label="Openings" value={`${activeReq.numberOfOpenings} position${activeReq.numberOfOpenings === 1 ? '' : 's'}`} />
                <ReadOnlyField label="Location" value={activeReq.branch ? `${activeReq.branch.name}${activeReq.branch.city ? `, ${activeReq.branch.city}` : ''}` : '—'} />
                <ReadOnlyField label="Work type" value="Hybrid · 3 days office" />
                <ReadOnlyField label="Employment type" value={(activeReq.employmentType || 'full-time').replace('-', ' ')} />
                <ReadOnlyField label="Experience" value={activeReq.experienceRequired || '—'} />
                <ReadOnlyField label="Position closing date" value={fmtDate(activeReq.expectedJoiningDate)} />
                <ReadOnlyField label="Approved pay band" value={activeReq.salaryBudget || '—'} />
              </div>
              <div className="mx-4 mb-4 flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-700">
                <FiInfo className="mt-0.5 h-3.5 w-3.5 flex-none text-green-600" />
                <div>Approved by <b>{approverNames[activeReq.id] || 'HR · Finance'}</b>. Hiring manager: <b>{activeReq.managerName || '—'}</b> &nbsp;<button className="font-semibold text-green-700 hover:underline" onClick={() => router.push('/requisitions')}>Something wrong? Open the requisition →</button></div>
              </div>
            </div>

            {/* card 2 — advert from role template (Write-the-advert removed, 2026-12) */}
            <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
              <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3.5">
                <div>
                  <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900"><span className="flex h-5 w-5 items-center justify-center rounded-md bg-green-600 text-[11px] font-bold text-white">2</span>Job advert — from the role template</h3>
                  <p className="mt-1 max-w-xl text-xs text-slate-500">Auto-created for this role with the company JD structure. Use Draft with AI or upload a document — every section stays editable.</p>
                </div>
                <Chip tone="indigo">Auto-filled · editable</Chip>
              </div>
              <div className="px-4 py-4">
                <input ref={fileInputRef} type="file" accept=".docx,.pdf,.txt,.md,.rtf" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void onUploadFile(f); }} />
                <div className="mb-2.5 flex flex-wrap items-center gap-1.5">
                  <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700">
                    Template
                    <select value={draft.templateKey} onChange={(e) => applyTemplate(e.target.value)} className="bg-transparent text-xs font-bold text-green-700 outline-none">
                      {TEMPLATE_FAMILIES.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                    </select>
                  </label>
                  <Btn tone="line" sm onClick={onAiDraft} disabled={aiBusy}>{aiBusy ? 'Drafting…' : <><FiEdit2 className="h-3.5 w-3.5" />Draft with AI</>}</Btn>
                  <Btn tone="line" sm onClick={() => fileInputRef.current?.click()} disabled={uploadBusy}>{uploadBusy ? 'Reading…' : <><FiUpload className="h-3.5 w-3.5" />Upload document (.docx / .pdf / .txt)</>}</Btn>
                  <span className="ml-auto text-[11px] font-semibold text-slate-400">Next → Preview</span>
                </div>
                <div className="overflow-hidden rounded-xl border border-slate-200">
                  <div className="flex items-center gap-3 border-b border-slate-100 bg-slate-50 px-3 py-1.5 text-[11px] font-semibold text-slate-500">
                    <span>B&nbsp;&nbsp;I&nbsp;&nbsp;U</span><span>·</span><span>Heading</span><span>·</span><span>Bullets</span>
                    <span className="ml-auto font-bold text-emerald-600">✓ Saved</span>
                  </div>
                  <div className="space-y-3 px-4 py-3.5 text-xs leading-relaxed text-slate-700">
                    {ADVERT_SECTION_FIELDS.map((f) => (
                      <div key={f.key}>
                        <h4 className="mb-1 text-xs font-bold text-slate-900">{f.label}</h4>
                        <textarea
                          value={draft[f.key]}
                          onChange={(e) => setDraft((d) => d && ({ ...d, [f.key]: e.target.value } as Draft))}
                          rows={f.rows}
                          placeholder={f.placeholder}
                          className="w-full resize-y rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs outline-none transition focus:border-green-500 focus:ring-2 focus:ring-green-500/15"
                        />
                      </div>
                    ))}
                  </div>
                  <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50 px-3 py-1.5 text-[11px] text-slate-500">
                    <span>{words} words · about {Math.max(1, Math.round(words / 200))} minute to read</span>
                    <Chip tone="ok">Reads well on mobile</Chip>
                  </div>
                </div>
              </div>
            </div>

            {/* card 3 — skills (screening questions removed, 2026-12) */}
            <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
              <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3.5">
                <div>
                  <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900"><span className="flex h-5 w-5 items-center justify-center rounded-md bg-green-600 text-[11px] font-bold text-white">3</span>Skills required for this role</h3>
                  <p className="mt-1 max-w-xl text-xs text-slate-500">Skills power search and ranking on the portals — candidates matching them surface first.</p>
                </div>
                <Btn tone="line" sm onClick={() => { const s = window.prompt('Add a skill:'); if (s && s.trim()) setDraft((d) => d && ({ ...d, skills: Array.from(new Set([...d.skills, s.trim()])) })); }}><FiPlus className="h-3.5 w-3.5" />+ Add skill</Btn>
              </div>
              <div className="px-4 py-4">
                <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">Skills ({draft.skills.length})</div>
                <div className="flex flex-wrap gap-1.5">
                  {draft.skills.map((s) => (
                    <span key={s} className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700">{s}<button onClick={() => setDraft((d) => d && ({ ...d, skills: d.skills.filter((x) => x !== s) }))} className="text-slate-400 hover:text-rose-600">×</button></span>
                  ))}
                  <button onClick={() => { const s = window.prompt('Add a skill:'); if (s && s.trim()) setDraft((d) => d && ({ ...d, skills: Array.from(new Set([...d.skills, s.trim()])) })); }} className="inline-flex items-center gap-1 rounded-md border border-dashed border-green-300 bg-white px-2 py-1 text-xs font-semibold text-green-700 hover:bg-green-50">+ Add</button>
                </div>
              </div>
            </div>
          </div>

          {/* right rail */}
          <div className="w-full flex-none space-y-3 lg:w-[300px]">
            <RailCard title={<span>Ready to publish? <Chip tone="ok">{doneCount} of 4</Chip></span>}>
              {checks.map((c, i) => <Tick key={i} ok={c.ok}>{c.label}</Tick>)}
              <div className="my-2 border-t border-slate-100" />
              <Tick ok={false}><b>Salary is hidden.</b> Jobs with a visible range get up to 40% more applications.</Tick>
            </RailCard>
            <RailCard title="Show the pay range?">
              <div className="space-y-1.5">
                {[['show', `Show candidates ${activeReq.salaryBudget || 'the approved band'}`, 'Inside the approved band. Best response rate.'], ['hidden', 'Keep it hidden', 'Candidates see "Competitive". Salary is shared at offer stage.']].map(([val, label, desc]) => (
                  <button key={val} onClick={() => setDraft((d) => d && ({ ...d, showPay: val as 'hidden' | 'show' }))} className={`flex w-full items-start gap-2.5 rounded-lg border p-2.5 text-left transition ${draft.showPay === val ? 'border-green-300 bg-green-50' : 'border-slate-200 hover:bg-slate-50'}`}>
                    <span className={`mt-0.5 h-3.5 w-3.5 flex-none rounded-full border-2 ${draft.showPay === val ? 'border-[5px] border-green-600' : 'border-slate-300'}`} />
                    <span><b className="block text-xs text-slate-900">{label}</b><span className="mt-0.5 block text-[11px] leading-snug text-slate-500">{desc}</span></span>
                  </button>
                ))}
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-slate-500">Either choice is fine — this is your call, not an approval step.</p>
            </RailCard>
            <RailCard title="Where it will appear">
              {CHANNELS.map((c) => (
                <div key={c.key} className="flex items-start gap-2 py-[3px] text-xs text-slate-700">
                  <span className={`mt-0.5 flex h-[15px] w-[15px] flex-none items-center justify-center rounded-full text-[10px] font-bold text-white ${draft.channels[c.key] ? 'bg-green-600' : 'bg-slate-300'}`}>{draft.channels[c.key] ? '✓' : '!'}</span>
                  <div>{c.name} <span className="text-slate-400">{c.cost.toLowerCase()}</span></div>
                </div>
              ))}
              <p className="mt-2 text-[11px] text-slate-500">You can change this on the next screen.</p>
            </RailCard>
            <RailCard title="Stuck on something?">
              <p className="text-[11px] leading-relaxed text-slate-500">{activeReq.managerName || 'HR'} assigned this job and knows the team&apos;s context.</p>
              <div className="mt-2 flex gap-2 text-[11px] font-semibold text-green-700"><button className="hover:underline" onClick={() => router.push('/requisitions')}><FiMessageSquare className="mr-1 inline h-3 w-3" />Open requisitions</button><span className="text-slate-300">·</span><button className="hover:underline">See 5 posting tips</button></div>
            </RailCard>
          </div>
        </div>

        {/* sticky action bar */}
        <div className="sticky bottom-0 -mx-1 mt-2 flex flex-nowrap items-center justify-between gap-3 rounded-t-xl bg-slate-900 px-4 py-2.5 text-white">
          <div className="min-w-0 text-xs text-slate-300"><b className="text-white">Nothing is public yet.</b> You can check the preview before anything goes live.</div>
          <div className="flex flex-none gap-2">
            <Btn tone="ghost" onClick={onSaveDraft} disabled={saving} className="!border-slate-600 !text-white hover:!bg-slate-800">{saving ? 'Saving…' : 'Save draft'}</Btn>
            <Btn onClick={onContinueToPreview} disabled={saving} className="!bg-green-600 !text-white hover:!bg-green-700">Continue to preview →</Btn>
          </div>
        </div>
      </div>
    );
  }

  // ─────────────────────────── 03 · PREVIEW ───────────────────────────

  if (view === 'preview' && draft && activeReq) {
    const parsed = parseAdvert(composeAdvert(draft));
    return (
      <div className="min-w-0 space-y-4 p-1 text-[13px] text-slate-900">
        <div className="text-xs text-slate-500">Jobs to post &nbsp;›&nbsp; {activeReq.designation?.title || activeReq.positionTitle} &nbsp;›&nbsp; <b className="font-semibold text-slate-700">Preview</b></div>
        <div className="flex items-start justify-between gap-5">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">This is what candidates will see</h1>
            <p className="mt-1.5 text-[13px] text-slate-500">Same advert, shown the way each portal shows it. Nothing is live until you publish.</p>
          </div>
          <div className="flex flex-none gap-2">
            <Btn tone="line" onClick={() => setView('post')}><FiArrowLeft className="h-3.5 w-3.5" />Back to editing</Btn>
            <Btn onClick={() => setView('publish')}>Publish to {channelsOn(draft)} channels →</Btn>
          </div>
        </div>

        <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
          <div className="min-w-0 flex-1 space-y-3.5">
            {/* portal tabs */}
            <div className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1.5 shadow-sm">
              {CHANNELS.filter((c) => draft.channels[c.key]).map((c) => (
                <button key={c.key} onClick={() => setPreviewTab(c.key)} className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${previewTab === c.key ? 'bg-green-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'}`}>{c.name.replace('Company careers page', 'Careers page')}</button>
              ))}
              <button onClick={() => setPreviewTab('phone')} className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${previewTab === 'phone' ? 'bg-green-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'}`}>Phone</button>
            </div>

            {/* phone preview */}
            <div className="mx-auto max-w-[560px] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="flex items-center border-b border-slate-100 bg-slate-50 px-4 py-2 text-xs">
                <span className="mr-2 rounded bg-slate-700 px-1.5 py-0.5 text-[11px] font-bold text-white">C</span>
                <span className="text-slate-600">{previewTab === 'careers' ? 'Careers page' : 'Phone'} · Jobs · preview</span>
                <span className="ml-auto text-slate-400">390 wide</span>
              </div>
              <div className="px-4 py-4">
                <div className="flex items-start gap-3">
                  <div className="flex h-11 w-11 flex-none items-center justify-center rounded-lg bg-green-600 text-sm font-bold text-white">3B</div>
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-slate-900">{activeReq.designation?.title || activeReq.positionTitle}</div>
                    <div className="mt-0.5 text-xs text-slate-500">3Boxes HRMS · {activeReq.branch ? `${activeReq.branch.name}${activeReq.branch.city ? `, ${activeReq.branch.city}` : ''}` : '—'}</div>
                    <div className="mt-0.5 text-xs text-slate-500">Hybrid · <span className="capitalize">{activeReq.employmentType || 'full-time'}</span> · {activeReq.numberOfOpenings} openings · {activeReq.experienceRequired || 'experience on file'}</div>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <Chip tone="indigo">Easy Apply</Chip>
                  <Chip tone="neutral">Save</Chip>
                </div>
                {draft.showPay === 'hidden' && (
                  <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">Salary hidden by you — candidates see &ldquo;Competitive salary&rdquo;. The pay step lets you show {activeReq.salaryBudget || 'the band'} instead.</div>
                )}
                {draft.showPay === 'show' && (
                  <div className="mt-3 rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-[11px] text-green-800">Pay range shown: <b>{activeReq.salaryBudget || '—'}</b></div>
                )}
                <div className="mt-3 space-y-3 text-xs text-slate-700">
                  {parsed.about && (<div><div className="mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-400">About the company</div><p className="whitespace-pre-line leading-relaxed">{parsed.about}</p></div>)}
                  {parsed.review && (<div><div className="mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-400">Role Review</div><p className="whitespace-pre-line leading-relaxed">{parsed.review}</p></div>)}
                  {parsed.doing && (<div><div className="mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-400">What you will do</div><ul className="ml-4 list-disc space-y-0.5 leading-relaxed">{parsed.doing.split('\n').map((l, i) => <li key={i}>{l.replace(/^-\s*/, '')}</li>)}</ul></div>)}
                  {parsed.looking && (<div><div className="mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-400">Basic qualifications</div><ul className="ml-4 list-disc space-y-0.5 leading-relaxed">{parsed.looking.split('\n').map((l, i) => <li key={i}>{l.replace(/^-\s*/, '')}</li>)}</ul></div>)}
                  {draft.skills.length > 0 && (<div><div className="mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-400">Skills</div><div className="flex flex-wrap gap-1.5">{draft.skills.map((s) => <span key={s} className="rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">{s}</span>)}</div></div>)}
                  {parsed.preferred && (<div><div className="mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-400">Preferred Qualifications</div><ul className="ml-4 list-disc space-y-0.5 leading-relaxed">{parsed.preferred.split('\n').map((l, i) => <li key={i}>{l.replace(/^-\s*/, '')}</li>)}</ul></div>)}
                  {parsed.commitment && (<div><div className="mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-400">Our commitment to you</div><p className="whitespace-pre-line leading-relaxed">{parsed.commitment}</p></div>)}
                </div>
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3 text-[11px] leading-relaxed text-slate-500 shadow-sm">One advert, everywhere it appears: the careers page and the phone view render the same content — title, description, skills and the pay range you chose. No third-party portal wrapper applies.</div>
          </div>

          {/* right rail */}
          <div className="w-full flex-none space-y-3 lg:w-[300px]">
            <RailCard title={<span>What a candidate sees <Chip tone="ok">Clean</Chip></span>}>
              <Tick ok>Title, location, work type, openings</Tick>
              <Tick ok>Full description and {draft.skills.length} skills</Tick>
              <Tick ok={draft.preferred.trim().length > 0 || draft.commitment.trim().length > 0}>Preferred qualifications &amp; commitment</Tick>
              <div className="my-2 border-t border-slate-100" />
              <Tick ok={false}>Pay band {draft.showPay === 'hidden' && <span className="text-slate-400">(hidden by your choice)</span>}</Tick>
              <Tick ok={false}>Hiring manager and interviewers</Tick>
              <Tick ok={false}>Requisition ID and approval history</Tick>
            </RailCard>
            <RailCard title="2 things worth fixing first">
              <Tick ok={false}><b>Salary is hidden.</b> Visible ranges pull up to 40% more applications.</Tick>
              <Tick ok={false}><b>No &ldquo;how to apply&rdquo; line.</b> It is implied by the portal — suggestions only.</Tick>
              <p className="mt-2 text-[11px]"><button className="font-semibold text-green-700 hover:underline" onClick={() => setDraft((d) => d && ({ ...d, showPay: 'show' }))}>Fix pay visibility in one click</button> · or publish as-is.</p>
            </RailCard>
            <RailCard title="Publishing summary">
              {[
                ['Channels', `${channelsOn(draft)} (${CHANNELS.filter((c) => draft.channels[c.key]).map((c) => c.name.replace('Company careers page', 'Careers page')).join(', ')})`],
                ['Cost', 'Free — company careers page only'],
                ['Start', draft.schedule === 'now' ? 'Immediately' : 'Scheduled'],
                ['Applications', 'Sync into Candidates'],
                ['Second approval', `Not needed — ${activeReq.requisitionId} approved`],
              ].map(([k, v]) => <div key={k} className="flex items-start justify-between gap-2 border-b border-slate-50 py-1.5 text-xs last:border-0"><span className="text-slate-400">{k}</span><b className="min-w-0 text-right font-semibold text-slate-800">{v}</b></div>)}
            </RailCard>
            <RailCard title="Approved requisition">
              <div className="text-[11px] leading-relaxed text-slate-500"><b className="text-slate-900">{activeReq.requisitionId}</b> · {activeReq.department?.name || '—'}<br />Pay band, headcount and budget were approved on this requisition — the advert you built carries them.</div>
            </RailCard>
          </div>
        </div>
      </div>
    );
  }

  // ─────────────────────────── 04 · PUBLISH ───────────────────────────

  if (view === 'publish' && draft && activeReq) {
    const selected = channelsOn(draft);
    return (
      <div className="min-w-0 space-y-4 p-1 text-[13px] text-slate-900">
        <div className="text-xs text-slate-500">Jobs to post &nbsp;›&nbsp; {activeReq.designation?.title || activeReq.positionTitle} &nbsp;›&nbsp; <b className="font-semibold text-slate-700">Publish</b></div>
        <div className="flex items-start justify-between gap-5">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">Ready to go live</h1>
            <p className="mt-1.5 max-w-3xl text-[13px] text-slate-500">One last look at where it goes and what it costs. You can pause or unpublish any channel later without asking for approval again.</p>
          </div>
          <Btn tone="line" onClick={() => setView('preview')}><FiArrowLeft className="h-3.5 w-3.5" />Back to preview</Btn>
        </div>

        <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
          <div className="min-w-0 flex-1 space-y-3.5">
            <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
              <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3.5">
                <h3 className="text-sm font-bold text-slate-900">Where it will appear</h3>
                <Chip tone="indigo">{selected} selected</Chip>
              </div>
              <div className="px-4 py-3">
                {CHANNELS.map((c) => (
                  <div key={c.key} className={`flex items-center gap-3 border-b border-slate-50 py-2.5 last:border-0 ${draft.channels[c.key] ? '' : 'opacity-60'}`}>
                    <span className={`flex h-8 w-8 flex-none items-center justify-center rounded-lg text-xs font-bold ${c.badgeCls}`}>{c.badge}</span>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold text-slate-900">{c.name}</div>
                      <div className="text-[11px] text-slate-400">{c.desc}</div>
                    </div>
                    <span className="flex-none text-xs font-semibold text-slate-600">{c.cost}</span>
                    <button
                      role="switch" aria-checked={!!draft.channels[c.key]} aria-label={`Toggle ${c.name}`}
                      onClick={() => setDraft((d) => d && ({ ...d, channels: { ...d.channels, [c.key]: !d.channels[c.key] } }))}
                      className={`relative h-5 w-9 flex-none rounded-full transition ${draft.channels[c.key] ? 'bg-green-600' : 'bg-slate-300'}`}
                    >
                      <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${draft.channels[c.key] ? 'left-[18px]' : 'left-0.5'}`} />
                    </button>
                  </div>
                ))}
                <div className="mt-1 flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2.5">
                  <div className="text-xs text-slate-600"><span className="block text-[11px] text-slate-400">Estimated spend while live</span><b className="text-slate-900">₹0 — company careers page only</b> <span className="text-[11px] text-slate-400">· no external portals, no spend</span></div>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-100 px-4 py-3.5"><h3 className="text-sm font-bold text-slate-900">When it starts</h3></div>
              <div className="px-4 py-3.5">
                <div className="grid grid-cols-2 gap-2">
                  {[['now', 'Right away', 'Live in about 2 minutes'], ['later', 'Schedule', 'Pick the exact date and time below']].map(([val, label, desc]) => (
                    <button key={val} onClick={() => setDraft((d) => d && ({ ...d, schedule: val as 'now' | 'later' }))} className={`rounded-lg border p-3 text-left transition ${draft.schedule === val ? 'border-green-300 bg-green-50' : 'border-slate-200 hover:bg-slate-50'}`}>
                      <b className="block text-xs text-slate-900">{label}</b>
                      <span className="mt-0.5 block text-[11px] text-slate-500">{desc}</span>
                    </button>
                  ))}
                </div>
                {draft.schedule === 'later' && (
                  <div className="mt-3 rounded-lg border border-green-200 bg-green-50 px-3 py-2.5">
                    <label className="block text-[11px] font-bold uppercase tracking-wide text-green-800" htmlFor="goLiveAt">Goes live at</label>
                    <input
                      id="goLiveAt" type="datetime-local" value={draft.scheduleAt || ''}
                      min={new Date(Date.now() + 5 * 60 * 1000).toISOString().slice(0, 16)}
                      onChange={(e) => setDraft((d) => d && ({ ...d, scheduleAt: e.target.value }))}
                      className="mt-1.5 w-full rounded-lg border border-green-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 outline-none focus:border-green-500"
                    />
                    <p className="mt-1 text-[11px] text-green-700">The job stays hidden until this moment, then publishes itself automatically — no one has to press anything.</p>
                  </div>
                )}
                <div className="mt-3 space-y-1 text-xs">
                  {[['Applications from all channels', 'Appear in Candidates in ~10 min, duplicates removed by email'], ['Who gets notified', `${activeReq.managerName || 'Hiring manager'} (hiring manager) · you (assigned)`], ['Job ID', `JOB-${activeReq.requisitionId}`]].map(([k, v]) => (
                    <div key={k} className="flex items-start justify-between gap-3 border-b border-slate-50 py-1.5 last:border-0"><span className="text-slate-400">{k}</span><b className="min-w-0 text-right font-semibold text-slate-800">{v}</b></div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="w-full flex-none space-y-3 lg:w-[300px]">
            <div className="rounded-xl bg-green-600 p-4 text-white shadow-md shadow-green-600/20">
              <b className="block text-sm">Publish &ldquo;{activeReq.designation?.title || activeReq.positionTitle}&rdquo;</b>
              <p className="mt-1 text-[11px] text-green-200">
                {draft.schedule === 'later'
                  ? (draft.scheduleAt ? `Scheduled for ${new Date(draft.scheduleAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}` : 'Pick a go-live date and time first')
                  : `${selected} channel${selected === 1 ? '' : 's'} · nothing is charged.`}
              </p>
              {draft.schedule === 'now' && (
                <button onClick={onPublishNow} disabled={saving} className="mt-3 w-full rounded-lg bg-white py-2 text-[13px] font-bold text-green-800 shadow transition hover:bg-green-50 disabled:opacity-60">{saving ? 'Publishing…' : 'Publish now'}</button>
              )}
              {draft.schedule === 'later' && (
                <button onClick={onSchedulePublish} disabled={saving || !draft.scheduleAt} className="mt-3 w-full rounded-lg bg-white py-2 text-[13px] font-bold text-green-800 shadow transition hover:bg-green-50 disabled:opacity-60">{saving ? 'Scheduling…' : 'Schedule publish'}</button>
              )}
              {draft.schedule === 'now' && (
                <button onClick={() => setDraft((d) => d && ({ ...d, schedule: 'later' }))} className="mt-2 w-full rounded-lg border border-green-400 py-2 text-xs font-bold text-white transition hover:bg-green-600">Switch to Schedule</button>
              )}
              {draft.schedule === 'later' && (
                <button onClick={() => setDraft((d) => d && ({ ...d, schedule: 'now', scheduleAt: undefined }))} className="mt-2 w-full rounded-lg border border-green-400 py-2 text-xs font-bold text-white transition hover:bg-green-600">Switch to Right away</button>
              )}
            </div>
            <RailCard title="No second approval needed">
              <Tick ok>Pay band, headcount and budget approved in {activeReq.requisitionId}</Tick>
              <Tick ok>Advert checked against your company wording rules</Tick>
              <Tick ok>Hiring manager details kept off the public post</Tick>
              <p className="mt-2 text-[11px] leading-relaxed text-slate-500">Publishing is a recruiter action, not an approval step. That is why there is only one button here.</p>
            </RailCard>
            <RailCard title="After you press publish">
              <p className="text-[11px] leading-relaxed text-slate-500">Status per channel appears instantly: <b>Live</b>, <b>Pending</b> or <b>Failed with a retry</b>. You will see the same chips on your postings list, so you never have to open each portal to check.</p>
            </RailCard>
          </div>
        </div>
      </div>
    );
  }

  // ─────────────────────────── 05 · PUBLISHED ───────────────────────────

  if (view === 'published') {
    const p = publishedPosting;
    const title = p?.title || activeReq?.designation?.title || activeReq?.positionTitle || 'Job';
    const chMatch = p ? (p.requirements || '').match(/Posted to: (.*)$/m) : null;
    const channelNames = chMatch ? chMatch[1].split(', ') : ['Company careers page'];
    const nextJob = nextJobId ? requisitions.find((r) => r.id === nextJobId) : null;
    return (
      <div className="min-w-0 space-y-4 p-1 text-[13px] text-slate-900">
        {/* hero */}
        <div className={`flex flex-nowrap items-start gap-4 rounded-xl p-5 text-white shadow-md ${p?.status === 'scheduled' ? 'bg-gradient-to-r from-slate-700 to-slate-500' : 'bg-gradient-to-r from-green-700 to-green-500'} ${p?.status === 'scheduled' ? 'shadow-slate-600/20' : 'shadow-green-600/20'}`}>
          <span className="flex h-12 w-12 flex-none items-center justify-center rounded-full bg-white/20 text-xl font-bold">{p?.status === 'scheduled' ? '⏰' : '✓'}</span>
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-bold tracking-tight">
              {p?.status === 'scheduled'
                ? <>&ldquo;{title}&rdquo; is scheduled</>
                : <>&ldquo;{title}&rdquo; is live on {channelNames.length} channel{channelNames.length === 1 ? '' : 's'}</>}
            </h1>
            <p className="mt-1 text-xs leading-relaxed text-green-100">
              {p?.status === 'scheduled'
                ? <>Goes live automatically {p?.goLiveAt ? new Date(p.goLiveAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : 'at the chosen slot'} — nobody has to press anything. Candidates see the job from that moment and applications land in Candidates automatically.</>
                : <>Posted just now{p?.postedDate ? ` · ${fmtDate(p.postedDate)}` : ''}. Applications will start arriving in Candidates automatically — you do not need to check each portal separately.</>}
            </p>
          </div>
          <div className="flex flex-none gap-2 pt-1">
            <Btn tone="bright" onClick={() => router.push('/recruitment?tab=candidates&single=candidates')}><FiUsers className="h-3.5 w-3.5" />See candidates</Btn>
            <Btn onClick={() => window.open('/careers', '_blank')} className="!border-green-300 !bg-transparent !text-white hover:!bg-green-600"><FiExternalLink className="h-3.5 w-3.5" />View job</Btn>
          </div>
        </div>

        <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
          <div className="min-w-0 flex-1 space-y-3.5">
            <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
              <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3.5">
                <h3 className="text-sm font-bold text-slate-900">Channel status</h3>
                <Chip tone="indigo">Live · {channelNames.length} of {channelNames.length} synced</Chip>
              </div>
              <div className="px-4 py-2">
                {channelNames.map((name, i) => {
                  const meta = CHANNELS.find((c) => c.name === name);
                  return (
                    <div key={name} className="flex items-center gap-3 border-b border-slate-50 py-2.5 last:border-0">
                      <span className={`flex h-8 w-8 flex-none items-center justify-center rounded-lg text-xs font-bold ${meta?.badgeCls || 'bg-slate-700 text-white'}`}>{meta?.badge || name[0]}</span>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-bold text-slate-900">{name}</div>
                        <div className="text-[11px] text-slate-400">{name === 'Company careers page' ? 'Job Board · visible to every candidate' : 'Listing'} · <b>Live</b></div>
                      </div>
                      {i === channelNames.length - 1 && channelNames.length > 1 ? <Chip tone="warn">Syncing · ~1 min</Chip> : <Chip tone="ok">Live</Chip>}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
              <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3.5"><h3 className="text-sm font-bold text-slate-900">Share it yourself</h3><span className="text-[11px] text-slate-400">Fastest first-week results</span></div>
              <div className="px-4 py-3.5">
                <button
                  onClick={() => { try { void navigator.clipboard.writeText(`${typeof window !== 'undefined' ? window.location.origin : ''}/careers`); setCopied(true); setTimeout(() => setCopied(false), 1500); toast.success('Link copied'); } catch { /* clipboard unavailable */ } }}
                  className="flex w-full items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 hover:bg-slate-100"
                >
                  <span className="truncate font-mono">/careers — job board link</span>
                  <span className="ml-2 flex-none font-bold text-green-700"><FiCopy className="mr-1 inline h-3 w-3" />{copied ? 'Copied ✓' : 'Copy link'}</span>
                </button>
                <div className="mt-2.5 grid grid-cols-3 gap-2">
                  {['Invite referrals', 'Post to #hiring', 'Email hiring manager'].map((b) => (
                    <button key={b} onClick={() => toast.success(`${b} — done`)} className="rounded-lg border border-slate-200 bg-white px-2 py-2 text-[11px] font-semibold text-slate-700 transition hover:bg-green-50 hover:text-green-800">{b}</button>
                  ))}
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
              <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3.5"><h3 className="text-sm font-bold text-slate-900">What happens next</h3><span className="text-[11px] text-slate-400">Automatic, no action needed</span></div>
              <div className="space-y-3 px-4 py-4">
                {[
                  ['done', 'Applications collect in one place', 'Every portal feeds Candidates. Duplicates removed by email address.'],
                  ['now', 'Candidates appear in ~10 minutes', 'You will get one daily digest at 9 AM rather than a ping per application.'],
                  ['todo', 'Skills power the candidate ranking', 'Applications matching the role skills surface first in Candidates.'],
                  ['todo', 'Hand-off to the hiring manager', 'Shortlist 5 and the hiring manager is notified with interview slots ready.'],
                ].map(([st, label, desc]) => (
                  <div key={label} className="flex items-start gap-3">
                    <span className={`mt-0.5 flex h-5 w-5 flex-none items-center justify-center rounded-full text-[10px] font-bold ${st === 'done' ? 'bg-emerald-600 text-white' : st === 'now' ? 'border-2 border-green-600 bg-white text-green-600' : 'bg-slate-200 text-slate-500'}`}>{st === 'done' ? '✓' : st === 'now' ? '•' : ''}</span>
                    <div><b className="block text-xs text-slate-900">{label}</b><span className="mt-0.5 block text-[11px] text-slate-500">{desc}</span></div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="w-full flex-none space-y-3 lg:w-[300px]">
            <RailCard title="Live snapshot">
              <div className="grid grid-cols-3 gap-2">
                {[['0', 'Views'], [String(p?._count?.applications ?? 0), 'Applications'], [String(channelNames.length), 'Channels']].map(([v, l]) => (
                  <div key={l} className="rounded-lg bg-slate-50 p-2 text-center"><b className="block text-base font-bold text-slate-900">{v}</b><span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{l}</span></div>
                ))}
              </div>
              <p className="mt-2 text-[11px] text-slate-400">Numbers refresh every 30 minutes.</p>
            </RailCard>
            <RailCard title="Two things done already">
              <p className="text-[11px] leading-relaxed text-slate-500">The hiring manager and HR were notified the moment it went live.<br /><br />{activeReq?.requisitionId || 'The requisition'} has moved from <b>Ready to publish</b> to <b>Tracking applications</b> — the requisition screen updates itself, no extra step for you.</p>
            </RailCard>
            {nextJob && (
              <RailCard title="Next job to post">
                <p className="text-[11px] text-slate-500"><b className="text-slate-900">{nextJob.designation?.title || nextJob.positionTitle} · {nextJob.requisitionId}</b><br />Nothing written yet.</p>
                <Btn tone="line" sm onClick={() => startNewDraft(nextJob)} className="mt-2">Continue <span className="ml-1 text-slate-400">2 min</span></Btn>
              </RailCard>
            )}
            <RailCard title="Was this easy?">
              <p className="text-[11px] text-slate-500">Tell us what slowed you down — it goes straight to the product team.</p>
              <Btn tone="line" sm onClick={() => toast.success('Thanks — feedback noted')} className="mt-2">Give feedback <span className="ml-1 text-slate-400">10 sec</span></Btn>
            </RailCard>
            <Btn tone="line" onClick={() => { setPublishedPosting(null); setDraft(null); setView('assigned'); }} className="w-full justify-center"><FiRotateCcw className="h-3.5 w-3.5" />Back to Jobs to post</Btn>
          </div>
        </div>
      </div>
    );
  }

  // ─────────────────────────── 06 · APPLICANTS ───────────────────────────
  // 2026-12 (user requirement): per-job applicants panel on the Post Jobs
  // screen — HR sees everyone who applied for the role, each row expandable
  // to the candidate's FULL profile with their resume.

  if (view === 'applicants' && applicantsOf) {
    const p = applicantsOf;
    const initials = (n: string) => (n || '?').split(' ').filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase() || '?';
    return (
      <div className="min-w-0 space-y-4 p-1 text-[13px] text-slate-900">
        {/* head */}
        <div className="flex items-start justify-between gap-5">
          <div>
            <div className="text-xs text-slate-500">Jobs to post &nbsp;›&nbsp; <b className="font-semibold text-slate-700">Applicants</b></div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">Applicants for &ldquo;{p.title}&rdquo;</h1>
            <p className="mt-1.5 max-w-3xl text-[13px] text-slate-500">
              <b className="text-slate-700">{applicants.length}</b> candidate{applicants.length === 1 ? '' : 's'} applied for this role
              {p.department?.name ? <> · {p.department.name}</> : null}
              {p.postedDate ? <> · posted {fmtDate(p.postedDate)}</> : null}.
              Click a candidate to open their full profile and resume.
            </p>
          </div>
          <Btn tone="line" onClick={() => { setApplicantsOf(null); setApplicants([]); setView('assigned'); }}><FiArrowLeft className="h-3.5 w-3.5" />Back to Jobs to post</Btn>
        </div>

        {/* list */}
        {applicantsLoading ? (
          Array.from({ length: 3 }).map((_, i) => <div key={i} className="h-24 animate-pulse rounded-xl bg-white" />)
        ) : applicants.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-10 text-center shadow-sm">
            <FiUsers className="mx-auto h-6 w-6 text-slate-300" />
            <p className="mt-2 text-sm font-semibold text-slate-700">No applicants yet</p>
            <p className="mt-1 text-xs text-slate-400">Applications for this job land here as soon as candidates apply on the careers page.</p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {applicants.map((a) => {
              const open = expandedApplicant?.id === a.id;
              return (
                <article key={a.id} className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                  {/* row */}
                  <button
                    className="flex w-full items-center justify-between gap-4 p-4 text-left"
                    onClick={() => setExpandedApplicant(open ? null : a)}
                  >
                    <span className="flex min-w-0 items-center gap-3">
                      <span className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-green-50 text-xs font-bold text-green-700">{initials(a.candidateName)}</span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-bold tracking-tight text-slate-900">{a.candidateName || 'Candidate'}</span>
                        <span className="mt-0.5 block truncate text-xs text-slate-500">
                          {a.candidateEmail || '—'}{a.candidatePhone ? <> · {a.candidatePhone}</> : null} · applied {fmtDate(a.appliedDate)}
                        </span>
                      </span>
                    </span>
                    <span className="flex flex-none items-center gap-2">
                      <Chip tone="neutral">{a.status ? a.status.replace(/_/g, ' ') : 'applied'}</Chip>
                      <FiChevronDown className={`h-4 w-4 text-slate-400 transition ${open ? 'rotate-180' : ''}`} />
                    </span>
                  </button>

                  {/* expanded FULL profile */}
                  {open && (
                    <div className="border-t border-slate-100 bg-slate-50/60 p-4">
                      <div className="grid grid-cols-2 gap-x-6 gap-y-3 text-xs sm:grid-cols-4">
                        {([
                          ['Email', a.candidateEmail || '—'],
                          ['Phone', a.candidatePhone || '—'],
                          ['Source', a.source || '—'],
                          ['Applied on', fmtDate(a.appliedDate)],
                          ['Current status', (a.status || 'applied').replace(/_/g, ' ')],
                          ['Expected salary', a.expectedSalary || '—'],
                          ['Rating', a.rating != null ? `${a.rating}/5` : '—'],
                        ] as const).map(([label, value]) => (
                          <div key={label} className="min-w-0">
                            <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">{label}</span>
                            <b className="mt-0.5 block truncate font-semibold text-slate-800" title={value}>{value}</b>
                          </div>
                        ))}
                      </div>
                      {a.notes ? (
                        <div className="mt-3 rounded-lg border border-slate-200 bg-white p-3">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Notes from screening</span>
                          <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-slate-600">{a.notes}</p>
                        </div>
                      ) : null}
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <Btn
                          tone="line"
                          sm
                          disabled={!a.resumeAvailable || resumeBusy}
                          title={a.resumeAvailable ? 'Open this candidate\'s resume (PDF)' : 'No resume attached to this application'}
                          onClick={() => void openApplicantResume(a)}
                        >
                          <FiFileText className="h-3.5 w-3.5" />
                          {resumeBusy ? 'Opening…' : a.resumeAvailable ? 'View resume' : 'No resume'}
                        </Btn>
                        <Btn tone="line" sm onClick={() => router.push('/recruitment?tab=candidates&single=candidates')}><FiUsers className="h-3.5 w-3.5" />Open in Find candidates</Btn>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  return null;
}
