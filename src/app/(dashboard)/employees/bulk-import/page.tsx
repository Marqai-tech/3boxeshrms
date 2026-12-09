'use client';
import { useState } from 'react';
import {
  Icon, Badge, Btn, PageHeader, Card, Field, Select, Grid, Check, Table,
  Stat, Status, Dropzone, toast,
} from '@/components/emp-ui';
import '../emp-styles.css';

const STEPS = ['Upload File', 'Map Fields', 'Validate', 'Import'];
const MAPS = [
  ['Emp Code', 'Employee ID', 'ok'],
  ['Full Name', 'First Name + Last Name', 'ok'],
  ['DOB', 'Date of Birth', 'ok'],
  ['Mail', 'Official Email', 'ok'],
  ['Dept', 'Department', 'ok'],
  ['Role', 'Designation', 'warn'],
  ['Manager', 'Reporting Manager', 'ok'],
  ['Joining', 'Date of Joining', 'ok'],
  ['CTC', 'Annual CTC', 'ok'],
  ['Blood', '— Skip column —', 'skip'],
];

export default function BulkImportPage() {
  const [step, setStep] = useState(0);

  return (
    <div className="content-in">
      <PageHeader icon="upload" title="Bulk Import"
        sub="Create or update employees in bulk from Excel / CSV"
        actions={<Btn icon="download" onClick={() => toast('Template downloaded')}>Download Template</Btn>} />
      <div className="steps">
        {STEPS.map((s, i) => (
          <div key={s} className={`stp ${i === step ? 'on' : ''} ${i < step ? 'done' : ''}`} onClick={() => setStep(i)}>
            <span>{i < step ? <Icon name="check" size={12} stroke={3} /> : i + 1}</span>
            {s}
          </div>
        ))}
      </div>
      <Card>
        {step === 0 && <>
          <Grid cols={3}>
            <Field label="Import Type" req><Select options={['New employees', 'Update existing', 'Salary revision', 'Bank details', 'Reporting manager change']} defaultValue="New employees" /></Field>
            <Field label="Legal Entity" req><Select options={['Marqaitech Pvt Ltd', 'Acme Global Inc.']} /></Field>
            <Field label="On Duplicate"><Select options={['Skip row', 'Overwrite', 'Stop import']} defaultValue="Skip row" /></Field>
          </Grid>
          <div className="mt16"><Dropzone label="Drop your .xlsx or .csv here" sub="Max 5,000 rows · 10 MB" /></div>
          <div className="att mt16">
            <Icon name="file" size={14} />
            <b>employees_nov_2026.xlsx</b>
            <span className="muted xs">42 rows · 18 columns · 64 KB</span>
            <Badge tone="green">Ready</Badge>
          </div>
        </>}
        {step === 1 && <>
          <div className="row jb mb12">
            <span className="muted sm">Match columns in your file to HRMS fields. 9 of 10 matched automatically.</span>
            <Check label="Save mapping as preset" />
          </div>
          <table className="diff">
            <thead><tr><th>File Column</th><th>Sample</th><th>HRMS Field</th><th /></tr></thead>
            <tbody>
              {MAPS.map(([a, b, s]) => (
                <tr key={a}>
                  <td className="mono">{a}</td>
                  <td className="muted xs">{a === 'Full Name' ? 'Sneha Reddy' : a === 'DOB' ? '14-04-2001' : a === 'CTC' ? '537744' : '…'}</td>
                  <td><Select options={[b, 'Designation', 'Department', '— Skip column —']} defaultValue={b} /></td>
                  <td>{s === 'ok' ? <Badge tone="green">Matched</Badge> : s === 'warn' ? <Badge tone="amber">Check</Badge> : <Badge>Skipped</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>}
        {step === 2 && <>
          <div className="stats4">
            <Stat label="Total Rows" value="42" />
            <Stat label="Valid" value="38" tone="green" />
            <Stat label="Warnings" value="2" tone="amber" />
            <Stat label="Errors" value="2" tone="red" />
          </div>
          <Table cols={[
            { k: 0, h: 'Row', r: (r: any) => <span className="mono">{r[0]}</span> },
            { k: 1, h: 'Employee' },
            { k: 2, h: 'Field' },
            { k: 3, h: 'Issue' },
            { k: 4, h: 'Severity', r: (r: any) => <Badge tone={r[4] === 'Error' ? 'red' : 'amber'}>{r[4]}</Badge> },
          ]}
            rows={[
              [7, 'Ravi Teja', 'Official Email', 'Email already exists', 'Error'],
              [15, 'Lakshmi P', 'Reporting Manager', '"R. Kulkarni" not found', 'Error'],
              [22, 'Ajay Singh', 'Designation', 'New designation will be created', 'Warning'],
              [31, 'Meera Das', 'Date of Birth', 'Age below 18', 'Warning'],
            ]}
          />
          <div className="row g8 mt16">
            <Btn icon="download" onClick={() => toast('Error report downloaded')}>Download Error Report</Btn>
            <Check label="Import valid rows only" def />
          </div>
        </>}
        {step === 3 && (
          <div className="done-state">
            <span className="big-ic"><Icon name="check" size={28} stroke={2.5} /></span>
            <h2>40 employees imported</h2>
            <p className="muted">2 rows skipped due to errors. Welcome emails queued for 40 employees.</p>
            <div className="row g8">
              <Btn icon="download" onClick={() => toast('Error report downloaded')}>Error Report</Btn>
              <Btn variant="primary" icon="users" onClick={() => toast('Open employee list')}>View Employees</Btn>
            </div>
          </div>
        )}
        <div className="ffoot">
          <Btn icon="left" disabled={step === 0} onClick={() => setStep(step - 1)}>Back</Btn>
          {step < 3 && (
            <Btn variant="primary" onClick={() => setStep(step + 1)}>
              {['Continue', 'Validate', 'Import 40 Rows'][step]}<Icon name="right" size={14} />
            </Btn>
          )}
        </div>
      </Card>
      <Card title="Import History" pad={false} style={{ marginTop: 16 }}>
        <Table cols={[
          { k: 0, h: 'File', r: (r: any) => <b>{r[0]}</b> },
          { k: 1, h: 'Type' },
          { k: 2, h: 'By' },
          { k: 3, h: 'Date' },
          { k: 4, h: 'Result' },
          { k: 5, h: 'Status', r: (r: any) => <Status s={r[5]} /> },
        ]}
          rows={[
            ['employees_oct_2026.xlsx', 'New employees', 'Madhuri N', '02 Oct 2026', '12 / 12', 'Completed'],
            ['salary_revision_q3.csv', 'Salary revision', 'Madhuri N', '01 Oct 2026', '9 / 10', 'Completed'],
          ]}
        />
      </Card>
    </div>
  );
}
