'use client';
import { useState, useEffect } from 'react';
import {
  Icon, Badge, Btn, PageHeader, Card, Field, Input, Select, Textarea, Grid,
  Check, Modal, Tabs, Stat, Table, Timeline, toast,
  useEmployeeOptions, getAuthHeaders, apiUrl,
} from '@/components/emp-ui';
import '../emp-styles.css';

// Sample display data — shown only as fallback when the assets API returns no records.
const SAMPLE_ASSETS: any[] = [
  ['laptop', 'Laptop', 'Dell Latitude 5440', 'MQ-LT-0412', 'SN 7H2K9Q3', '09 Jun 2023', 'Good', true],
  ['idcard', 'ID & Access card', 'HID Prox', 'MQ-AC-1188', 'Floor 3, 4 · Server room ✕', '09 Jun 2023', 'Good', true],
  ['phone', 'Mobile', 'iPhone 14 (128 GB)', 'MQ-MB-0077', 'IMEI •••• 4410', '02 Jan 2025', 'Minor scratches', true],
  ['briefcase', 'Accessories', 'Headset + Dock', 'MQ-AX-0950', '—', '09 Jun 2023', 'Good', false],
];

const SAMPLE_ACCESS: any[] = [
  ['mail', 'Google Workspace', 'user@example.com', 'User', 'Active', 'IT'],
  ['key', 'ESS / HRMS portal', 'user@example.com', 'Employee', 'Active', 'System'],
  ['link', 'GitHub (org)', 'user-org', 'Maintainer', 'Active', 'IT'],
  ['shield', 'VPN (FortiClient)', 'user', 'Standard', 'Active', 'IT'],
  ['grid', 'Jira / Confluence', 'user', 'Developer', 'Active', 'IT'],
  ['building', 'AWS Console', 'user-dev', 'Read-only', 'Revoked', 'IT'],
];

const SAMPLE_AUDIT = [
  { t: 'AWS Console access revoked', s: 'IT Admin', state: 'done' },
  { t: 'Mobile issued', s: 'Admin', state: 'done' },
  { t: 'GitHub Maintainer role granted', s: 'IT', state: 'done' },
  { t: 'VPN & Jira provisioned', s: 'IT', state: 'done' },
  { t: 'Laptop, ID card, accessories issued', s: 'Admin', state: 'done' },
  { t: 'Official mailbox & ESS login created', s: 'System', state: 'done' },
];

export default function AssetsPage() {
  const [tab, setTab] = useState('Assets');
  const [add, setAdd] = useState(false);
  const [selectedEmpOpt, setSelectedEmpOpt] = useState('');
  const [assets, setAssets] = useState<any[]>([]);
  const [access, setAccess] = useState<any[]>([]);
  const [audit, setAudit] = useState<any[]>([]);
  const [assetsLoading, setAssetsLoading] = useState(false);
  const { empOptions, employees } = useEmployeeOptions();

  const parseOption = (opt: string) => {
    const idx = opt.lastIndexOf(' · ');
    if (idx < 0) return { name: opt, id: '' };
    return { name: opt.slice(0, idx), id: opt.slice(idx + 3) };
  };

  const parsed = selectedEmpOpt ? parseOption(selectedEmpOpt) : null;
  const selectedEmp = parsed
    ? employees.find((e: any) => {
        const eid = e.employeeId || e.id || '';
        const ename = `${(e.firstName || '').trim()} ${(e.lastName || '').trim()}`.trim();
        return (parsed.id && eid === parsed.id) || (parsed.name && ename === parsed.name);
      })
    : null;

  const selectedName = parsed?.name || '';
  const selectedId = parsed?.id || '';

  useEffect(() => {
    if (!selectedId) { setAssets([]); setAccess([]); setAudit([]); return; }
    setAssetsLoading(true);
    const h = getAuthHeaders();
    // Try fetching assets from API
    fetch(apiUrl(`/api/assets?employeeId=${encodeURIComponent(selectedId)}&limit=200`), { headers: h })
      .then(r => r.json())
      .then(d => {
        const list = d.assets || d.data || d.items || [];
        if (Array.isArray(list) && list.length > 0) {
          const mapped = list.map((a: any) => [
            a.icon || 'briefcase',
            a.name || a.title || '',
            a.model || a.description || '',
            a.tag || a.assetTag || '',
            a.serial || a.details || '—',
            a.issuedOn || a.issueDate || '—',
            a.condition || '—',
            !!a.acknowledged,
          ]);
          setAssets(mapped);
        } else {
          setAssets([]);
        }
        setAssetsLoading(false);
      })
      .catch(() => { setAssets([]); setAssetsLoading(false); });
    // Try fetching access records
    fetch(apiUrl(`/api/access?employeeId=${encodeURIComponent(selectedId)}&limit=200`), { headers: h })
      .then(r => r.json())
      .then(d => {
        const list = d.access || d.data || d.items || [];
        if (Array.isArray(list) && list.length > 0) {
          const mapped = list.map((a: any) => [
            a.icon || 'key',
            a.system || a.name || '',
            a.username || a.loginId || '',
            a.role || a.accessLevel || '',
            a.status || 'Active',
            a.grantedBy || a.issuer || 'IT',
          ]);
          setAccess(mapped);
        } else {
          setAccess([]);
        }
      })
      .catch(() => setAccess([]));
    // Audit log
    fetch(apiUrl(`/api/assets/audit?employeeId=${encodeURIComponent(selectedId)}&limit=50`), { headers: h })
      .then(r => r.json())
      .then(d => {
        const list = d.audit || d.data || d.items || [];
        if (Array.isArray(list) && list.length > 0) {
          const mapped = list.map((a: any) => ({
            t: a.action || a.title || a.event || '',
            s: `${a.actor || a.by || 'System'}${a.timestamp ? ' · ' + a.timestamp : ''}`,
            state: 'done',
          }));
          setAudit(mapped);
        } else {
          setAudit([]);
        }
      })
      .catch(() => setAudit([]));
  }, [selectedId]);

  const displayAssets = assets.length > 0 ? assets : (selectedId ? [] : SAMPLE_ASSETS);
  const displayAccess = access.length > 0 ? access : (selectedId ? [] : SAMPLE_ACCESS);
  const displayAudit = audit.length > 0 ? audit : (selectedId ? [] : SAMPLE_AUDIT);
  const isSample = assets.length === 0 && access.length === 0 && audit.length === 0 && !selectedId;

  const save = () => {
    setAdd(false);
    toast(tab === 'Assets' ? 'Asset assigned — acknowledgement sent to employee' : 'Access granted and recorded');
  };

  return (
    <div className="content-in">
      <PageHeader icon="laptop" title="Assets & Access"
        sub="Record every asset issued and every system credential granted — used for exit clearance and audits"
        actions={<>
          <Select options={empOptions} value={selectedEmpOpt} onChange={(e: any) => setSelectedEmpOpt(e.target.value)} placeholder="Select employee" />
          <Btn variant="primary" icon="plus" onClick={() => setAdd(true)}>
            {tab === 'Assets' ? 'Assign Asset' : 'Grant Access'}
          </Btn>
        </>} />
      <div className="stats4">
        <Stat label="Assets issued" value={displayAssets.length} />
        <Stat label="Systems with access" value={displayAccess.length} tone="blue" />
        <Stat label="Pending acknowledgement" value={displayAssets.filter((a: any) => !a[7]).length} tone="amber" />
        <Stat label="Revoked (history)" value={displayAccess.filter((a: any) => a[4] !== 'Active').length} tone="gray" />
      </div>
      <Tabs tabs={[['Assets', displayAssets.length], ['Access & Credentials', displayAccess.length], ['Audit Log', displayAudit.length]]} value={tab} onChange={setTab} />

      {isSample && (
        <div className="info-b mb12">
          <Icon name="info" size={15} />Showing <b>sample data</b> for illustration. Select an employee above to fetch their live asset &amp; access records from the API.
        </div>
      )}

      {tab === 'Assets' && (
        <Card pad={false}>
          {assetsLoading ? (
            <div className="p4 center muted" style={{ padding: '40px', textAlign: 'center' }}>
              <span className="spin" style={{ display: 'inline-block', marginRight: 8 }} />Loading assets…
            </div>
          ) : displayAssets.length === 0 ? (
            <div className="p4 center muted" style={{ padding: '40px', textAlign: 'center' }}>
              <Icon name="laptop" size={26} style={{ opacity: 0.4, marginBottom: 8 }} />
              <div>{selectedId ? 'No assets issued to this employee.' : 'Select an employee to see their assets.'}</div>
            </div>
          ) : (
            <Table cols={[
              { k: 0, h: 'Asset', r: (r: any) => (
                <div className="row g10">
                  <span className="asset-ic"><Icon name={r[0]} size={16} /></span>
                  <div><b className="strong">{r[1]}</b><div className="muted xs">{r[2]}</div></div>
                </div>
              ) },
              { k: 3, h: 'Asset Tag', r: (r: any) => <span className="mono">{r[3]}</span> },
              { k: 4, h: 'Serial / Details', r: (r: any) => <span className="xs muted">{r[4]}</span> },
              { k: 5, h: 'Issued On' },
              { k: 6, h: 'Condition' },
              { k: 7, h: 'Employee Ack.', r: (r: any) => r[7]
                ? <span className="verify"><Icon name="check" size={12} stroke={3} />Signed</span>
                : <Badge tone="amber">Pending</Badge>
              },
              { k: 'a', h: '', align: 'right', r: () => (
                <div className="row g6 jr">
                  <Btn small onClick={() => toast('Return initiated')}>Return</Btn>
                  <Icon name="more" size={16} />
                </div>
              ) },
            ]} rows={displayAssets} />
          )}
        </Card>
      )}

      {tab === 'Access & Credentials' && (
        <Card>
          <div className="info-b mb12">
            <Icon name="lock" size={15} />Only usernames and access levels are recorded. Passwords are never stored or shown — reset links go straight to the employee.
          </div>
          {displayAccess.length === 0 ? (
            <div className="p4 center muted" style={{ padding: '40px', textAlign: 'center' }}>
              <Icon name="lock" size={26} style={{ opacity: 0.4, marginBottom: 8 }} />
              <div>{selectedId ? 'No access records for this employee.' : 'Select an employee to see their access records.'}</div>
            </div>
          ) : (<>
            <div className="acc-row muted xs" style={{ fontWeight: 600 }}>
              <span /><span>System · Username</span><span>Role</span><span>Status</span><span />
            </div>
            {displayAccess.map(a => (
              <div key={a[1]} className="acc-row">
                <span className="asset-ic"><Icon name={a[0]} size={15} /></span>
                <div><b className="sm">{a[1]}</b><div className="mask muted">{a[2]}</div></div>
                <div><div className="sm">{a[3]}</div><div className="muted xs">{a[5]}</div></div>
                <Badge tone={a[4] === 'Active' ? 'green' : 'gray'}>{a[4]}</Badge>
                <Btn small variant={a[4] === 'Active' ? 'default' : 'ghost'}
                  disabled={a[4] !== 'Active'}
                  onClick={() => toast('Access revoked', 'red')}>
                  Revoke
                </Btn>
              </div>
            ))}
          </>)}
        </Card>
      )}

      {tab === 'Audit Log' && (
        <Card>
          {displayAudit.length === 0 ? (
            <div className="p4 center muted" style={{ padding: '40px', textAlign: 'center' }}>
              <Icon name="clock" size={26} style={{ opacity: 0.4, marginBottom: 8 }} />
              <div>{selectedId ? 'No audit entries for this employee.' : 'Select an employee to see the audit log.'}</div>
            </div>
          ) : <Timeline items={displayAudit} />}
        </Card>
      )}

      <Modal open={add} onClose={() => setAdd(false)}
        title={tab === 'Assets' ? 'Assign asset' : 'Grant system access'}
        sub={selectedEmpOpt || 'Select an employee from the header'}
        footer={<>
          <Btn onClick={() => setAdd(false)}>Cancel</Btn>
          <Btn variant="primary" icon="check" onClick={save}>Save record</Btn>
        </>}>
        {tab === 'Assets' ? (
          <Grid cols={2}>
            <Field label="Asset Category" req><Select options={['Laptop', 'Desktop', 'Mobile', 'ID & Access card', 'SIM card', 'Accessories', 'Vehicle']} /></Field>
            <Field label="Asset Tag" req><Input placeholder="e.g. MQ-LT-0431" /></Field>
            <Field label="Issue Date" req><Input type="date" /></Field>
            <Field label="Condition" req><Select options={['New', 'Good', 'Minor wear']} defaultValue="New" /></Field>
            <Field label="Remarks" span={2}><Textarea /></Field>
            <Field span={2} label=" "><Check label="Ask employee to e-sign acknowledgement" def /></Field>
          </Grid>
        ) : (
          <Grid cols={2}>
            <Field label="System" req><Select options={['Google Workspace', 'GitHub', 'AWS Console', 'VPN', 'Jira / Confluence', 'Tally', 'Biometric']} /></Field>
            <Field label="Username / Login ID" req><Input placeholder="e.g. user.name" /></Field>
            <Field label="Access Level" req><Select options={['Read-only', 'Standard', 'Developer', 'Admin']} /></Field>
            <Field label="Valid Until"><Input type="date" /></Field>
            <Field label="Justification" span={2}><Textarea /></Field>
          </Grid>
        )}
      </Modal>
    </div>
  );
}
