'use client';
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { PageHeader, Card, Table, Tabs, Btn, Status, Avatar, SearchBox, Badge, Grid, Field, Input, Select, Textarea, Section } from '@/components/emp-ui';
import toast from 'react-hot-toast';

function getAuthHeaders() { const t = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null; return { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) }; }

export default function UpdateRequestsPage() {
  const router = useRouter();
  const [tab, setTab] = useState('Pending');
  const [sel, setSel] = useState(0);
  const [requests, setRequests] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/employees/update-requests?limit=50', { headers: getAuthHeaders() }).then(r => r.json()).then(d => { setRequests(d.requests || d.data || []); setLoading(false); }).catch(() => setLoading(false));
  }, []);

  const r = requests[sel] || { changes: [], emp: {} };
  return (
    <>
      <PageHeader title="Update Requests" sub="Profile change requests submitted by employees through self-service"
        actions={<><Btn onClick={() => router.push('/employees/reports')}>Export</Btn><Btn variant="primary" onClick={() => toast('Filter applied')}>Filter</Btn></>} />
      <div className="info-b a mb12"><b>Major details need HR approval.</b> Name, DOB, PAN, bank, marital status changes are held until HR approves.</div>
      <Tabs tabs={[['Pending', requests.filter(r => r.s === 'Pending').length], ['Approved', 0], ['Rejected', 0], ['All', requests.length]]} value={tab} onChange={setTab} />
      <div className="cols-split">
        <Card pad={false}>
          <div className="req-list">
            {loading ? <div className="p4 center muted">Loading…</div> : requests.length === 0 ? <div className="p4 center muted">No requests</div> : requests.map((q, i) => (
              <div key={i} className={`req ${sel === i ? 'on' : ''}`} onClick={() => setSel(i)}>
                <Avatar name={q.emp?.name || q.employeeName || 'Unknown'} size={34} />
                <div className="f1"><div className="row jb"><b>{q.emp?.name || q.employeeName || 'Unknown'}</b><span className="muted xs">{q.date || '—'}</span></div>
                  <div className="row jb mt4"><span className="muted xs">{q.cat || q.category || 'Update'} · {(q.changes?.length || 0)} field(s)</span><Status s={q.s || q.status || 'Pending'} /></div></div>
              </div>
            ))}
          </div>
        </Card>
        <Card title={`${r.cat || r.category || 'Profile'} change request`} sub={`${r.emp?.name || r.employeeName || '—'} · ${r.emp?.id || r.employeeId || '—'}`} actions={<Status s={r.s || r.status || 'Pending'} />}>
          <table className="diff"><thead><tr><th>Field</th><th>Current Value</th><th>Requested Value</th></tr></thead>
            <tbody>{(r.changes || []).map((c: any, i: number) => <tr key={i}><td className="strong">{c[0] || c.field}</td><td><s>{c[1] || c.old}</s></td><td className="new">{c[2] || c.new}</td></tr>)}</tbody>
          </table>
          <Section title="Reviewer action">
            <Grid cols={2}>
              <Field label="Decision" req><Select options={['Approve', 'Reject', 'Send back']} /></Field>
              <Field label="Effective From" req><Input type="date" /></Field>
              <Field label="Comments" span={2}><Textarea placeholder="Add a comment visible to the employee" /></Field>
            </Grid>
          </Section>
          <div className="ffoot"><Btn>Skip</Btn><Btn variant="primary" onClick={() => toast('Decision submitted')}>Submit Decision</Btn></div>
        </Card>
      </div>
    </>
  );
}
