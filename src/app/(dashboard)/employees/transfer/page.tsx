'use client';
import { useState, useEffect } from 'react';
import {
  Icon, Avatar, Badge, Btn, PageHeader, Card, Field, Input, Select, Textarea, Grid,
  Section, Radio, Check, Timeline, toast, getAuthHeaders, apiUrl,
} from '@/components/emp-ui';
import '../emp-styles.css';

const DEPARTMENTS = ['Management', 'Operations', 'Quality Assurance', 'Software Development', 'Human Resources', 'Finance'];
const BRANCHES = ['Hyderabad HQ', 'Bengaluru', 'Pune', 'Chennai', 'Remote'];
const DESIGNATIONS = ['Engineering Manager', 'Operations Manager', 'QA Lead', 'Senior Developer', 'Frontend Developer', 'Backend Developer', 'QA Analyst', 'Automation Engineer', 'Operations Executive', 'Logistics Coordinator'];
const MANAGERS = ['Madhuri N', 'Rohan Kulkarni', 'Priya Sharma', 'Aarav Mehta'];

export default function TransferPage() {
  const [type, setType] = useState('Inter-company');
  const [newCo, setNewCo] = useState('Acme Global Inc.');
  const [rp, setRp] = useState<any>({ 'Sneha Reddy': 'Imran Shaikh', 'Vikram Iyer': 'Kavya Joshi' });
  const [transfers, setTransfers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(apiUrl('/api/employees/transfer?limit=50'), { headers: getAuthHeaders() })
      .then(r => r.json())
      .then(d => {
        const list = d.transfers || d.data || d.items || [];
        setTransfers(list);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  const POL: any = {
    'Marqaitech Pvt Ltd': { leave: 'Standard Leave 2026 (MQ)', el: '18 EL · 12 SL · 6 CL', att: 'Office - Biometric', shift: 'General 9:30-18:30', hol: 'India - Maharashtra', wo: 'Sat, Sun' },
    'Acme Global Inc.': { leave: 'Acme Leave Policy 2026', el: '15 EL · 10 SL · 8 CL', att: 'Hybrid - Geo-fence', shift: 'Flexi 10:00-19:00', hol: 'India - Telangana', wo: 'Alternate Sat, Sun' },
  };
  const cur = POL['Marqaitech Pvt Ltd'], nw = POL[newCo] || cur;
  const mapRows = [
    ['Leave Policy', cur.leave, nw.leave],
    ['Leave Entitlement', cur.el, nw.el],
    ['Attendance Policy', cur.att, nw.att],
    ['Shift', cur.shift, nw.shift],
    ['Holiday Calendar', cur.hol, nw.hol],
    ['Weekly Off', cur.wo, nw.wo],
  ];
  const reportees = ['Sneha Reddy', 'Vikram Iyer'];
  const empOptions = ['Rohan Kulkarni · MQ-0014', 'Sneha Reddy · MQ-0047', 'Vikram Iyer · MQ-0048', 'Fatima Khan · MQ-0039', 'Aarav Mehta · MQ-0032'];

  const submit = async () => {
    try {
      await fetch('/api/employees/transfer', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ type, newEntity: newCo, reportees: rp }),
      });
    } catch { /* noop */ }
    toast('Transfer sent for HR approval');
  };

  return (
    <div className="content-in">
      <PageHeader icon="transfer" title="Transfer"
        sub="Move employees between branches, departments, managers or companies — policies and reportees move with them"
        actions={<Btn icon="list" onClick={() => toast('Transfer history opened')}>Transfer History</Btn>} />
      <div className="cols-2-1">
        <Card>
          <Section title="Employee"><Grid cols={3}>
            <Field label="Select Employee" req span={2}><Select options={empOptions} defaultValue={empOptions[0]} /></Field>
            <Field label="Transfer Type" req>
              <Select options={['Inter-branch', 'Inter-department', 'Change of manager', 'Inter-company', 'Promotion with transfer']} value={type} onChange={(e: any) => setType(e.target.value)} />
            </Field>
          </Grid></Section>
          <Section title="Current vs New Assignment">
            <div className="xfer">
              <div className="xf-h"><span /><b>Current</b><span /><b>New</b></div>
              {[
                ['Legal Entity', 'Marqaitech Pvt Ltd', ['Marqaitech Pvt Ltd', 'Acme Global Inc.']],
                ['Branch', 'Pune', BRANCHES],
                ['Department', 'Operations', DEPARTMENTS],
                ['Designation', 'Operations Manager', DESIGNATIONS],
                ['Reporting Manager', 'Madhuri N', MANAGERS],
                ['Cost Center', 'CC-300 Ops', ['CC-100 Corporate', 'CC-200 Engineering', 'CC-300 Ops']],
              ].map(([l, c, opts]: any) => (
                <div key={l} className="xf-r">
                  <span className="lbl">{l}</span>
                  <div className="xf-cur">{c}</div>
                  <Icon name="right" size={14} />
                  {l === 'Legal Entity' ? (
                    <Select options={opts} value={newCo} onChange={(e: any) => setNewCo(e.target.value)} />
                  ) : (
                    <Select options={opts} defaultValue={l === 'Branch' ? 'Hyderabad HQ' : c} />
                  )}
                </div>
              ))}
            </div>
          </Section>
          <Section title="Leave & Attendance — auto-mapped to new company policy"
            sub="Picked from the destination entity's policy master. Override only with HR approval."
            right={<Badge tone={newCo === 'Marqaitech Pvt Ltd' ? 'gray' : 'green'}>{newCo === 'Marqaitech Pvt Ltd' ? 'No change' : '6 policies remapped'}</Badge>}>
            <div className="xfer" key={newCo}>
              <div className="map-row xf-h" style={{ gridTemplateColumns: '150px 1fr 24px 1fr 90px' }}>
                <span>Policy</span><b>Current</b><span /><b>Mapped to</b><span />
              </div>
              {mapRows.map(([l, a, b]: any, i) => (
                <div key={l} className="map-row" style={{ animation: `fadeUp .35s ${i * .05}s both` }}>
                  <span className="lbl">{l}</span>
                  <span className={a !== b ? 'old' : ''}>{a}</span>
                  <Icon name="right" size={14} style={{ color: '#94a39e' }} />
                  <span className={a !== b ? 'nw' : ''}>{b}</span>
                  {a !== b ? <span className="verify"><Icon name="refresh" size={11} />Auto</span> : <span className="muted xs">Same</span>}
                </div>
              ))}
            </div>
            <div className="mt16"><Grid cols={3}>
              <Field label="Leave balance on transfer" req><Select options={['Carry forward (pro-rated)', 'Encash & reset', 'Carry forward as-is']} defaultValue="Carry forward (pro-rated)" /></Field>
              <Field label="Attendance cut-off"><Select options={['Effective date', 'End of payroll month']} defaultValue="Effective date" /></Field>
              <Field label="Pending leave requests"><Select options={['Re-route to new approver', 'Auto-cancel']} defaultValue="Re-route to new approver" /></Field>
            </Grid></div>
          </Section>
          <Section title="Transfer of Reportees" sub="Rohan has 2 direct reports — choose who they report to after the move">
            <div className="rp-row muted xs" style={{ fontWeight: 600 }}>
              <span>Reportee</span><span /><span>New reporting manager</span>
            </div>
            {reportees.map(n => (
              <div key={n} className="rp-row">
                <div className="row g10">
                  <Avatar name={n} size={28} />
                  <div><b className="sm">{n}</b><div className="muted xs">Currently → Rohan Kulkarni</div></div>
                </div>
                <Icon name="right" size={14} style={{ color: '#94a39e' }} />
                <Select options={['Imran Shaikh', 'Kavya Joshi', 'Madhuri N', 'Priya Sharma', 'Move with Rohan']} value={rp[n]} onChange={(e: any) => setRp({ ...rp, [n]: e.target.value })} />
              </div>
            ))}
            <div className="row g24 wrap mt16">
              <Check label="Transfer pending approvals of reportees" def />
              <Check label="Notify reportees by email" def />
            </div>
          </Section>
          <Section title="Transfer Details"><Grid cols={3}>
            <Field label="Effective Date" req><Input type="date" defaultValue="2026-12-15" /></Field>
            <Field label="Relocation Required"><Radio options={['Yes', 'No']} /></Field>
            <Field label="Relocation Allowance"><Input defaultValue="25,000" /></Field>
            <Field label="Reason for Transfer" req><Select options={['Business requirement', 'Employee request', 'Performance', 'Restructuring', 'Promotion']} defaultValue="Business requirement" /></Field>
            <Field label="Salary Revision"><Radio options={['No', 'Yes']} /></Field>
            <Field label="Revised CTC"><Input placeholder="—" /></Field>
            <Field label="Remarks" span={3}><Textarea /></Field>
          </Grid></Section>
          <Section title="On Approval"><div className="row g24 wrap">
            <Check label="Generate transfer letter" def />
            <Check label="Notify old & new manager" def />
            <Check label="Apply new leave & attendance policy" def />
            <Check label="Move reportees" def />
          </div></Section>
          <div className="ffoot">
            <span className="muted xs">Inter-company transfers require HR Head approval</span>
            <div className="row g8">
              <Btn>Cancel</Btn>
              <Btn>Save as Draft</Btn>
              <Btn variant="primary" icon="check" onClick={submit}>Submit for Approval</Btn>
            </div>
          </div>
        </Card>
        <div className="stack">
          <Card title="Employee Snapshot">
            <div className="snap">
              <Avatar name="Rohan Kulkarni" size={52} />
              <b>Rohan Kulkarni</b>
              <span className="muted xs">MQ-0014 · Operations Manager</span>
              <dl className="mini">
                <dt>Joined</dt><dd>03 Aug 2020</dd>
                <dt>Tenure</dt><dd>6y 4m</dd>
                <dt>Leave balance</dt><dd>14 EL · 6 SL</dd>
                <dt>Reportees</dt><dd>2</dd>
              </dl>
            </div>
          </Card>
          <Card title="Approval Flow">
            <Timeline items={[
              { t: 'Initiated by HR', s: 'Madhuri N', state: 'done' },
              { t: 'Current Manager', s: 'Madhuri N', state: 'cur' },
              { t: 'Receiving entity HR', s: 'Acme Global' },
              { t: 'HR Head', s: 'Final approval' },
            ]} />
          </Card>
          <Card title="Recent Transfers" pad={false}>
            {loading ? (
              <div className="p4 center muted" style={{ padding: '20px', textAlign: 'center' }}>Loading…</div>
            ) : transfers.length === 0 ? (
              <div className="p4 center muted" style={{ padding: '20px', textAlign: 'center' }}>No transfers yet.</div>
            ) : (
              transfers.slice(0, 4).map((t: any, i: number) => (
                <div key={i} className="ev">
                  <span className="ic-sq"><Icon name="transfer" size={14} /></span>
                  <div>
                    <b>{t.employee?.firstName || ''} {t.employee?.lastName || ''}</b>
                    <span>{t.fromBranch || t.type || 'Transfer'}</span>
                  </div>
                </div>
              ))
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
