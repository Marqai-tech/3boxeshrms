'use client';
import { useState, useEffect, useMemo } from 'react';
import {
  Icon, Status, Btn, PageHeader, Card, Field, Input, Select, Textarea, Grid,
  Section, Radio, Tabs, Stat, Table, EmpCell, FormFooter, toast, getAuthHeaders, apiUrl,
  useEmployeeOptions,
} from '@/components/emp-ui';
import '../emp-styles.css';

function fmtDate(d: any): string {
  if (!d) return '—';
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return String(d);
  return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function daysTo(d: any): number {
  if (!d) return 0;
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return 0;
  const diff = Math.ceil((dt.getTime() - Date.now()) / 86400000);
  return diff < 0 ? 0 : diff;
}

export default function ProbationPage() {
  const [tab, setTab] = useState('Due for Review');
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState<any>(null);
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const { managers } = useEmployeeOptions();

  useEffect(() => {
    fetch(apiUrl('/api/employees/probation?limit=50'), { headers: getAuthHeaders() })
      .then(r => r.json())
      .then(d => {
        const list = d.probations || d.data || d.probation || d.items || [];
        setItems(list);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  const rows = useMemo(() => items.map((p: any) => {
    const emp = p.employee || p;
    const start = fmtDate(p.probationStart || p.startDate || p.createdAt);
    const end = fmtDate(p.probationEnd || p.endDate);
    const days = daysTo(p.probationEnd || p.endDate);
    return {
      e: {
        name: emp.name || `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || '—',
        id: emp.employeeId || emp.id || '',
        desig: emp.designation?.title || emp.designation || '—',
      },
      start, end, days,
      s: p.status || (days <= 0 ? 'Pending' : 'Scheduled'),
      score: p.score || '—',
      raw: p,
    };
  }), [items]);

  const counts = {
    due: rows.filter(r => r.days <= 30).length,
    all: rows.length,
    confirmed: rows.filter(r => ['Confirmed', 'confirmed'].includes(r.s)).length,
    extended: rows.filter(r => ['Extended', 'extended'].includes(r.s)).length,
  };

  const openRow = (r: any) => { setPick(r); setOpen(true); };

  const pickName = pick?.e?.name || '';
  const pickDesig = pick?.e?.desig || '';

  return (
    <div className="content-in">
      <PageHeader icon="clock" title="Probation"
        sub="Track probation periods, run evaluations, confirm or extend employees"
        actions={<Btn icon="settings" onClick={() => toast('Open probation policy')}>Probation Policy</Btn>} />
      <div className="stats4">
        <Stat label="On Probation" value={counts.all} />
        <Stat label="Due in 30 days" value={counts.due} tone="amber" />
        <Stat label="Confirmed (YTD)" value={counts.confirmed} tone="green" />
        <Stat label="Extended" value={counts.extended} tone="purple" />
      </div>
      <Card title="Confirmation workflow" sub="Probation review pipeline" style={{ marginBottom: 16 }}>
        <div className="pstep">
          {[
            ['Probation ends', 'Auto-trigger · T-15 days', 'done'],
            ['Manager evaluation', 'Reporting Manager', 'done'],
            ['HR review', 'HR Business Partner', 'cur'],
            ['Confirmation letter', 'Auto-generated', ''],
            ['Status → Confirmed', 'Notice period → 60 days', ''],
          ].map(([t, sub, st], i) => (
            <div key={t} className={st}>
              <span>{st === 'done' ? <Icon name="check" size={13} stroke={3} /> : i + 1}</span>
              <b>{t}</b><small>{sub}</small>
            </div>
          ))}
        </div>
        <div className="row jb">
          <span className="muted xs">If extended, the workflow restarts with the new end date. If not confirmed, it routes to Termination.</span>
          <div className="row g8">
            <Btn small onClick={() => toast('Probation extended by 1 month', 'blue')}>Extend</Btn>
            <Btn small variant="primary" icon="check" onClick={() => toast('Confirmed · letter generated & emailed')}>HR Approve & Confirm</Btn>
          </div>
        </div>
      </Card>
      <Tabs tabs={[
        ['Due for Review', counts.due],
        ['All on Probation', counts.all],
        ['Confirmed', counts.confirmed],
        ['Extended', counts.extended],
        ['Terminated', 0],
      ]} value={tab} onChange={setTab} />
      <div className={open ? 'cols-split wide' : ''}>
        <Card pad={false}>
          {loading ? (
            <div className="p4 center muted" style={{ padding: '40px', textAlign: 'center' }}>
              <span className="spin" style={{ display: 'inline-block', marginRight: 8 }} />Loading probation records…
            </div>
          ) : rows.length === 0 ? (
            <div className="p4 center muted" style={{ padding: '40px', textAlign: 'center' }}>
              <Icon name="clock" size={26} style={{ opacity: 0.4, marginBottom: 8 }} />
              <div>No probation records.</div>
              <div className="muted xs">Employees on probation will appear here.</div>
            </div>
          ) : (
            <Table cols={[
              { k: 'e', h: 'Employee', r: (r: any) => <EmpCell e={r.e} /> },
              { k: 'start', h: 'Start' },
              { k: 'end', h: 'End' },
              { k: 'days', h: 'Days Left', r: (r: any) => <span className={r.days < 15 ? 'txt-red strong' : ''}>{r.days}</span> },
              { k: 's', h: 'Status', r: (r: any) => <Status s={r.s} /> },
            ]} rows={rows} onRow={openRow} />
          )}
        </Card>
        {open && (
          <Card title="Probation Evaluation" sub={pick ? `${pickName} · ${pickDesig}` : 'Select an employee'}
            actions={<Btn small variant="ghost" icon="x" onClick={() => setOpen(false)} />}>
            {pick ? (<>
              <Grid cols={3}>
                <Field label="Probation Start"><Input value={pick.start} readOnly className="inp ro" /></Field>
                <Field label="Probation End"><Input value={pick.end} readOnly className="inp ro" /></Field>
                <Field label="Evaluator" req><Select options={managers} placeholder="Select evaluator" /></Field>
              </Grid>
              <Section title="Performance Ratings" sub="1 = Poor · 5 = Excellent">
                {['Job Knowledge', 'Quality of Work', 'Productivity', 'Communication', 'Teamwork', 'Attendance & Punctuality', 'Learning Ability'].map((c) => (
                  <div key={c} className="rate-row">
                    <span>{c}</span>
                    <div className="rate">
                      {[1, 2, 3, 4, 5].map(n => <i key={n}>{n}</i>)}
                    </div>
                  </div>
                ))}
              </Section>
              <Section title="Recommendation"><Grid cols={2}>
                <Field label="Outcome" req span={2}><Radio options={['Confirm', 'Extend Probation', 'Terminate']} /></Field>
                <Field label="Confirmation Date" req><Input type="date" /></Field>
                <Field label="Extend By" hint="If extending"><Select options={['1 month', '2 months', '3 months']} /></Field>
                <Field label="Strengths" span={2}><Textarea placeholder="Key strengths observed" /></Field>
                <Field label="Areas of Improvement" span={2}><Textarea /></Field>
                <Field label="Revise CTC on confirmation?"><Radio options={['No', 'Yes']} /></Field>
                <Field label="New CTC"><Input placeholder="—" /></Field>
              </Grid></Section>
              <FormFooter primary="Submit to HR" note="Evaluation goes to HR for final approval" />
            </>) : (
              <div className="muted sm empty-note" style={{ padding: 32, textAlign: 'center' }}>
                <Icon name="info" size={18} style={{ opacity: 0.4, marginBottom: 8 }} />
                <div>Select an employee from the list to run their probation evaluation.</div>
              </div>
            )}
          </Card>
        )}
      </div>
    </div>
  );
}
