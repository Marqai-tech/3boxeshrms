'use client';
import { useState, useEffect, useMemo } from 'react';
import {
  Icon, Btn, PageHeader, Card, Select, Grid, Stat, Table, toast, getAuthHeaders, apiUrl,
} from '@/components/emp-ui';
import '../emp-styles.css';

const REPORT_TYPES = [
  ['Headcount Report', 'Current employee headcount by department, branch, and designation', 'users'],
  ['Department Analytics', 'Department-wise employee distribution, vacancies, and budget utilization', 'chart'],
  ['Demographics Report', 'Employee demographics including age, gender, and tenure distribution', 'users'],
  ['Turnover Analysis', 'Employee turnover rates, reasons, and trends over time', 'trend'],
  ['Attrition Report', 'Detailed attrition metrics with prediction indicators', 'userMinus'],
  ['Joiners & Leavers', 'Monthly joiners vs leavers comparison with net gain/loss', 'rejoin'],
  ['Probation Report', 'Employees on probation, completion dates, and performance tracking', 'clock'],
  ['Login Activity', 'Employee login activity, last access times, and account security status', 'shield'],
];
const DEPARTMENTS = ['Management', 'Operations', 'Quality Assurance', 'Software Development', 'Human Resources', 'Finance'];
const BRANCHES = ['Hyderabad HQ', 'Bengaluru', 'Pune', 'Chennai', 'Remote'];

function statusLabel(s: string): string {
  const v = (s || '').toLowerCase();
  if (v.includes('probation')) return 'Probation';
  if (v.includes('notice') || v.includes('resign')) return 'Notice Period';
  if (v.includes('active') || v.includes('on_leave')) return 'Active';
  return 'Active';
}

export default function ReportsPage() {
  const [r, setR] = useState(0);
  const [emps, setEmps] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(apiUrl('/api/employees?limit=100'), { headers: getAuthHeaders() })
      .then(res => res.json())
      .then(d => {
        setEmps(d.employees || d.data || d.items || []);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  const months = ['Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov'], j = [1, 2, 0, 3, 1, 2], l = [0, 1, 1, 0, 1, 1];

  const deptRows = useMemo(() => {
    const map = new Map<string, number>();
    emps.forEach(e => {
      const d = e.department?.name || e.department || 'Uncategorised';
      map.set(d, (map.get(d) || 0) + 1);
    });
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [emps]);

  const total = emps.length;
  const active = emps.filter(e => statusLabel(e.status) === 'Active').length;
  const probation = emps.filter(e => statusLabel(e.status) === 'Probation').length;

  return (
    <div className="content-in">
      <PageHeader icon="file" title="Employee Reports"
        sub="Real-time workforce analytics and reporting"
        actions={<>
          <Select options={['This Month', 'Last Month', 'This Quarter', 'This Year', 'Custom range']} defaultValue="This Month" />
          <span className="exp csv" onClick={() => toast('Exporting CSV')}>CSV</span>
          <span className="exp xls" onClick={() => toast('Exporting Excel')}>Excel</span>
          <span className="exp pdf" onClick={() => toast('Exporting PDF')}>PDF</span>
        </>} />
      <div className="rgrid">
        {REPORT_TYPES.map(([t, d, ic], i) => (
          <div key={t} className={`rcard ${r === i ? 'on' : ''}`} onClick={() => setR(i)}>
            <span className="ric"><Icon name={ic} size={17} /></span>
            <b>{t}</b>
            <p>{d}</p>
          </div>
        ))}
      </div>
      <Card title={<>{REPORT_TYPES[r][0]} <small className="muted">(this month)</small></>}
        actions={<><Select options={DEPARTMENTS} placeholder="All departments" /><Select options={BRANCHES} placeholder="All branches" /></>}>
        {loading ? (
          <div className="p4 center muted" style={{ padding: '40px', textAlign: 'center' }}>
            <span className="spin" style={{ display: 'inline-block', marginRight: 8 }} />Loading report…
          </div>
        ) : r === 5 ? (
          <>
            <div className="stats4">
              <Stat label="Joiners" value="9" tone="green" />
              <Stat label="Leavers" value="4" tone="red" />
              <Stat label="Net Change" value="+5" tone="blue" />
              <Stat label="Attrition Rate" value="6.1%" tone="amber" />
            </div>
            <div className="jl-chart">
              {months.map((m, i) => (
                <div key={m} className="jl-col">
                  <div className="jl-bars">
                    <i className="g" style={{ height: j[i] * 36 }} />
                    <i className="r" style={{ height: l[i] * 36 }} />
                  </div>
                  <span>{m}</span>
                </div>
              ))}
            </div>
          </>
        ) : (
          <>
            <div className="stats4">
              <Stat label="Total" value={total || '—'} />
              <Stat label="Active" value={active} tone="green" />
              <Stat label="On Probation" value={probation} tone="amber" />
              <Stat label="Departments" value={deptRows.length} tone="blue" />
            </div>
            {deptRows.length === 0 ? (
              <div className="p4 center muted" style={{ padding: '40px', textAlign: 'center' }}>No data available.</div>
            ) : (
              <Table cols={[
                { k: 0, h: 'Department', r: (x: any) => <b>{x[0]}</b> },
                { k: 1, h: 'Count' },
                { k: 2, h: 'Share', r: (x: any) => (
                  <div className="row g8">
                    <div className="bar" style={{ width: 160 }}><i style={{ width: `${total ? x[1] / total * 100 : 0}%` }} /></div>
                    <span className="xs muted">{total ? Math.round(x[1] / total * 100) : 0}%</span>
                  </div>
                ) },
              ]} rows={deptRows} />
            )}
          </>
        )}
      </Card>
    </div>
  );
}
