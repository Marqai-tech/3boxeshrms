'use client';

/**
 * OFFER DETAIL — one screen per offer with everything in one place.
 *
 * Ported from the approved redesign (sandbox prototype, 2026-11):
 *   - Offer summary (candidate, position, joining, reporting)
 *   - Salary breakdown (fixed / variable / joining bonus / total CTC)
 *   - Progress stepper (Draft → Approval → Sent → Response)
 *   - Next step card — the single status-appropriate action, reusing the
 *     EXACT endpoints the All Offers screen uses (PATCH status, POST send,
 *     candidate accept link, Convert, preboarding initiation).
 *   - History timeline (reuses OfferHistory → /api/offers/[id]/history)
 *
 * Read-mostly: mutating actions here are the same ones available on All
 * Offers, so nothing bypasses the server-enforced lifecycle.
 * The letter itself stays at /offers/[id]/preview.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  FiFileText, FiLink, FiSend, FiXCircle, FiExternalLink, FiCheck, FiClock,
  FiEdit2, FiDownload, FiInfo,
} from 'react-icons/fi';
import toast from 'react-hot-toast';
import { BackButton } from '@/components/hrms/BackButton';
import { OfferHistory } from '@/components/hrms/offer-history';
import ConvertCandidateButton from '@/components/hrms/ConvertCandidateButton';

function getAuthHeaders() {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

interface Offer {
  id: string;
  candidateName: string;
  candidateEmail: string;
  position: string;
  department: string | null;
  offeredSalary: number;
  offeredCurrency: string;
  offeredCTC?: number | null;
  salaryBreakdown?: string | null;
  joiningDate: string;
  probationPeriod: number;
  reportingTo?: string | null;
  status: string;
  createdAt: string;
  approvedAt?: string | null;
  sentAt?: string | null;
  respondedAt?: string | null;
  responseNotes?: string | null;
  accessToken?: string | null;
  offerLetterUrl?: string | null;
}

const STATUS_PILL: Record<string, { cls: string; icon: string; label: string }> = {
  draft: { cls: 'bg-slate-100 text-slate-600 border border-slate-200', icon: '✎', label: 'Draft' },
  pending_approval: { cls: 'bg-amber-50 text-amber-700 border border-amber-200', icon: '⏳', label: 'Pending Approval' },
  approved: { cls: 'bg-green-50 text-green-700 border border-green-200', icon: '✔', label: 'Approved' },
  sent: { cls: 'bg-violet-50 text-violet-700 border border-violet-200', icon: '📨', label: 'Sent' },
  accepted: { cls: 'bg-green-50 text-green-700 border border-green-200', icon: '✓', label: 'Accepted' },
  rejected: { cls: 'bg-red-50 text-red-700 border border-red-200', icon: '✕', label: 'Declined' },
  withdrawn: { cls: 'bg-slate-100 text-slate-500 border border-slate-200', icon: '↩', label: 'Withdrawn' },
};

/* ─── Approval chain (levels the offer routes through before it can be sent) ─── */
interface ApprovalRow {
  id: string;
  offerId: string;
  level: number;
  approverRole?: string | null;
  approverUserId?: string | null;
  status: string; // pending | approved | rejected | sent_back
  signedAt?: string | null;
  comments?: string | null;
}

// Roles allowed to sign ANY pending level (server enforces the same rule).
const SIGN_ANY_ROLES = ['super_admin', 'tenant_admin', 'admin', 'hr_admin', 'company_hr_admin'];

function myJwtClaims(): { role?: string; userId?: string } {
  try {
    const token = typeof window !== 'undefined' ? (localStorage.getItem('tb_token') || '') : '';
    const payload = token.split('.')[1] || '';
    const b64 = payload.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(payload.length / 4) * 4, '=');
    return JSON.parse(atob(b64));
  } catch { return {}; }
}

function roleLabel(role?: string | null): string {
  if (!role) return '—';
  const map: Record<string, string> = {
    hr_admin: 'HR Admin', company_hr_admin: 'HR Admin', finance: 'Finance', finance_admin: 'Finance Admin',
    ceo: 'CEO', tenant_admin: 'Tenant Admin', admin: 'Admin', super_admin: 'Super Admin',
    recruiter: 'Recruiter', manager: 'Hiring Manager',
  };
  return map[role] || role.replace(/_/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase());
}

function approvalPillCls(status: string): string {
  switch (status) {
    case 'approved': return 'bg-green-50 text-green-700 border border-green-200';
    case 'rejected': return 'bg-red-50 text-red-700 border border-red-200';
    case 'sent_back': return 'bg-green-50 text-green-700 border border-green-200';
    default: return 'bg-amber-50 text-amber-700 border border-amber-200';
  }
}

function canSignRow(row: ApprovalRow): boolean {
  if (row.status !== 'pending') return false;
  const me = myJwtClaims();
  const role = (me.role || '').toLowerCase();
  if (!role && !me.userId) return false;
  if (SIGN_ANY_ROLES.includes(role)) return true;
  if (row.approverUserId && me.userId && row.approverUserId === me.userId) return true;
  if (row.approverRole && role && row.approverRole === role) return true;
  if (role === 'finance_admin' && row.approverRole === 'finance') return true;
  return false;
}

function initials(name: string) {
  return (name || '?').split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();
}

function money(o: Offer, v?: number | null) {
  if (!v || v <= 0) return '—';
  return `${o.offeredCurrency} ${v.toLocaleString('en-IN')}`;
}

function monthly(o: Offer, v?: number | null) {
  if (!v || v <= 0) return null;
  return `${o.offeredCurrency} ${Math.round(v / 12).toLocaleString('en-IN')} /mo`;
}

function fmtDate(d?: string | null) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

type StepState = 'done' | 'active' | 'upcoming' | 'declined' | 'withdrawn';

interface Step { key: string; label: string; state: StepState; note?: string }

function buildSteps(o: Offer | null): Step[] {
  if (!o) return [];
  const at = (d?: string | null) => (d ? fmtDate(d) : undefined);
  switch (o.status) {
    case 'draft':
      return [
        { key: 'draft', label: 'Draft', state: 'active', note: 'In progress' },
        { key: 'approval', label: 'Approval', state: 'upcoming' },
        { key: 'sent', label: 'Sent', state: 'upcoming' },
        { key: 'response', label: 'Response', state: 'upcoming' },
      ];
    case 'pending_approval':
      return [
        { key: 'draft', label: 'Draft', state: 'done', note: at(o.createdAt) },
        { key: 'approval', label: 'Approval', state: 'active', note: 'Awaiting approver' },
        { key: 'sent', label: 'Sent', state: 'upcoming' },
        { key: 'response', label: 'Response', state: 'upcoming' },
      ];
    case 'approved':
      return [
        { key: 'draft', label: 'Draft', state: 'done', note: at(o.createdAt) },
        { key: 'approval', label: 'Approval', state: 'done', note: at(o.approvedAt) },
        { key: 'sent', label: 'Sent', state: 'upcoming' },
        { key: 'response', label: 'Response', state: 'upcoming' },
      ];
    case 'sent':
      return [
        { key: 'draft', label: 'Draft', state: 'done', note: at(o.createdAt) },
        { key: 'approval', label: 'Approval', state: 'done', note: at(o.approvedAt) },
        { key: 'sent', label: 'Sent', state: 'done', note: at(o.sentAt) },
        { key: 'response', label: 'Response', state: 'active', note: 'Waiting for candidate' },
      ];
    case 'accepted':
      return [
        { key: 'draft', label: 'Draft', state: 'done', note: at(o.createdAt) },
        { key: 'approval', label: 'Approval', state: 'done', note: at(o.approvedAt) },
        { key: 'sent', label: 'Sent', state: 'done', note: at(o.sentAt) },
        { key: 'response', label: 'Response', state: 'done', note: `Accepted · ${at(o.respondedAt)}` },
      ];
    case 'rejected':
      return [
        { key: 'draft', label: 'Draft', state: 'done', note: at(o.createdAt) },
        { key: 'approval', label: 'Approval', state: 'done', note: at(o.approvedAt) },
        { key: 'sent', label: 'Sent', state: 'done', note: at(o.sentAt) },
        { key: 'response', label: 'Response', state: 'declined', note: `Declined · ${at(o.respondedAt)}` },
      ];
    case 'withdrawn':
      return [
        { key: 'draft', label: 'Draft', state: 'done', note: at(o.createdAt) },
        { key: 'approval', label: 'Approval', state: 'done', note: at(o.approvedAt) },
        { key: 'sent', label: 'Sent', state: 'done', note: at(o.sentAt) },
        { key: 'response', label: 'Response', state: 'withdrawn', note: 'Withdrawn' },
      ];
    default:
      return [];
  }
}

const STEP_CIRCLE: Record<StepState, string> = {
  done: 'bg-green-600 text-white border-green-600',
  active: 'bg-white text-green-700 border-2 border-green-600 ring-4 ring-green-500/10',
  upcoming: 'bg-white text-slate-400 border-slate-300',
  declined: 'bg-red-500 text-white border-red-500',
  withdrawn: 'bg-slate-300 text-white border-slate-300',
};

function nextStepInfo(o: Offer): { title: string; body: string } {
  switch (o.status) {
    case 'draft': return { title: 'Finish the draft', body: 'Open the 5-step wizard to complete and submit this offer for approval.' };
    case 'pending_approval': return { title: 'Waiting on approval', body: 'The offer is with the approvers. Once approved, you can send it to the candidate.' };
    case 'approved': return { title: 'Ready to send', body: 'Fully approved but not sent yet. Sending emails the candidate a secure accept/decline link.' };
    case 'sent': return { title: 'Waiting for the candidate', body: 'The candidate link stays valid — copy it again any time to nudge them.' };
    case 'accepted': return { title: 'Candidate accepted', body: 'Convert the offer into an employee record or start onboarding initiation.' };
    case 'rejected': return { title: 'Candidate declined', body: o.responseNotes ? `Candidate note: ${o.responseNotes}` : 'The candidate declined this offer. Check the history for details.' };
    case 'withdrawn': return { title: 'Offer withdrawn', body: 'This offer was withdrawn before the candidate responded. Nothing more to action.' };
    default: return { title: '—', body: '' };
  }
}

function InfoRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-slate-100 py-2.5 last:border-b-0">
      <span className="text-[9.5px] font-extrabold tracking-wider text-slate-400 pt-0.5">{label}</span>
      <span className="text-[12px] font-bold text-slate-800 text-right">{value}</span>
    </div>
  );
}

function BreakRow({ label, value, sub, strong }: { label: string; value: string; sub?: string | null; strong?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-slate-100 py-2.5 last:border-b-0">
      <div>
        <p className={`text-[9.5px] font-extrabold tracking-wider ${strong ? 'text-slate-700' : 'text-slate-400'}`}>{label}</p>
        {sub && <p className="text-[9.5px] text-slate-400 font-semibold mt-0.5">{sub}</p>}
      </div>
      <p className={`text-right font-extrabold ${strong ? 'text-[13px] text-slate-900' : 'text-[12px] text-slate-800'}`}>{value}</p>
    </div>
  );
}

export default function OfferDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const id = params?.id;
  const [offer, setOffer] = useState<Offer | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const fetchOffer = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/offers/${id}`, { headers: getAuthHeaders() });
      if (!res.ok) throw new Error(res.status === 404 ? 'Offer not found' : 'Failed to load the offer');
      const data = await res.json();
      setOffer((data.offer ?? data) as Offer);
      setLoadErr(null);
    } catch (e) {
      setLoadErr(e instanceof Error ? e.message : 'Failed to load the offer');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { queueMicrotask(() => fetchOffer()); }, [fetchOffer]);

  /* ── Approval chain: levels + who can sign what ── */
  const [approvals, setApprovals] = useState<ApprovalRow[]>([]);
  const [apprBusy, setApprBusy] = useState<string | null>(null);
  const [apprComments, setApprComments] = useState<Record<string, string>>({});
  const me = myJwtClaims();

  const fetchApprovals = useCallback(async () => {
    if (!id) return;
    try {
      const res = await fetch(`/api/offers/approvals?offerId=${encodeURIComponent(id)}&status=all`, { headers: getAuthHeaders() });
      if (!res.ok) return;
      const data = await res.json();
      const rows: ApprovalRow[] = Array.isArray(data) ? data : (data.approvals || data.rows || []);
      setApprovals(rows.filter((r) => r && r.offerId === id).sort((a, b) => (a.level || 0) - (b.level || 0)));
    } catch { /* chain panel is best-effort */ }
  }, [id]);

  useEffect(() => { queueMicrotask(() => fetchApprovals()); }, [fetchApprovals]);

  const signApproval = async (row: ApprovalRow, action: 'approve' | 'reject' | 'send_back') => {
    const comments = (apprComments[row.id] || '').trim();
    if (action !== 'approve' && !comments) {
      toast.error(action === 'reject' ? 'Add a reason before rejecting' : 'Add a note before sending back');
      return;
    }
    if (action === 'approve' && !confirm(`Approve at level ${row.level} (${roleLabel(row.approverRole)})?`)) return;
    if (action === 'reject' && !confirm('Reject this offer? It cannot proceed to the candidate.')) return;
    setApprBusy(row.id);
    try {
      const res = await fetch('/api/offers/approvals', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ approvalId: row.id, action, comments }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Action failed (HTTP ${res.status})`);
      toast.success(
        action === 'approve'
          ? `Level ${row.level} approved${data.offerStatus === 'approved' ? ' — offer is fully approved!' : ''}`
          : action === 'reject' ? 'Offer rejected' : 'Sent back to HR for changes'
      );
      fetchOffer();
      fetchApprovals();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Action failed');
    } finally {
      setApprBusy(null);
    }
  };


  const patch = async (body: Record<string, unknown>, okMsg: string) => {
    if (!id) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/offers/${id}`, { method: 'PATCH', headers: getAuthHeaders(), body: JSON.stringify(body) });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || `Action failed (HTTP ${res.status})`);
      }
      toast.success(okMsg);
      fetchOffer();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Action failed');
    } finally {
      setBusy(false);
    }
  };

  const sendOffer = async () => {
    if (!id) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/offers/${id}/send`, { method: 'POST', headers: getAuthHeaders() });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Send failed');
      }
      toast.success('Offer letter sent to the candidate');
      fetchOffer();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Send failed');
    } finally {
      setBusy(false);
    }
  };

  const copyLink = () => {
    if (!offer?.accessToken) return;
    navigator.clipboard
      .writeText(`${window.location.origin}/offer/${offer.accessToken}`)
      .then(() => toast.success('Candidate link copied'))
      .catch(() => toast.error('Copy failed'));
  };

  const viewLetter = () => {
    if (!offer) return;
    if (offer.offerLetterUrl) { window.open(offer.offerLetterUrl, '_blank'); return; }
    router.push(`/offers/${offer.id}/preview`);
  };

  const openPdfDataUrl = (dataUrl: string) => {
    // Browsers block top-level navigation to data: URLs, so convert to a
    // blob URL first (mime from the data URL prefix — the letter may be a
    // real application/pdf from the branded builder or HTML from legacy flows).
    try {
      const base64 = dataUrl.split(',')[1] || '';
      const mime = dataUrl.match(/^data:([^;]+);/)?.[1] || 'application/pdf';
      const byteString = atob(base64);
      const ab = new ArrayBuffer(byteString.length);
      const ia = new Uint8Array(ab);
      for (let i = 0; i < byteString.length; i++) ia[i] = byteString.charCodeAt(i);
      const blob = new Blob([ab], { type: mime });
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch {
      window.open(dataUrl, '_blank');
    }
  };

  const generatePdf = async () => {
    if (!id) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/offers/${id}/generate-branded-pdf`, { method: 'POST', headers: getAuthHeaders() });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Generation failed (HTTP ${res.status})`);
      if (data.pdfUrl) openPdfDataUrl(data.pdfUrl);
      toast.success(`Branded PDF generated${data.pageCount ? ` — ${data.pageCount} page${data.pageCount > 1 ? 's' : ''}` : ''}`);
      fetchOffer();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Generation failed');
    } finally {
      setBusy(false);
    }
  };

  const downloadPdf = () => {
    if (!offer) return;
    // Uploaded letter (HR softcopy) — open it directly
    if (offer.offerLetterUrl) { window.open(offer.offerLetterUrl, '_blank'); return; }
    // Previously-generated branded PDF — open it (data URL → blob)
    if (offer.generatedPdfUrl && offer.generatedPdfUrl.startsWith('data:')) { openPdfDataUrl(offer.generatedPdfUrl); return; }
    // Nothing generated yet — generate now (was broken before: it did a GET
    // against a POST-only route, producing a 405 and never creating a PDF)
    generatePdf();
  };

  if (loading) {
    return (
      <div className="flex flex-col gap-3 min-h-0">
        <div className="shrink-0"><BackButton fallbackHref="/offers" /></div>
        <div className="animate-pulse space-y-3">
          <div className="h-10 w-72 rounded-lg bg-slate-200" />
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            <div className="h-96 rounded-xl bg-slate-200 lg:col-span-2" />
            <div className="h-96 rounded-xl bg-slate-200" />
          </div>
        </div>
      </div>
    );
  }

  if (loadErr || !offer) {
    return (
      <div className="flex flex-col gap-3 min-h-0">
        <div className="shrink-0"><BackButton fallbackHref="/offers" /></div>
        <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col items-start gap-3">
          <p className="text-sm font-extrabold text-slate-900">{loadErr || 'Offer not found'}</p>
          <Link href="/offers" className="h-8 px-3 rounded-lg bg-green-600 text-white text-xs font-bold hover:bg-green-700 inline-flex items-center">Back to All Offers</Link>
        </div>
      </div>
    );
  }

  const pill = STATUS_PILL[offer.status] ?? STATUS_PILL.draft;
  const hasLetter = Boolean(offer.generatedPdfUrl || offer.offerLetterUrl);
  const steps = buildSteps(offer);
  const next = nextStepInfo(offer);
  const ctcTotal = (offer.offeredCTC && offer.offeredCTC > 0) ? offer.offeredCTC : offer.offeredSalary;
  let breakdown: { fixedPay?: number; variablePay?: number; joiningBonus?: number } = {};
  try { breakdown = offer.salaryBreakdown ? JSON.parse(offer.salaryBreakdown) : {}; } catch { /* free-text — ignore */ }
  const fixed = breakdown.fixedPay || 0;
  const variable = breakdown.variablePay || 0;
  const bonus = breakdown.joiningBonus || 0;
  const hasBreakdown = fixed > 0 || variable > 0 || bonus > 0;

  return (
    <div className="flex flex-col gap-3 min-h-0">
      <div className="shrink-0"><BackButton fallbackHref="/offers" /></div>

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-extrabold text-slate-900 tracking-tight truncate">Offer — {offer.candidateName}</h1>
          <p className="text-xs text-slate-500 mt-1 truncate">{offer.position}{offer.department ? ` · ${offer.department}` : ''} · Offer #{offer.id}</p>
        </div>
        <div className="flex items-center gap-2">
          <span className={`inline-flex items-center gap-1.5 h-[24px] px-2.5 rounded-full text-[10.5px] font-bold whitespace-nowrap ${pill.cls}`}>
            <span aria-hidden>{pill.icon}</span>{pill.label}
          </span>
          <button onClick={viewLetter} className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5">
            <FiFileText className="w-3.5 h-3.5" /> Letter preview
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        {/* Left column — summary + salary */}
        <div className="flex flex-col gap-3 lg:col-span-2 min-w-0">
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <h2 className="text-[15px] font-extrabold text-slate-900">Offer summary</h2>
            </div>
            <div className="flex items-center gap-3 bg-slate-50 rounded-lg px-3 py-3 mt-3">
              <div className="w-[38px] h-[38px] rounded-full bg-green-50 text-green-700 grid place-items-center text-[12px] font-extrabold flex-shrink-0">{initials(offer.candidateName)}</div>
              <div className="min-w-0">
                <p className="text-[13.5px] font-extrabold text-slate-900 truncate">{offer.candidateName}</p>
                <p className="text-[11px] text-slate-500 truncate">{offer.candidateEmail || '—'}</p>
              </div>
            </div>
            <div className="mt-2">
              <InfoRow label="POSITION" value={offer.position} />
              <InfoRow label="DEPARTMENT" value={offer.department || '—'} />
              <InfoRow label="JOINING DATE" value={fmtDate(offer.joiningDate)} />
              <InfoRow label="PROBATION" value={`${offer.probationPeriod ?? 90} days`} />
              <InfoRow label="REPORTING TO" value={offer.reportingTo || '—'} />
              <InfoRow label="CREATED" value={fmtDate(offer.createdAt)} />
            </div>
          </div>

          {approvals.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-3">
                <h2 className="text-[15px] font-extrabold text-slate-900">Approval chain</h2>
                <span className="text-[10.5px] font-bold text-slate-500">
                  {approvals.filter(a => a.status === 'approved').length} of {approvals.length} levels signed
                </span>
              </div>
              <div className="mt-2 divide-y divide-slate-100">
                {approvals.map((a) => {
                  const signable = canSignRow(a);
                  const done = a.status === 'approved';
                  return (
                    <div key={a.id} className="py-3">
                      <div className="flex items-start gap-3">
                        <span className={`w-7 h-7 rounded-full grid place-items-center text-[11px] font-extrabold flex-shrink-0 ${
                          a.status === 'approved' ? 'bg-green-600 text-white'
                          : a.status === 'rejected' ? 'bg-red-500 text-white'
                          : a.status === 'sent_back' ? 'bg-green-600 text-white'
                          : 'bg-amber-50 text-amber-700 border border-amber-300'
                        }`}>{a.level}</span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-[12.5px] font-extrabold text-slate-900">Level {a.level} · {roleLabel(a.approverRole)}</p>
                            <span className={`inline-flex h-[20px] items-center rounded-full px-2 text-[10px] font-bold capitalize ${approvalPillCls(a.status)}`}>{a.status.replace('_', ' ')}</span>
                            {signable && <span className="inline-flex h-[20px] items-center rounded-full bg-green-50 border border-green-200 px-2 text-[10px] font-bold text-green-700">You can sign this</span>}
                          </div>
                          <p className="text-[10.5px] text-slate-400 mt-0.5">
                            {done ? `Signed${a.signedAt ? ` on ${fmtDate(a.signedAt)}` : ''}` : a.status === 'pending' ? 'Waiting for signature' : a.status.replace('_', ' ')}
                          </p>
                          {a.comments && <p className="text-[11px] text-slate-600 mt-1 italic">“{a.comments}”</p>}
                        </div>
                      </div>
                      {signable && offer.status === 'pending_approval' && (
                        <div className="mt-2.5 ml-10 rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                          <input
                            value={apprComments[a.id] || ''}
                            onChange={(e) => setApprComments({ ...apprComments, [a.id]: e.target.value })}
                            placeholder="Comments (required to reject / send back)"
                            className="w-full h-8 px-2.5 rounded-md border border-slate-200 bg-white text-[11.5px] font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-green-500/15 mb-2"
                          />
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button onClick={() => signApproval(a, 'approve')} disabled={apprBusy === a.id} className="h-8 px-3 rounded-lg bg-green-600 text-white text-[11.5px] font-bold hover:bg-green-700 disabled:opacity-50 inline-flex items-center gap-1.5">
                              <FiCheck className="w-3.5 h-3.5" /> Approve
                            </button>
                            <button onClick={() => signApproval(a, 'send_back')} disabled={apprBusy === a.id} className="h-8 px-3 rounded-lg border border-amber-300 bg-white text-amber-700 text-[11.5px] font-bold hover:bg-amber-50 disabled:opacity-50 inline-flex items-center gap-1.5">
                              <FiClock className="w-3.5 h-3.5" /> Send back
                            </button>
                            <button onClick={() => signApproval(a, 'reject')} disabled={apprBusy === a.id} className="h-8 px-3 rounded-lg border border-red-200 bg-white text-red-600 text-[11.5px] font-bold hover:bg-red-50 disabled:opacity-50 inline-flex items-center gap-1.5">
                              <FiXCircle className="w-3.5 h-3.5" /> Reject
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              <p className="text-[10px] text-slate-400 mt-2 leading-relaxed">
                Tenant Admin, Admin &amp; HR can sign any level. Finance Admin signs Finance levels; a level assigned to your account shows “You can sign this”.
              </p>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <h2 className="text-[15px] font-extrabold text-slate-900 pb-3 border-b border-slate-100">Salary breakdown</h2>
            {hasBreakdown ? (
              <div className="mt-1">
                <BreakRow label="FIXED PAY" value={money(offer, fixed)} sub={monthly(offer, fixed)} />
                {variable > 0 && <BreakRow label="VARIABLE PAY" value={money(offer, variable)} sub={monthly(offer, variable)} />}
                {bonus > 0 && <BreakRow label="JOINING BONUS" value={money(offer, bonus)} />}
                <BreakRow label="TOTAL CTC" value={money(offer, ctcTotal)} sub={monthly(offer, ctcTotal)} strong />
              </div>
            ) : (
              <div className="mt-1">
                <BreakRow label="TOTAL CTC" value={money(offer, ctcTotal)} sub={monthly(offer, ctcTotal)} strong />
                <p className="text-[10.5px] text-slate-400 mt-2">No component breakdown captured for this offer.</p>
              </div>
            )}
          </div>
        </div>

        {/* Right column — progress + next step + history */}
        <div className="flex flex-col gap-3 min-w-0">
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <h2 className="text-[15px] font-extrabold text-slate-900 pb-3 border-b border-slate-100">Progress</h2>
            <div className="mt-4 flex items-start">
              {steps.map((s, i) => (
                <div key={s.key} className="flex flex-1 items-start last:flex-none">
                  <div className="flex flex-col items-center gap-1.5 min-w-[52px]">
                    <span className={`w-7 h-7 rounded-full border grid place-items-center text-[11px] font-extrabold ${STEP_CIRCLE[s.state]}`}>
                      {s.state === 'declined' ? '✕' : s.state === 'withdrawn' ? '↩' : s.state === 'done' ? '✓' : i + 1}
                    </span>
                    <span className={`text-[10px] font-bold text-center leading-tight ${s.state === 'upcoming' ? 'text-slate-400' : 'text-slate-700'}`}>{s.label}</span>
                    {s.note && <span className="text-[8.5px] text-slate-400 text-center leading-tight max-w-[72px]">{s.note}</span>}
                  </div>
                  {i < steps.length - 1 && <div className={`flex-1 h-[2px] rounded mt-[14px] min-w-[16px] ${s.state === 'done' ? 'bg-green-600' : 'bg-slate-200'}`} />}
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <h2 className="text-[15px] font-extrabold text-slate-900 pb-3 border-b border-slate-100">Next step</h2>
            <p className="text-[12.5px] font-bold text-slate-800 mt-3">{next.title}</p>
            <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">{next.body}</p>
            <div className="mt-3 flex flex-col gap-2">
              {/* draft */}
              {offer.status === 'draft' && (
                <>
                  <Link href={`/offers/create?edit=${offer.id}`} className="h-9 px-3 rounded-lg bg-green-600 text-white text-xs font-bold hover:bg-green-700 inline-flex items-center justify-center gap-1.5"><FiEdit2 className="w-3.5 h-3.5" /> Continue in wizard</Link>
                  <button onClick={viewLetter} className="h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 inline-flex items-center justify-center gap-1.5"><FiFileText className="w-3.5 h-3.5" /> Preview letter</button>
                </>
              )}
              {/* pending_approval */}
              {offer.status === 'pending_approval' && (
                <>
                  <div className="flex items-start gap-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2.5">
                    <FiInfo className="w-3.5 h-3.5 text-amber-600 mt-0.5 flex-shrink-0" />
                    <p className="text-[11px] font-semibold text-amber-800">Routed to the approvers configured in Offer Rules — use the Approval chain card above to Approve / Reject / Send back. Tenant Admin, Admin &amp; HR can sign any level.</p>
                  </div>
                  <button onClick={() => patch({ status: 'withdrawn' }, 'Offer withdrawn')} disabled={busy} className="h-9 px-3 rounded-lg border border-red-200 bg-white text-xs font-bold text-red-600 hover:bg-red-50 disabled:opacity-50 inline-flex items-center justify-center gap-1.5"><FiXCircle className="w-3.5 h-3.5" /> Withdraw offer</button>
                </>
              )}
              {/* approved */}
              {offer.status === 'approved' && (
                <>
                  {!hasLetter && (
                    <div className="flex items-start gap-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2.5">
                      <FiInfo className="w-3.5 h-3.5 text-amber-600 mt-0.5 flex-shrink-0" />
                      <p className="text-[11px] font-semibold text-amber-800">The branded offer letter hasn&apos;t been generated yet. Generate it below — sending will also do this automatically.</p>
                    </div>
                  )}
                  {!hasLetter && (
                    <button onClick={generatePdf} disabled={busy} className="h-9 px-3 rounded-lg bg-green-600 text-white text-xs font-bold hover:bg-green-700 disabled:opacity-50 inline-flex items-center justify-center gap-1.5"><FiDownload className="w-3.5 h-3.5" /> Generate branded PDF</button>
                  )}
                  <button onClick={sendOffer} disabled={busy} className="h-9 px-3 rounded-lg bg-green-600 text-white text-xs font-bold hover:bg-green-700 disabled:opacity-50 inline-flex items-center justify-center gap-1.5"><FiSend className="w-3.5 h-3.5" /> Send offer to candidate</button>
                  <button onClick={downloadPdf} disabled={busy} className="h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 inline-flex items-center justify-center gap-1.5"><FiDownload className="w-3.5 h-3.5" /> {hasLetter ? 'Download PDF' : 'Preview letter PDF'}</button>
                </>
              )}
              {/* sent */}
              {offer.status === 'sent' && (
                <>
                  {offer.accessToken && (
                    <button onClick={copyLink} className="h-9 px-3 rounded-lg bg-green-600 text-white text-xs font-bold hover:bg-green-700 inline-flex items-center justify-center gap-1.5"><FiLink className="w-3.5 h-3.5" /> Copy candidate link</button>
                  )}
                  <button onClick={viewLetter} className="h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 inline-flex items-center justify-center gap-1.5"><FiFileText className="w-3.5 h-3.5" /> View letter</button>
                  <button onClick={() => patch({ status: 'withdrawn' }, 'Offer withdrawn')} disabled={busy} className="h-9 px-3 rounded-lg border border-red-200 bg-white text-xs font-bold text-red-600 hover:bg-red-50 disabled:opacity-50 inline-flex items-center justify-center gap-1.5"><FiXCircle className="w-3.5 h-3.5" /> Withdraw offer</button>
                </>
              )}
              {/* accepted */}
              {offer.status === 'accepted' && (
                <>
                  <ConvertCandidateButton offerId={offer.id} defaultJoiningDate={offer.joiningDate} defaultProbationDays={offer.probationPeriod} className="h-9 px-3 rounded-lg bg-green-600 text-white text-xs font-bold hover:bg-green-700 inline-flex items-center justify-center gap-1.5" label="Convert to employee" />
                  <button onClick={() => { window.location.href = `/preboarding/initiation?offerId=${offer.id}`; }} className="h-9 px-3 rounded-lg border border-green-200 bg-white text-xs font-bold text-green-700 hover:bg-green-50 inline-flex items-center justify-center gap-1.5"><FiExternalLink className="w-3.5 h-3.5" /> Start onboarding initiation</button>
                </>
              )}
              {/* rejected / withdrawn */}
              {(offer.status === 'rejected' || offer.status === 'withdrawn') && (
                <button onClick={viewLetter} className="h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 inline-flex items-center justify-center gap-1.5"><FiFileText className="w-3.5 h-3.5" /> View letter</button>
              )}
            </div>
          </div>

          {offer.status !== 'draft' && (
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
                <FiClock className="w-4 h-4 text-slate-400" />
                <h2 className="text-[15px] font-extrabold text-slate-900">History</h2>
              </div>
              <div className="mt-2 max-h-[420px] overflow-y-auto">
                <OfferHistory offerId={offer.id} />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* accepted footer note */}
      {offer.status === 'accepted' && (
        <div className="flex items-center gap-2 rounded-lg bg-green-50 border border-green-200 px-3 py-2.5">
          <FiCheck className="w-3.5 h-3.5 text-green-600 flex-shrink-0" />
          <p className="text-[11px] font-semibold text-green-800">Accepted{offer.respondedAt ? ` on ${fmtDate(offer.respondedAt)}` : ''} — next stop: onboarding. Convert before the joining date to keep payroll setup on track.</p>
        </div>
      )}
    </div>
  );
}
