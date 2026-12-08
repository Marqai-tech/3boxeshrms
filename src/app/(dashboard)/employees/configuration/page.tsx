'use client';
import { useState, useEffect } from 'react';
import { PageHeader, Card, Table, Btn, Status, Avatar, SearchBox, Tabs } from '@/components/emp-ui';
import toast from 'react-hot-toast';

function getAuthHeaders() { const t = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null; return { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) }; }

export default function Page() {
  const [tab, setTab] = useState('All');
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  useEffect(() => {
    fetch('/api/employees/configuration?limit=50', { headers: getAuthHeaders() })
      .then(r => r.json()).then(d => { setItems(d.data || d.employees || d.items || []); setLoading(false); })
      .catch(() => setLoading(false));
  }, []);

  const filtered = items.filter(i => JSON.stringify(i).toLowerCase().includes(search.toLowerCase()));

  return (
    <>
      <PageHeader title="Employee Configuration" sub="Configure employee module settings"
        actions={<Btn variant="primary" onClick={() => toast('Action triggered')}>New Employee Configuration</Btn>} />
      <Tabs tabs={[['All', items.length], ['Pending', 0], ['Completed', 0]]} value={tab} onChange={setTab} />
      <Card pad={false}>
        <div className="toolbar"><SearchBox placeholder="Search..." value={search} onChange={(e: any) => setSearch(e.target.value)} /></div>
        <Table cols={[
          { k: 'n', h: 'Employee', r: (r: any) => <div className="row g8"><Avatar name={(r.firstName || '') + ' ' + (r.lastName || '')} size={28} /><div><div className="strong">{r.firstName} {r.lastName}</div><div className="muted xs">{r.employeeId || ''}</div></div></div> },
          { k: 'dept', h: 'Department', r: (r: any) => r.department?.name || '---' },
          { k: 'date', h: 'Date', r: (r: any) => r.createdAt ? new Date(r.createdAt).toLocaleDateString() : '---' },
          { k: 's', h: 'Status', r: (r: any) => <Status s={r.status || 'Pending'} /> },
          { k: 'a', h: '', align: 'right', r: () => <Btn small variant="ghost" onClick={() => toast('Details opened')}>View</Btn> },
        ]} rows={filtered} />
        {loading && <div className="p4 center muted">Loading...</div>}
        {!loading && filtered.length === 0 && <div className="p4 center muted">No records found</div>}
      </Card>
    </>
  );
}
