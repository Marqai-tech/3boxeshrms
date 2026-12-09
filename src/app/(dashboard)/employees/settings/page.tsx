'use client';
import { useState } from 'react';
import {
  Btn, PageHeader, Card, Field, Input, Select, Grid, Section, Toggle,
  Check, Radio, Tabs, Table, FormFooter, toast,
} from '@/components/emp-ui';
import '../emp-styles.css';

export default function SettingsPage() {
  const [tab, setTab] = useState('General');

  return (
    <div className="content-in">
      <PageHeader icon="settings" title="Employee Settings"
        sub="Module-wide rules for IDs, self-service, notifications and privacy" />
      <Tabs tabs={['General', 'Employee ID', 'Self Service', 'Notifications', 'Privacy']} value={tab} onChange={setTab} />
      <Card>
        {tab === 'General' && <>
          <Section title="Defaults"><Grid cols={3}>
            <Field label="Default Probation Period" req><Select options={['3 months', '6 months', 'None']} defaultValue="6 months" /></Field>
            <Field label="Default Notice Period (days)" req><Input type="number" defaultValue="30" /></Field>
            <Field label="Notice in Probation (days)"><Input type="number" defaultValue="15" /></Field>
            <Field label="Retirement Age" req><Input type="number" defaultValue="58" /></Field>
            <Field label="Date Format"><Select options={['DD MMM YYYY', 'DD/MM/YYYY', 'MM/DD/YYYY']} defaultValue="DD MMM YYYY" /></Field>
            <Field label="Name Display"><Select options={['First Last', 'Last, First', 'Display name']} defaultValue="First Last" /></Field>
          </Grid></Section>
          <Section title="Behaviour">
            <Toggle on label="Auto-generate official email" sub="Create email from first name + last initial on employee creation" />
            <Toggle on label="Probation reminders" sub="Notify managers 15 days before probation end" />
            <Toggle label="Allow back-dated joining" sub="Permit joining dates in a closed payroll period" />
            <Toggle on label="Mandatory document check before activation" />
          </Section>
        </>}
        {tab === 'Employee ID' && <>
          <Section title="ID Series" right={<Btn small icon="plus">Add Series</Btn>}><Grid cols={4}>
            <Field label="Series Name" req><Input defaultValue="Default" /></Field>
            <Field label="Prefix" req><Input defaultValue="MQ-" /></Field>
            <Field label="Starting Number" req><Input defaultValue="0001" /></Field>
            <Field label="Suffix"><Input /></Field>
            <Field label="Applies To"><Select options={['All employees', 'Full-time', 'Contract', 'Intern']} defaultValue="All employees" /></Field>
            <Field label="Next ID" hint="Preview"><Input value="MQ-0049" readOnly className="inp ro" /></Field>
            <Field label="Allow Manual Override"><Radio options={['No', 'Yes']} /></Field>
          </Grid></Section>
          <Table
            cols={[
              { k: 0, h: 'Series' },
              { k: 1, h: 'Format', r: (r: any) => <span className="mono">{r[1]}</span> },
              { k: 2, h: 'Applies To' },
              { k: 3, h: 'Last Issued', r: (r: any) => <span className="mono">{r[3]}</span> },
            ]}
            rows={[
              ['Default', 'MQ-####', 'All employees', 'MQ-0048'],
              ['Contractors', 'MQC-###', 'Contract', 'MQC-012'],
              ['Interns', 'MQI-###', 'Intern', 'MQI-007'],
            ]}
          />
        </>}
        {tab === 'Self Service' && (
          <Section title="What employees can edit" sub="Changes go to Update Requests for approval unless marked direct">
            <Table cols={[
              { k: 0, h: 'Section', r: (r: any) => <b>{r[0]}</b> },
              { k: 1, h: 'View', r: (r: any) => <Check def={!!r[1]} /> },
              { k: 2, h: 'Edit', r: (r: any) => <Check def={!!r[2]} /> },
              { k: 3, h: 'Requires Approval', r: (r: any) => <Check def={!!r[3]} /> },
              { k: 4, h: 'Proof Required', r: (r: any) => <Check def={!!r[4]} /> },
            ]}
              rows={[
                ['Personal Information', 1, 1, 0, 0],
                ['Contact & Address', 1, 1, 1, 1],
                ['Emergency Contact', 1, 1, 0, 0],
                ['Bank Details', 1, 1, 1, 1],
                ['Education', 1, 1, 1, 1],
                ['Job Details', 1, 0, 0, 0],
                ['Compensation', 1, 0, 0, 0],
                ['Documents', 1, 1, 1, 0],
              ]}
            />
          </Section>
        )}
        {tab === 'Notifications' && (
          <Section title="Events">
            {[
              ['New joiner announcement', 'Email all employees on joining day'],
              ['Birthday wishes', 'Post on wall and email'],
              ['Work anniversary', 'Notify employee and manager'],
              ['Update request submitted', 'Notify HR approvers'],
              ['Resignation submitted', 'Notify manager, HR'],
              ['Document expiry', 'Passport / visa — 30 days before'],
              ['Probation due', '15 days before end date'],
            ].map(([l, s], i) => <Toggle key={l} on={i !== 2} label={l} sub={s} />)}
          </Section>
        )}
        {tab === 'Privacy' && (
          <Section title="Field visibility">
            <Table cols={[
              { k: 0, h: 'Field', r: (r: any) => <b>{r[0]}</b> },
              { k: 1, h: 'Visible To', r: (r: any) => <Select options={['Everyone', 'Managers & HR', 'HR only', 'Self & HR']} defaultValue={r[1]} /> },
              { k: 2, h: 'Mask in Exports', r: (r: any) => <Check def={!!r[2]} /> },
            ]}
              rows={[
                ['Date of Birth', 'Managers & HR', 0],
                ['Personal Mobile', 'Managers & HR', 0],
                ['Salary / CTC', 'HR only', 1],
                ['Bank Account', 'Self & HR', 1],
                ['PAN / Aadhaar', 'Self & HR', 1],
                ['Home Address', 'HR only', 1],
              ]}
            />
          </Section>
        )}
        <FormFooter primary="Save Settings" secondary="Reset" note="Changes apply to all new records immediately" onSubmit={() => toast('Settings saved')} />
      </Card>
    </div>
  );
}
