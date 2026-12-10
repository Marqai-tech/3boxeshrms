'use client';
import { useState, useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import {
  Icon, Avatar, Badge, Status, Btn, PageHeader, Card, Table, EmpCell, SearchBox, toast, getAuthHeaders, apiUrl, useCompanyOptions,
} from '@/components/emp-ui';
import '../emp-styles.css';

function fmtName(e: any): string {
  return e.name || `${e.firstName || ''} ${e.lastName || ''}`.trim() || '—';
}

export default function ManagementListPage() {
  const router = useRouter();
  const [search, setSearch] = useState('');
  const [all, setAll] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [deptFilter, setDeptFilter] = useState('');
  const [branchFilter, setBranchFilter] = useState('');
  const [levelFilter, setLevelFilter] = useState('');
  const { departments, branches } = useCompanyOptions();

  useEffect(() => {
    fetch(apiUrl('/api/employees?limit=200'), { headers: getAuthHeaders() })
      .then(r => r.json())
      .then(d => {
        const list = d.employees || d.data || d.items || [];
        setAll(list);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  const rows = useMemo(() => {
    const mgmtRoles = ['manager', 'admin', 'tenant_admin', 'ceo', 'hr_admin', 'super_admin'];
    const reportMgrIds = new Set<string>();
    const current = all.filter(e => ['active', 'on_leave', 'Active'].includes(e.status || ''));
    current.forEach(e => { if (e.reportingManagerId) reportMgrIds.add(e.reportingManagerId); });
    let base = current.filter(e => e.isManagement === true || (e.user && mgmtRoles.includes(e.user.role)) || reportMgrIds.has(e.id));
    
    // Apply filters
    if (deptFilter) base = base.filter(e => (e.department?.name || e.department || '') === deptFilter);
    if (branchFilter) base = base.filter(e => (e.branch?.name || e.branch || '') === branchFilter);
    if (levelFilter) base = base.filter(e => {
      const lvl = e.grade || e.level || 'L' + (e.user && mgmtRoles.includes(e.user.role) ? '2' : '3');
      return lvl === levelFilter;
    });
    if (search.trim()) {
      const q = search.toLowerCase();
      base = base.filter(e => {
        const nm = fmtName(e).toLowerCase();
        return nm.includes(q) || (e.employeeId || '').toLowerCase().includes(q) ||
          (e.department?.name || '').toLowerCase().includes(q);
      });
    }
    return base.map(e => {
      const reports = current.filter(x => x.reportingManagerId === e.id);
      return {
        id: e.id,
        name: fmtName(e),
        _id: e.employeeId || e.employeeCode || e.id || '',
        desig: e.designation?.title || e.designation || '—',
        dept: e.department?.name || e.department || '—',
        level: e.grade || e.level || 'L' + (e.user && mgmtRoles.includes(e.user.role) ? '2' : '3'),
        branch: e.branch?.name || e.branch || '—',
        mgr: e.reportingManager ? fmtName(e.reportingManager) : '—',
        reports: reports.length,
        reportees: reports.slice(0, 4).map(r => fmtName(r)),
      };
    });
  }, [all, search, deptFilter, branchFilter, levelFilter]);

  const total = rows.length;

  return (
    <div className="content-in">
      <PageHeader icon="briefcase" title="Management List"
        sub="Managers and leadership with team span and reporting structure"
        actions={<>
          <Btn icon="download" onClick={() => toast('Export started')}>Export</Btn>
          <Btn variant="primary" icon="plus" onClick={() => router.push('/employees/add')}>Assign Manager Role</Btn>
        </>} />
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
            <select className="inp" value={levelFilter} onChange={(e: any) => setLevelFilter(e.target.value)}>
              <option value="">Level</option>
              {['L1', 'L2', 'L3'].map(l => <option key={l} value={l}>{l}</option>)}
            </select>
            <Icon name="down" size={14} />
          </div>
          {(deptFilter || branchFilter || levelFilter) && (
            <Btn small variant="ghost" icon="x" onClick={() => { setDeptFilter(''); setBranchFilter(''); setLevelFilter(''); }}>Clear</Btn>
          )}
          <div className="f1" />
        </div>
        {loading ? (
          <div className="p4 center muted" style={{ padding: '40px', textAlign: 'center' }}>
            <span className="spin" style={{ display: 'inline-block', marginRight: 8 }} />
            Loading management list…
          </div>
        ) : total === 0 ? (
          <div className="p4 center muted" style={{ padding: '40px', textAlign: 'center' }}>
            <Icon name="briefcase" size={26} style={{ opacity: 0.4, marginBottom: 8 }} />
            <div>No management employees found.</div>
            <div className="muted xs">Designate employees as management or assign manager roles.</div>
          </div>
        ) : (
          <Table cols={[
            { k: 'n', h: 'Manager', r: (e: any) => <EmpCell e={e} /> },
            { k: 'dept', h: 'Department' },
            { k: 'level', h: 'Level', r: (e: any) => <Badge tone="purple">{e.level}</Badge> },
            { k: 'reports', h: 'Direct Reports', r: (e: any) => (
              <div className="row g4">
                {e.reportees.map((n: string, i: number) => <Avatar key={i} name={n} size={22} />)}
                <span className="muted xs ml4">{e.reports}</span>
              </div>
            ) },
            { k: 'span', h: 'Total Span', r: (e: any) => <b>{e.reports}</b> },
            { k: 'mgr', h: 'Reports To' },
            { k: 'branch', h: 'Branch' },
            { k: 'x', h: '', align: 'right', r: (e: any) => (
              <div className="row g6" onClick={(ev: any) => ev.stopPropagation()}>
                <Btn small variant="ghost" icon="edit" onClick={() => router.push(`/employees/${e.id}`)}>Edit</Btn>
                <Btn small variant="ghost" icon="eye" onClick={() => router.push(`/employees/${e.id}`)}>View</Btn>
              </div>
            )},
          ]} rows={rows} onRow={(e: any) => router.push(`/employees/${e.id}`)} />
        )}
        <div className="pager">
          <span className="muted xs">Showing {total} of {total}</span>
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
