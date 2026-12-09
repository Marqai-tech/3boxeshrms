'use client';
import { useState } from 'react';
import {
  Btn, PageHeader, Card, Field, Input, Select, Textarea, Grid,
  Radio, Status, Table, SearchBox, FormFooter, toast,
} from '@/components/emp-ui';
import '../emp-styles.css';

const MANAGERS = ['Madhuri N', 'Rohan Kulkarni', 'Priya Sharma', 'Aarav Mehta'];
const DEPARTMENTS = ['Management', 'Operations', 'Quality Assurance', 'Software Development', 'Human Resources', 'Finance'];

const MASTERS: any = {
  Departments: [['Software Development', 'SD', 'Aarav Mehta', 4], ['Operations', 'OPS', 'Rohan Kulkarni', 3], ['Quality Assurance', 'QA', 'Priya Sharma', 2], ['Management', 'MGT', 'Madhuri N', 1]],
  Designations: [['Engineering Manager', 'L2', 'Software Development', 1], ['QA Lead', 'L2', 'Quality Assurance', 1], ['Senior Developer', 'L3', 'Software Development', 1], ['QA Analyst', 'L4', 'Quality Assurance', 1]],
  Branches: [['Hyderabad HQ', 'HYD', 'Telangana', 5], ['Bengaluru', 'BLR', 'Karnataka', 2], ['Pune', 'PUN', 'Maharashtra', 2], ['Chennai', 'CHE', 'Tamil Nadu', 1]],
  Grades: [['L1', 'Executive', '40L+', 1], ['L2', 'Manager', '18-40L', 3], ['L3', 'Senior', '9-18L', 3], ['L4', 'Associate', '4-9L', 3]],
  'Employment Types': [['Full-time', 'FT', 'Yes', 8], ['Part-time', 'PT', 'Yes', 1], ['Contract', 'CT', 'No', 1], ['Intern', 'IN', 'No', 1]],
  'Custom Fields': [['T-shirt Size', 'Dropdown', 'Personal', 0], ['Laptop Preference', 'Dropdown', 'Job', 0], ['Vaccination Status', 'Yes/No', 'Personal', 0]],
  'Exit Reasons': [['Better opportunity', 'Voluntary', '—', 4], ['Relocation', 'Voluntary', '—', 1], ['Performance', 'Involuntary', '—', 1]],
};
const HEADS: any = {
  Departments: ['Name', 'Code', 'Head', 'Employees'],
  Designations: ['Title', 'Grade', 'Department', 'Employees'],
  Branches: ['Branch', 'Code', 'State', 'Employees'],
  Grades: ['Grade', 'Band', 'CTC Range', 'Employees'],
  'Employment Types': ['Type', 'Code', 'Benefits Eligible', 'Employees'],
  'Custom Fields': ['Field Label', 'Type', 'Section', 'Filled'],
  'Exit Reasons': ['Reason', 'Category', '—', 'Used'],
};

export default function ConfigPage() {
  const [m, setM] = useState('Departments');
  const [form, setForm] = useState(true);

  return (
    <div className="content-in">
      <PageHeader icon="sliders" title="Employee Configuration"
        sub="Manage master data used across employee records" />
      <div className="cfg">
        <Card pad={false}>
          <div className="cfg-nav">
            {Object.keys(MASTERS).map(k => (
              <a key={k} className={m === k ? 'on' : ''} onClick={() => setM(k)}>
                {k}<span>{MASTERS[k].length}</span>
              </a>
            ))}
          </div>
        </Card>
        <div className="stack">
          <Card title={m} actions={<>
            <SearchBox w={200} />
            <Btn variant="primary" icon="plus" onClick={() => setForm(true)}>
              Add {m.replace(/s$/, '').replace('ie', 'y')}
            </Btn>
          </>} pad={false}>
            <Table
              cols={[
                ...HEADS[m].map((h: string, i: number) => ({
                  k: i,
                  h,
                  r: i === 0 ? (r: any) => <b>{r[0]}</b> : undefined,
                })),
                { k: 's', h: 'Status', r: () => <Status s="Active" /> },
                { k: 'x', h: '', align: 'right', r: () => (
                  <div className="row g6 jr">
                    <span style={{ cursor: 'pointer' }}><Btn small variant="ghost" icon="edit">Edit</Btn></span>
                    <span style={{ cursor: 'pointer' }}><Btn small variant="ghost" icon="trash" /></span>
                  </div>
                ) },
              ]}
              rows={MASTERS[m]}
            />
          </Card>
          {form && (
            <Card title={`New ${m.replace(/s$/, '')}`} actions={<Btn small variant="ghost" icon="x" onClick={() => setForm(false)} />}>
              {m === 'Custom Fields' ? (
                <Grid cols={3}>
                  <Field label="Field Label" req><Input /></Field>
                  <Field label="Field Type" req><Select options={['Text', 'Number', 'Date', 'Dropdown', 'Multi-select', 'Yes/No', 'File']} /></Field>
                  <Field label="Section" req><Select options={['Personal', 'Contact', 'Job', 'Compensation', 'Bank']} /></Field>
                  <Field label="Options" span={2} hint="Comma-separated, for dropdowns"><Input /></Field>
                  <Field label="Mandatory"><Radio options={['No', 'Yes']} /></Field>
                </Grid>
              ) : (
                <Grid cols={3}>
                  <Field label="Name" req><Input /></Field>
                  <Field label="Code" req><Input /></Field>
                  <Field label={m === 'Departments' ? 'Department Head' : m === 'Designations' ? 'Grade' : m === 'Branches' ? 'State' : 'Category'}>
                    <Select options={m === 'Departments' ? MANAGERS : ['—']} />
                  </Field>
                  {m === 'Departments' && <Field label="Parent Department"><Select options={DEPARTMENTS} placeholder="None (top level)" /></Field>}
                  {m === 'Branches' && <Field label="Address" span={2}><Input /></Field>}
                  <Field label="Cost Center"><Select options={['CC-100 Corporate', 'CC-200 Engineering', 'CC-300 Ops']} /></Field>
                  <Field label="Status"><Radio options={['Active', 'Inactive']} /></Field>
                  <Field label="Description" span={3}><Textarea rows={2} /></Field>
                </Grid>
              )}
              <FormFooter primary="Save" secondary="Save & Add Another" onSubmit={() => toast(`${m.replace(/s$/, '')} added`)} />
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
