'use client';
import { useState, useEffect, useMemo } from 'react';
import {
  Icon, Avatar, Btn, PageHeader, Card, Select, SearchBox, toast, getAuthHeaders, apiUrl,
} from '@/components/emp-ui';
import '../emp-styles.css';

const DEPARTMENTS = ['Management', 'Operations', 'Quality Assurance', 'Software Development', 'Human Resources', 'Finance'];
const BRANCHES = ['Hyderabad HQ', 'Bengaluru', 'Pune', 'Chennai', 'Remote'];

function fmtName(e: any): string {
  return e.name || `${e.firstName || ''} ${e.lastName || ''}`.trim() || '—';
}

function OrgNode({ e, reportees, children }: any) {
  const name = fmtName(e);
  return (
    <li>
      <div className="onode">
        <Avatar name={name} size={36} />
        <div>
          <b>{name}</b>
          <span>{e.designation?.title || e.designation || e.desig || '—'}</span>
          <em>{e.department?.name || e.department || e.dept || ''}</em>
        </div>
        {reportees > 0 && <i className="ocount">{reportees}</i>}
      </div>
      {children && <ul>{children}</ul>}
    </li>
  );
}

export default function OrgChartPage() {
  const [zoom, setZoom] = useState(1);
  const [mode, setMode] = useState<'Hierarchy' | 'Department'>('Hierarchy');
  const [emps, setEmps] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(apiUrl('/api/employees?limit=100'), { headers: getAuthHeaders() })
      .then(r => r.json())
      .then(d => {
        setEmps(d.employees || d.data || d.items || []);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  const byManager = useMemo(() => {
    const map = new Map<string, any[]>();
    emps.forEach(e => {
      const mgrId = e.reportingManagerId || '_root_';
      if (!map.has(mgrId)) map.set(mgrId, []);
      map.get(mgrId)!.push(e);
    });
    return map;
  }, [emps]);

  const build = (e: any): any => {
    const kids = emps.filter(x => x.reportingManagerId === e.id);
    if (!kids.length) return <OrgNode key={e.id} e={e} reportees={0} />;
    return (
      <OrgNode key={e.id} e={e} reportees={kids.length}>
        {kids.map(build)}
      </OrgNode>
    );
  };

  const roots = byManager.get('_root_') || emps.filter(e => !e.reportingManagerId);

  const deptList = useMemo(() => {
    const map = new Map<string, any[]>();
    emps.forEach(e => {
      const d = e.department?.name || e.department || 'Uncategorised';
      if (!map.has(d)) map.set(d, []);
      map.get(d)!.push(e);
    });
    return Array.from(map.entries()).slice(0, 6);
  }, [emps]);

  return (
    <div className="content-in">
      <PageHeader icon="org" title="Org Chart"
        sub="Visual reporting structure across the organization"
        actions={<>
          <div className="seg">
            {(['Hierarchy', 'Department'] as const).map(v => (
              <button key={v} className={mode === v ? 'on' : ''} onClick={() => setMode(v)}>{v}</button>
            ))}
          </div>
          <Btn icon="download" onClick={() => toast('Exporting PNG')}>Export PNG</Btn>
        </>} />
      <Card pad={false}>
        <div className="toolbar">
          <SearchBox placeholder="Find a person…" />
          <Select options={DEPARTMENTS} placeholder="All departments" />
          <Select options={BRANCHES} placeholder="All branches" />
          <div className="f1" />
          <Btn small icon="zoomOut" onClick={() => setZoom(Math.max(.6, zoom - .1))} />
          <span className="xs muted mono">{Math.round(zoom * 100)}%</span>
          <Btn small icon="zoomIn" onClick={() => setZoom(Math.min(1.3, zoom + .1))} />
        </div>
        <div className="org-wrap">
          {loading ? (
            <div className="p4 center muted" style={{ padding: '60px', textAlign: 'center' }}>
              <span className="spin" style={{ display: 'inline-block', marginRight: 8 }} />Loading org chart…
            </div>
          ) : emps.length === 0 ? (
            <div className="p4 center muted" style={{ padding: '60px', textAlign: 'center' }}>
              <Icon name="org" size={26} style={{ opacity: 0.4, marginBottom: 8 }} />
              <div>No employees to build an org chart.</div>
            </div>
          ) : mode === 'Hierarchy' ? (
            <div className="org" style={{ transform: `scale(${zoom})` }}>
              <ul>{roots.map(build)}</ul>
            </div>
          ) : (
            <div className="org-depts">
              {deptList.map(([d, list]) => (
                <div key={d} className="odept">
                  <h4>{d}<span>{list.length}</span></h4>
                  {list.map(e => (
                    <div key={e.id} className="ev">
                      <Avatar name={fmtName(e)} size={28} />
                      <div>
                        <b>{fmtName(e)}</b>
                        <span>{e.designation?.title || e.designation || '—'}</span>
                      </div>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
