'use client';
import { useState, useEffect, useMemo } from 'react';
import {
  Icon, Avatar, Badge, Btn, PageHeader, Card, Input, Select, Table, SearchBox, toast, getAuthHeaders, apiUrl,
} from '@/components/emp-ui';
import '../emp-styles.css';

function fmtDate(d: any): string {
  if (!d) return '—';
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return String(d);
  return dt.toLocaleString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}

export default function EditLogPage() {
  const [search, setSearch] = useState('');
  const [logs, setLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(apiUrl('/api/super-admin/audit-logs?module=employees&limit=50'), { headers: getAuthHeaders() })
      .then(r => r.json())
      .then(d => {
        const list = d.logs || d.data || d.auditLogs || d.items || [];
        setLogs(list);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  const rows = useMemo(() => logs.map((l: any) => [
    fmtDate(l.timestamp || l.createdAt || l.date),
    l.changedBy || l.actorName || l.actor || l.user?.name || 'System',
    l.employeeName || l.targetName || l.employee || '—',
    l.section || l.module || l.category || 'Employee',
    l.field || l.fieldName || '—',
    l.oldValue ?? l.old ?? '—',
    l.newValue ?? l.new ?? '—',
    l.source || l.action || l.changeSource || 'Manual',
  ]), [logs]);

  const filtered = useMemo(() => {
    if (!search.trim()) return rows;
    const q = search.toLowerCase();
    return rows.filter(r => r.some(c => String(c).toLowerCase().includes(q)));
  }, [rows, search]);

  return (
    <div className="content-in">
      <PageHeader icon="edit" title="Edit Log"
        sub="Complete audit trail of changes made to employee records"
        actions={<Btn icon="download" onClick={() => toast('Export started')}>Export Log</Btn>} />
      <Card pad={false}>
        <div className="toolbar">
          <SearchBox placeholder="Search employee, field…" value={search} onChange={(e: any) => setSearch(e.target.value)} />
          <Select options={['Personal', 'Job', 'Employment', 'Bank Details', 'Payroll']} placeholder="All sections" />
          <Select options={['Manual', 'Update Request', 'Bulk Import', 'Self Service', 'Resignation']} placeholder="All sources" />
          <Input type="date" defaultValue="2026-11-01" style={{ width: 150 }} />
          <span className="muted">to</span>
          <Input type="date" style={{ width: 150 }} />
        </div>
        {loading ? (
          <div className="p4 center muted" style={{ padding: '40px', textAlign: 'center' }}>
            <span className="spin" style={{ display: 'inline-block', marginRight: 8 }} />Loading edit log…
          </div>
        ) : filtered.length === 0 ? (
          <div className="p4 center muted" style={{ padding: '40px', textAlign: 'center' }}>
            <Icon name="edit" size={26} style={{ opacity: 0.4, marginBottom: 8 }} />
            <div>No audit entries found.</div>
            <div className="muted xs">Employee record changes will be logged here.</div>
          </div>
        ) : (
          <Table cols={[
            { k: 0, h: 'Timestamp', r: (r: any) => <span className="mono xs">{r[0]}</span> },
            { k: 1, h: 'Changed By', r: (r: any) => <div className="row g8"><Avatar name={r[1]} size={24} />{r[1]}</div> },
            { k: 2, h: 'Employee', r: (r: any) => <span className="strong">{r[2]}</span> },
            { k: 3, h: 'Section', r: (r: any) => <Badge>{r[3]}</Badge> },
            { k: 4, h: 'Field' },
            { k: 5, h: 'Old Value', r: (r: any) => <s className="muted">{r[5]}</s> },
            { k: 6, h: 'New Value', r: (r: any) => <span className="new-v">{r[6]}</span> },
            { k: 7, h: 'Source', r: (r: any) => (
              <Badge tone={r[7] === 'Manual' ? 'blue' : r[7] === 'Bulk Import' ? 'purple' : 'gray'}>{r[7]}</Badge>
            ) },
          ]} rows={filtered} />
        )}
        <div className="pager">
          <span className="muted xs">Showing 1–{filtered.length} of {filtered.length} entries</span>
          <div className="row g6">
            <Btn small icon="left" />
            <Btn small variant="primary">1</Btn>
            <Btn small>2</Btn>
            <Btn small>3</Btn>
            <Btn small icon="right" />
          </div>
        </div>
      </Card>
    </div>
  );
}
