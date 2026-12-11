'use client';
import { useState, useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import {
  Icon, Avatar, Badge, Status, Btn, PageHeader, Card, Field, Input, Select, Textarea,
  Grid, Section, Tabs, Stat, Table, EmpCell, SearchBox, Timeline, toast, getAuthHeaders, apiUrl,
} from '@/components/emp-ui';
import '../emp-styles.css';

const TYPE_META: Record<string, { ic: string; tone: string }> = {
  'Resignation': { ic: 'logout', tone: 'red' },
  'Transfer': { ic: 'transfer', tone: 'blue' },
  'Termination': { ic: 'userX', tone: 'red' },
  'Probation Confirmation': { ic: 'userCheck', tone: 'green' },
  'Probation Extension': { ic: 'clock', tone: 'amber' },
  'Profile Update': { ic: 'edit', tone: 'gray' },
};
const LIFECYCLE_TYPES = ['Resignation', 'Transfer', 'Termination', 'Probation Confirmation', 'Probation Extension', 'Profile Update'];

function fmtDate(d: any): string {
  if (!d) return '—';
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return String(d);
  return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export default function MyApprovalsPage() {
  const router = useRouter();
  const [tab, setTab] = useState('Assigned to me');
  const [typeFilter, setTypeFilter] = useState('All');
  const [search, setSearch] = useState('');
  const [selId, setSelId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<any[]>([]);

  useEffect(() => {
    // Fetch all lifecycle requests that need approval
    // Use scope=all for admins (see everything pending), scope=inbox for others
    const h = getAuthHeaders();
    Promise.all([
      fetch(apiUrl('/api/employees/update-requests?scope=all&limit=50'), { headers: h }).then(r => r.json()).catch(() => ({ requests: [] })),
      fetch(apiUrl('/api/employees/probation?limit=50'), { headers: h }).then(r => r.json()).catch(() => ({ probations: [] })),
      fetch(apiUrl('/api/employees/transfer?limit=50'), { headers: h }).then(r => r.json()).catch(() => ({ transfers: [] })),
      fetch(apiUrl('/api/employees/termination?limit=50'), { headers: h }).then(r => r.json()).catch(() => ({ terminations: [] })),
      fetch(apiUrl('/api/employees/resignation?limit=50'), { headers: h }).then(r => r.json()).catch(() => ({ resignations: [] })),
    ]).then(([updReq, prob, trf, term, res]) => {
      const all: any[] = [];
      // Profile Update Requests
      (updReq.requests || []).forEach((r: any) => {
        const emp = r.employee || {};
        all.push({
          id: r.id || 'UR-' + Math.random().toString(36).slice(2, 8),
          type: 'Profile Update',
          status: r.status || 'Pending',
          empName: `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || '—',
          empId: emp.employeeId || '',
          empDesig: emp.designation?.title || '—',
          empDept: emp.department?.name || '—',
          raisedBy: r.submittedBy || r.employee?.firstName || '—',
          raisedOn: fmtDate(r.createdAt),
          summary: [['Category', r.category || 'Profile'], ['Field', r.fieldName || '—'], ['New Value', r.newValue || '—']],
          reason: r.reason || '—',
          stages: (r.approvalSteps || []).map((s: any) => ({
            name: s.approverName || s.approverType || 'Approver',
            approvers: [{ name: s.approverName || '—', status: s.status || 'pending', at: s.actedAt ? fmtDate(s.actedAt) : '', comment: s.comments || '' }],
          })),
          curLevel: (r.approvalSteps || []).findIndex((s: any) => s.status === 'pending'),
          raw: r,
          apiType: 'update-request',
        });
      });
      // Probation
      (prob.probations || []).forEach((r: any) => {
        const emp = r.employee || {};
        all.push({
          id: r.id || 'PB-' + Math.random().toString(36).slice(2, 8),
          type: r.status === 'extended' ? 'Probation Extension' : 'Probation Confirmation',
          status: r.status === 'pending' ? 'Pending' : r.status === 'confirmed' ? 'Approved' : r.status === 'rejected' ? 'Rejected' : 'Pending',
          empName: `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || r.employeeName || '—',
          empId: emp.employeeId || r.employeeCode || '',
          empDesig: emp.designation?.title || '—',
          empDept: emp.department?.name || '—',
          raisedBy: r.submittedBy || '—',
          raisedOn: fmtDate(r.createdAt),
          summary: [['Start', fmtDate(r.startDate || r.probationStart)], ['End', fmtDate(r.endDate || r.probationEnd)], ['Period', r.probationPeriod + ' months' || '—']],
          reason: r.recommendation || r.notes || '—',
          stages: [{ name: 'HR Review', approvers: [{ name: 'HR Admin', status: r.status === 'pending' ? 'pending' : 'approved' }] }],
          curLevel: 0,
          raw: r,
          apiType: 'probation',
        });
      });
      // Transfer
      (trf.transfers || []).forEach((r: any) => {
        all.push({
          id: r.id || 'TR-' + Math.random().toString(36).slice(2, 8),
          type: 'Transfer',
          status: r.status === 'pending' ? 'Pending' : r.status === 'approved' ? 'Approved' : r.status === 'rejected' ? 'Rejected' : 'Pending',
          empName: r.employeeName || `${r.employee?.firstName || ''} ${r.employee?.lastName || ''}`.trim() || '—',
          empId: r.employeeCode || r.employee?.employeeId || '',
          empDesig: r.newDesignation || r.designation || '—',
          empDept: r.newDepartment || r.department || '—',
          raisedBy: r.submittedBy || '—',
          raisedOn: fmtDate(r.createdAt || r.transferDate),
          summary: [['From', r.currentDepartment || r.department || '—'], ['To', r.newDepartment || '—'], ['Effective', fmtDate(r.transferDate || r.effectiveDate)]],
          reason: r.reason || r.transferReason || '—',
          stages: [{ name: 'HR Review', approvers: [{ name: 'HR Admin', status: r.status === 'pending' ? 'pending' : 'approved' }] }],
          curLevel: 0,
          raw: r,
          apiType: 'transfer',
        });
      });
      // Termination
      (term.terminations || []).forEach((r: any) => {
        all.push({
          id: r.id || 'TM-' + Math.random().toString(36).slice(2, 8),
          type: 'Termination',
          status: r.status === 'pending' ? 'Pending' : r.status === 'approved' ? 'Approved' : r.status === 'rejected' ? 'Rejected' : 'Pending',
          empName: r.employeeName || `${r.employee?.firstName || ''} ${r.employee?.lastName || ''}`.trim() || '—',
          empId: r.employeeCode || r.employee?.employeeId || '',
          empDesig: r.designation || '—',
          empDept: r.department || '—',
          raisedBy: r.submittedBy || '—',
          raisedOn: fmtDate(r.createdAt || r.terminationDate),
          summary: [['Type', r.terminationType || '—'], ['Date', fmtDate(r.terminationDate)], ['LWD', fmtDate(r.lastWorkingDate)]],
          reason: r.detailedReason || r.reasonCategory || '—',
          stages: [{ name: 'HR Review', approvers: [{ name: 'HR Admin', status: r.status === 'pending' ? 'pending' : 'approved' }] }],
          curLevel: 0,
          raw: r,
          apiType: 'termination',
        });
      });
      // Resignation
      (res.resignations || []).forEach((r: any) => {
        all.push({
          id: r.id || 'RS-' + Math.random().toString(36).slice(2, 8),
          type: 'Resignation',
          status: r.status === 'pending' ? 'Pending' : r.status === 'approved' ? 'Approved' : r.status === 'rejected' ? 'Rejected' : 'Pending',
          empName: r.employeeName || `${r.employee?.firstName || ''} ${r.employee?.lastName || ''}`.trim() || '—',
          empId: r.employeeCode || r.employee?.employeeId || '',
          empDesig: r.designation || '—',
          empDept: r.department || '—',
          raisedBy: r.employeeName || '—',
          raisedOn: fmtDate(r.createdAt || r.resignationDate),
          summary: [['Resignation date', fmtDate(r.resignationDate)], ['Notice', (r.noticePeriodDays || 30) + ' days'], ['LWD', fmtDate(r.lastWorkingDate)]],
          reason: r.detailedReason || r.reasonCategory || '—',
          stages: [{ name: 'HR Review', approvers: [{ name: 'HR Admin', status: r.status === 'pending' ? 'pending' : 'approved' }] }],
          curLevel: 0,
          raw: r,
          apiType: 'resignation',
        });
      });
      setItems(all);
      setLoading(false);
    }).catch(() => setLoading(false));
  }, []);

  const buckets = useMemo(() => {
    const pending = items.filter(r => r.status === 'Pending');
    const completed = items.filter(r => r.status !== 'Pending');
    return {
      'Assigned to me': pending,
      'Upcoming': pending.filter(r => r.curLevel > 0),
      'All pending': pending,
      'Completed': completed,
    };
  }, [items]);

  const typeCounts = LIFECYCLE_TYPES.map(t => [t, (buckets[tab as keyof typeof buckets] || []).filter((r: any) => r.type === t).length]);

  let rows = (buckets[tab as keyof typeof buckets] || []) as any[];
  if (typeFilter !== 'All') rows = rows.filter(r => r.type === typeFilter);
  if (search.trim()) {
    const q = search.toLowerCase();
    rows = rows.filter(r => `${r.empName} ${r.empId} ${r.id}`.toLowerCase().includes(q));
  }

  const sel = rows.find(r => r.id === selId) || rows[0];
  const assignedCount = buckets['Assigned to me'].length;

  const approve = async (item: any) => {
    try {
      const apiMap: Record<string, string> = {
        'update-request': `/api/employees/update-requests/${item.raw.id}`,
        'probation': `/api/employees/probation`,
        'transfer': `/api/employees/transfer`,
        'termination': `/api/employees/termination`,
        'resignation': `/api/employees/resignation`,
      };
      const url = apiMap[item.apiType];
      if (!url) { toast('Unknown request type', 'red'); return; }
      const res = await fetch(apiUrl(url), {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ id: item.raw.id, action: 'approve', comments: 'Approved' }),
      });
      const d = await res.json();
      if (d.error) { toast(d.error, 'red'); }
      else { toast(`${item.id} approved`); setItems(items.filter(r => r.id !== item.id)); }
    } catch (e: any) { toast('Failed: ' + (e.message || ''), 'red'); }
  };

  const reject = async (item: any, comments: string) => {
    try {
      const apiMap: Record<string, string> = {
        'update-request': `/api/employees/update-requests/${item.raw.id}`,
        'probation': `/api/employees/probation`,
        'transfer': `/api/employees/transfer`,
        'termination': `/api/employees/termination`,
        'resignation': `/api/employees/resignation`,
      };
      const url = apiMap[item.apiType];
      if (!url) { toast('Unknown request type', 'red'); return; }
      const res = await fetch(apiUrl(url), {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ id: item.raw.id, action: 'reject', comments }),
      });
      const d = await res.json();
      if (d.error) { toast(d.error, 'red'); }
      else { toast(`${item.id} rejected`, 'blue'); setItems(items.filter(r => r.id !== item.id)); }
    } catch (e: any) { toast('Failed: ' + (e.message || ''), 'red'); }
  };

  return (
    <div className="content-in">
      <PageHeader icon="inbox" title="My Approvals"
        sub="One queue for every employee lifecycle request routed to you"
        actions={<>
          <Btn icon="list" onClick={() => router.push('/employees/approval-history')}>Approval History</Btn>
          <SearchBox placeholder="Search request ID, employee…" w={250} value={search} onChange={(e: any) => setSearch(e.target.value)} />
        </>} />
      <div className="stats4">
        <Stat label="Awaiting my action" value={assignedCount} tone="amber" sub="Current approver" />
        <Stat label="All pending" value={buckets['All pending'].length} tone="red" />
        <Stat label="Completed" value={buckets['Completed'].length} tone="green" />
        <Stat label="Coming my way" value={buckets['Upcoming'].length} tone="blue" sub="At earlier levels" />
      </div>
      <Tabs tabs={Object.keys(buckets).map(k => [k, buckets[k as keyof typeof buckets].length])} value={tab} onChange={(t: any) => { setTab(t); setSelId(null); }} />
      {/* Type filter chips */}
      <div className="tchips" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
        <span className={`chip ${typeFilter === 'All' ? 'on' : ''}`} style={{ cursor: 'pointer', padding: '4px 12px', borderRadius: 6, fontSize: 12, border: '1px solid #e2e8f0', background: typeFilter === 'All' ? '#16a34a' : '#fff', color: typeFilter === 'All' ? '#fff' : '#475569' }} onClick={() => setTypeFilter('All')}>All types</span>
        {typeCounts.map(([t, n]: any) => (
          <span key={t} style={{ cursor: 'pointer', padding: '4px 12px', borderRadius: 6, fontSize: 12, border: '1px solid #e2e8f0', background: typeFilter === t ? '#16a34a' : '#fff', color: typeFilter === t ? '#fff' : '#475569', opacity: n === 0 ? 0.5 : 1 }} onClick={() => setTypeFilter(t)}>
            {t} <b style={{ marginLeft: 4 }}>{n}</b>
          </span>
        ))}
      </div>
      {loading ? (
        <Card><div className="p4 center muted" style={{ padding: 40, textAlign: 'center' }}>
          <span className="spin" style={{ display: 'inline-block', marginRight: 8 }} />Loading approval requests…
        </div></Card>
      ) : rows.length === 0 ? (
        <Card><div style={{ padding: 60, textAlign: 'center' }}>
          <Icon name="check" size={28} style={{ color: '#16a34a', marginBottom: 8 }} />
          <h2 style={{ fontSize: 18, marginBottom: 4 }}>Nothing here</h2>
          <p className="muted xs">No {typeFilter !== 'All' ? typeFilter.toLowerCase() + ' ' : ''}requests in "{tab}".</p>
        </div></Card>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: '380px 1fr', gap: 16 }}>
          {/* Left: request list */}
          <Card pad={false}>
            <div style={{ maxHeight: 600, overflowY: 'auto' }}>
              {rows.map((r: any) => (
                <div key={r.id} onClick={() => setSelId(r.id)} style={{ display: 'flex', gap: 10, padding: '12px 16px', cursor: 'pointer', borderBottom: '1px solid #f1f5f9', background: sel && sel.id === r.id ? '#f0fdf4' : 'transparent', borderLeft: sel && sel.id === r.id ? '3px solid #16a34a' : '3px solid transparent' }}>
                  <Avatar name={r.empName} size={34} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <b style={{ fontSize: 13 }}>{r.empName}</b>
                      <span style={{ fontSize: 10, color: '#94a3b8', fontFamily: 'monospace' }}>{r.id}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4 }}>
                      <Badge tone={TYPE_META[r.type]?.tone || 'gray'}>{r.type}</Badge>
                      <Status s={r.status} />
                    </div>
                    <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 4 }}>{r.empId} · {r.raisedOn}</div>
                  </div>
                </div>
              ))}
            </div>
          </Card>
          {/* Right: detail */}
          {sel && (
            <ApprovalDetail key={sel.id} item={sel} onApprove={() => approve(sel)} onReject={(c: string) => reject(sel, c)} />
          )}
        </div>
      )}
    </div>
  );
}

function ApprovalDetail({ item, onApprove, onReject }: any) {
  const [mode, setMode] = useState<string | null>(null);
  const [comments, setComments] = useState('');
  const r = item;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <Card>
        <div style={{ display: 'flex', gap: 14, alignItems: 'center', marginBottom: 16 }}>
          <Avatar name={r.empName} size={46} />
          <div style={{ flex: 1 }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <h2 style={{ fontSize: 18, margin: 0 }}>{r.empName}</h2>
              <Badge tone={TYPE_META[r.type]?.tone || 'gray'}>{r.type}</Badge>
            </div>
            <div style={{ fontSize: 12, color: '#94a3b8' }}>{r.empId} · {r.empDesig} · {r.empDept}</div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontFamily: 'monospace', fontSize: 13, fontWeight: 700 }}>{r.id}</div>
            <div style={{ fontSize: 11, color: '#94a3b8' }}>Raised {r.raisedOn} by {r.raisedBy}</div>
          </div>
        </div>
        {/* Summary */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12, marginBottom: 16 }}>
          {r.summary.map(([k, v]: any) => (
            <div key={k} style={{ padding: 10, background: '#f8fafc', borderRadius: 8 }}>
              <small style={{ color: '#94a3b8', fontSize: 11 }}>{k}</small>
              <b style={{ display: 'block', fontSize: 13 }}>{v}</b>
            </div>
          ))}
        </div>
        <Section title="Reason / Justification">
          <div style={{ padding: 12, background: '#f8fafc', borderRadius: 8, fontStyle: 'italic', fontSize: 13, color: '#475569' }}>{r.reason}</div>
        </Section>
        {/* Actions */}
        {r.status === 'Pending' && (
          <div style={{ marginTop: 16 }}>
            {!mode ? (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="muted xs">You are the current approver</span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <Btn icon="x" onClick={() => setMode('reject')}>Reject</Btn>
                  <Btn variant="primary" icon="check" onClick={() => setMode('approve')}>Approve</Btn>
                </div>
              </div>
            ) : (
              <div style={{ padding: 16, border: '1px solid #e2e8f0', borderRadius: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 12 }}>
                  <b style={{ fontSize: 14 }}>{mode === 'approve' ? 'Approve request' : 'Reject request'}</b>
                  <Btn small variant="ghost" icon="x" onClick={() => { setMode(null); setComments(''); }} />
                </div>
                <Field label={mode === 'reject' ? 'Rejection remarks (mandatory)' : 'Comments (optional)'} req={mode === 'reject'}>
                  <Textarea rows={3} value={comments} onChange={(e: any) => setComments(e.target.value)} placeholder={mode === 'reject' ? 'Explain why — shared with employee and logged' : 'Visible in approval history'} />
                </Field>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 12 }}>
                  <span className="muted xs">{mode === 'approve' ? 'Request moves to next level or completes' : 'Request closes and employee is notified'}</span>
                  <Btn variant={mode === 'reject' ? 'default' : 'primary'} icon={mode === 'approve' ? 'check' : 'x'} disabled={mode === 'reject' && comments.trim().length < 5} onClick={() => {
                    if (mode === 'reject' && comments.trim().length < 5) { toast('Rejection remarks need at least 5 characters', 'red'); return; }
                    if (mode === 'approve') onApprove();
                    else onReject(comments);
                    setMode(null); setComments('');
                  }}>{mode === 'approve' ? 'Confirm approval' : 'Confirm rejection'}</Btn>
                </div>
              </div>
            )}
          </div>
        )}
      </Card>
      {/* Approval chain */}
      <Card title="Approval chain" sub={`${r.stages.length} level${r.stages.length !== 1 ? 's' : ''}`}>
        <Timeline items={r.stages.map((s: any, i: number) => ({
          t: `Level ${i + 1}: ${s.name}`,
          s: s.approvers.map((a: any) => `${a.name} · ${a.status}`).join(', '),
          state: s.approvers.some((a: any) => a.status === 'pending') ? (i === r.curLevel ? 'cur' : '') : (s.approvers.every((a: any) => a.status === 'approved') ? 'done' : ''),
        }))} />
      </Card>
    </div>
  );
}
