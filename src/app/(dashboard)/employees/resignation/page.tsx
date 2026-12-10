'use client';
import { useState, useEffect } from 'react';
import {
  Icon, Btn, PageHeader, Card, Field, Input, Select, Textarea, Grid,
  Section, Radio, Check, Dropzone, Timeline, LockedInput, toast, getAuthHeaders,
  apiUrl, useEmployeeOptions,
} from '@/components/emp-ui';
import '../emp-styles.css';

const EXIT_Q = [
  { q: 'What is the main reason you are leaving?', type: 'chips', opts: ['Better opportunity', 'Compensation', 'Career growth', 'Higher studies', 'Relocation', 'Personal / Family', 'Work-life balance', 'Manager relationship'], multi: true },
  { q: 'How satisfied were you with your role overall?', type: 'scale' },
  { q: 'How would you rate support from your manager?', type: 'scale' },
  { q: 'Would you recommend us as a place to work?', type: 'chips', opts: ['Yes', 'Maybe', 'No'] },
  { q: 'Would you consider rejoining in future?', type: 'chips', opts: ['Yes', 'Maybe', 'No'] },
];

function ExitQuestion({ n, item, val, set }: any) {
  return (
    <div className="q-card">
      <h5><span>{n}</span>{item.q}</h5>
      {item.type === 'scale' ? (
        <div className="scale">
          {[1, 2, 3, 4, 5].map(x => (
            <i key={x} className={val === x ? 'on' : ''} onClick={() => set(x)}>{x}</i>
          ))}
        </div>
      ) : (
        <div className="chips">
          {item.opts.map((o: string) => {
            const on = item.multi ? (val || []).includes(o) : val === o;
            return (
              <span key={o} className={`chip ${on ? 'on' : ''}`} onClick={() =>
                set(item.multi ? (on ? val.filter((x: string) => x !== o) : [...(val || []), o]) : o)
              }>{o}</span>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Donut({ data, size = 120 }: any) {
  const tot = data.reduce((a: number, d: any) => a + d[1], 0) || 1;
  const r = 46, c = 2 * Math.PI * r;
  // Pre-compute arc lengths + cumulative offsets so we don't mutate state during render.
  const arcs = data.reduce((acc: any[], [l, v, col]: any) => {
    const len = c * v / tot;
    const prev = acc.length ? acc[acc.length - 1].offsetEnd : 0;
    acc.push({ l, col, len, offset: -prev });
    return acc;
  }, []).map((a: any) => ({ ...a, offsetEnd: -a.offset + a.len }));
  return (
    <div className="donut-wrap">
      <svg width={size} height={size} viewBox="0 0 120 120" style={{ transform: 'rotate(-90deg)' }}>
        <circle cx="60" cy="60" r={r} fill="none" stroke="#eef2f0" strokeWidth="16" />
        {arcs.map((a: any) => (
          <circle key={a.l} className="arc" cx="60" cy="60" r={r} fill="none"
            stroke={a.col} strokeWidth="16" strokeDasharray={`${a.len} ${c}`} strokeDashoffset={a.offset}
            style={{ '--len': a.len }} />
        ))}
      </svg>
      <div className="legend">
        {data.map(([l, v, col]: any) => (
          <span key={l}>
            <i style={{ background: col }} />{l}
            <b className="muted" style={{ marginLeft: 'auto', paddingLeft: 10 }}>{Math.round(v / tot * 100)}%</b>
          </span>
        ))}
      </div>
    </div>
  );
}

export default function ResignationPage() {
  const [ans, setAns] = useState<any>({});
  const [ownEmp, setOwnEmp] = useState<any>(null);
  const { empOptions } = useEmployeeOptions();

  useEffect(() => {
    fetch(apiUrl('/api/employees?own=1&limit=1'), { headers: getAuthHeaders() })
      .then(r => r.json())
      .then(d => {
        const list = d.employees || d.data || [];
        if (Array.isArray(list) && list.length > 0) setOwnEmp(list[0]);
        else if (list && !Array.isArray(list)) setOwnEmp(list);
      })
      .catch(() => {});
  }, []);

  const done = Object.keys(ans).filter(k => ans[k] && (!Array.isArray(ans[k]) || ans[k].length)).length;

  const ownName = ownEmp ? `${(ownEmp.firstName || '').trim()} ${(ownEmp.lastName || '').trim()}`.trim() : '';
  const ownId = ownEmp?.employeeId || ownEmp?.id || '';
  const ownOpt = ownName && ownId ? `${ownName} · ${ownId}` : '';
  const dept = ownEmp?.department?.name || ownEmp?.department || '';
  const desig = ownEmp?.designation?.title || ownEmp?.designation || '';
  const mgrName = ownEmp?.reportingManager
    ? `${(ownEmp.reportingManager.firstName || '').trim()} ${(ownEmp.reportingManager.lastName || '').trim()}`.trim()
    : '';

  const reasons = [['Career growth', 9], ['Compensation', 7], ['Better opportunity', 6], ['Work-life balance', 3], ['Relocation', 2], ['Higher studies', 1]];
  const months = [['Jul', 2], ['Aug', 1], ['Sep', 3], ['Oct', 2], ['Nov', 4], ['Dec', 1]];

  const submit = async () => {
    try {
      await fetch('/api/employees/resignation', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ survey: ans, employeeId: ownId }),
      });
    } catch { /* noop */ }
    toast('Resignation submitted · Recruitment notified for backfill');
  };

  return (
    <div className="content-in">
      <PageHeader icon="logout" title="Apply Resignation"
        sub="Submit a resignation with a short exit survey — responses feed the attrition dashboard and Recruitment"
        actions={<span className="link-chip"><Icon name="link" size={12} />Linked to Recruitment · backfill auto-raised</span>} />
      <div className="cols-2-1">
        <Card>
          <Section title="Employee Details">
            <Grid cols={3}>
              <Field label="Employee" req span={2}>
                <Select options={empOptions} value={ownOpt} placeholder="Select employee" />
              </Field>
              <Field label="Employee ID"><LockedInput value={ownId} /></Field>
              <Field label="Department"><Input value={dept} readOnly className="inp ro" /></Field>
              <Field label="Designation"><Input value={desig} readOnly className="inp ro" /></Field>
              <Field label="Reporting Manager"><Input value={mgrName} readOnly className="inp ro" /></Field>
            </Grid>
          </Section>
          <Section title="Resignation Details">
            <Grid cols={3}>
              <Field label="Resignation Date" req><Input type="date" /></Field>
              <Field label="Notice Period (days)" hint="As per policy"><LockedInput value={ownEmp?.noticePeriod ? String(ownEmp.noticePeriod) + ' days' : ''} /></Field>
              <Field label="Last Working Day" hint="Auto-calculated"><LockedInput value="" /></Field>
              <Field label="Request Notice Buyout?"><Radio options={['No', 'Yes']} /></Field>
              <Field label="Preferred Last Working Day" hint="Needs HR approval"><Input type="date" /></Field>
              <Field label="Personal Email (post-exit)" req><Input placeholder="your.email@example.com" /></Field>
            </Grid>
          </Section>
          <Section title="Quick exit survey" sub="5 short questions · takes under a minute"
            right={<span className="muted xs"><b style={{ color: '#15803d' }}>{done}</b>/5 answered</span>}>
            <div className="bar" style={{ marginBottom: 14 }}><i style={{ width: `${done / 5 * 100}%`, animation: 'none' }} /></div>
            {EXIT_Q.map((q, k) => (
              <ExitQuestion key={k} n={k + 1} item={q} val={ans[k]} set={(v: any) => setAns({ ...ans, [k]: v })} />
            ))}
            <Field label="Anything else you'd like to share? (optional)"><Textarea rows={2} /></Field>
          </Section>
          <Section title="Attachments"><Dropzone label="Upload signed resignation letter (optional)" /></Section>
          <Section title="Declaration">
            <Check label="I confirm that the information is accurate and I will complete all handover formalities before the last working day." />
          </Section>
          <div className="ffoot">
            <span className="muted xs">On approval: notice tracker starts & backfill request goes to Recruitment</span>
            <div className="row g8">
              <Btn>Cancel</Btn>
              <Btn variant="primary" icon="check" onClick={submit}>Submit Resignation</Btn>
            </div>
          </div>
        </Card>
        <div className="stack">
          <Card title="Exit insights" sub="Last 6 months · 28 responses">
            <div className="muted xs strong" style={{ marginBottom: 8 }}>TOP REASONS</div>
            {reasons.map(([l, v]) => (
              <div key={l} className="hbar">
                <span>{l}</span>
                <div className="bar"><i style={{ width: `${(v as number) / 9 * 100}%` }} /></div>
                <b>{v}</b>
              </div>
            ))}
          </Card>
          <Card title="Would rejoin?">
            <Donut data={[['Yes', 14, '#22c55e'], ['Maybe', 9, '#f59e0b'], ['No', 5, '#ef4444']]} />
          </Card>
          <Card title="Resignations by month">
            <div className="vbars">
              {months.map(([m, v]) => (
                <div key={m} className="vbar">
                  <b className="xs">{v}</b>
                  <i style={{ height: `${(v as number) / 4 * 80}%` }} />
                  <span>{m}</span>
                </div>
              ))}
            </div>
            <div className="row jb mt16">
              <span className="muted xs">Avg. satisfaction</span>
              <b>3.6 / 5</b>
            </div>
          </Card>
          <Card title="Approval Flow">
            <Timeline items={[
              { t: 'Submitted by employee', s: 'Pending submission', state: 'cur' },
              { t: 'Reporting Manager', s: 'Pending' },
              { t: 'HR Review', s: 'Pending' },
              { t: 'Recruitment backfill', s: 'Auto-raised on approval' },
              { t: 'Exit Clearance & F&F', s: 'IT, Admin, Finance, Payroll' },
            ]} />
          </Card>
        </div>
      </div>
    </div>
  );
}
