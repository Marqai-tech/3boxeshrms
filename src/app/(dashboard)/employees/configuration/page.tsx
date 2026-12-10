'use client';
import { useState, useEffect } from 'react';
import {
  Btn, PageHeader, Card, Field, Input, Select, Textarea, Grid,
  Radio, Status, Table, SearchBox, FormFooter, toast, useCompanyOptions,
  useEmployeeOptions, getAuthHeaders, apiUrl,
} from '@/components/emp-ui';
import '../emp-styles.css';

// Fallback master data — used only when the API returns an empty list for a category.
const MASTERS: any = {
  Departments: [['Software Development', 'SD', '', 4], ['Operations', 'OPS', '', 3], ['Quality Assurance', 'QA', '', 2], ['Management', 'MGT', '', 1]],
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
  const [apiMasters, setApiMasters] = useState<any>({});
  const { departments } = useCompanyOptions();
  const { managers } = useEmployeeOptions();

  useEffect(() => {
    const h = getAuthHeaders();
    // Departments
    fetch(apiUrl('/api/departments?limit=200'), { headers: h })
      .then(r => r.json())
      .then(d => {
        const list = d.data || d.departments || [];
        if (Array.isArray(list) && list.length > 0) {
          const rows = list.map((x: any) => [
            x.name || x.title || '',
            x.code || '',
            x.head?.name || x.head || x.departmentHead || x.manager?.name || '',
            x._count?.employees || x.employeeCount || 0,
          ]);
          setApiMasters((prev: any) => ({ ...prev, Departments: rows }));
        }
      }).catch(() => {});
    // Designations
    fetch(apiUrl('/api/designations?limit=500'), { headers: h })
      .then(r => r.json())
      .then(d => {
        const list = d.data || d.designations || [];
        if (Array.isArray(list) && list.length > 0) {
          const rows = list.map((x: any) => [
            x.title || x.name || '',
            x.grade || '',
            x.department?.name || x.department || '',
            x._count?.employees || x.employeeCount || 0,
          ]);
          setApiMasters((prev: any) => ({ ...prev, Designations: rows }));
        }
      }).catch(() => {});
    // Branches
    fetch(apiUrl('/api/branches?limit=200'), { headers: h })
      .then(r => r.json())
      .then(d => {
        const list = d.data || d.branches || [];
        if (Array.isArray(list) && list.length > 0) {
          const rows = list.map((x: any) => [
            x.name || x.title || '',
            x.code || '',
            x.state || x.region || '',
            x._count?.employees || x.employeeCount || 0,
          ]);
          setApiMasters((prev: any) => ({ ...prev, Branches: rows }));
        }
      }).catch(() => {});
    // Grades (derived from designations API)
    fetch(apiUrl('/api/designations?limit=500'), { headers: h })
      .then(r => r.json())
      .then(d => {
        const list = d.data || d.designations || [];
        const gradeMap: Record<string, { band: string; ctc: string; count: number }> = {};
        list.forEach((x: any) => {
          const g = x.grade || '';
          if (!g) return;
          if (!gradeMap[g]) gradeMap[g] = { band: x.band || '', ctc: x.ctcRange || '', count: 0 };
          gradeMap[g].count += x._count?.employees || 0;
        });
        const grades = Object.keys(gradeMap);
        if (grades.length > 0) {
          const rows = grades.map(g => [g, gradeMap[g].band, gradeMap[g].ctc, gradeMap[g].count]);
          setApiMasters((prev: any) => ({ ...prev, Grades: rows }));
        }
      }).catch(() => {});
  }, []);

  const getRows = (k: string) => {
    const api = apiMasters[k];
    return api && api.length > 0 ? api : MASTERS[k];
  };

  const currentRows = getRows(m);
  const usingApi = apiMasters[m] && apiMasters[m].length > 0;

  return (
    <div className="content-in">
      <PageHeader icon="sliders" title="Employee Configuration"
        sub="Manage master data used across employee records" />
      <div className="cfg">
        <Card pad={false}>
          <div className="cfg-nav">
            {Object.keys(MASTERS).map(k => {
              const rows = getRows(k);
              return (
                <a key={k} className={m === k ? 'on' : ''} onClick={() => setM(k)}>
                  {k}<span>{rows?.length || 0}</span>
                </a>
              );
            })}
          </div>
        </Card>
        <div className="stack">
          <Card title={m} actions={<>
            <SearchBox w={200} />
            <Btn variant="primary" icon="plus" onClick={() => setForm(true)}>
              Add {m.replace(/s$/, '').replace('ie', 'y')}
            </Btn>
          </>} pad={false}>
            {!usingApi && (
              <div className="info-b" style={{ margin: 12 }}>
                Showing fallback sample data — connect the {m} API to load live records.
              </div>
            )}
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
              rows={currentRows}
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
                    <Select options={m === 'Departments' ? managers : ['—']} placeholder="Select" />
                  </Field>
                  {m === 'Departments' && <Field label="Parent Department"><Select options={departments} placeholder="None (top level)" /></Field>}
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
