'use client';
import { useState, useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import {
  Icon, Avatar, Badge, Status, Btn, PageHeader, Card, Field, Input, Select,
  Table, SearchBox, Tabs, Stat, toast, getAuthHeaders, apiUrl,
} from '@/components/emp-ui';
import '../emp-styles.css';

function fmtDate(d: any): string {
  if (!d) return '—';
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return String(d);
  return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function fmtDateTime(d: any): string {
  if (!d) return '—';
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return String(d);
  return dt.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

const TYPE_META: Record<string, { ic: string; tone: string }> = {
  'Resignation': { ic: 'logout', tone: 'red' },
  'Transfer': { ic: 'transfer', tone: 'blue' },
  'Termination': { ic: 'userX', tone: 'red' },
  'Probation Confirmation': { ic: 'userCheck', tone: 'green' },
  'Probation Extension': { ic: 'clock', tone: 'amber' },
  'Profile Update': { ic: 'edit', tone: 'gray' },
};

export default function ApprovalHistoryPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState('All');
  const [typeFilter, setTypeFilter] = useState('All');

  useEffect(() => {
    const h = getAuthHeaders();
    // Fetch all lifecycle requests (both pending and completed)
    Promise.all([
      fetch(apiUrl('/api/employees/update-requests?scope=all&limit=200'), { headers: h }).then(r => r.json()).catch(() => ({ requests: [] })),
      fetch(apiUrl('/api/employees/probation?limit=200'), { headers: h }).then(r => r.json()).catch(() => ({ probations: [] })),
      fetch(apiUrl('/api/employees/transfer?limit=200'), { headers: h }).then(r => r.json()).catch(() => ({ transfers: [] })),
      fetch(apiUrl('/api/employees/termination?limit=200'), { headers: h }).then(r => r.json()).catch(() => ({ terminations: [] })),
      fetch(apiUrl('/api/employees/resignation?limit=200'), { headers: h }).then(r => r.json()).catch(() => ({ resignations: [] })),
    ]).then(([updReq, prob, trf, term, res]) => {
      const all: any[] = [];
      const makeRow = (id: string, type: string, status: string, empName: string, empId: string, dept: string, desig: string, raisedBy: string, raisedOn: string, decision: string, decidedBy: string, decidedOn: string, comments: string, reason: string) => ({
        id, type, status, empName, empId, dept, desig, raisedBy, raisedOn, decision, decidedBy, decidedOn, comments, reason,
      });

      // Profile Update Requests
      (updReq.requests || []).forEach((r: any) => {
        const emp = r.employee || {};
        const steps = r.approvalSteps || [];
        const decidedStep = steps.find((s: any) => s.action);
        all.push(makeRow(
          r.id || '—', 'Profile Update', r.status || 'Pending',
          `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || '—',
          emp.employeeId || '',
          emp.department?.name || '—', emp.designation?.title || '—',
          emp.firstName || '—', fmtDate(r.createdAt),
          decidedStep?.action || (r.status === 'Approved' ? 'Approved' : r.status === 'Rejected' ? 'Rejected' : '—'),
          decidedStep?.approverName || r.reviewer || '—',
          decidedStep?.actedAt ? fmtDateTime(decidedStep.actedAt) : '—',
          decidedStep?.comments || r.reviewerComment || '—',
          r.reason || r.fieldName || '—',
        ));
      });

      // Probation
      (prob.probations || []).forEach((r: any) => {
        const emp = r.employee || {};
        all.push(makeRow(
          r.id || '—', r.status === 'extended' ? 'Probation Extension' : 'Probation Confirmation',
          r.status === 'pending' ? 'Pending' : r.status === 'confirmed' ? 'Approved' : r.status === 'rejected' ? 'Rejected' : 'Pending',
          `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || r.employeeName || '—',
          emp.employeeId || r.employeeCode || '',
          emp.department?.name || '—', emp.designation?.title || '—',
          r.submittedBy || '—', fmtDate(r.createdAt),
          r.status === 'confirmed' ? 'Approved' : r.status === 'rejected' ? 'Rejected' : '—',
          r.approvedBy || '—', r.decisionDate ? fmtDate(r.decisionDate) : '—',
          r.rejectionReason || r.notes || '—',
          r.recommendation || '—',
        ));
      });

      // Transfer
      (trf.transfers || []).forEach((r: any) => {
        all.push(makeRow(
          r.id || '—', 'Transfer',
          r.status === 'pending' ? 'Pending' : r.status === 'approved' ? 'Approved' : r.status === 'rejected' ? 'Rejected' : 'Pending',
          r.employeeName || `${r.employee?.firstName || ''} ${r.employee?.lastName || ''}`.trim() || '—',
          r.employeeCode || r.employee?.employeeId || '',
          r.newDepartment || r.department || '—', r.newDesignation || r.designation || '—',
          r.submittedBy || '—', fmtDate(r.createdAt || r.transferDate),
          r.status === 'approved' ? 'Approved' : r.status === 'rejected' ? 'Rejected' : '—',
          r.approvedBy || '—', r.decisionDate ? fmtDate(r.decisionDate) : '—',
          r.approvalComments || '—', r.reason || r.transferReason || '—',
        ));
      });

      // Termination
      (term.terminations || []).forEach((r: any) => {
        all.push(makeRow(
          r.id || '—', 'Termination',
          r.status === 'pending' ? 'Pending' : r.status === 'approved' ? 'Approved' : r.status === 'rejected' ? 'Rejected' : 'Pending',
          r.employeeName || `${r.employee?.firstName || ''} ${r.employee?.lastName || ''}`.trim() || '—',
          r.employeeCode || r.employee?.employeeId || '',
          r.department || '—', r.designation || '—',
          r.submittedBy || '—', fmtDate(r.createdAt || r.terminationDate),
          r.status === 'approved' ? 'Approved' : r.status === 'rejected' ? 'Rejected' : '—',
          r.approvedBy || '—', r.decisionDate ? fmtDate(r.decisionDate) : '—',
          r.approvalComments || '—', r.detailedReason || r.reasonCategory || '—',
        ));
      });

      // Resignation
      (res.resignations || []).forEach((r: any) => {
        all.push(makeRow(
          r.id || '—', 'Resignation',
          r.status === 'pending' ? 'Pending' : r.status === 'approved' ? 'Approved' : r.status === 'rejected' ? 'Rejected' : 'Pending',
          r.employeeName || `${r.employee?.firstName || ''} ${r.employee?.lastName || ''}`.trim() || '—',
          r.employeeCode || r.employee?.employeeId || '',
          r.department || '—', r.designation || '—',
          r.employeeName || '—', fmtDate(r.createdAt || r.resignationDate),
          r.status === 'approved' ? 'Approved' : r.status === 'rejected' ? 'Rejected' : '—',
          r.approvedBy || '—', r.decisionDate ? fmtDate(r.decisionDate) : '—',
          r.rejectionReason || '—', r.detailedReason || r.reasonCategory || '—',
        ));
      });

      // Sort by date descending (most recent first)
      all.sort((a, b) => new Date(b.raisedOn).getTime() - new Date(a.raisedOn).getTime());
      setItems(all);
      setLoading(false);
    }).catch(() => setLoading(false));
  }, []);

  const counts = useMemo(() => ({
    All: items.length,
    Approved: items.filter(r => r.status === 'Approved' || r.decision === 'Approved').length,
    Rejected: items.filter(r => r.status === 'Rejected' || r.decision === 'Rejected').length,
    Pending: items.filter(r => r.status === 'Pending').length,
  }), [items]);

  const types = useMemo(() => {
    const set = new Set(items.map(r => r.type));
    return ['All', ...Array.from(set)];
  }, [items]);

  const filtered = useMemo(() => {
    let r = items;
    if (tab !== 'All') r = r.filter(x => tab === 'Approved' ? (x.status === 'Approved' || x.decision === 'Approved') : tab === 'Rejected' ? (x.status === 'Rejected' || x.decision === 'Rejected') : x.status === 'Pending');
    if (typeFilter !== 'All') r = r.filter(x => x.type === typeFilter);
    if (search.trim()) {
      const q = search.toLowerCase();
      r = r.filter(x => `${x.empName} ${x.empId} ${x.id} ${x.type}`.toLowerCase().includes(q));
    }
    return r;
  }, [items, tab, typeFilter, search]);

  return (
    <div className="content-in">
      <PageHeader icon="list" title="Approval History"
        sub="Complete audit trail of every approval decision across all lifecycle requests"
        actions={<>
          <Btn icon="download" onClick={() => toast('Exporting approval history…')}>Export</Btn>
          <Btn icon="inbox" onClick={() => router.push('/employees/my-approvals')}>Back to My Approvals</Btn>
        </>} />

      <div className="stats4">
        <Stat label="Total Requests" value={counts.All} />
        <Stat label="Approved" value={counts.Approved} tone="green" />
        <Stat label="Rejected" value={counts.Rejected} tone="red" />
        <Stat label="Pending" value={counts.Pending} tone="amber" />
      </div>

      <Tabs tabs={[
        ['All', counts.All],
        ['Pending', counts.Pending],
        ['Approved', counts.Approved],
        ['Rejected', counts.Rejected],
      ]} value={tab} onChange={setTab} />

      <Card pad={false}>
        <div className="toolbar">
          <SearchBox placeholder="Search employee, ID, request…" value={search} onChange={(e: any) => setSearch(e.target.value)} />
          <div className="sel">
            <select className="inp" value={typeFilter} onChange={(e: any) => setTypeFilter(e.target.value)}>
              {types.map(t => <option key={t} value={t}>{t === 'All' ? 'All types' : t}</option>)}
            </select>
            <Icon name="down" size={14} />
          </div>
          <div className="f1" />
        </div>

        {loading ? (
          <div style={{ padding: 40, textAlign: 'center' }}>
            <span className="spin" style={{ display: 'inline-block', marginRight: 8 }} />Loading approval history…
          </div>
        ) : filtered.length === 0 ? (
          <div style={{ padding: 60, textAlign: 'center' }}>
            <Icon name="list" size={28} style={{ opacity: 0.3, marginBottom: 8 }} />
            <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 4 }}>No approval records</div>
            <div className="muted xs">Approval decisions will appear here once requests are approved or rejected.</div>
          </div>
        ) : (
          <Table cols={[
            { k: 'id', h: 'Request ID', r: (r: any) => <span className="mono xs strong">{r.id}</span>, w: 120 },
            { k: 'type', h: 'Type', r: (r: any) => <Badge tone={TYPE_META[r.type]?.tone || 'gray'}>{r.type}</Badge> },
            { k: 'empName', h: 'Employee', r: (r: any) => (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <Avatar name={r.empName} size={24} />
                <div>
                  <div className="strong sm">{r.empName}</div>
                  <div className="muted xs">{r.empId}</div>
                </div>
              </div>
            ) },
            { k: 'dept', h: 'Department', r: (r: any) => <span className="xs">{r.dept}</span> },
            { k: 'raisedBy', h: 'Raised By', r: (r: any) => <span className="xs">{r.raisedBy}</span> },
            { k: 'raisedOn', h: 'Raised On', r: (r: any) => <span className="mono xs">{r.raisedOn}</span> },
            { k: 'decision', h: 'Decision', r: (r: any) => (
              <Badge tone={r.decision === 'Approved' ? 'green' : r.decision === 'Rejected' ? 'red' : 'gray'}>
                {r.decision || 'Pending'}
              </Badge>
            ) },
            { k: 'decidedBy', h: 'Decided By', r: (r: any) => <span className="xs">{r.decidedBy}</span> },
            { k: 'decidedOn', h: 'Decided On', r: (r: any) => <span className="mono xs">{r.decidedOn}</span> },
            { k: 'comments', h: 'Comments', r: (r: any) => <span className="muted xs" style={{ maxWidth: 200, display: 'inline-block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.comments}</span> },
          ]} rows={filtered} />
        )}

        <div className="pager">
          <span className="muted xs">Showing {filtered.length} of {items.length} records</span>
        </div>
      </Card>
    </div>
  );
}
