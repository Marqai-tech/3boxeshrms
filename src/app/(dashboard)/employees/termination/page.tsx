'use client';
import { useState, useEffect } from 'react';
import {
  Icon, Badge, Btn, PageHeader, Card, Field, Input, Select, Textarea, Grid,
  Section, Radio, Check, Dropzone, FormFooter, Timeline, toast, getAuthHeaders, apiUrl,
} from '@/components/emp-ui';
import '../emp-styles.css';

const MANAGERS = ['Madhuri N', 'Rohan Kulkarni', 'Priya Sharma', 'Aarav Mehta'];
const empOptions = ['Madhuri N · MQ-0001', 'Rohan Kulkarni · MQ-0014', 'Priya Sharma · MQ-0021', 'Aarav Mehta · MQ-0032', 'Sneha Reddy · MQ-0047', 'Vikram Iyer · MQ-0048', 'Fatima Khan · MQ-0039', 'Arjun Nair · MQ-0041', 'Kavya Joshi · MQ-0044', 'Imran Shaikh · MQ-0045', 'Neha Gupta · MQ-0046'];

export default function TerminationPage() {
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(apiUrl('/api/employees/termination?limit=50'), { headers: getAuthHeaders() })
      .then(r => r.json())
      .then(d => {
        const list = d.terminations || d.data || d.items || [];
        setItems(list);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  const submit = async () => {
    try {
      await fetch('/api/employees/termination', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ initiated: true }),
      });
    } catch { /* noop */ }
    toast('Termination submitted for HR approval');
  };

  return (
    <div className="content-in">
      <PageHeader icon="userX" title="Termination"
        sub="Initiate involuntary separation with compliance checks and exit clearance"
        actions={<Btn icon="list" onClick={() => toast('Records opened')}>Separation Records</Btn>} />
      <div className="warn">
        <Icon name="alert" size={16} />Termination is irreversible once approved. Ensure documented warnings and HR review are complete.
      </div>
      <div className="cols-2-1">
        <Card>
          <Section title="Employee"><Grid cols={3}>
            <Field label="Select Employee" req span={2}><Select options={empOptions} /></Field>
            <Field label="Current Status"><Input value="—" readOnly className="inp ro" /></Field>
          </Grid></Section>
          <Section title="Termination Details"><Grid cols={3}>
            <Field label="Termination Type" req><Select options={['Performance', 'Misconduct', 'Absconding', 'Redundancy / Layoff', 'Probation failure', 'Contract end', 'Policy violation']} /></Field>
            <Field label="Initiated By" req><Select options={MANAGERS} /></Field>
            <Field label="Notice Date" req><Input type="date" /></Field>
            <Field label="Last Working Day" req><Input type="date" /></Field>
            <Field label="Notice Period"><Radio options={['Serve', 'Pay in lieu', 'Waive']} /></Field>
            <Field label="Eligible for Rehire" req><Radio options={['Yes', 'No', 'Review']} def="Review" /></Field>
            <Field label="Detailed Reason" req span={3}><Textarea rows={4} placeholder="Describe the grounds for termination" /></Field>
          </Grid></Section>
          <Section title="Compliance Checklist"><div className="stack g10">
            <Check label="Written warning(s) issued and acknowledged" />
            <Check label="Performance Improvement Plan (PIP) documented" />
            <Check label="Disciplinary hearing conducted" />
            <Check label="Legal / HR head review completed" />
          </div></Section>
          <Section title="Settlement"><Grid cols={3}>
            <Field label="Severance Pay"><Input placeholder="0" /></Field>
            <Field label="Leave Encashment"><Radio options={['Yes', 'No']} /></Field>
            <Field label="Recoveries" hint="Notice shortfall, assets, advances"><Input placeholder="0" /></Field>
          </Grid></Section>
          <Section title="Evidence"><Dropzone label="Upload warning letters, PIP, hearing minutes" /></Section>
          <FormFooter primary="Submit for HR Approval" onSubmit={submit} />
        </Card>
        <div className="stack">
          <Card title="Exit Clearance" sub="Auto-assigned on approval">
            {[
              ['IT', 'Laptop, email & access revocation'],
              ['Admin', 'ID card, access card, locker'],
              ['Finance', 'Advances, reimbursements'],
              ['Reporting Manager', 'Knowledge transfer'],
              ['HR', 'Exit interview, documents'],
            ].map(([d, s]) => (
              <div key={d} className="ev">
                <span className="ic-sq"><Icon name="shield" size={14} /></span>
                <div><b>{d}</b><span>{s}</span></div>
              </div>
            ))}
          </Card>
          <Card title="Letters"><div className="stack g8">
            <Check label="Termination letter" def />
            <Check label="Experience letter" />
            <Check label="Relieving letter" />
          </div></Card>
          <Card title="Recent Terminations" pad={false}>
            {loading ? (
              <div className="p4 center muted" style={{ padding: '20px', textAlign: 'center' }}>Loading…</div>
            ) : items.length === 0 ? (
              <div className="p4 center muted" style={{ padding: '20px', textAlign: 'center' }}>No termination records.</div>
            ) : (
              items.slice(0, 5).map((it: any, i: number) => (
                <div key={i} className="ev">
                  <span className="ic-sq"><Icon name="userX" size={14} /></span>
                  <div>
                    <b>{it.employee?.firstName || ''} {it.employee?.lastName || ''}</b>
                    <span>{it.type || 'Termination'} · {it.lastWorkingDay || ''}</span>
                  </div>
                  <Badge tone={it.status === 'Completed' ? 'green' : 'amber'}>{it.status || 'Pending'}</Badge>
                </div>
              ))
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
