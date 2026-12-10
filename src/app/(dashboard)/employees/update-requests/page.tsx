'use client';
import { useState, useEffect, useMemo } from 'react';
import {
  Icon, Avatar, Badge, Status, Btn, PageHeader, Card, Field, Input, Select, Textarea,
  Grid, Section, Radio, Check, Tabs, SearchBox, toast, getAuthHeaders, apiUrl,
} from '@/components/emp-ui';
import '../emp-styles.css';

function fmtName(e: any): string {
  if (!e) return '—';
  return e.name || `${e.firstName || ''} ${e.lastName || ''}`.trim() || '—';
}

function fmtDate(d: any): string {
  if (!d) return '—';
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return String(d);
  return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export default function UpdateRequestsPage() {
  const [tab, setTab] = useState('Pending');
  const [sel, setSel] = useState(0);
  const [search, setSearch] = useState('');
  const [reqs, setReqs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(apiUrl('/api/employees/update-requests?limit=50'), { headers: getAuthHeaders() })
      .then(r => r.json())
      .then(d => {
        const list = d.data || d.requests || d.items || [];
        setReqs(list);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  const norm = useMemo(() => reqs.map((r: any) => {
    const empName = fmtName(r.employee || r);
    const empId = r.employee?.employeeId || r.employeeId || r.id || '';
    const empDept = r.employee?.department?.name || r.department || '—';
    const changes = Array.isArray(r.changes)
      ? r.changes.map((c: any) => Array.isArray(c) ? c : [c.field, c.oldValue || c.old || '—', c.newValue || c.new || '—'])
      : r.field ? [[r.field, r.oldValue || '—', r.newValue || '—']] : [];
    return {
      id: r.id,
      emp: { name: empName, id: empId, dept: empDept },
      cat: r.category || r.type || r.field || 'Profile Update',
      date: fmtDate(r.requestedAt || r.createdAt || r.date),
      s: r.status || 'Pending',
      major: r.majorChange || r.requiresApproval || false,
      changes,
      doc: r.supportingDocument || r.document || r.doc || '',
      remarks: r.remarks || r.reason || '',
    };
  }), [reqs]);

  const counts = useMemo(() => ({
    Pending: norm.filter(r => r.s === 'Pending' || r.s === 'pending').length,
    Approved: norm.filter(r => ['Approved', 'approved'].includes(r.s)).length,
    Rejected: norm.filter(r => ['Rejected', 'rejected'].includes(r.s)).length,
    All: norm.length,
  }), [norm]);

  const list = useMemo(() => {
    let r = norm;
    if (tab !== 'All') r = r.filter(x => {
      const ls = x.s.toLowerCase();
      return ls === tab.toLowerCase();
    });
    if (search.trim()) {
      const q = search.toLowerCase();
      r = r.filter(x => `${x.emp.name} ${x.cat}`.toLowerCase().includes(q));
    }
    return r;
  }, [norm, tab, search]);

  const r = list[sel] || list[0];

  return (
    <div className="content-in">
      <PageHeader icon="inbox" title="Update Requests"
        sub="Profile change requests submitted by employees through self-service"
        actions={<>
          <SearchBox placeholder="Search employee…" w={220} value={search} onChange={(e: any) => setSearch(e.target.value)} />
          <Btn icon="filter" onClick={() => toast('Filters opened')}>Filter</Btn>
        </>} />
      <div className="info-b a mb12">
        <Icon name="shield" size={15} />
        <div><b>Major details need HR approval.</b> Name (as per Aadhaar), DOB, PAN, Aadhaar, bank, marital status and designation changes are held until HR approves. Official email can never be edited.</div>
      </div>
      <Tabs tabs={[
        ['Pending', counts.Pending],
        ['Approved', counts.Approved],
        ['Rejected', counts.Rejected],
        ['All', counts.All],
      ]} value={tab} onChange={setTab} />
      {loading ? (
        <Card><div className="p4 center muted" style={{ padding: '40px', textAlign: 'center' }}>
          <span className="spin" style={{ display: 'inline-block', marginRight: 8 }} />Loading requests…
        </div></Card>
      ) : list.length === 0 ? (
        <Card><div className="p4 center muted" style={{ padding: '40px', textAlign: 'center' }}>
          <Icon name="inbox" size={26} style={{ opacity: 0.4, marginBottom: 8 }} />
          <div>No update requests.</div>
          <div className="muted xs">Employee-submitted profile changes will appear here.</div>
        </div></Card>
      ) : (
        <div className="cols-split">
          <Card pad={false}>
            <div className="req-list">
              {list.map((q, i) => (
                <div key={q.id || i} className={`req ${sel === i ? 'on' : ''}`} onClick={() => setSel(i)}>
                  <Avatar name={q.emp.name} size={34} />
                  <div className="f1">
                    <div className="row jb"><b>{q.emp.name}</b><span className="muted xs">{q.date}</span></div>
                    <div className="row jb mt4">
                      <span className="muted xs">{q.cat} · {q.changes.length} field{q.changes.length > 1 ? 's' : ''}</span>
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
          {r && (
            <Card title={`${r.cat} change request`}
              sub={`${r.emp.name} · ${r.emp.id} · ${r.emp.dept}`}
              actions={<div className="row g6">
                {r.major && <span className="appr-badge"><Icon name="shield" size={10} />Requires HR approval</span>}
                <Status s={r.s} />
              </div>}>
              <table className="diff">
                <thead><tr><th>Field</th><th>Current Value</th><th>Requested Value</th></tr></thead>
                <tbody>
                  {r.changes.length > 0 ? r.changes.map((c: any, i: number) => (
                    <tr key={i}><td className="strong">{c[0]}</td><td><s>{c[1]}</s></td><td className="new">{c[2]}</td></tr>
                  )) : (
                    <tr><td colSpan={3} className="muted center">No field-level changes recorded.</td></tr>
                  )}
                </tbody>
              </table>
              {r.doc && (
                <div className="att">
                  <Icon name="paperclip" size={14} />Supporting document: <a>{r.doc}</a>
                  <Btn small variant="ghost" icon="eye">Preview</Btn>
                </div>
              )}
              <Section title="Employee remarks">
                <div className="quote">{r.remarks || 'No remarks provided.'}</div>
              </Section>
              <Section title="Reviewer action">
                <Grid cols={2}>
                  <Field label="Decision" req><Radio options={['Approve', 'Reject', 'Send back for clarification']} /></Field>
                  <Field label="Effective From" req><Input type="date" /></Field>
                  <Field label="Reviewer Comments" span={2}><Textarea placeholder="Add a comment visible to the employee" /></Field>
                  <Field span={2} label=" "><Check label="Notify employee by email" def /></Field>
                </Grid>
              </Section>
              <div className="ffoot">
                <span className="muted xs">{r.major ? 'Major change — only HR can approve; manager approval is advisory' : 'Approved changes update the employee master instantly'}</span>
                <div className="row g8">
                  <Btn>Skip</Btn>
                  <Btn variant="primary" icon="check" onClick={() => toast(r.major ? 'HR approved · employee master updated' : 'Decision submitted')}>
                    {r.major ? 'HR Approve' : 'Submit Decision'}
                  </Btn>
                </div>
              </div>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
