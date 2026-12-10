'use client';

/**
 * Employee Self-Service — Update Requests (zip6 design).
 *
 * Renders the EmpRequests + NewRequest screens from the zip6 portal-screens
 * reference. Previously-hardcoded MY_REQS_INIT is fetched live:
 *
 *   • GET /api/employees/update-requests?scope=mine
 *
 * The "New Request" form posts to:
 *   POST /api/employees/update-requests
 *
 * URL flags:
 *   ?new=1        → open the NewRequest form on mount
 *   ?cat=Bank%20Details → pre-select the category in the NewRequest form
 *
 * Sub-component NewRequest is self-contained in this file.
 */

import { useEffect, useState, useCallback } from 'react';
import {
  Icon, Avatar, Btn, Card, PageHeader, Tabs, Status, Section,
  Textarea, Dropzone, Timeline, getAuthHeaders, apiUrl, toast,
} from '@/components/emp-ui';

import '../../employees/emp-styles.css';
import '../../portal-styles.css';

/* ───────────────────── helpers ───────────────────── */

function fmtDate(d: any): string {
  if (!d) return '—';
  try {
    const dt = new Date(d);
    if (isNaN(dt.getTime())) return '—';
    return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  } catch { return '—'; }
}

function statusLabel(s: string): string {
  const map: Record<string, string> = {
    pending: 'Pending', approved: 'Approved', rejected: 'Rejected',
    applied: 'Approved', cancelled: 'Withdrawn', withdrawn: 'Withdrawn',
  };
  return map[(s || '').toLowerCase()] || (s ? s.charAt(0).toUpperCase() + s.slice(1) : 'Pending');
}

const MAJOR_HINTS = ['bank', 'legal', 'aadhaar', 'pan', 'marital', 'dob', 'name'];
function isMajor(cat: string, field: string): boolean {
  const s = `${cat} ${field}`.toLowerCase();
  return MAJOR_HINTS.some(h => s.includes(h));
}

const CAT_ICON: Record<string, string> = {
  'Bank Details': 'briefcase',
  'Legal Name (Aadhaar)': 'idcard',
  'Personal Info': 'user',
  'Address': 'building',
  'Emergency Contact': 'phone',
  'Contact Details': 'mail',
  'personal': 'user',
  'contact': 'mail',
  'employment': 'briefcase',
  'financial': 'briefcase',
  'kyc': 'idcard',
};

/** Normalize a raw EmployeeUpdateRequest row into the zip6 MY_REQS_INIT shape. */
function normReq(r: any): any {
  const cat = r.fieldLabel || r.category || 'Profile';
  const fieldName = r.fieldLabel || r.fieldName || 'Field';
  const s = statusLabel(r.status);
  const date = fmtDate(r.requestedAt || r.createdAt);
  const changes: any[] = [[fieldName, r.oldValue || '—', r.newValue || '—']];
  const major = isMajor(cat, r.fieldName || '');

  const flow: any[] = [['Submitted by you', `${date}`, 'done']];
  if (Array.isArray(r.approvalSteps) && r.approvalSteps.length) {
    for (const step of r.approvalSteps) {
      const lbl = step.approverType === 'reporting_manager'
        ? 'Manager review (advisory)'
        : step.approverType === 'hr_admin' ? 'HR approval'
        : step.approverType === 'finance' ? 'Finance review'
        : step.approverType === 'tenant_admin' ? 'Admin approval'
        : 'Approval';
      const who = step.approverName || step.approverType || 'Reviewer';
      const stTxt = step.status === 'approved' || step.status === 'auto_approved'
        ? `Approved · ${fmtDate(step.actedAt)}`
        : step.status === 'rejected'
          ? `Rejected · ${fmtDate(step.actedAt)}`
          : step.status === 'skipped' ? 'Skipped' : 'Pending';
      const stState = (step.status === 'approved' || step.status === 'auto_approved' || step.status === 'skipped') ? 'done'
        : step.status === 'pending' ? 'cur' : 'done';
      flow.push([lbl, `${who} · ${stTxt}`, stState]);
    }
  } else if (s === 'Approved') {
    flow.push(['HR approval', 'Approved', 'done']);
  } else if (s === 'Rejected') {
    flow.push(['HR approval', 'Rejected', 'done']);
  } else {
    flow.push(['HR approval', 'Pending', 'cur']);
  }
  flow.push([
    'Applied to your profile',
    r.appliedAt ? fmtDate(r.appliedAt) : (s === 'Approved' ? 'Applied' : 'From effective date set by HR'),
    r.appliedAt ? 'done' : '',
  ]);

  return {
    id: r.id,
    shortId: (r.id || '').slice(0, 14) || '—',
    cat,
    date,
    s,
    major,
    changes,
    doc: r.documentId ? 'supporting_document.pdf' : null,
    remarks: r.reason || '—',
    reviewer: r.approverUserId ? 'HR Admin' : null,
    comment: r.approverComments || null,
    eff: r.appliedAt ? fmtDate(r.appliedAt) : null,
    flow,
    raw: r,
  };
}

/* ───────────────────── NewRequest (self-contained) ───────────────────── */

const REQ_CATS = [
  { k: 'Bank Details', ic: 'briefcase', major: true, doc: 'Cancelled cheque / passbook (required)', fields: ['Bank Name', 'Account Holder Name', 'Account Number', 'IFSC Code'] },
  { k: 'Legal Name (Aadhaar)', ic: 'idcard', major: true, doc: 'Updated Aadhaar card (required)', fields: ['Full Name as per Aadhaar'] },
  { k: 'Personal Info', ic: 'user', major: true, doc: 'Proof, e.g. marriage certificate / PAN (required)', fields: ['Date of Birth', 'Marital Status', 'PAN Number', 'Aadhaar Number', 'Blood Group'] },
  { k: 'Address', ic: 'building', doc: 'Address proof — rent agreement / utility bill', fields: ['Current Address', 'Permanent Address'] },
  { k: 'Emergency Contact', ic: 'phone', fields: ['Contact Name', 'Relationship', 'Phone'] },
  { k: 'Contact Details', ic: 'mail', fields: ['Personal Email', 'Mobile Number', 'Alternate Mobile'] },
];

function NewRequest({ initCat, onCancel, onSubmit }: any) {
  const [cat, setCat] = useState<string>(initCat || 'Bank Details');
  const c: any = REQ_CATS.find(x => x.k === cat) || REQ_CATS[0];
  const [vals, setVals] = useState<any>({});
  const [doc, setDoc] = useState<any>(null);
  const [rem, setRem] = useState('');
  const [ack, setAck] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => { setVals({}); setDoc(null); }, [cat]);

  const changes = c.fields.filter((f: string) => vals[f]?.on && vals[f]?.v).map((f: string) => [f, 'Current value on file', vals[f].v]);
  const ok = changes.length > 0 && (!c.doc || !c.doc.includes('required') || doc) && ack;
  const set = (f: string, patch: any) => setVals((v: any) => ({ ...v, [f]: { ...v[f], ...patch } }));

  const submit = async () => {
    setSubmitting(true);
    try {
      const headers = getAuthHeaders();
      // POST each changed field as its own request (the API stores one field per row).
      const results = await Promise.all(changes.map(([f, , v]: any) =>
        fetch('/api/employees/update-requests', {
          method: 'POST', headers,
          body: JSON.stringify({
            fieldName: f,
            fieldLabel: f,
            newValue: v,
            reason: rem || '—',
            category: cat,
          }),
        }).then(r => r.json().catch(() => ({}))).catch(() => ({})),
      ));
      const okCount = results.filter((r: any) => r.request || r.id).length;
      if (okCount > 0) {
        onSubmit({ cat, changes, doc, remarks: rem || '—', major: c.major });
      } else {
        toast((results[0]?.error) || 'Could not submit request', 'red');
      }
    } catch {
      toast('Network error — please try again', 'red');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card title="New update request" sub="Pick what you want to change, enter the new value and attach proof">
      <Section title="1 · What do you want to change?">
        <div className="req-pick">
          {REQ_CATS.map((x: any) => (
            <button key={x.k} className={cat === x.k ? 'on' : ''} onClick={() => setCat(x.k)}>
              <div className="row jb">
                <Icon name={x.ic} size={17} />
                {x.major && <span className="appr-badge"><Icon name="shield" size={10} />HR approval</span>}
              </div>
              <b>{x.k}</b>
              <span>{x.fields.slice(0, 3).join(', ')}{x.fields.length > 3 ? '…' : ''}</span>
            </button>
          ))}
          <button className="dis" title="Contact HR">
            <div className="row jb"><Icon name="lock" size={17} /></div>
            <b>Job / Payroll / Official email</b>
            <span>Not editable · contact HR</span>
          </button>
        </div>
      </Section>

      <Section title="2 · Enter new values" sub="Tick the fields you're changing. Current values come from your profile.">
        <div className="chg-wrap">
          <div className="chg-row h"><span /><span>Field</span><span>Current Value</span><span>Requested Value</span></div>
          {c.fields.map((f: string) => {
            const s = vals[f] || {};
            return (
              <div key={f} className={`chg-row ${s.on ? 'on' : ''}`}>
                <span className={`cbx ${s.on ? 'on' : ''}`} onClick={() => set(f, { on: !s.on })} style={{ cursor: 'pointer' }}>
                  {s.on && <Icon name="check" size={11} stroke={3} />}
                </span>
                <b className="sm">{f}</b>
                <span className="cur">Current value on file</span>
                {f === 'Bank Name' ? (
                  <div className="sel">
                    <select className="inp" value={s.v || ''} disabled={!s.on} onChange={e => set(f, { v: e.target.value })}>
                      <option value="" disabled>Select bank</option>
                      {['HDFC Bank', 'ICICI Bank', 'State Bank of India', 'Axis Bank', 'Kotak Mahindra Bank'].map(o => <option key={o}>{o}</option>)}
                    </select>
                    <Icon name="down" size={14} />
                  </div>
                ) : f === 'Marital Status' ? (
                  <div className="sel">
                    <select className="inp" value={s.v || ''} disabled={!s.on} onChange={e => set(f, { v: e.target.value })}>
                      <option value="" disabled>Select</option>
                      {['Single', 'Married', 'Divorced', 'Widowed'].map(o => <option key={o}>{o}</option>)}
                    </select>
                    <Icon name="down" size={14} />
                  </div>
                ) : (
                  <input className="inp" disabled={!s.on} value={s.v || ''}
                    placeholder={s.on ? 'New value' : '—'}
                    onChange={e => set(f, { v: (f === 'IFSC Code' || f.includes('PAN')) ? e.target.value.toUpperCase() : e.target.value })} />
                )}
              </div>
            );
          })}
        </div>
        {cat === 'Bank Details' && (
          <div className="info-b mt12">
            <Icon name="info" size={15} />
            <div>Enter the full account number — it&apos;s masked after submission. Account holder name must match your PAN. Requests approved after the 25th apply from next month&apos;s payroll.</div>
          </div>
        )}
      </Section>

      {c.doc && (
        <Section title="3 · Supporting document" sub={c.doc}>
          {doc ? (
            <div className="att" style={{ marginTop: 0 }}>
              <Icon name="paperclip" size={14} />
              <a>{doc.name || doc}</a>
              <span className="muted xs">Uploaded</span>
              <div className="f1" />
              <Btn small variant="ghost" icon="trash" onClick={() => setDoc(null)} />
            </div>
          ) : (
            <div onClick={() => setDoc({ name: 'supporting_document.pdf' })}>
              <Dropzone label="Upload proof" sub="PDF, JPG, PNG up to 5 MB" />
            </div>
          )}
        </Section>
      )}

      <Section title={`${c.doc ? 4 : 3} · Remarks for the reviewer`}>
        <Textarea value={rem} onChange={(e: any) => setRem(e.target.value)}
          placeholder="Why is this change needed? e.g. Moved salary account to ICICI Bank" />
        <div style={{ marginTop: 12 }}>
          <span className="chk" onClick={() => setAck(!ack)}>
            <span className={`cbx ${ack ? 'on' : ''}`}>{ack && <Icon name="check" size={11} stroke={3} />}</span>
            I confirm the new details are correct and match my documents.
          </span>
        </div>
      </Section>

      <div className="ffoot">
        <span className="muted xs">
          {c.major
            ? <><b>Goes to:</b> Reporting Manager (advisory) → HR Admin (approver)</>
            : <><b>Goes to:</b> Reporting Manager → applied on approval</>}
        </span>
        <div className="row g8">
          <Btn onClick={onCancel}>Cancel</Btn>
          <Btn variant="primary" icon="send" disabled={!ok || submitting} onClick={submit}>
            {submitting ? 'Submitting…' : 'Submit Request'}
          </Btn>
        </div>
      </div>
    </Card>
  );
}

/* ───────────────────── EmpRequests ───────────────────── */

export default function MyUpdateRequestsPage() {
  const [reqs, setReqs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('All');
  const [sel, setSel] = useState(0);
  const [mode, setMode] = useState<string | null>(null);
  const [initCat, setInitCat] = useState<string | undefined>(undefined);

  // Load list + read URL flags (?new=1&cat=…)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const res = await fetch(apiUrl('/api/employees/update-requests?scope=mine'), { headers: getAuthHeaders() });
        const json = await res.json().catch(() => ({}));
        if (cancelled) return;
        const list = (json.requests || json.data || []).map(normReq);
        setReqs(list);
      } catch {
        // leave empty
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get('new') === '1') {
        setMode('new');
        const c = sp.get('cat');
        if (c) setInitCat(c);
      }
    }
    return () => { cancelled = true; };
  }, []);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(apiUrl('/api/employees/update-requests?scope=mine'), { headers: getAuthHeaders() });
      const json = await res.json().catch(() => ({}));
      const list = (json.requests || json.data || []).map(normReq);
      setReqs(list);
    } catch { /* ignore */ }
  }, []);

  const cnt = (s: string) => s === 'All' ? reqs.length : reqs.filter((r: any) => r.s === s).length;
  const list = reqs.filter((r: any) => tab === 'All' || r.s === tab);
  const r: any = list[sel] || list[0];

  const submitNew = async (q: any) => {
    setMode(null);
    setTab('All');
    setSel(0);
    await refresh();
    toast(`Request submitted · ${q.major ? 'sent for HR approval' : 'sent to your manager'}`);
  };

  if (loading) {
    return (
      <div className="content-in" style={{ padding: '40px 0' }}>
        <div className="center muted" style={{ textAlign: 'center', padding: 60 }}>
          <div style={{ width: 36, height: 36, border: '3px solid #eef2f0', borderTopColor: '#16a34a', borderRadius: '50%', animation: 'spin 1s linear infinite', margin: '0 auto 12px' }} />
          Loading your update requests…
        </div>
      </div>
    );
  }

  return (
    <div className="content-in">
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>

      <PageHeader icon="inbox" title="Update Requests"
        sub="Ask HR to change your profile details and track each request"
        actions={mode !== 'new' ? <Btn variant="primary" icon="plus" onClick={() => setMode('new')}>New Request</Btn> : null} />

      <div className="info-b a mb12">
        <Icon name="shield" size={15} />
        <div><b>Major details need HR approval.</b> Name (as per Aadhaar), DOB, PAN, Aadhaar, bank and marital status changes need proof and are applied only after HR approves. Your official email can&apos;t be changed.</div>
      </div>

      {mode === 'new' ? (
        <NewRequest initCat={initCat}
          onCancel={() => { setMode(null); setInitCat(undefined); }}
          onSubmit={submitNew} />
      ) : (
        <>
          <Tabs tabs={[['All', cnt('All')], ['Pending', cnt('Pending')], ['Approved', cnt('Approved')], ['Rejected', cnt('Rejected')]]}
            value={tab} onChange={(t: string) => { setTab(t); setSel(0); }} />

          {!r ? (
            <Card>
              <div className="empty-st">
                No requests here. Click <b>New Request</b> to ask HR for a profile change.
              </div>
            </Card>
          ) : (
            <div className="cols-split">
              <Card pad={false}>
                <div>
                  {list.map((q: any, i: number) => (
                    <div key={q.id} className={`my-req ${r === q ? 'on' : ''}`} onClick={() => setSel(i)}>
                      <span className="ic-sq"><Icon name={CAT_ICON[q.cat] || 'edit'} size={14} /></span>
                      <div className="f1">
                        <div className="row jb">
                          <b>{q.cat}</b>
                          <span className="muted xs">{q.date}</span>
                        </div>
                        <div className="row jb mt4">
                          <span className="muted xs mono">{q.shortId} · {q.changes.length} field{q.changes.length > 1 ? 's' : ''}</span>
                          <div className="row g6">
                            {q.major && <span className="appr-badge"><Icon name="shield" size={10} />HR</span>}
                            <Status s={q.s} />
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </Card>

              <Card title={`${r.cat} change request`} sub={`${r.shortId} · raised ${r.date}`}
                actions={<div className="row g6">
                  {r.major && <span className="appr-badge"><Icon name="shield" size={10} />Requires HR approval</span>}
                  <Status s={r.s} />
                </div>}>
                <table className="diff">
                  <thead><tr><th>Field</th><th>Current Value</th><th>Requested Value</th></tr></thead>
                  <tbody>
                    {r.changes.map((c: any, i: number) => (
                      <tr key={i}><td className="strong">{c[0]}</td><td><s>{c[1]}</s></td><td className="new">{c[2]}</td></tr>
                    ))}
                  </tbody>
                </table>

                {r.doc && (
                  <div className="att">
                    <Icon name="paperclip" size={14} />
                    Supporting document: <a>{r.doc}</a>
                    <Btn small variant="ghost" icon="eye">Preview</Btn>
                  </div>
                )}

                <Section title="Your remarks"><div className="quote">{r.remarks}</div></Section>

                {r.reviewer && (
                  <Section title="Reviewer response"
                    right={r.eff ? <span className="muted xs">Effective from <b>{r.eff}</b></span> : null}>
                    <div className={`info-b ${r.s === 'Rejected' ? 'a' : 'g'}`}>
                      <Avatar name={r.reviewer} size={24} />
                      <div>
                        <b>{r.reviewer}</b> · {r.s}
                        <div>{r.comment || '—'}</div>
                      </div>
                    </div>
                  </Section>
                )}

                <Section title="Approval progress">
                  <Timeline items={r.flow.map(([t, s, st]: any) => ({ t, s, state: st }))} />
                </Section>

                <div className="ffoot">
                  <span className="muted xs">
                    {r.s === 'Pending' ? 'You can withdraw until a reviewer acts on it'
                      : r.s === 'Rejected' ? 'Fix the issue and raise a fresh request'
                      : 'Changes are now on your profile and in your edit log'}
                  </span>
                  <div className="row g8">
                    {r.s === 'Pending' && (
                      <Btn icon="x" onClick={async () => {
                        // Best-effort withdraw via PATCH on the API (status=cancelled).
                        try {
                          await fetch(`/api/employees/update-requests/${r.id}`, {
                            method: 'PATCH', headers: getAuthHeaders(),
                            body: JSON.stringify({ status: 'cancelled' }),
                          }).catch(() => {});
                        } catch { /* ignore */ }
                        await refresh();
                        setSel(0);
                        toast('Request withdrawn', 'blue');
                      }}>Withdraw</Btn>
                    )}
                    {r.s === 'Rejected' && (
                      <Btn variant="primary" icon="refresh" onClick={() => { setMode('new'); setInitCat(r.cat); }}>
                        Raise again
                      </Btn>
                    )}
                  </div>
                </div>
              </Card>
            </div>
          )}
        </>
      )}
    </div>
  );
}
