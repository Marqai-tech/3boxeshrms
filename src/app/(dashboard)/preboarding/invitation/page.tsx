'use client';

/**
 * PREBOARDING STEP 1 — SEND INVITATION (Tab 2).
 *
 * Shows ALL candidates (offer-accepted not yet invited + everyone already in
 * preboarding) with their invitation status. HR sends ONE simple mail with a
 * portal link — the candidate then uploads documents and fills My Profile.
 * The mail itself is fixed (Notification Center template) — no template
 * editing here, per HR's instruction.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { FiSend, FiX, FiMail, FiCheckCircle, FiClock } from 'react-icons/fi';
import {
  PbRow, UnifiedResponse, PbShell, Pill, Avatar, getAuthHeaders, fmtDate, DocOverallPill,
  Chip, Card, CardHead, Btn, SearchBox, PbTable, PbTh, PbTd,
} from '@/components/preboarding/pb-ui';

function slugType(label: string): string {
  return String(label || 'document').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'document';
}

type Filter = 'all' | 'not_sent' | 'sent';

export default function SendInvitationPage() {
  const [data, setData] = useState<UnifiedResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [inviteFor, setInviteFor] = useState<PbRow | null>(null);
  const [sending, setSending] = useState(false);

  // invite popup state
  const [joinDate, setJoinDate] = useState('');
  const [deptId, setDeptId] = useState('');
  const [ctc, setCtc] = useState('');
  const [note, setNote] = useState('');
  const [docSel, setDocSel] = useState<Record<string, boolean>>({});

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

  const rows = data?.rows || [];
  const filtered = useMemo(() => {
    let out = rows;
    if (filter === 'not_sent') out = out.filter(r => !r.invitationSent);
    if (filter === 'sent') out = out.filter(r => r.invitationSent);
    const s = search.trim().toLowerCase();
    if (s) out = out.filter(r => [r.candidateName, r.candidateEmail, r.preboardingId, r.jobTitle].some(v => String(v || '').toLowerCase().includes(s)));
    return out;
  }, [rows, filter, search]);

  const sentCount = rows.filter(r => r.invitationSent).length;
  const notSentCount = rows.length - sentCount;

  const openInvite = (r: PbRow) => {
    setInviteFor(r);
    setJoinDate(r.joiningDate ? new Date(r.joiningDate).toISOString().slice(0, 10) : '');
    setDeptId(r.suggestedDepartmentId || '');
    setCtc(r.ctc ? String(r.ctc) : '');
    setNote('');
    const sel: Record<string, boolean> = {};
    for (const d of data?.meta.documentChecklist || []) sel[d.label] = d.requirement === 'Required';
    setDocSel(sel);
  };

  const sendInvitation = async () => {
    if (!inviteFor?.offerId) return;
    const joinRequired = data?.meta.joiningDateRequired !== false;
    const ctcReq = data?.meta.ctcRequired !== false;
    if (joinRequired && !joinDate) { toast.error('Joining date is required'); return; }
    if (!deptId) { toast.error('Department is required'); return; }
    if (ctcReq && (!ctc || Number(ctc) <= 0)) { toast.error('CTC is required'); return; }
    const documents = (data?.meta.documentChecklist || [])
      .filter(d => docSel[d.label])
      .map(d => ({ type: slugType(d.label), label: d.label, required: d.requirement !== 'Optional' }));
    setSending(true);
    try {
      const res = await fetch('/api/preboarding/brd/initiation', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          action: 'send-invitation',
          offerId: inviteFor.offerId,
          hrDetails: { joiningDate: joinDate || null, departmentId: deptId, ctc: ctc ? Number(ctc) : null, workLocation: inviteFor.workLocation || null, employmentType: 'full-time' },
          checklist: { documents },
          communication: { sendEmail: true, sendInApp: true },
          remarks: note || null,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Failed to send invitation');
      toast.success(`Invitation sent to ${inviteFor.candidateEmail}${json.emailSent === false ? ' (email delivery pending — link available in portal)' : ''}`);
      setInviteFor(null);
      await load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to send invitation');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-4">
      <PbShell
        title="Send Invitation"
        subtitle="Step 1 — invite the candidate to upload documents & fill My Profile (all candidates shown)"
        current="invitation"
        image="/preboarding/invite.png"
        onRefresh={load}
        refreshing={loading}
      />

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <Chip active={filter === 'all'} onClick={() => setFilter('all')} count={rows.length}>All</Chip>
        <Chip active={filter === 'not_sent'} onClick={() => setFilter('not_sent')} count={notSentCount}>Not Sent</Chip>
        <Chip active={filter === 'sent'} onClick={() => setFilter('sent')} count={sentCount}>Sent</Chip>
        <SearchBox className="ml-auto w-56" value={search} onChange={setSearch} placeholder="Search name, email, job…" />
      </div>

      {/* Table */}
      <Card className="overflow-hidden">
        <CardHead title="Candidates" sub={`${filtered.length} shown · every offer-accepted and preboarding candidate`} />
        <PbTable minWidth={860}>
          <thead>
            <tr>
              <PbTh>Candidate</PbTh>
              <PbTh>Job Title</PbTh>
              <PbTh>Joining Date</PbTh>
              <PbTh>Invitation</PbTh>
              <PbTh>Documents</PbTh>
              <PbTh right>Action</PbTh>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><PbTd>…</PbTd><td colSpan={5} className="px-4 py-10 text-center text-sm text-slate-400">Loading…</td></tr>
            ) : !filtered.length ? (
              <tr><td colSpan={6} className="px-4 py-10 text-center text-sm text-slate-400">No candidates{filter !== 'all' ? ` in "${filter.replace('_', ' ')}"` : ''}.</td></tr>
            ) : filtered.map(r => (
              <tr key={r.key} className="transition hover:bg-slate-50/70">
                <PbTd>
                  <div className="flex items-center gap-2.5">
                    <Avatar name={r.candidateName} />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-slate-800">{r.candidateName}</div>
                      <div className="truncate text-xs text-slate-400">{r.candidateEmail}</div>
                    </div>
                  </div>
                </PbTd>
                <PbTd>
                  <div className="text-slate-700">{r.jobTitle || '—'}</div>
                  <div className="text-xs text-slate-400">{r.department || ''}</div>
                </PbTd>
                <PbTd>{fmtDate(r.joiningDate)}</PbTd>
                <PbTd>
                  {r.invitationSent
                    ? <Pill tone="sent"><FiCheckCircle className="h-3 w-3" /> Sent {fmtDate(r.invitedAt)}</Pill>
                    : <Pill tone="not_sent"><FiClock className="h-3 w-3" /> Not Sent</Pill>}
                </PbTd>
                <PbTd>
                  {r.source === 'preboarding'
                    ? <div className="flex items-center gap-2"><span className="text-xs text-slate-500">{r.docsApproved}/{r.docsTotal} approved</span><DocOverallPill r={r} /></div>
                    : <span className="text-xs text-slate-300">—</span>}
                </PbTd>
                <PbTd right>
                  {r.invitationSent ? (
                    <span className="text-xs font-medium text-slate-400">Waiting for candidate</span>
                  ) : (
                    <Btn size="sm" onClick={() => openInvite(r)}><FiSend className="h-3 w-3" /> Send Invitation</Btn>
                  )}
                </PbTd>
              </tr>
            ))}
          </tbody>
        </PbTable>
      </Card>

      {/* Invite popup */}
      {inviteFor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onClick={() => !sending && setInviteFor(null)}>
          <div className="w-full max-w-lg rounded-2xl bg-white shadow-xl" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between border-b border-slate-100 px-5 py-4">
              <div>
                <h3 className="text-[17px] font-semibold tracking-tight text-slate-900">Send Invitation</h3>
                <p className="mt-0.5 text-xs text-slate-500">{inviteFor.candidateName} · {inviteFor.candidateEmail}</p>
              </div>
              <button onClick={() => setInviteFor(null)} className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"><FiX className="h-4 w-4" /></button>
            </div>

            <div className="space-y-4 p-5">
              <div className="flex items-start gap-2.5 rounded-lg bg-indigo-50/70 px-3.5 py-3 text-xs leading-relaxed text-indigo-700">
                <FiMail className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                One standard mail goes to the candidate with the portal link — they upload documents and fill My Profile there.
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="block text-xs font-semibold text-slate-600">
                  Joining date {data?.meta.joiningDateRequired !== false && <span className="text-rose-500">*</span>}
                  <input type="date" value={joinDate} onChange={e => setJoinDate(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 px-2.5 py-2 text-sm text-slate-700 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/15" />
                </label>
                <label className="block text-xs font-semibold text-slate-600">
                  Department <span className="text-rose-500">*</span>
                  <select value={deptId} onChange={e => setDeptId(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-sm text-slate-700 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/15">
                    <option value="">Select…</option>
                    {(data?.meta.departments || []).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </select>
                </label>
                <label className="block text-xs font-semibold text-slate-600">
                  CTC {data?.meta.ctcRequired !== false && <span className="text-rose-500">*</span>}
                  <input type="number" min="0" value={ctc} onChange={e => setCtc(e.target.value)} placeholder="LPA"
                    className="mt-1.5 w-full rounded-lg border border-slate-200 px-2.5 py-2 text-sm text-slate-700 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/15" />
                </label>
              </div>

              <div>
                <div className="mb-1.5 text-xs font-semibold text-slate-600">Documents to request</div>
                <div className="grid max-h-36 grid-cols-2 gap-2 overflow-y-auto rounded-lg border border-slate-200 p-3">
                  {(data?.meta.documentChecklist || []).map(d => (
                    <label key={d.label} className="flex items-center gap-2 text-xs text-slate-600">
                      <input type="checkbox" checked={!!docSel[d.label]} onChange={e => setDocSel(s => ({ ...s, [d.label]: e.target.checked }))}
                        className="h-3.5 w-3.5 rounded border-slate-300 accent-indigo-600" />
                      <span className="truncate">{d.label}</span>
                      <span className={`shrink-0 text-[10px] ${d.requirement === 'Required' ? 'text-rose-400' : 'text-slate-400'}`}>{d.requirement}</span>
                    </label>
                  ))}
                </div>
                <p className="mt-1.5 text-[11px] text-slate-400">Checklist is managed in Settings — untick anything not needed for this candidate.</p>
              </div>

              <label className="block text-xs font-semibold text-slate-600">
                Note to candidate (optional)
                <textarea value={note} onChange={e => setNote(e.target.value)} rows={2}
                  placeholder="Anything extra to tell the candidate…"
                  className="mt-1.5 w-full rounded-lg border border-slate-200 px-2.5 py-2 text-sm text-slate-700 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/15" />
              </label>
            </div>

            <div className="flex items-center justify-end gap-2 rounded-b-2xl border-t border-slate-100 bg-slate-50/60 px-5 py-3.5">
              <Btn variant="ghost" onClick={() => setInviteFor(null)}>Cancel</Btn>
              <Btn onClick={sendInvitation} disabled={sending}>
                <FiSend className="h-3.5 w-3.5" /> {sending ? 'Sending…' : 'Send Invitation'}
              </Btn>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
