'use client';
import { useState, useEffect } from 'react';
import {
  Icon, Badge, Btn, PageHeader, Card, Field, Select, Grid, Check, Table,
  Stat, Status, Dropzone, toast,
  useCompanyInfo, getAuthHeaders, apiUrl,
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
  const [history, setHistory] = useState<any[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const { companyName } = useCompanyInfo();

  useEffect(() => {
    fetch(apiUrl('/api/employees/bulk-import?limit=20'), { headers: getAuthHeaders() })
      .then(r => r.json())
      .then(d => {
        const list = d.imports || d.history || d.data || d.items || [];
        setHistory(Array.isArray(list) ? list : []);
        setHistoryLoading(false);
      })
      .catch(() => { setHistory([]); setHistoryLoading(false); });
  }, []);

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
            <Field label="Legal Entity" req><Select options={companyName ? [companyName] : []} defaultValue={companyName || undefined} /></Field>
            <Field label="On Duplicate"><Select options={['Skip row', 'Overwrite', 'Stop import']} defaultValue="Skip row" /></Field>
          </Grid>
          <div className="mt16"><Dropzone label="Drop your .xlsx or .csv here" sub="Max 5,000 rows · 10 MB" /></div>
          <div className="muted sm empty-note" style={{ padding: 20, textAlign: 'center', marginTop: 12 }}>
            <Icon name="file" size={16} style={{ opacity: 0.4, marginBottom: 6 }} />
            <div>Upload a file to begin — the parsed preview will appear here.</div>
          </div>
        </>}
        {step === 1 && <>
          <div className="row jb mb12">
            <span className="muted sm">Match columns in your file to HRMS fields.</span>
            <Check label="Save mapping as preset" />
          </div>
          <table className="diff">
            <thead><tr><th>File Column</th><th>Sample</th><th>HRMS Field</th><th /></tr></thead>
            <tbody>
              {MAPS.map(([a, b, s]) => (
                <tr key={a}>
                  <td className="mono">{a}</td>
                  <td className="muted xs">—</td>
                  <td><Select options={[b, 'Designation', 'Department', '— Skip column —']} defaultValue={b} /></td>
                  <td>{s === 'ok' ? <Badge tone="green">Matched</Badge> : s === 'warn' ? <Badge tone="amber">Check</Badge> : <Badge>Skipped</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>}
        {step === 2 && <>
          <div className="stats4">
            <Stat label="Total Rows" value="0" />
            <Stat label="Valid" value="0" tone="green" />
            <Stat label="Warnings" value="0" tone="amber" />
            <Stat label="Errors" value="0" tone="red" />
          </div>
          <div className="muted sm empty-note" style={{ padding: 40, textAlign: 'center' }}>
            <Icon name="info" size={18} style={{ opacity: 0.4, marginBottom: 8 }} />
            <div>No validation issues yet — upload and map a file to see validation results.</div>
          </div>
          <div className="row g8 mt16">
            <Btn icon="download" onClick={() => toast('Error report downloaded')}>Download Error Report</Btn>
            <Check label="Import valid rows only" def />
          </div>
        </>}
        {step === 3 && (
          <div className="done-state">
            <span className="big-ic"><Icon name="check" size={28} stroke={2.5} /></span>
            <h2>Import complete</h2>
            <p className="muted">Your import has been processed. Welcome emails are queued for new employees.</p>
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
              {['Continue', 'Validate', 'Import'][step]}<Icon name="right" size={14} />
            </Btn>
          )}
        </div>
      </Card>
      <Card title="Import History" pad={false} style={{ marginTop: 16 }}>
        {historyLoading ? (
          <div className="p4 center muted" style={{ padding: '40px', textAlign: 'center' }}>
            <span className="spin" style={{ display: 'inline-block', marginRight: 8 }} />Loading import history…
          </div>
        ) : history.length === 0 ? (
          <div className="p4 center muted" style={{ padding: '40px', textAlign: 'center' }}>
            <Icon name="upload" size={26} style={{ opacity: 0.4, marginBottom: 8 }} />
            <div>No import history yet.</div>
            <div className="muted xs">Your past bulk imports will be listed here.</div>
          </div>
        ) : (
          <Table cols={[
            { k: 'file', h: 'File', r: (r: any) => <b>{r.file || r.fileName || r.name}</b> },
            { k: 'type', h: 'Type', r: (r: any) => r.type || r.importType || '—' },
            { k: 'by', h: 'By', r: (r: any) => {
                const u = r.user || r.createdBy;
                return u ? (u.name || `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.email || '—') : (r.by || '—');
              }
            },
            { k: 'date', h: 'Date', r: (r: any) => r.date || r.createdAt || '—' },
            { k: 'result', h: 'Result', r: (r: any) => r.result || `${r.successful || 0} / ${r.total || 0}` },
            { k: 'status', h: 'Status', r: (r: any) => <Status s={r.status || 'Completed'} /> },
          ]}
          rows={history} />
        )}
      </Card>
    </div>
  );
}
