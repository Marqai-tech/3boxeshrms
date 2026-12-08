'use client';

/**
 * PREBOARDING STEP 2 — REVIEW DOCUMENTS (Tab 3).
 *
 * ALL candidates are listed (like the interview-management list) with their
 * document progress. HR opens a candidate's workspace to review every
 * document (view file → Approve / Reject with mandatory remarks) and to see
 * the My Profile data the candidate submitted. Rejecting notifies the
 * candidate to re-upload (existing behaviour preserved). When every document
 * is approved the candidate automatically moves to Initiate BGV.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { FiX, FiEye, FiCheck, FiThumbsDown, FiFileText, FiUser, FiRefreshCw, FiDownload } from 'react-icons/fi';
import {
  PbRow, UnifiedResponse, PbShell, Avatar, getAuthHeaders, fmtDate, DocOverallPill,
  Chip, Card, CardHead, Btn, SearchBox, PbTable, PbTh, PbTd, Pill,
} from '@/components/preboarding/pb-ui';

type Filter = 'all' | 'awaiting_upload' | 'in_review' | 'rejected' | 'approved';

interface DocRow {
  id: string;
  documentType: string | null;
  documentLabel: string | null;
  status: string;
  required: boolean | null;
  reviewNotes: string | null;
  uploadedAt: string | null;
  fileName: string | null;
  hasFile: boolean;
  viewUrl: string | null;
  downloadUrl: string | null;
  versions?: Array<{ id: string; version: number; fileName?: string | null; status?: string; uploadedAt?: string | null; viewUrl: string }>;
}

type PortalDetails = Record<string, Record<string, unknown> | unknown[] | undefined>;

export default function ReviewDocumentsPage() {
  const [data, setData] = useState<UnifiedResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [active, setActive] = useState<PbRow | null>(null);
  const [docs, setDocs] = useState<DocRow[]>([]);
  const [docsLoading, setDocsLoading] = useState(false);
  const [docsError, setDocsError] = useState<string | null>(null);
  const [profile, setProfile] = useState<PortalDetails | null>(null);
  const [rejectFor, setRejectFor] = useState<DocRow | null>(null);
  const [remarks, setRemarks] = useState('');
  const [acting, setActing] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/preboarding/brd/unified', { headers: getAuthHeaders() });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load');
      setData(json);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to load');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // Only candidates with a preboarding record have documents to review —
  // everyone of them is shown (all statuses).
  const rows = useMemo(() => (data?.rows || []).filter(r => r.source === 'preboarding'), [data]);
  const filtered = useMemo(() => {
    let out = rows;
    if (filter === 'awaiting_upload') out = out.filter(r => r.docOverall === 'awaiting_upload' || r.docOverall === 'none');
    if (filter === 'in_review') out = out.filter(r => r.docOverall === 'in_review');
    if (filter === 'rejected') out = out.filter(r => r.docOverall === 'rejected' || r.docOverall === 'resubmission');
    if (filter === 'approved') out = out.filter(r => r.docOverall === 'approved');
    const s = search.trim().toLowerCase();
    if (s) out = out.filter(r => [r.candidateName, r.candidateEmail, r.preboardingId, r.jobTitle].some(v => String(v || '').toLowerCase().includes(s)));
    return out;
  }, [rows, filter, search]);

  const openWorkspace = async (r: PbRow) => {
    setActive(r);
    setDocs([]);
    setProfile(null);
    setDocsError(null);
    setDocsLoading(true);
    try {
      const [dRes, pRes] = await Promise.all([
        fetch(`/api/preboarding/brd/documents?candidateId=${r.id}`, { headers: getAuthHeaders() }),
        fetch(`/api/preboarding/brd/candidate/${r.id}`, { headers: getAuthHeaders() }).catch(() => null),
      ]);
      const dJson = await dRes.json();
      if (!dRes.ok) throw new Error(dJson.error || 'Failed to load documents');
      setDocs(dJson.documents || []);
      if (pRes && pRes.ok) {
        const pJson = await pRes.json().catch(() => null);
        setProfile(pJson?.candidate?.portalDetails || null);
      }
    } catch (e: unknown) {
      // PB-FIX: remember the failure so the panel shows a retry state instead
      // of the misleading "candidate has not uploaded anything" empty state.
      setDocsError(e instanceof Error ? e.message : 'Failed to load workspace');
      toast.error(e instanceof Error ? e.message : 'Failed to load workspace');
    } finally {
      setDocsLoading(false);
    }
  };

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
      if (active) await openWorkspace(active);
      await load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Action failed');
    } finally {
      setActing(false);
    }
  };

  const counts = {
    all: rows.length,
    awaiting: rows.filter(r => r.docOverall === 'awaiting_upload' || r.docOverall === 'none').length,
    in_review: rows.filter(r => r.docOverall === 'in_review').length,
    rejected: rows.filter(r => r.docOverall === 'rejected' || r.docOverall === 'resubmission').length,
    approved: rows.filter(r => r.docOverall === 'approved').length,
  };

  const renderProfileSection = (title: string, obj: Record<string, unknown>) => {
    const entries = Object.entries(obj || {}).filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '');
    if (!entries.length) return null;
    return (
      <div key={title} className="rounded-lg border border-slate-200 p-3.5">
        <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-indigo-600">{title}</div>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-2">
          {entries.map(([k, v]) => (
            <div key={k} className="min-w-0">
              <dt className="truncate text-[10px] uppercase tracking-wide text-slate-400">{k.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase())}</dt>
              <dd className="truncate text-xs font-medium text-slate-700" title={String(v)}>{String(v)}</dd>
            </div>
          ))}
        </dl>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <PbShell
        title="Review Documents"
        subtitle="Step 2 — verify documents & My Profile; rejecting asks the candidate to re-upload (all candidates shown)"
        current="documents"
        done={['invitation']}
        onRefresh={load}
        refreshing={loading}
      />

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <Chip active={filter === 'all'} onClick={() => setFilter('all')} count={counts.all}>All</Chip>
        <Chip active={filter === 'awaiting_upload'} onClick={() => setFilter('awaiting_upload')} count={counts.awaiting}>Awaiting Upload</Chip>
        <Chip active={filter === 'in_review'} onClick={() => setFilter('in_review')} count={counts.in_review}>In Review</Chip>
        <Chip active={filter === 'rejected'} onClick={() => setFilter('rejected')} count={counts.rejected}>Re-upload / Rejected</Chip>
        <Chip active={filter === 'approved'} onClick={() => setFilter('approved')} count={counts.approved}>All Approved</Chip>
        <SearchBox className="ml-auto w-56" value={search} onChange={setSearch} placeholder="Search name, email, PRE-ID…" />
      </div>

      {/* Table */}
      <Card className="overflow-hidden">
        <CardHead title="Candidates" sub={`${filtered.length} shown · every preboarding candidate`} />
        <PbTable minWidth={900}>
          <thead>
            <tr>
              <PbTh>Candidate</PbTh>
              <PbTh>Job Title</PbTh>
              <PbTh>Documents</PbTh>
              <PbTh>My Profile</PbTh>
              <PbTh>Status</PbTh>
              <PbTh right>Action</PbTh>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={6} className="px-4 py-10 text-center text-sm text-slate-400">Loading…</td></tr>
            ) : !filtered.length ? (
              <tr><td colSpan={6} className="px-4 py-10 text-center text-sm text-slate-400">No candidates here{filter !== 'all' ? ' for this filter' : ''}.</td></tr>
            ) : filtered.map(r => (
              <tr key={r.key} className="transition hover:bg-slate-50/70">
                <PbTd>
                  <div className="flex items-center gap-2.5">
                    <Avatar name={r.candidateName} />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-slate-800">
                        {r.candidateName}
                        {r.preboardingId && <span className="ml-1.5 text-[10px] font-normal text-slate-400">{r.preboardingId}</span>}
                      </div>
                      <div className="truncate text-xs text-slate-400">{r.candidateEmail}</div>
                    </div>
                  </div>
                </PbTd>
                <PbTd>
                  <div className="text-slate-700">{r.jobTitle || '—'}</div>
                  <div className="text-xs text-slate-400">{r.department || ''}</div>
                </PbTd>
                <PbTd>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-slate-600">{r.docsApproved}/{r.docsTotal} approved</span>
                    <DocOverallPill r={r} />
                  </div>
                  {r.docsRejected > 0 && <div className="mt-0.5 text-[11px] text-rose-500">{r.docsRejected} rejected · waiting re-upload</div>}
                </PbTd>
                <PbTd>
                  {r.profileSubmitted
                    ? <span className="text-xs font-medium text-emerald-600">Submitted {fmtDate(r.portalSubmittedAt)}</span>
                    : <span className="text-xs text-slate-400">Pending</span>}
                </PbTd>
                <PbTd><DocOverallPill r={r} /></PbTd>
                <PbTd right>
                  <Btn size="sm" onClick={() => openWorkspace(r)}><FiEye className="h-3 w-3" /> Review</Btn>
                </PbTd>
              </tr>
            ))}
          </tbody>
        </PbTable>
      </Card>

      {/* Review workspace modal */}
      {active && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onClick={() => setActive(null)}>
          <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl" onClick={e => e.stopPropagation()}>
            {/* header */}
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
              <div className="flex min-w-0 items-center gap-3">
                <Avatar name={active.candidateName} />
                <div className="min-w-0">
                  <div className="truncate text-[17px] font-semibold tracking-tight text-slate-900">
                    {active.candidateName}
                    {active.preboardingId && <span className="ml-2 text-xs font-normal text-slate-400">{active.preboardingId}</span>}
                  </div>
                  <div className="truncate text-xs text-slate-500">{active.jobTitle || '—'} · {active.candidateEmail}</div>
                </div>
                <DocOverallPill r={active} />
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button onClick={() => openWorkspace(active)} className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600" title="Reload"><FiRefreshCw className="h-4 w-4" /></button>
                <button onClick={() => setActive(null)} className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"><FiX className="h-4 w-4" /></button>
              </div>
            </div>

            {/* body */}
            <div className="grid flex-1 gap-5 overflow-y-auto p-5 lg:grid-cols-[3fr_2fr]">
              {/* documents */}
              <div>
                <h4 className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-slate-400">Documents</h4>
                {docsLoading ? (
                  <div className="rounded-lg border border-slate-200 px-8 py-10 text-center text-sm text-slate-400">Loading documents…</div>
                ) : docsError ? (
                  <div className="flex flex-col items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 px-8 py-10 text-center">
                    <p className="text-sm font-medium text-amber-800">Couldn&apos;t load documents</p>
                    <p className="text-xs text-amber-700">{docsError}</p>
                    {active && (
                      <button onClick={() => openWorkspace(active)} className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-700 hover:bg-amber-100">
                        Retry
                      </button>
                    )}
                  </div>
                ) : !docs.length ? (
                  <div className="flex flex-col items-center gap-3 rounded-lg border border-slate-200 px-8 py-10 text-center">
                    <p className="text-sm text-slate-500">No documents yet — candidate has not uploaded anything.</p>
                  </div>
                ) : (
                  <ul className="space-y-2.5">
                    {docs.map(d => (
                      <li key={d.id} className={`rounded-lg border p-3.5 transition ${d.status === 'approved' ? 'border-emerald-200 bg-emerald-50/50' : d.status === 'rejected' ? 'border-rose-200 bg-rose-50/50' : 'border-slate-200'}`}>
                        <div className="flex flex-wrap items-center gap-2">
                          <FiFileText className="h-4 w-4 shrink-0 text-indigo-400" />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-semibold text-slate-800">
                              {d.documentLabel || d.documentType}
                              {d.required === false && <span className="ml-1.5 text-[10px] font-normal text-slate-400">(optional)</span>}
                            </div>
                            <div className="truncate text-xs text-slate-400">
                              {d.hasFile ? (d.fileName || 'file') : 'Not uploaded'} {d.uploadedAt ? `· ${fmtDate(d.uploadedAt, true)}` : ''}
                              {d.versions && d.versions.length > 1 ? ` · v${d.versions[0].version} latest` : ''}
                            </div>
                          </div>
                          <span className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide
                            ${d.status === 'approved' ? 'bg-emerald-100 text-emerald-700'
                              : d.status === 'rejected' ? 'bg-rose-100 text-rose-700'
                                : d.status === 'submitted' ? 'bg-violet-100 text-violet-700'
                                  : d.status === 'resubmission_requested' ? 'bg-orange-100 text-orange-700'
                                    : 'bg-slate-100 text-slate-500'}`}>
                            {d.status.replace(/_/g, ' ')}
                          </span>
                        </div>

                        {d.reviewNotes && (
                          <div className="mt-2 rounded-md bg-amber-50 px-2.5 py-1.5 text-xs text-amber-700">HR remarks: {d.reviewNotes}</div>
                        )}

                        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                          {d.viewUrl && (
                            <a href={d.viewUrl} target="_blank" rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-xs font-medium text-slate-600 transition hover:bg-slate-200">
                              <FiEye className="h-3 w-3" /> View
                            </a>
                          )}
                          {d.downloadUrl && (
                            <a href={d.downloadUrl} target="_blank" rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-xs font-medium text-slate-600 transition hover:bg-slate-200">
                              <FiDownload className="h-3 w-3" /> Download
                            </a>
                          )}
                          {d.status !== 'approved' && d.hasFile && (
                            <>
                              <button onClick={() => act(d, 'approve')} disabled={acting}
                                className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60">
                                <FiCheck className="h-3 w-3" /> Approve
                              </button>
                              <button onClick={() => { setRejectFor(d); setRemarks(''); }} disabled={acting}
                                className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-white px-2.5 py-1 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 disabled:opacity-60">
                                <FiThumbsDown className="h-3 w-3" /> Reject
                              </button>
                            </>
                          )}
                          {d.status === 'approved' && <span className="text-[11px] font-medium text-emerald-600">Approved — locked</span>}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                {docs.length > 0 && docs.every(d => d.status === 'approved') && (
                  <div className="mt-3 flex items-center gap-2 rounded-lg bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-700">
                    <FiCheck className="h-3.5 w-3.5" /> All documents approved — this candidate automatically moved to Initiate BGV.
                  </div>
                )}
              </div>

              {/* profile */}
              <div>
                <h4 className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400"><FiUser className="h-3.5 w-3.5" /> My Profile (submitted by candidate)</h4>
                {!profile ? (
                  <div className="rounded-lg border border-slate-200 px-6 py-8 text-center text-xs text-slate-400">
                    {active.profileSubmitted ? 'Profile data unavailable.' : 'Candidate has not submitted My Profile yet.'}
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {['personal', 'address', 'family', 'education', 'experience', 'bank'].map(sec => {
                      const val = profile[sec];
                      if (!val || typeof val !== 'object' || Array.isArray(val)) return null;
                      if (sec === 'education') {
                        const recs = (val as { records?: unknown[] }).records || [];
                        if (!Array.isArray(recs) || !recs.length) return null;
                        return (
                          <div key={sec} className="rounded-lg border border-slate-200 p-3.5">
                            <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-indigo-600">Education</div>
                            {recs.slice(0, 6).map((rec, i) => (
                              <div key={i} className="border-b border-slate-50 py-1.5 text-xs text-slate-600 last:border-0">
                                {String((rec as Record<string, unknown>).qualification || '')} — {String((rec as Record<string, unknown>).institutionName || (rec as Record<string, unknown>).universityBoard || '')} ({String((rec as Record<string, unknown>).endYear || '')})
                              </div>
                            ))}
                          </div>
                        );
                      }
                      return renderProfileSection(sec, val as Record<string, unknown>);
                    })}
                    {!Object.keys(profile).length && (
                      <div className="rounded-lg border border-slate-200 p-4 text-center text-xs text-slate-400">No profile sections submitted.</div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Reject remarks popup */}
      {rejectFor && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 p-4" onClick={() => setRejectFor(null)}>
          <div className="w-full max-w-md rounded-2xl bg-white shadow-xl" onClick={e => e.stopPropagation()}>
            <div className="px-5 pt-5">
              <h3 className="text-[17px] font-semibold tracking-tight text-slate-900">Reject “{rejectFor.documentLabel || rejectFor.documentType}”</h3>
              <p className="mt-1 text-xs text-slate-500">Remarks are mandatory — the candidate sees them and re-uploads.</p>
              <textarea value={remarks} onChange={e => setRemarks(e.target.value)} rows={3} autoFocus
                placeholder="What is wrong with this document?"
                className="mt-3 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/15" />
            </div>
            <div className="mt-4 flex items-center justify-end gap-2 rounded-b-2xl border-t border-slate-100 bg-slate-50/60 px-5 py-3.5">
              <Btn variant="ghost" onClick={() => setRejectFor(null)}>Cancel</Btn>
              <Btn variant="danger-solid" onClick={() => act(rejectFor, 'reject', remarks.trim())} disabled={acting || !remarks.trim()}>
                {acting ? 'Saving…' : 'Reject & Notify'}
              </Btn>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
