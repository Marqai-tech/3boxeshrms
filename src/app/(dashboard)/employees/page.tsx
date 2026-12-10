'use client';
import { useState, useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import {
  Icon, Avatar, Badge, Status, Btn, PageHeader, Card, Field, Input, Select, Grid,
  Tabs, Table, EmpCell, SearchBox, toast, getAuthHeaders, apiUrl, useCompanyOptions,
} from '@/components/emp-ui';
import './emp-styles.css';

function statusLabel(s: string): string {
  const v = (s || '').toLowerCase();
  if (v.includes('probation')) return 'Probation';
  if (v.includes('notice') || v.includes('resign')) return 'Notice Period';
  if (v.includes('active') || v.includes('on_leave')) return 'Active';
  if (v.includes('inactive') || v.includes('terminated') || v.includes('separated')) return 'Inactive';
  return 'Active';
}

function fmtDate(d: any): string {
  if (!d) return '—';
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return String(d);
  return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export default function EmployeeListPage() {
  const router = useRouter();
  const [view, setView] = useState<'Table' | 'Cards'>('Table');
  const [tab, setTab] = useState('All');
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [deptFilter, setDeptFilter] = useState('');
  const [branchFilter, setBranchFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const { departments, branches } = useCompanyOptions();

  useEffect(() => {
    fetch(apiUrl('/api/employees?limit=100'), { headers: getAuthHeaders() })
      .then(r => r.json())
      .then(d => {
        const list = d.employees || d.data || d.items || [];
        setRows(list);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  const norm = useMemo(() => rows.map((e: any) => {
    const name = e.name || `${e.firstName || ''} ${e.lastName || ''}`.trim() || '—';
    return {
      id: e.id,
      _id: e.employeeId || e.employeeCode || e.id || '',
      name,
      dept: e.department?.name || e.department || '—',
      desig: e.designation?.title || e.designation || '—',
      branch: e.branch?.name || e.branch || e.location || '—',
      type: e.employeeType || e.type || 'Full-time',
      status: statusLabel(e.status || 'Active'),
      doj: fmtDate(e.dateOfJoining || e.doj || e.joiningDate),
      mgr: e.reportingManager ? `${e.reportingManager.firstName || ''} ${e.reportingManager.lastName || ''}`.trim() : (e.manager || '—'),
      email: e.email || e.officialEmail || '',
    };
  }), [rows]);

  const counts = useMemo(() => ({
    All: norm.length,
    Active: norm.filter(e => e.status === 'Active').length,
    Probation: norm.filter(e => e.status === 'Probation').length,
    'Notice Period': norm.filter(e => e.status === 'Notice Period').length,
  }), [norm]);

  const filtered = useMemo(() => {
    let r = norm;
    if (tab !== 'All') r = r.filter(e => e.status === tab);
    if (deptFilter) r = r.filter(e => e.dept === deptFilter);
    if (branchFilter) r = r.filter(e => e.branch === branchFilter);
    if (typeFilter) r = r.filter(e => e.type === typeFilter);
    if (search.trim()) {
      const q = search.toLowerCase();
      r = r.filter(e => `${e.name} ${e._id} ${e.email} ${e.desig}`.toLowerCase().includes(q));
    }
    return r;
  }, [norm, tab, search, deptFilter, branchFilter, typeFilter]);

  return (
    <div className="content-in">
      <PageHeader icon="users" title="Employee List"
        sub="Directory of all employees across branches and departments"
        actions={<>
          <Btn icon="download" onClick={() => toast('Export started')}>Export</Btn>
          <Btn icon="upload" onClick={() => router.push('/employees/bulk-import')}>Import</Btn>
          <Btn variant="primary" icon="userPlus" onClick={() => router.push('/employees/add')}>Add Employee</Btn>
        </>} />
      <Tabs tabs={[
        ['All', counts.All],
        ['Active', counts.Active],
        ['Probation', counts.Probation],
        ['Notice Period', counts['Notice Period']],
      ]} value={tab} onChange={setTab} />
      <Card pad={false}>
        <div className="toolbar">
          <SearchBox placeholder="Search by name, ID, email…" value={search} onChange={(e: any) => setSearch(e.target.value)} />
          <div className="sel">
            <select className="inp" value={deptFilter} onChange={(e: any) => setDeptFilter(e.target.value)}>
              <option value="">Department</option>
              {departments.map((d: string) => <option key={d} value={d}>{d}</option>)}
            </select>
            <Icon name="down" size={14} />
          </div>
          <div className="sel">
            <select className="inp" value={branchFilter} onChange={(e: any) => setBranchFilter(e.target.value)}>
              <option value="">Branch</option>
              {branches.map((b: string) => <option key={b} value={b}>{b}</option>)}
            </select>
            <Icon name="down" size={14} />
          </div>
          <div className="sel">
            <select className="inp" value={typeFilter} onChange={(e: any) => setTypeFilter(e.target.value)}>
              <option value="">Employment type</option>
              {['Full-time', 'Part-time', 'Contract', 'Intern'].map(t => <option key={t} value={t}>{t}</option>)}
            </select>
            <Icon name="down" size={14} />
          </div>
          {(deptFilter || branchFilter || typeFilter) && (
            <Btn small variant="ghost" icon="x" onClick={() => { setDeptFilter(''); setBranchFilter(''); setTypeFilter(''); }}>Clear</Btn>
          )}
          <div className="f1" />
          <div className="seg">
            {(['Table', 'Cards'] as const).map(v => (
              <button key={v} className={view === v ? 'on' : ''} onClick={() => setView(v)}>{v}</button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="p4 center muted" style={{ padding: '40px', textAlign: 'center' }}>
            <span className="spin" style={{ display: 'inline-block', marginRight: 8 }} />
            Loading employees…
          </div>
        ) : filtered.length === 0 ? (
          <div className="p4 center muted" style={{ padding: '40px', textAlign: 'center' }}>
            <Icon name="users" size={26} style={{ opacity: 0.4, marginBottom: 8 }} />
            <div>No employees found.</div>
            <div className="muted xs">Try adjusting filters or add a new employee.</div>
          </div>
        ) : view === 'Cards' ? (
          <div className="ecards">
            {filtered.map(e => (
              <div key={e.id} className="ecard" onClick={() => router.push(`/employees/${e.id}`)}>
                <Avatar name={e.name} size={48} />
                <b>{e.name}</b>
                <span className="muted xs">{e.desig}</span>
                <div className="row g6 mt8"><Badge>{e.dept}</Badge></div>
                <div className="ecard-f">
                  <span><Icon name="building" size={12} />{e.branch}</span>
                  <Status s={e.status} />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <Table cols={[
            { k: 'c', h: '', w: 30, r: () => <span className="cbx" /> },
            { k: 'n', h: 'Employee', r: (e: any) => <EmpCell e={e} /> },
            { k: 'dept', h: 'Department' },
            { k: 'branch', h: 'Branch' },
            { k: 'mgr', h: 'Manager' },
            { k: 'type', h: 'Type' },
            { k: 'doj', h: 'Joined' },
            { k: 's', h: 'Status', r: (e: any) => <Status s={e.status} /> },
            { k: 'x', h: '', align: 'right', r: (e: any) => (
              <div className="row g6" onClick={(ev: any) => ev.stopPropagation()}>
                <Btn small variant="ghost" icon="edit" onClick={() => router.push(`/employees/${e.id}`)}>Edit</Btn>
                <Btn small variant="ghost" icon="eye" onClick={() => router.push(`/employees/${e.id}`)}>View</Btn>
              </div>
            )},
          ]} rows={filtered} onRow={(e: any) => router.push(`/employees/${e.id}`)} />
        )}
        <div className="pager">
          <span className="muted xs">Showing {filtered.length} of {norm.length}</span>
          <div className="row g6">
            <Btn small icon="left" />
            <Btn small variant="primary">1</Btn>
            <Btn small icon="right" />
          </div>
        </div>
      </Card>
    </div>
  );
}
