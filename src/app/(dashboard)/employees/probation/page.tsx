'use client';
import { useState, useEffect, useMemo } from 'react';
import {
  Icon, Status, Btn, PageHeader, Card, Field, Input, Select, Textarea, Grid,
  Section, Radio, Tabs, Stat, Table, EmpCell, toast, getAuthHeaders, apiUrl,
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
  const [actionLoading, setActionLoading] = useState(false);
  const [outcome, setOutcome] = useState('Confirm');
  const [confirmDate, setConfirmDate] = useState('');
  const [extendBy, setExtendBy] = useState('1 month');
  const [strengths, setStrengths] = useState('');
  const [improvements, setImprovements] = useState('');
  const { managers } = useEmployeeOptions();

  const reload = () => {
    setLoading(true);
    fetch(apiUrl('/api/employees/probation?limit=50'), { headers: getAuthHeaders() })
      .then(r => r.json())
      .then(d => {
        const list = d.probations || d.data || d.probation || d.items || [];
        setItems(list);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  };

  useEffect(() => { reload(); }, []);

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

  // Submit probation decision to API
  const submitDecision = async () => {
    if (!pick?.raw) return;
    const prob = pick.raw;
    const empId = prob.employeeId || prob.employee?.id || prob.id;
    if (!empId) { toast('Cannot find employee ID', 'red'); return; }

    setActionLoading(true);
    try {
      const decision = outcome === 'Confirm' ? 'confirm' : outcome === 'Extend Probation' ? 'extend' : 'terminate';
      const body: any = {
        employeeId: empId,
        decision,
        effectiveDate: confirmDate || new Date().toISOString().split('T')[0],
        strengths: strengths || undefined,
        areasOfImprovement: improvements || undefined,
      };
      if (decision === 'extend') {
        body.extendByMonths = parseInt(extendBy) || 1;
      }

      const res = await fetch(apiUrl('/api/employees/probation'), {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (data.error) {
        toast(data.error, 'red');
      } else {
        toast(outcome === 'Confirm' ? 'Employee confirmed · letter generated' :
              outcome === 'Extend Probation' ? `Probation extended by ${extendBy}` :
              'Routed to termination');
        setOpen(false);
        setPick(null);
        reload();
      }
    } catch (e: any) {
      toast('Failed: ' + (e.message || 'error'), 'red');
    }
    setActionLoading(false);
  };

  // Quick confirm/extend from the table row
  const quickAction = async (r: any, action: 'confirm' | 'extend') => {
    const empId = r.raw.employeeId || r.raw.employee?.id || r.raw.id;
    if (!empId) { toast('Cannot find employee ID', 'red'); return; }
    setActionLoading(true);
    try {
      const res = await fetch(apiUrl('/api/employees/probation'), {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          employeeId: empId,
          decision: action,
          effectiveDate: new Date().toISOString().split('T')[0],
        }),
      });
      const data = await res.json();
      if (data.error) {
        toast(data.error, 'red');
      } else {
        toast(action === 'confirm' ? `${r.e.name} confirmed` : `Probation extended for ${r.e.name}`);
        reload();
      }
    } catch (e: any) {
      toast('Failed: ' + (e.message || 'error'), 'red');
    }
    setActionLoading(false);
  };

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
              { k: 'act', h: '', align: 'right', r: (r: any) => (
                <div className="row g6" onClick={(e: any) => e.stopPropagation()}>
                  <Btn small disabled={actionLoading} onClick={() => quickAction(r, 'extend')}>Extend</Btn>
                  <Btn small variant="primary" icon="check" disabled={actionLoading} onClick={() => quickAction(r, 'confirm')}>Confirm</Btn>
                </div>
              )},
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
                <Field label="Days Left"><Input value={String(pick.days)} readOnly className="inp ro" /></Field>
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
                <Field label="Outcome" req span={2}>
                  <div className="radios">
                    {['Confirm', 'Extend Probation', 'Terminate'].map(o => (
                      <span key={o} className={`rad ${outcome === o ? 'on' : ''}`} onClick={() => setOutcome(o)}><i />{o}</span>
                    ))}
                  </div>
                </Field>
                <Field label="Effective Date" req><Input type="date" value={confirmDate} onChange={(e: any) => setConfirmDate(e.target.value)} /></Field>
                {outcome === 'Extend Probation' && (
                  <Field label="Extend By">
                    <div className="sel">
                      <select className="inp" value={extendBy} onChange={(e: any) => setExtendBy(e.target.value)}>
                        {['1 month', '2 months', '3 months'].map(o => <option key={o}>{o}</option>)}
                      </select>
                      <Icon name="down" size={14} />
                    </div>
                  </Field>
                )}
                <Field label="Strengths" span={2}><Textarea value={strengths} onChange={(e: any) => setStrengths(e.target.value)} placeholder="Key strengths observed" /></Field>
                <Field label="Areas of Improvement" span={2}><Textarea value={improvements} onChange={(e: any) => setImprovements(e.target.value)} /></Field>
              </Grid></Section>
              <div className="ffoot">
                <span className="muted xs">{outcome === 'Confirm' ? 'Confirmation letter auto-generated & emailed' : outcome === 'Extend Probation' ? 'Probation end date extended · workflow restarts' : 'Routes to Termination module'}</span>
                <div className="row g8">
                  <Btn onClick={() => setOpen(false)}>Cancel</Btn>
                  <Btn variant="primary" icon="check" disabled={actionLoading || !confirmDate} onClick={submitDecision}>{actionLoading ? 'Submitting...' : 'Submit Decision'}</Btn>
                </div>
              </div>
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
