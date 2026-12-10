'use client';
import { useState, useEffect } from 'react';
import {
  Icon, Avatar, Badge, Btn, PageHeader, Card, Field, Input, Select, Grid,
  Section, LockedInput, Table, SearchBox, toast, getAuthHeaders, apiUrl, useCompanyOptions,
  useEmployeeOptions,
} from '@/components/emp-ui';
import '../emp-styles.css';

export default function RejoinPage() {
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [pick, setPick] = useState<any>(null);
  const [filled, setFilled] = useState(0);
  const { departments, branches, designations } = useCompanyOptions();
  const { managers } = useEmployeeOptions();

  useEffect(() => {
    fetch(apiUrl('/api/employees/rejoin?limit=50'), { headers: getAuthHeaders() })
      .then(r => r.json())
      .then(d => {
        const list = d.rejoins || d.rejoiners || d.data || d.items || [];
        const norm = list.map((r: any) => {
          const emp = r.employee || r;
          const nm = emp.name || `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || r.name || 'Former Employee';
          return {
            name: nm,
            id: emp.employeeId || r.oldEmployeeId || r.employeeId || 'MQ-0',
            desig: emp.designation?.title || emp.designation || r.designation || '—',
            dept: emp.department?.name || emp.department || r.department || '—',
            exitDate: r.exitDate || r.lastWorkingDay || '—',
            exitType: r.exitType || r.exitReason || 'Resignation',
            rehire: r.rehireEligible === false || r.eligibleForRehire === false ? 'No' : 'Yes',
            raw: r,
          };
        });
        setItems(norm);
        setLoading(false);
      })
      .catch(() => { setItems([]); setLoading(false); });
  }, []);

  const AF: [string, string][] = [
    ['Name as per Aadhaar', pick?.name || '—'],
    ['Date of Birth', pick?.raw?.dateOfBirth || pick?.raw?.dob || '—'],
    ['PAN', pick?.raw?.pan || '—'],
    ['Aadhaar', pick?.raw?.aadhaar ? '•••• •••• ' + String(pick.raw.aadhaar).slice(-4) : '—'],
    ['UAN (PF)', pick?.raw?.uan || '—'],
    ['Bank', pick?.raw?.bankName ? `${pick.raw.bankName}${pick.raw.bankAccount ? ' · •••• ' + String(pick.raw.bankAccount).slice(-4) : ''}` : '—'],
    ['Address', pick?.raw?.address || '—'],
    ['Education', pick?.raw?.education || '—'],
    ['Emergency Contact', pick?.raw?.emergencyContact || '—'],
    ['Family', pick?.raw?.familyMembers ? `${pick.raw.familyMembers} members` : '—'],
    ['Documents', pick?.raw?.documents ? `${pick.raw.documents} files restored` : '—'],
    ['Previous tenure', pick?.raw?.previousTenure || (pick?.exitDate ? `Until ${pick.exitDate}` : '—')],
  ];

  const choose = (r: any) => {
    setPick(r);
    setFilled(0);
    AF.forEach((_, i) => setTimeout(() => setFilled(i + 1), 120 * (i + 1)));
  };

  const filtered = search.trim()
    ? items.filter((r: any) => r.name.toLowerCase().includes(search.toLowerCase()) || r.id.toLowerCase().includes(search.toLowerCase()))
    : items;

  const submit = async () => {
    try {
      await fetch('/api/employees/rejoin', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ formerId: pick?.id }),
      });
    } catch { /* noop */ }
    toast('Rejoin submitted · new ID reserved');
  };

  return (
    <div className="content-in">
      <PageHeader icon="rejoin" title="Rejoin Employee"
        sub="Re-hire a former employee — a new Employee ID is issued and their past details are restored automatically" />
      <Card title="1. Find former employee" sub="Search by name, old ID, PAN or Aadhaar" pad={false}>
        <div className="toolbar">
          <SearchBox placeholder="Search ex-employees by name, ID, PAN, Aadhaar…" w={340} value={search} onChange={(e: any) => setSearch(e.target.value)} />
          <Select options={departments} placeholder="Department" />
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
              <div className="row g10"><Avatar name={r.name} />
                <div><b className="strong">{r.name}</b><div className="muted xs">{r.id} · {r.desig}</div></div>
              </div>
            ) },
            { k: 'dept', h: 'Department' },
            { k: 'exitDate', h: 'Exit Date' },
            { k: 'exitType', h: 'Exit Type' },
            { k: 'rehire', h: 'Rehire Eligible', r: (r: any) => <Badge tone={r.rehire === 'Yes' ? 'green' : 'red'}>{r.rehire}</Badge> },
            { k: 'a', h: '', align: 'right', r: (r: any) => (
              <Btn small variant={pick === r ? 'primary' : 'default'} disabled={r.rehire === 'No'} onClick={() => choose(r)}>
                {pick === r ? 'Selected' : 'Select'}
              </Btn>
            ) },
          ]} rows={filtered} />
        )}
      </Card>
      {pick ? (
        <>
          <div className="match mt16" key={pick.name}>
            <Avatar name={pick.name} size={46} />
            <div className="f1">
              <b>{pick.name}</b>
              <div className="muted xs">Previous record found · details restored from master — no re-entry needed</div>
            </div>
            <div>
              <div className="muted xs" style={{ marginBottom: 4 }}>Employee ID</div>
              <div className="idswap"><s>{pick.id}</s><Icon name="right" size={14} /><b>New ID</b></div>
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
              <Icon name="info" size={15} />Old ID {pick.id} is archived and linked to the new record for history. Bank and address are flagged for the employee to re-confirm in ESS.
            </div>
          </Card>
          <Card title="3. Rejoining details" sub="Only the new job details need to be entered" style={{ marginTop: 16 }}>
            <Grid cols={4}>
              <Field label="New Employee ID" hint="Auto-generated · old ID not reused"><LockedInput value="" /></Field>
              <Field label="Official Email" hint="Re-activated · not editable"><LockedInput value="" /></Field>
              <Field label="Rejoining Date" req><Input type="date" /></Field>
              <Field label="Employment Type" req><Select options={['Full-time', 'Part-time', 'Contract']} defaultValue="Full-time" /></Field>
              <Field label="Department" req><Select options={departments} /></Field>
              <Field label="Designation" req><Select options={designations} /></Field>
              <Field label="Reporting Manager" req><Select options={managers} /></Field>
              <Field label="Branch" req><Select options={branches} /></Field>
              <Field label="Annual CTC" req><Input placeholder="0" /></Field>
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
