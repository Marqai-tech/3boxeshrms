'use client';

/**
 * PREBOARDING STEP 3 — INITIATE BGV (Tab 4).
 *
 * ALL candidates are listed with their BGV status (Not Initiated / In Process
 * / Passed / Failed) plus vendor, case number and progress. HR initiates the
 * background check for eligible candidates (all documents approved) — the
 * existing BGV vendor flow, case creation and status webhooks are reused
 * untouched.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { FiShield, FiX, FiFileText, FiClock } from 'react-icons/fi';
import {
  PbRow, UnifiedResponse, PbShell, Avatar, getAuthHeaders, fmtDate, BgvPill,
  Chip, Card, CardHead, Btn, SearchBox, PbTable, PbTh, PbTd,
} from '@/components/preboarding/pb-ui';

type Filter = 'all' | 'not_initiated' | 'in_process' | 'passed' | 'failed';

interface SharedDoc { id: string; documentLabel: string | null; documentType: string | null; status: string }

export default function InitiateBgvPage() {
  const [data, setData] = useState<UnifiedResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [active, setActive] = useState<PbRow | null>(null);
  const [vendorId, setVendorId] = useState('');
  const [checks, setChecks] = useState<Record<string, boolean>>({});
  const [sharedDocs, setSharedDocs] = useState<SharedDoc[]>([]);
  const [docSel, setDocSel] = useState<Record<string, boolean>>({});
  const [dueDate, setDueDate] = useState('');
  const [instructions, setInstructions] = useState('');
  const [initiating, setInitiating] = useState(false);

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

  const rows = useMemo(() => (data?.rows || []).filter(r => r.source === 'preboarding'), [data]);
  const filtered = useMemo(() => {
    let out = rows;
    if (filter === 'not_initiated') out = out.filter(r => !r.bgvInitiated);
    if (filter === 'in_process') out = out.filter(r => r.bgvInitiated && !r.bgvPassed && !r.bgvFailed);
    if (filter === 'passed') out = out.filter(r => r.bgvPassed);
    if (filter === 'failed') out = out.filter(r => r.bgvFailed);
    const s = search.trim().toLowerCase();
    if (s) out = out.filter(r => [r.candidateName, r.candidateEmail, r.preboardingId, r.bgvCaseNumber].some(v => String(v || '').toLowerCase().includes(s)));
    return out;
  }, [rows, filter, search]);

  const counts = {
    all: rows.length,
    not_initiated: rows.filter(r => !r.bgvInitiated).length,
    in_process: rows.filter(r => r.bgvInitiated && !r.bgvPassed && !r.bgvFailed).length,
    passed: rows.filter(r => r.bgvPassed).length,
    failed: rows.filter(r => r.bgvFailed).length,
  };

  const eligible = (r: PbRow) =>
    r.source === 'preboarding' && !r.hired && !r.cancelled && !r.didNotJoin
    && r.docsTotal > 0 && r.docsApproved === r.docsTotal
    && !r.bgvInitiated;

  const openInitiate = async (r: PbRow) => {
    setActive(r);
    setVendorId('');
    setDueDate('');
    setInstructions('');
    const sel: Record<string, boolean> = {};
    for (const c of data?.meta.standardChecks || []) sel[c.type] = ['identity', 'address', 'education', 'employment'].includes(c.type);
    setChecks(sel);
    setSharedDocs([]);
    setDocSel({});
    try {
      const res = await fetch('/api/preboarding/brd/documents?candidateId=' + r.id, { headers: getAuthHeaders() });
      const json = await res.json();
      if (res.ok) {
        const approved = (json.documents || []).filter((d: SharedDoc) => d.status === 'approved');
        setSharedDocs(approved);
        const selD: Record<string, boolean> = {};
        for (const d of approved) selD[d.id] = true;
        setDocSel(selD);
      }
    } catch { /* popup still opens — share list simply empty */ }
  };

  const initiate = async () => {
    if (!active) return;
    if (!vendorId) { toast.error('Select a verification vendor'); return; }
    const chosen = (data?.meta.standardChecks || []).filter(c => checks[c.type]);
    if (!chosen.length) { toast.error('Select at least one verification check'); return; }
    const docIds = sharedDocs.filter(d => docSel[d.id]).map(d => d.id);
    if (!docIds.length) { toast.error('Select at least one approved document to share with the vendor'); return; }
    setInitiating(true);
    try {
      const res = await fetch('/api/bgv/initiate', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          preboardingCandidateId: active.id,
          vendorCompanyId: vendorId,
          checks: chosen.map(c => ({ type: c.type, label: c.label })),
          documents: docIds,
          dueDate: dueDate || null,
          instructions: instructions || null,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Failed to initiate BGV');
      toast.success(`BGV initiated for ${active.candidateName}${json.caseNumber ? ` — case ${json.caseNumber}` : ''}`);
      setActive(null);
      await load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to initiate BGV');
    } finally {
      setInitiating(false);
    }
  };

  return (
    <div className="space-y-4">
      <PbShell
        title="Initiate BGV"
        subtitle="Step 3 — start the background verification with a vendor (all candidates shown)"
        current="bgv"
        image="/preboarding/bgv.png"
        done={['invitation', 'documents']}
        onRefresh={load}
        refreshing={loading}
      />

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <Chip active={filter === 'all'} onClick={() => setFilter('all')} count={counts.all}>All</Chip>
        <Chip active={filter === 'not_initiated'} onClick={() => setFilter('not_initiated')} count={counts.not_initiated}>Not Initiated</Chip>
        <Chip active={filter === 'in_process'} onClick={() => setFilter('in_process')} count={counts.in_process}>In Process</Chip>
        <Chip active={filter === 'passed'} onClick={() => setFilter('passed')} count={counts.passed}>Passed</Chip>
        <Chip active={filter === 'failed'} onClick={() => setFilter('failed')} count={counts.failed}>Failed</Chip>
        <SearchBox className="ml-auto w-56" value={search} onChange={setSearch} placeholder="Search name, case no…" />
      </div>

      {/* Table */}
      <Card className="overflow-hidden">
        <CardHead title="Candidates" sub={`${filtered.length} shown · vendor updates arrive automatically via webhook`} />
        <PbTable minWidth={920}>
          <thead>
            <tr>
              <PbTh>Candidate</PbTh>
              <PbTh>Documents</PbTh>
              <PbTh>BGV Status</PbTh>
              <PbTh>Vendor / Case</PbTh>
              <PbTh>Progress</PbTh>
              <PbTh right>Action</PbTh>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={6} className="px-4 py-10 text-center text-sm text-slate-400">Loading…</td></tr>
            ) : !filtered.length ? (
              <tr><td colSpan={6} className="px-4 py-10 text-center text-sm text-slate-400">No candidates{filter !== 'all' ? ' in this filter' : ''}.</td></tr>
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
                      <div className="truncate text-xs text-slate-400">{r.jobTitle || r.candidateEmail}</div>
                    </div>
                  </div>
                </PbTd>
                <PbTd>
                  <span className={`text-xs font-semibold ${r.docsTotal > 0 && r.docsApproved === r.docsTotal ? 'text-emerald-600' : 'text-slate-500'}`}>
                    {r.docsApproved}/{r.docsTotal} approved
                  </span>
                </PbTd>
                <PbTd><BgvPill r={r} /></PbTd>
                <PbTd>
                  {r.bgvVendorName
                    ? <div><div className="text-xs font-medium text-slate-600">{r.bgvVendorName}</div><div className="text-[11px] text-slate-400">{r.bgvCaseNumber}</div></div>
                    : <span className="text-xs text-slate-300">—</span>}
                </PbTd>
                <PbTd>
                  {r.bgvChecksTotal
                    ? <span className="text-xs text-slate-500">{r.bgvChecksDone}/{r.bgvChecksTotal} checks done</span>
                    : r.bgvInitiated ? <span className="text-xs text-slate-400">Awaiting vendor</span> : <span className="text-xs text-slate-300">—</span>}
                </PbTd>
                <PbTd right>
                  {r.bgvPassed ? <span className="text-xs font-medium text-emerald-600">Passed</span>
                    : r.bgvFailed ? <span className="text-xs font-medium text-rose-600">Failed — see BGV dashboard</span>
                      : r.bgvInitiated ? <span className="text-xs font-medium text-sky-600">In process</span>
                        : eligible(r) ? (
                          <Btn size="sm" onClick={() => openInitiate(r)}><FiShield className="h-3 w-3" /> Initiate BGV</Btn>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-xs text-slate-400"><FiClock className="h-3 w-3" /> {r.docsTotal === 0 ? 'Awaiting documents' : 'Documents pending'}</span>
                        )}
                </PbTd>
              </tr>
            ))}
          </tbody>
        </PbTable>
      </Card>

      {/* Initiate popup */}
      {active && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onClick={() => !initiating && setActive(null)}>
          <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white shadow-xl" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between border-b border-slate-100 px-5 py-4">
              <div>
                <h3 className="text-[17px] font-semibold tracking-tight text-slate-900">Initiate BGV</h3>
                <p className="mt-0.5 text-xs text-slate-500">{active.candidateName} · {active.preboardingId}</p>
              </div>
              <button onClick={() => setActive(null)} className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"><FiX className="h-4 w-4" /></button>
            </div>

            <div className="space-y-4 p-5">
              <label className="block text-xs font-semibold text-slate-600">
                Verification vendor <span className="text-rose-500">*</span>
                <select value={vendorId} onChange={e => setVendorId(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-sm text-slate-700 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/15">
                  <option value="">Select vendor…</option>
                  {(data?.meta.vendors || []).map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
                </select>
              </label>
              {!(data?.meta.vendors || []).length && (
                <p className="text-[11px] font-medium text-amber-600">No active vendors — add one under Vendor Management first.</p>
              )}

              <div>
                <div className="mb-1.5 text-xs font-semibold text-slate-600">Verification checks</div>
                <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 p-3">
                  {(data?.meta.standardChecks || []).map(c => (
                    <label key={c.type} className="flex items-center gap-2 text-xs text-slate-600">
                      <input type="checkbox" checked={!!checks[c.type]} onChange={e => setChecks(s => ({ ...s, [c.type]: e.target.checked }))}
                        className="h-3.5 w-3.5 rounded border-slate-300 accent-indigo-600" />
                      <span className="truncate">{c.label}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                  <FiFileText className="h-3.5 w-3.5 text-indigo-500" /> Approved documents to share ({sharedDocs.length})
                </div>
                {sharedDocs.length ? (
                  <div className="grid max-h-32 grid-cols-2 gap-2 overflow-y-auto rounded-lg border border-slate-200 p-3">
                    {sharedDocs.map(d => (
                      <label key={d.id} className="flex items-center gap-2 text-xs text-slate-600">
                        <input type="checkbox" checked={!!docSel[d.id]} onChange={e => setDocSel(s => ({ ...s, [d.id]: e.target.checked }))}
                          className="h-3.5 w-3.5 rounded border-slate-300 accent-indigo-600" />
                        <span className="truncate">{d.documentLabel || d.documentType}</span>
                      </label>
                    ))}
                  </div>
                ) : (
                  <p className="rounded-lg border border-slate-200 p-2.5 text-xs text-slate-400">No approved documents — approve documents first.</p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="block text-xs font-semibold text-slate-600">
                  Due date (optional)
                  <input type="date" value={dueDate} onChange={e => setDueDate(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 px-2.5 py-2 text-sm text-slate-700 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/15" />
                </label>
                <label className="block text-xs font-semibold text-slate-600">
                  Instructions (optional)
                  <input value={instructions} onChange={e => setInstructions(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 px-2.5 py-2 text-sm text-slate-700 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/15" />
                </label>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 rounded-b-2xl border-t border-slate-100 bg-slate-50/60 px-5 py-3.5">
              <Btn variant="ghost" onClick={() => setActive(null)}>Cancel</Btn>
              <Btn onClick={initiate} disabled={initiating}>
                <FiShield className="h-3.5 w-3.5" /> {initiating ? 'Initiating…' : 'Initiate BGV'}
              </Btn>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
