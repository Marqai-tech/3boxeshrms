'use client';
import { useState, useEffect } from 'react';
import {
  Icon, Avatar, Badge, Btn, PageHeader, Card, Field, Input, Select, Grid,
  Section, LockedInput, Table, SearchBox, toast, getAuthHeaders, apiUrl,
} from '@/components/emp-ui';
import '../emp-styles.css';

const DEPARTMENTS = ['Management', 'Operations', 'Quality Assurance', 'Software Development', 'Human Resources', 'Finance'];
const BRANCHES = ['Hyderabad HQ', 'Bengaluru', 'Pune', 'Chennai', 'Remote'];
const DESIGNATIONS = ['Engineering Manager', 'Operations Manager', 'QA Lead', 'Senior Developer', 'Frontend Developer', 'Backend Developer', 'QA Analyst', 'Automation Engineer', 'Operations Executive'];
const MANAGERS = ['Madhuri N', 'Rohan Kulkarni', 'Priya Sharma', 'Aarav Mehta'];

const EX_SEED = [
  ['Rahul Verma', 'MQ-0018', 'QA Engineer', 'Quality Assurance', '30 Jun 2025', 'Resignation', 'Yes'],
  ['Divya Menon', 'MQ-0025', 'UI Designer', 'Software Development', '15 Jan 2026', 'Contract end', 'Yes'],
  ['Karthik Rao', 'MQ-0011', 'Ops Analyst', 'Operations', '01 Mar 2024', 'Termination', 'No'],
];

export default function RejoinPage() {
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [pick, setPick] = useState<any>(null);
  const [filled, setFilled] = useState(0);

  useEffect(() => {
    fetch(apiUrl('/api/employees/rejoin?limit=50'), { headers: getAuthHeaders() })
      .then(r => r.json())
      .then(d => {
        const list = d.rejoins || d.rejoiners || d.data || d.items || [];
        const norm = list.length > 0 ? list.map((r: any) => {
          const emp = r.employee || r;
          const nm = emp.name || `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || r.name || 'Former Employee';
          return [
            nm,
            emp.employeeId || r.oldEmployeeId || r.employeeId || 'MQ-0',
            emp.designation?.title || emp.designation || r.designation || '—',
            emp.department?.name || emp.department || r.department || '—',
            r.exitDate || r.lastWorkingDay || '—',
            r.exitType || r.exitReason || 'Resignation',
            r.rehireEligible === false || r.eligibleForRehire === false ? 'No' : 'Yes',
          ];
        }) : EX_SEED;
        setItems(norm);
        setLoading(false);
      })
      .catch(() => { setItems(EX_SEED); setLoading(false); });
  }, []);

  const AF = [
    ['Name as per Aadhaar', 'RAHUL VERMA'],
    ['Date of Birth', '22 Aug 1996'],
    ['PAN', 'BQXPV••••K'],
    ['Aadhaar', 'XXXX XXXX 6612'],
    ['UAN (PF)', '1009 •••• 2231'],
    ['Bank', 'SBI · XXXX 0912'],
    ['Address', 'HSR Layout, Bengaluru'],
    ['Education', 'B.E. ECE · 2018'],
    ['Emergency Contact', 'Meena Verma (Mother)'],
    ['Family', '3 members'],
    ['Documents', '9 files restored'],
    ['Previous tenure', 'Feb 2022 – Jun 2025'],
  ];

  const choose = (r: any) => {
    setPick(r);
    setFilled(0);
    AF.forEach((_, i) => setTimeout(() => setFilled(i + 1), 120 * (i + 1)));
  };

  const filtered = search.trim()
    ? items.filter((r: any) => r[0].toLowerCase().includes(search.toLowerCase()) || r[1].toLowerCase().includes(search.toLowerCase()))
    : items;

  const submit = async () => {
    try {
      await fetch('/api/employees/rejoin', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ formerId: pick?.[1] }),
      });
    } catch { /* noop */ }
    toast('Rejoin submitted · new ID MQ-0054 reserved');
  };

  return (
    <div className="content-in">
      <PageHeader icon="rejoin" title="Rejoin Employee"
        sub="Re-hire a former employee — a new Employee ID is issued and their past details are restored automatically" />
      <Card title="1. Find former employee" sub="Search by name, old ID, PAN or Aadhaar" pad={false}>
        <div className="toolbar">
          <SearchBox placeholder="Search ex-employees by name, ID, PAN, Aadhaar…" w={340} value={search} onChange={(e: any) => setSearch(e.target.value)} />
          <Select options={DEPARTMENTS} placeholder="Department" />
          <Select options={['Yes', 'No']} placeholder="Rehire eligible" />
        </div>
        {loading ? (
          <div className="p4 center muted" style={{ padding: '40px', textAlign: 'center' }}>
            <span className="spin" style={{ display: 'inline-block', marginRight: 8 }} />Loading former employees…
          </div>
        ) : filtered.length === 0 ? (
          <div className="p4 center muted" style={{ padding: '40px', textAlign: 'center' }}>
            <Icon name="rejoin" size={26} style={{ opacity: 0.4, marginBottom: 8 }} />
            <div>No former employees found.</div>
          </div>
        ) : (
          <Table cols={[
            { k: 0, h: 'Former Employee', r: (r: any) => (
              <div className="row g10"><Avatar name={r[0]} />
                <div><b className="strong">{r[0]}</b><div className="muted xs">{r[1]} · {r[2]}</div></div>
              </div>
            ) },
            { k: 3, h: 'Department' },
            { k: 4, h: 'Exit Date' },
            { k: 5, h: 'Exit Type' },
            { k: 6, h: 'Rehire Eligible', r: (r: any) => <Badge tone={r[6] === 'Yes' ? 'green' : 'red'}>{r[6]}</Badge> },
            { k: 'a', h: '', align: 'right', r: (r: any) => (
              <Btn small variant={pick === r ? 'primary' : 'default'} disabled={r[6] === 'No'} onClick={() => choose(r)}>
                {pick === r ? 'Selected' : 'Select'}
              </Btn>
            ) },
          ]} rows={filtered} />
        )}
      </Card>
      {pick ? (
        <>
          <div className="match mt16" key={pick[0]}>
            <Avatar name={pick[0]} size={46} />
            <div className="f1">
              <b>{pick[0]}</b>
              <div className="muted xs">Previous record found · details restored from master — no re-entry needed</div>
            </div>
            <div>
              <div className="muted xs" style={{ marginBottom: 4 }}>Employee ID</div>
              <div className="idswap"><s>{pick[1]}</s><Icon name="right" size={14} /><b>MQ-0054</b></div>
            </div>
            <Badge tone="blue">New ID issued</Badge>
          </div>
          <Card title="2. Auto-filled from previous record" sub={`${Math.min(filled, AF.length)} of ${AF.length} sections restored`}
            style={{ marginTop: 16 }}
            actions={<Badge tone={filled >= AF.length ? 'green' : 'amber'}>{filled >= AF.length ? 'Complete' : 'Restoring…'}</Badge>}>
            <div className="autofill">
              {AF.map(([k, v], i) => (
                <div key={k} className={`af ${i >= filled ? 'filling' : ''}`}>
                  <small>{k}</small>
                  <b style={{ opacity: i < filled ? 1 : .15, transition: 'opacity .3s' }}>{v}</b>
                  {i < filled && <Icon name="check" size={13} stroke={3} className="tag" />}
                </div>
              ))}
            </div>
            <div className="info-b a mt16">
              <Icon name="info" size={15} />Old ID {pick[1]} is archived and linked to the new record for history. Bank and address are flagged for the employee to re-confirm in ESS.
            </div>
          </Card>
          <Card title="3. Rejoining details" sub="Only the new job details need to be entered" style={{ marginTop: 16 }}>
            <Grid cols={4}>
              <Field label="New Employee ID" hint="Auto-generated · old ID not reused"><LockedInput value="MQ-0054" /></Field>
              <Field label="Official Email" hint="Re-activated · not editable"><LockedInput value="rahul.v@marqaitech.com" /></Field>
              <Field label="Rejoining Date" req><Input type="date" defaultValue="2026-12-15" /></Field>
              <Field label="Employment Type" req><Select options={['Full-time', 'Part-time', 'Contract']} defaultValue="Full-time" /></Field>
              <Field label="Department" req><Select options={DEPARTMENTS} defaultValue="Quality Assurance" /></Field>
              <Field label="Designation" req><Select options={DESIGNATIONS} defaultValue="QA Lead" /></Field>
              <Field label="Reporting Manager" req><Select options={MANAGERS} defaultValue="Priya Sharma" /></Field>
              <Field label="Branch" req><Select options={BRANCHES} defaultValue="Bengaluru" /></Field>
              <Field label="Annual CTC" req><Input defaultValue="12,00,000" /></Field>
              <Field label="Probation"><Select options={['Waive', '3 months', '6 months']} defaultValue="3 months" /></Field>
              <Field label="Previous Service"><Select options={['Continue (bridge service)', 'Treat as fresh']} defaultValue="Treat as fresh" /></Field>
              <Field label="Leave Balance"><Select options={['Start fresh', 'Restore previous']} defaultValue="Start fresh" /></Field>
            </Grid>
            <div className="ffoot">
              <span className="muted xs">Sent to HR for approval before activation</span>
              <div className="row g8">
                <Btn>Cancel</Btn>
                <Btn variant="primary" icon="check" onClick={submit}>Rejoin Employee</Btn>
              </div>
            </div>
          </Card>
        </>
      ) : (
        <div className="info-b mt16">
          <Icon name="info" size={15} />Select a former employee above — their personal, statutory, bank, education and document records will be filled in automatically.
        </div>
      )}
    </div>
  );
}
