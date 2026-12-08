'use client';
import { useState, useEffect } from 'react';
import { PageHeader, Card, Table, Btn, Avatar, Badge, SearchBox, Select, Input } from '@/components/emp-ui';

function getAuthHeaders() { const t = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null; return { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) }; }

export default function EditLogPage() {
  const [logs, setLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  useEffect(() => {
    fetch('/api/employees/edit-log?limit=50', { headers: getAuthHeaders() }).then(r => r.json()).then(d => { setLogs(d.logs || d.data || []); setLoading(false); }).catch(() => setLoading(false));
  }, []);

  const filtered = logs.filter(l => JSON.stringify(l).toLowerCase().includes(search.toLowerCase()));

  return (
    <>
      <PageHeader title="Edit Log" sub="Complete audit trail of changes made to employee records"
        actions={<Btn onClick={() => toast('Exporting…')}>Export Log</Btn>} />
      <Card pad={false}>
        <div className="toolbar">
          <SearchBox placeholder="Search employee, field…" value={search} onChange={(e: any) => setSearch(e.target.value)} />
          <Select options={['Personal', 'Job', 'Employment', 'Bank Details', 'Payroll']} placeholder="All sections" />
          <Select options={['Manual', 'Update Request', 'Bulk Import', 'Self Service']} placeholder="All sources" />
        </div>
        <Table cols={[
          { k: 'ts', h: 'Timestamp', r: (r: any) => <span className="mono xs">{r.timestamp || r.createdAt || '—'}</span> },
          { k: 'by', h: 'Changed By', r: (r: any) => <div className="row g8"><Avatar name={r.changedBy || r.user || 'System'} size={24} />{r.changedBy || r.user || 'System'}</div> },
          { k: 'emp', h: 'Employee', r: (r: any) => <span className="strong">{r.employeeName || r.employee || '—'}</span> },
          { k: 'sec', h: 'Section', r: (r: any) => <Badge>{r.section || '—'}</Badge> },
          { k: 'field', h: 'Field', r: (r: any) => r.field || '—' },
          { k: 'old', h: 'Old Value', r: (r: any) => <s className="muted">{r.oldValue || r.old || '—'}</s> },
          { k: 'new', h: 'New Value', r: (r: any) => <span className="new-v">{r.newValue || r.new || '—'}</span> },
          { k: 'src', h: 'Source', r: (r: any) => <Badge tone={r.source === 'Manual' ? 'blue' : 'gray'}>{r.source || '—'}</Badge> },
        ]} rows={filtered} />
        {loading && <div className="p4 center muted">Loading…</div>}
        {!loading && filtered.length === 0 && <div className="p4 center muted">No entries</div>}
        <div className="pager"><span className="muted xs">Showing {filtered.length} entries</span></div>
      </Card>
    </>
  );
}

function toast(msg: string) { if (typeof window !== 'undefined') import('react-hot-toast').then(t => t.default.success(msg)); }
