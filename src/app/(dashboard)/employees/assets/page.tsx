'use client';
import { useState } from 'react';
import {
  Icon, Badge, Btn, PageHeader, Card, Field, Input, Select, Textarea, Grid,
  Check, Modal, Tabs, Stat, Table, Timeline, toast,
} from '@/components/emp-ui';
import '../emp-styles.css';

const empOptions = ['Madhuri N · MQ-0001', 'Rohan Kulkarni · MQ-0014', 'Priya Sharma · MQ-0021', 'Aarav Mehta · MQ-0032', 'Sneha Reddy · MQ-0047', 'Vikram Iyer · MQ-0048', 'Fatima Khan · MQ-0039', 'Arjun Nair · MQ-0041', 'Kavya Joshi · MQ-0044', 'Imran Shaikh · MQ-0045', 'Neha Gupta · MQ-0046'];

const ASSETS: any[] = [
  ['laptop', 'Laptop', 'Dell Latitude 5440', 'MQ-LT-0412', 'SN 7H2K9Q3', '09 Jun 2023', 'Good', true],
  ['idcard', 'ID & Access card', 'HID Prox', 'MQ-AC-1188', 'Floor 3, 4 · Server room ✕', '09 Jun 2023', 'Good', true],
  ['phone', 'Mobile', 'iPhone 14 (128 GB)', 'MQ-MB-0077', 'IMEI •••• 4410', '02 Jan 2025', 'Minor scratches', true],
  ['briefcase', 'Accessories', 'Headset + Dock', 'MQ-AX-0950', '—', '09 Jun 2023', 'Good', false],
];

const ACCESS: any[] = [
  ['mail', 'Google Workspace', 'fatima.k@marqaitech.com', 'User', 'Active', 'IT · 09 Jun 2023'],
  ['key', 'ESS / HRMS portal', 'fatima.k@marqaitech.com', 'Employee', 'Active', 'System · 09 Jun 2023'],
  ['link', 'GitHub (org)', 'fatima-mq', 'Maintainer', 'Active', 'Aarav M · 12 Jun 2023'],
  ['shield', 'VPN (FortiClient)', 'fkhan', 'Standard', 'Active', 'IT · 12 Jun 2023'],
  ['grid', 'Jira / Confluence', 'fatima.k', 'Developer', 'Active', 'IT · 12 Jun 2023'],
  ['building', 'AWS Console', 'fatima.k-dev', 'Read-only', 'Revoked', 'IT · 02 Oct 2026'],
];

const AUDIT = [
  { t: 'AWS Console access revoked', s: 'IT Admin · 02 Oct 2026 · project ended', state: 'done' },
  { t: 'Mobile MQ-MB-0077 issued', s: 'Admin · 02 Jan 2025 · condition: new', state: 'done' },
  { t: 'GitHub Maintainer role granted', s: 'Aarav Mehta · 12 Jun 2023', state: 'done' },
  { t: 'VPN & Jira provisioned', s: 'IT · 12 Jun 2023', state: 'done' },
  { t: 'Laptop, ID card, accessories issued', s: 'Admin · 09 Jun 2023', state: 'done' },
  { t: 'Official mailbox & ESS login created', s: 'System · 09 Jun 2023 · welcome email sent', state: 'done' },
];

export default function AssetsPage() {
  const [tab, setTab] = useState('Assets');
  const [add, setAdd] = useState(false);

  const save = () => {
    setAdd(false);
    toast(tab === 'Assets' ? 'Asset assigned — acknowledgement sent to employee' : 'Access granted and recorded');
  };

  return (
    <div className="content-in">
      <PageHeader icon="laptop" title="Assets & Access"
        sub="Record every asset issued and every system credential granted — used for exit clearance and audits"
        actions={<>
          <Select options={empOptions} defaultValue={empOptions[6]} />
          <Btn variant="primary" icon="plus" onClick={() => setAdd(true)}>
            {tab === 'Assets' ? 'Assign Asset' : 'Grant Access'}
          </Btn>
        </>} />
      <div className="stats4">
        <Stat label="Assets issued" value={4} sub="Value ₹ 1,42,300" />
        <Stat label="Systems with access" value={5} tone="blue" />
        <Stat label="Pending acknowledgement" value={1} tone="amber" />
        <Stat label="Revoked (history)" value={1} tone="gray" />
      </div>
      <Tabs tabs={[['Assets', 4], ['Access & Credentials', 6], ['Audit Log', 9]]} value={tab} onChange={setTab} />

      {tab === 'Assets' && (
        <Card pad={false}>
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
          ]} rows={ASSETS} />
        </Card>
      )}

      {tab === 'Access & Credentials' && (
        <Card>
          <div className="info-b mb12">
            <Icon name="lock" size={15} />Only usernames and access levels are recorded. Passwords are never stored or shown — reset links go straight to the employee.
          </div>
          <div className="acc-row muted xs" style={{ fontWeight: 600 }}>
            <span /><span>System · Username</span><span>Role</span><span>Status</span><span />
          </div>
          {ACCESS.map(a => (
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
        </Card>
      )}

      {tab === 'Audit Log' && (
        <Card><Timeline items={AUDIT} /></Card>
      )}

      <Modal open={add} onClose={() => setAdd(false)}
        title={tab === 'Assets' ? 'Assign asset' : 'Grant system access'}
        sub="Fatima Khan · MQ-0039"
        footer={<>
          <Btn onClick={() => setAdd(false)}>Cancel</Btn>
          <Btn variant="primary" icon="check" onClick={save}>Save record</Btn>
        </>}>
        {tab === 'Assets' ? (
          <Grid cols={2}>
            <Field label="Asset Category" req><Select options={['Laptop', 'Desktop', 'Mobile', 'ID & Access card', 'SIM card', 'Accessories', 'Vehicle']} /></Field>
            <Field label="Asset Tag" req><Select options={['MQ-LT-0431 (Available)', 'MQ-LT-0432 (Available)']} /></Field>
            <Field label="Issue Date" req><Input type="date" defaultValue="2026-12-08" /></Field>
            <Field label="Condition" req><Select options={['New', 'Good', 'Minor wear']} defaultValue="New" /></Field>
            <Field label="Remarks" span={2}><Textarea /></Field>
            <Field span={2} label=" "><Check label="Ask employee to e-sign acknowledgement" def /></Field>
          </Grid>
        ) : (
          <Grid cols={2}>
            <Field label="System" req><Select options={['Google Workspace', 'GitHub', 'AWS Console', 'VPN', 'Jira / Confluence', 'Tally', 'Biometric']} /></Field>
            <Field label="Username / Login ID" req><Input placeholder="e.g. fatima.k" /></Field>
            <Field label="Access Level" req><Select options={['Read-only', 'Standard', 'Developer', 'Admin']} /></Field>
            <Field label="Valid Until"><Input type="date" /></Field>
            <Field label="Justification" span={2}><Textarea /></Field>
          </Grid>
        )}
      </Modal>
    </div>
  );
}
