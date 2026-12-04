'use client';

/**
 * PREBOARDING STEP 2 — REVIEW DOCUMENTS (Tab 3) — indigo theme.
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
import { FiSearch, FiX, FiEye, FiCheck, FiThumbsDown, FiFileText, FiUser, FiRefreshCw, FiDownload } from 'react-icons/fi';
import {
  PbRow, UnifiedResponse, PbShell, Avatar, getAuthHeaders, fmtDate, DocOverallPill,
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

  const chip = (key: Filter, label: string, count: number) => (
    <button key={key} onClick={() => setFilter(key)}
      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition
        ${filter === key ? 'bg-indigo-600 text-white shadow-sm' : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50'}`}>
      {label}
      <span className={`rounded-full px-1.5 py-0.5 text-[10px] ${filter === key ? 'bg-white/25' : 'bg-slate-100'}`}>{count}</span>
    </button>
  );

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
        {chip('all', 'All', counts.all)}
        {chip('awaiting_upload', 'Awaiting Upload', counts.awaiting)}
        {chip('in_review', 'In Review', counts.in_review)}
        {chip('rejected', 'Re-upload / Rejected', counts.rejected)}
        {chip('approved', 'All Approved', counts.approved)}
        <div className="relative ml-auto">
          <FiSearch className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search name, email, PRE-ID…"
            className="w-56 rounded-lg border border-slate-200 py-2 pl-9 pr-3 text-sm focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100" />
        </div>
      </div>

      {/* Table */}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="min-w-full divide-y divide-slate-100 text-sm">
          <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3">Candidate</th>
              <th className="px-4 py-3">Job Title</th>
              <th className="px-4 py-3">Documents</th>
              <th className="px-4 py-3">My Profile</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-400">Loading…</td></tr>
            ) : !filtered.length ? (
              <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-400">No candidates here{filter !== 'all' ? ' for this filter' : ''}.</td></tr>
            ) : filtered.map(r => (
              <tr key={r.key} className="hover:bg-indigo-50/40">
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2.5">
                    <Avatar name={r.candidateName} />
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-slate-800">
                        {r.candidateName}
                        {r.preboardingId && <span className="ml-1.5 text-[10px] font-normal text-slate-400">{r.preboardingId}</span>}
                      </div>
                      <div className="truncate text-xs text-slate-400">{r.candidateEmail}</div>
                    </div>
                  </div>
                </td>
                <td className="px-4 py-3">
                  <div className="text-slate-700">{r.jobTitle || '—'}</div>
                  <div className="text-xs text-slate-400">{r.department || ''}</div>
                </td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-slate-600">{r.docsApproved}/{r.docsTotal} approved</span>
                    <DocOverallPill r={r} />
                  </div>
                  {r.docsRejected > 0 && <div className="mt-0.5 text-[11px] text-rose-500">{r.docsRejected} rejected · waiting re-upload</div>}
                </td>
                <td className="px-4 py-3">
                  {r.profileSubmitted
                    ? <span className="text-xs font-medium text-emerald-600">Submitted {fmtDate(r.portalSubmittedAt)}</span>
                    : <span className="text-xs text-slate-400">Pending</span>}
                </td>
                <td className="px-4 py-3"><DocOverallPill r={r} /></td>
                <td className="px-4 py-3 text-right">
                  <button onClick={() => openWorkspace(r)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700">
                    <FiEye className="h-3 w-3" /> Review
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Review workspace modal */}
      {active && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onClick={() => setActive(null)}>
          <div className="flex max-h-[92vh] w-full max-w-5xl flex-col rounded-2xl bg-white shadow-xl" onClick={e => e.stopPropagation()}>
            {/* header */}
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
              <div className="flex items-center gap-3">
                <Avatar name={active.candidateName} />
                <div>
                  <div className="text-base font-bold text-slate-800">
                    {active.candidateName}
                    {active.preboardingId && <span className="ml-2 text-xs font-normal text-slate-400">{active.preboardingId}</span>}
                  </div>
                  <div className="text-xs text-slate-500">{active.jobTitle || '—'} · {active.candidateEmail}</div>
                </div>
                <DocOverallPill r={active} />
              </div>
              <div className="flex items-center gap-2">
                <button onClick={() => openWorkspace(active)} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100" title="Reload"><FiRefreshCw className="h-4 w-4" /></button>
                <button onClick={() => setActive(null)} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100"><FiX className="h-4 w-4" /></button>
              </div>
            </div>

            {/* body */}
            <div className="grid flex-1 gap-4 overflow-y-auto p-5 lg:grid-cols-[3fr_2fr]">
              {/* documents */}
              <div>
                <h4 className="mb-2 text-sm font-bold text-slate-700">Documents</h4>
                {docsLoading ? (
                  <div className="rounded-lg border border-slate-200 p-8 text-center text-sm text-slate-400">Loading documents…</div>
                ) : !docs.length ? (
                  <div className="rounded-lg border border-slate-200 p-8 text-center">
                    <FiFileText className="mx-auto mb-2 h-6 w-6 text-slate-300" />
                    <p className="text-sm text-slate-500">No documents yet — candidate has not uploaded anything.</p>
                  </div>
                ) : (
                  <ul className="space-y-2.5">
                    {docs.map(d => (
                      <li key={d.id} className="rounded-lg border border-slate-200 p-3">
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
                          <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase
                            ${d.status === 'approved' ? 'bg-emerald-100 text-emerald-700'
                              : d.status === 'rejected' ? 'bg-rose-100 text-rose-700'
                                : d.status === 'submitted' ? 'bg-violet-100 text-violet-700'
                                  : d.status === 'resubmission_requested' ? 'bg-orange-100 text-orange-700'
                                    : 'bg-slate-100 text-slate-500'}`}>
                            {d.status.replace(/_/g, ' ')}
                          </span>
                        </div>

                        {d.reviewNotes && (
                          <div className="mt-1.5 rounded bg-amber-50 px-2 py-1 text-xs text-amber-700">HR remarks: {d.reviewNotes}</div>
                        )}

                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          {d.viewUrl && (
                            <a href={d.viewUrl} target="_blank" rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-200">
                              <FiEye className="h-3 w-3" /> View
                            </a>
                          )}
                          {d.downloadUrl && (
                            <a href={d.downloadUrl} target="_blank" rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-200">
                              <FiDownload className="h-3 w-3" /> Download
                            </a>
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
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                {docs.length > 0 && docs.every(d => d.status === 'approved') && (
                  <div className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700">
                    All documents approved — this candidate automatically moved to Initiate BGV.
                  </div>
                )}
              </div>

              {/* profile */}
              <div>
                <h4 className="mb-2 flex items-center gap-1.5 text-sm font-bold text-slate-700"><FiUser className="h-3.5 w-3.5 text-indigo-500" /> My Profile (submitted by candidate)</h4>
                {!profile ? (
                  <div className="rounded-lg border border-slate-200 p-6 text-center text-xs text-slate-400">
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
                          <div key={sec} className="rounded-lg border border-slate-200 p-3">
                            <div className="mb-1.5 text-xs font-bold uppercase tracking-wide text-indigo-600">Education</div>
                            {recs.slice(0, 6).map((rec, i) => (
                              <div key={i} className="border-b border-slate-100 py-1 text-xs text-slate-600 last:border-0">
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
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl" onClick={e => e.stopPropagation()}>
            <h3 className="text-base font-bold text-slate-800">Reject “{rejectFor.documentLabel || rejectFor.documentType}”</h3>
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
    </div>
  );
}
