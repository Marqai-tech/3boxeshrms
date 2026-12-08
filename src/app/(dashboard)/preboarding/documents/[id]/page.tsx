'use client';

/**
 * PB-07b — FULL-PAGE DOCUMENT REVIEW for one candidate.
 *
 * Candidate identity card + the My Profile sections the candidate submitted +
 * one review card per document (preview, download, approve, reject with
 * mandatory remarks, reviewer + timestamp, version history). Candidate-level
 * actions (reminder, return for correction) are on the right rail. Every
 * decision refetches so "all required accepted" is always live.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import toast from 'react-hot-toast';
import {
  FiArrowLeft, FiRefreshCw, FiX, FiCheck, FiThumbsDown, FiEye, FiDownload,
  FiFileText, FiUser, FiSend, FiAlertTriangle, FiChevronUp,
} from 'react-icons/fi';
import { UnifiedResponse, getAuthHeaders, fmtDate, Avatar, Pill } from '@/components/preboarding/pb-ui';

interface DocRow {
  id: string;
  documentType: string | null;
  documentLabel: string | null;
  status: string;
  required: boolean | null;
  reviewNotes: string | null;
  uploadedAt: string | null;
  reviewedAt: string | null;
  reviewedById: string | null;
  fileName: string | null;
  documentNumber: string | null;
  issueDate: string | null;
  expiryDate: string | null;
  hasFile?: boolean;
  versions?: Array<{ id: string; version: number; status?: string; uploadedAt?: string | null; viewUrl?: string }>;
}

interface CandidateInfo {
  id: string;
  candidateName: string;
  candidateEmail: string;
  candidatePhone?: string | null;
  jobTitle?: string | null;
  preboardingId?: string | null;
  stageLabel?: string | null;
  portalSubmittedAt?: string | null;
  correctionNote?: string | null;
  portalDetails?: Record<string, Record<string, unknown> | unknown[] | undefined>;
}

/** File endpoints cannot receive Authorization headers (iframe / anchor) —
 *  pass the bearer token via ?token= (server accepts header OR ?token=). */
function fileUrl(docId: string, opts?: { download?: boolean; version?: number }): string {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') || '' : '';
  const q = new URLSearchParams({ token });
  if (opts?.download) q.set('download', '1');
  if (opts?.version != null) q.set('version', String(opts.version));
  return `/api/preboarding/brd/documents/${docId}/file?${q.toString()}`;
}

export default function DocumentReviewDetailPage() {
  const params = useParams<{ id: string }>();
  const candidateId = String(params?.id || '');

  const [unified, setUnified] = useState<UnifiedResponse | null>(null);
  const [docs, setDocs] = useState<DocRow[]>([]);
  const [cand, setCand] = useState<CandidateInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [docsLoading, setDocsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [rejectFor, setRejectFor] = useState<DocRow | null>(null);
  const [remarks, setRemarks] = useState('');
  const [correctionOpen, setCorrectionOpen] = useState(false);
  const [correctionNote, setCorrectionNote] = useState('');
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [acting, setActing] = useState(false);

  const loadUnified = useCallback(async () => {
    try {
      const res = await fetch('/api/preboarding/brd/unified', { headers: getAuthHeaders() });
      const json = await res.json();
      if (res.ok) setUnified(json);
    } catch { /* the page still renders from the other sources */ }
  }, []);

  const loadDocs = useCallback(async () => {
    if (!candidateId) return;
    setDocsLoading(true);
    try {
      const res = await fetch(`/api/preboarding/brd/documents?candidateId=${candidateId}`, { headers: getAuthHeaders() });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load documents');
      setDocs((json.documents || []) as DocRow[]);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to load documents';
      setError(msg);
      toast.error(msg);
    } finally {
      setDocsLoading(false);
    }
  }, [candidateId]);

  const loadCandidate = useCallback(async () => {
    if (!candidateId) return;
    try {
      const res = await fetch(`/api/preboarding/brd/candidate/${candidateId}`, { headers: getAuthHeaders() });
      const json = await res.json();
      if (res.ok && json?.candidate) {
        setCand({
          id: json.candidate.id,
          candidateName: json.candidate.candidateName,
          candidateEmail: json.candidate.candidateEmail,
          candidatePhone: json.candidate.candidatePhone || null,
          jobTitle: json.candidate.jobTitle || null,
          preboardingId: json.candidate.preboardingId || null,
          stageLabel: json.stageLabel || json.candidate.stageLabel || null,
          portalSubmittedAt: json.candidate.portalSubmittedAt || null,
          correctionNote: json.candidate.correctionNote || null,
          portalDetails: json.candidate.portalDetails || {},
        });
      }
    } catch { /* identity card stays minimal if this fails */ }
  }, [candidateId]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    await Promise.all([loadDocs(), loadCandidate(), loadUnified()]);
    setLoading(false);
  }, [loadDocs, loadCandidate, loadUnified]);

  useEffect(() => {
    const t = setTimeout(load, 0); // deferred — avoids sync setState in effect
    return () => clearTimeout(t);
  }, [load]);

  const row = useMemo(() => {
    if (!unified) return null;
    return (unified.rows || []).find(r => r.id === candidateId) || null;
  }, [unified, candidateId]);

  const requiredDocs = docs.filter(d => d.required !== false);
  const allRequiredAccepted = requiredDocs.length > 0 && requiredDocs.every(d => d.status === 'approved');
  // Server-side state for the same question (unified docOverall).
  const serverState = row?.docOverall || null;

  const act = async (d: DocRow, action: 'approve' | 'reject', withRemarks = '') => {
    setActing(true);
    try {
      const res = await fetch('/api/preboarding/brd/documents', {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ documentId: d.id, action, remarks: withRemarks }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Action failed');
      toast.success(action === 'approve'
        ? `"${d.documentLabel || d.documentType}" approved`
        : `"${d.documentLabel || d.documentType}" rejected — candidate asked to re-upload`);
      setRejectFor(null);
      setRemarks('');
      await loadDocs();
      await loadUnified();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Action failed');
    } finally {
      setActing(false);
    }
  };

  const sendReminder = async () => {
    setActing(true);
    try {
      const res = await fetch(`/api/preboarding/brd/candidate/${candidateId}`, {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ action: 'send-reminder' }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Failed to send reminder');
      toast.success(json.message || 'Reminder sent to candidate (in-app + email)');
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to send reminder');
    } finally {
      setActing(false);
    }
  };

  const returnForCorrection = async () => {
    if (!correctionNote.trim()) { toast.error('A correction note is required'); return; }
    setActing(true);
    try {
      const res = await fetch(`/api/preboarding/brd/candidate/${candidateId}`, {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ action: 'return-for-correction', note: correctionNote.trim() }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Failed to return for correction');
      toast.success('Returned for correction — candidate portal reopened');
      setCorrectionOpen(false);
      setCorrectionNote('');
      await loadCandidate();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to return for correction');
    } finally {
      setActing(false);
    }
  };

  const renderProfileSection = (title: string, obj: Record<string, unknown>) => {
    const entries = Object.entries(obj || {}).filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '');
    if (!entries.length) return null;
    return (
      <div key={title} className="rounded-lg border border-slate-200 p-3">
        <div className="mb-2 text-xs font-bold uppercase tracking-wide text-indigo-600">{title}</div>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5">
          {entries.map(([k, v]) => (
            <div key={k} className="min-w-0">
              <dt className="truncate text-[10px] uppercase text-slate-400">{k.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase())}</dt>
              <dd className="truncate text-xs font-medium text-slate-700" title={String(v)}>{String(v)}</dd>
            </div>
          ))}
        </dl>
      </div>
    );
  };

  const statusCls = (s: string) =>
    s === 'approved' ? 'bg-emerald-100 text-emerald-700'
      : s === 'rejected' ? 'bg-rose-100 text-rose-700'
        : s === 'submitted' ? 'bg-violet-100 text-violet-700'
          : s === 'resubmission_requested' ? 'bg-orange-100 text-orange-700'
            : 'bg-slate-100 text-slate-500';

  const details = (cand?.portalDetails || {}) as Record<string, Record<string, unknown> | unknown[] | undefined>;

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/preboarding/documents"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-indigo-600 hover:text-indigo-700">
          <FiArrowLeft className="h-4 w-4" /> Back to Document Review
        </Link>
        <button onClick={load}
          className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50">
          <FiRefreshCw className={`h-3.5 w-3.5 ${loading || docsLoading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {error && !docs.length ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3">
          <span className="text-sm font-medium text-rose-700">{error}</span>
          <button onClick={load} className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700">Retry</button>
        </div>
      ) : loading && !docs.length ? (
        <div className="flex min-h-[40vh] items-center justify-center gap-2 text-sm text-slate-400">
          <span className="h-5 w-5 animate-spin rounded-full border-2 border-slate-300 border-t-indigo-500" /> Loading review…
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[2fr_3fr]">
          {/* Left rail — identity + profile + candidate actions */}
          <div className="space-y-3">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-center gap-3">
                <Avatar name={cand?.candidateName || '?'} />
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold text-slate-800">
                    {cand?.candidateName || 'Candidate'}
                    {cand?.preboardingId && <span className="ml-2 text-xs font-normal text-slate-400">{cand.preboardingId}</span>}
                  </div>
                  <div className="truncate text-xs text-slate-400">{cand?.jobTitle || '—'} · {cand?.candidateEmail || ''}</div>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {allRequiredAccepted
                  ? <Pill tone="approved">All required accepted</Pill>
                  : <Pill tone="in_review">{requiredDocs.filter(d => d.status === 'approved').length}/{requiredDocs.length} required accepted</Pill>}
                {serverState && <Pill tone={serverState}>{`Server state: ${String(serverState).replace(/_/g, ' ')}`}</Pill>}
                {cand?.stageLabel && <Pill tone="none">{cand.stageLabel}</Pill>}
              </div>
              {cand?.correctionNote && (
                <div className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">
                  <FiAlertTriangle className="mr-1 inline h-3 w-3" /> Returned for correction: {cand.correctionNote}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <h3 className="mb-2 flex items-center gap-1.5 text-sm font-bold text-slate-700">
                <FiUser className="h-3.5 w-3.5 text-indigo-500" /> My Profile (submitted by candidate)
              </h3>
              {cand?.portalSubmittedAt ? (
                <p className="mb-2 text-[11px] text-emerald-600">Submitted {fmtDate(cand.portalSubmittedAt, true)}</p>
              ) : (
                <p className="mb-2 text-[11px] text-slate-400">Not submitted yet.</p>
              )}
              {(() => {
                const sections: React.ReactNode[] = [];
                for (const sec of ['personal', 'address', 'family', 'education', 'experience', 'bank']) {
                  const val = details[sec];
                  if (!val) continue;
                  if (Array.isArray(val)) {
                    if (!val.length) continue;
                    sections.push(
                      <div key={sec} className="rounded-lg border border-slate-200 p-3">
                        <div className="mb-1.5 text-xs font-bold uppercase tracking-wide text-indigo-600">{sec}</div>
                        {val.slice(0, 6).map((rec, i) => {
                          const obj = (rec && typeof rec === 'object' ? rec : {}) as Record<string, unknown>;
                          const ent = Object.entries(obj).filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '');
                          return (
                            <div key={i} className="border-b border-slate-100 py-1 text-xs text-slate-600 last:border-0">
                              {ent.map(([k, v]) => `${k}: ${String(v)}`).join(' · ') || `Record ${i + 1}`}
                            </div>
                          );
                        })}
                      </div>,
                    );
                  } else if (typeof val === 'object') {
                    const s = renderProfileSection(sec, val as Record<string, unknown>);
                    if (s) sections.push(s);
                  }
                }
                if (!sections.length) {
                  return (
                    <div className="rounded-lg border border-slate-200 p-6 text-center text-xs text-slate-400">
                      {cand?.portalSubmittedAt ? 'Profile data unavailable.' : 'Candidate has not submitted My Profile yet.'}
                    </div>
                  );
                }
                return <div className="space-y-2.5">{sections}</div>;
              })()}
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <h3 className="mb-2 text-sm font-bold text-slate-700">Candidate actions</h3>
              <div className="flex flex-wrap gap-2">
                <button onClick={sendReminder} disabled={acting}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">
                  <FiSend className="h-3 w-3" /> Send reminder
                </button>
                <button onClick={() => setCorrectionOpen(true)} disabled={acting}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-2 text-xs font-semibold text-rose-600 ring-1 ring-rose-200 hover:bg-rose-50 disabled:opacity-60">
                  <FiThumbsDown className="h-3 w-3" /> Return profile for correction
                </button>
              </div>
              <p className="mt-2 text-[11px] text-slate-400">Reminders go in-app + email; returning for correction reopens the portal wizard.</p>
            </div>
          </div>

          {/* Right — per-document review list */}
          <div className="space-y-2.5">
            {docsLoading && !docs.length ? (
              <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-400">Loading documents…</div>
            ) : !docs.length ? (
              <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
                <FiFileText className="mx-auto mb-2 h-6 w-6 text-slate-300" />
                <p className="text-sm font-medium text-slate-600">No documents yet</p>
                <p className="mt-1 text-xs text-slate-400">The candidate has not uploaded anything — send a reminder from the left rail.</p>
              </div>
            ) : (
              docs.map(d => {
                const isOpen = previewId === d.id;
                const latestVersion = d.versions && d.versions.length ? d.versions[0] : null;
                return (
                  <div key={d.id} className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <FiFileText className="h-4 w-4 shrink-0 text-indigo-400" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-semibold text-slate-800">{d.documentLabel || d.documentType}</div>
                        <div className="truncate text-xs text-slate-400">
                          {d.hasFile ? (d.fileName || 'file') : 'Not uploaded'}
                          {d.uploadedAt ? ` · uploaded ${fmtDate(d.uploadedAt, true)}` : ''}
                          {latestVersion ? ` · v${latestVersion.version} (of ${d.versions?.length || 1})` : ''}
                        </div>
                      </div>
                      <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${statusCls(d.status)}`}>
                        {String(d.status).replace(/_/g, ' ')}
                      </span>
                      {d.required === false
                        ? <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-500">Optional</span>
                        : <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-600">Required</span>}
                    </div>

                    {(d.documentNumber || d.issueDate || d.expiryDate) && (
                      <div className="mt-1.5 flex flex-wrap gap-x-4 text-[11px] text-slate-500">
                        {d.documentNumber && <span>Number: {d.documentNumber}</span>}
                        {d.issueDate && <span>Issued: {fmtDate(d.issueDate)}</span>}
                        {d.expiryDate && <span>Expiry: {fmtDate(d.expiryDate)}</span>}
                      </div>
                    )}

                    {d.reviewNotes && <div className="mt-1.5 rounded bg-amber-50 px-2 py-1 text-xs text-amber-700">HR remarks: {d.reviewNotes}</div>}
                    {d.reviewedAt && (
                      <div className="mt-1 text-[11px] text-slate-400">
                        Decision {fmtDate(d.reviewedAt, true)}{d.reviewedById ? ` · reviewer ${String(d.reviewedById).slice(0, 8)}…` : ''}
                      </div>
                    )}

                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      {d.hasFile && (
                        <>
                          <button onClick={() => setPreviewId(isOpen ? null : d.id)}
                            className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-200">
                            {isOpen ? <FiChevronUp className="h-3 w-3" /> : <FiEye className="h-3 w-3" />} {isOpen ? 'Hide preview' : 'Preview'}
                          </button>
                          <a href={fileUrl(d.id, { download: true })}
                            className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-200">
                            <FiDownload className="h-3 w-3" /> Download
                          </a>
                        </>
                      )}
                      {d.status !== 'approved' && d.hasFile && (
                        <>
                          <button onClick={() => act(d, 'approve')} disabled={acting}
                            className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60">
                            <FiCheck className="h-3 w-3" /> Approve
                          </button>
                          <button onClick={() => { setRejectFor(d); setRemarks(''); }} disabled={acting}
                            className="inline-flex items-center gap-1 rounded-md bg-white px-2.5 py-1 text-xs font-semibold text-rose-600 ring-1 ring-rose-200 hover:bg-rose-50 disabled:opacity-60">
                            <FiThumbsDown className="h-3 w-3" /> Reject
                          </button>
                        </>
                      )}
                      {d.status === 'approved' && <span className="text-[11px] font-medium text-emerald-600">Approved — locked</span>}
                      {d.status === 'resubmission_requested' && <span className="text-[11px] font-medium text-orange-600">Waiting for re-upload</span>}
                    </div>

                    {isOpen && (
                      <div className="mt-2 overflow-hidden rounded-lg border border-slate-200">
                        <iframe src={fileUrl(d.id)} title={`Preview ${d.documentLabel || d.documentType || ''}`} className="h-96 w-full bg-slate-50" />
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Reject dialog */}
      {rejectFor && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 p-4" onClick={() => setRejectFor(null)}>
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between">
              <h3 className="text-base font-bold text-slate-800">Reject “{rejectFor.documentLabel || rejectFor.documentType}”</h3>
              <button onClick={() => setRejectFor(null)} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"><FiX className="h-4 w-4" /></button>
            </div>
            <p className="mt-1 text-xs text-slate-500">Remarks are mandatory — the candidate sees them and re-uploads.</p>
            <textarea value={remarks} onChange={e => setRemarks(e.target.value)} rows={3} autoFocus
              placeholder="What is wrong with this document?"
              className="mt-3 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-indigo-400 focus:outline-none" />
            <div className="mt-3 flex justify-end gap-2">
              <button onClick={() => setRejectFor(null)} className="rounded-lg px-3 py-2 text-sm font-medium text-slate-500 hover:bg-slate-100">Cancel</button>
              <button onClick={() => act(rejectFor, 'reject', remarks.trim())} disabled={acting || !remarks.trim()}
                className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50">
                {acting ? 'Saving…' : 'Reject & Notify'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Return-for-correction dialog */}
      {correctionOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 p-4" onClick={() => !acting && setCorrectionOpen(false)}>
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl" onClick={e => e.stopPropagation()}>
            <h3 className="text-base font-bold text-slate-800">Return profile for correction</h3>
            <p className="mt-1 text-xs text-slate-500">The portal wizard reopens; the candidate fixes and resubmits.</p>
            <textarea value={correctionNote} onChange={e => setCorrectionNote(e.target.value)} rows={3} autoFocus
              placeholder="What exactly must the candidate correct?"
              className="mt-3 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-indigo-400 focus:outline-none" />
            <div className="mt-3 flex justify-end gap-2">
              <button onClick={() => setCorrectionOpen(false)} className="rounded-lg px-3 py-2 text-sm font-medium text-slate-500 hover:bg-slate-100">Cancel</button>
              <button onClick={returnForCorrection} disabled={acting || !correctionNote.trim()}
                className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50">
                {acting ? 'Saving…' : 'Return & Notify'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
