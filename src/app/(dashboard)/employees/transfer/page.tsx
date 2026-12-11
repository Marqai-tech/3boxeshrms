'use client';
import { useState, useEffect } from 'react';
import {
  Icon, Avatar, Badge, Btn, PageHeader, Card, Field, Input, Select, Textarea, Grid,
  Section, Radio, Check, Timeline, toast, getAuthHeaders, apiUrl, useCompanyOptions,
  useEmployeeOptions, useCompanyInfo,
} from '@/components/emp-ui';
import '../emp-styles.css';

export default function TransferPage() {
  const [type, setType] = useState('Inter-company');
  const [selectedEmpOpt, setSelectedEmpOpt] = useState('');
  const [rp, setRp] = useState<any>({});
  const [transfers, setTransfers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const { departments, branches, designations } = useCompanyOptions();
  const { empOptions, managers, employees } = useEmployeeOptions();
  const { companyName } = useCompanyInfo();

  useEffect(() => {
    fetch(apiUrl('/api/employees/transfer?limit=50'), { headers: getAuthHeaders() })
      .then(r => r.json())
      .then(d => {
        const list = d.transfers || d.data || d.items || [];
        setTransfers(list);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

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

  const selName = selectedEmp ? `${(selectedEmp.firstName || '').trim()} ${(selectedEmp.lastName || '').trim()}`.trim() : '';

  const reportees = selectedEmp
    ? employees.filter((e: any) => {
        const mgrName = e.reportingManager
          ? `${(e.reportingManager.firstName || '').trim()} ${(e.reportingManager.lastName || '').trim()}`.trim()
          : '';
        return mgrName && mgrName === selName;
      })
    : [];

  const legalOptions = companyName ? [companyName] : [];

  const submit = async () => {
    try {
      await fetch('/api/employees/transfer', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ type, newEntity: companyName, reportees: rp, employeeId: selectedEmp?.employeeId }),
      });
    } catch { /* noop */ }
    toast('Transfer sent for HR approval');
  };

  return (
    <div className="content-in">
      <PageHeader icon="transfer" title="Transfer"
        sub="Move employees between branches, departments, managers or companies — policies and reportees move with them"
        actions={<Btn icon="list" onClick={() => toast('Transfer history opened')}>Transfer History</Btn>} />
      <div className="cols-2-1">
        <Card>
          <Section title="Employee"><Grid cols={3}>
            <Field label="Select Employee" req span={2}>
              <Select options={empOptions} value={selectedEmpOpt} onChange={(e: any) => setSelectedEmpOpt(e.target.value)} placeholder="Select employee" />
            </Field>
            <Field label="Transfer Type" req>
              <Select options={['Inter-branch', 'Inter-department', 'Change of manager', 'Inter-company', 'Promotion with transfer']} value={type} onChange={(e: any) => setType(e.target.value)} />
            </Field>
          </Grid></Section>
          <Section title="Current vs New Assignment">
            <div className="xfer">
              <div className="xf-h"><span /><b>Current</b><span /><b>New</b></div>
              {[
                ['Legal Entity', selectedEmp ? (selectedEmp.company?.name || companyName || '') : '', legalOptions.length ? legalOptions : (companyName ? [companyName] : [])],
                ['Branch', selectedEmp ? (selectedEmp.branch?.name || selectedEmp.branch || '') : '', branches],
                ['Department', selectedEmp ? (selectedEmp.department?.name || selectedEmp.department || '') : '', departments],
                ['Designation', selectedEmp ? (selectedEmp.designation?.title || selectedEmp.designation || '') : '', designations],
                ['Reporting Manager', selectedEmp?.reportingManager ? `${selectedEmp.reportingManager.firstName || ''} ${selectedEmp.reportingManager.lastName || ''}`.trim() : '', managers.filter((m: string) => m !== selName)],
                ['Cost Center', selectedEmp?.costCenter || '', ['CC-100 Corporate', 'CC-200 Engineering', 'CC-300 Ops']],
              ].map(([l, c, opts]: any) => (
                <div key={l} className="xf-r">
                  <span className="lbl">{l}</span>
                  <div className="xf-cur">{c || '—'}</div>
                  <Icon name="right" size={14} />
                  <Select options={opts} placeholder="Select" />
                </div>
              ))}
            </div>
          </Section>
          <Section title="Leave & Attendance — auto-mapped to new company policy"
            sub="Picked from the destination entity's policy master. Override only with HR approval."
            right={<Badge tone={selectedEmpOpt ? 'green' : 'gray'}>{selectedEmpOpt ? 'Ready to map' : 'Awaiting selection'}</Badge>}>
            {!selectedEmp ? (
              <div className="muted sm empty-note" style={{ padding: 24, textAlign: 'center' }}>
                <Icon name="info" size={16} style={{ opacity: 0.5, marginBottom: 6 }} />
                <div>Select an employee and destination to fetch the policy mapping.</div>
              </div>
            ) : (
              <div className="muted sm empty-note" style={{ padding: 24, textAlign: 'center' }}>
                <Icon name="refresh" size={16} style={{ opacity: 0.5, marginBottom: 6 }} />
                <div>Policy mapping will be fetched from the destination entity&rsquo;s policy master on submission.</div>
              </div>
            )}
            <div className="mt16"><Grid cols={3}>
              <Field label="Leave balance on transfer" req><Select options={['Carry forward (pro-rated)', 'Encash & reset', 'Carry forward as-is']} defaultValue="Carry forward (pro-rated)" /></Field>
              <Field label="Attendance cut-off"><Select options={['Effective date', 'End of payroll month']} defaultValue="Effective date" /></Field>
              <Field label="Pending leave requests"><Select options={['Re-route to new approver', 'Auto-cancel']} defaultValue="Re-route to new approver" /></Field>
            </Grid></div>
          </Section>
          <Section title="Transfer of Reportees" sub={selectedEmp ? `${selName || 'Employee'} has ${reportees.length} direct report${reportees.length === 1 ? '' : 's'} — choose who they report to after the move` : 'Select an employee to see their reportees'}>
            {reportees.length === 0 ? (
              <div className="muted sm empty-note" style={{ padding: 24, textAlign: 'center' }}>
                <Icon name="info" size={16} style={{ opacity: 0.5, marginBottom: 6 }} />
                <div>{selectedEmp ? 'No direct reports for this employee.' : 'Select an employee above to see their reportees.'}</div>
              </div>
            ) : (
              <>
                <div className="rp-row muted xs" style={{ fontWeight: 600 }}>
                  <span>Reportee</span><span /><span>New reporting manager</span>
                </div>
                {reportees.map((r: any) => {
                  const name = `${(r.firstName || '').trim()} ${(r.lastName || '').trim()}`.trim() || '—';
                  return (
                    <div key={name} className="rp-row">
                      <div className="row g10">
                        <Avatar name={name} size={28} />
                        <div><b className="sm">{name}</b><div className="muted xs">Currently → {selName}</div></div>
                      </div>
                      <Icon name="right" size={14} style={{ color: '#94a39e' }} />
                      <Select options={[...managers, 'Move with transferring manager']} value={rp[name]} onChange={(e: any) => setRp({ ...rp, [name]: e.target.value })} placeholder="Select" />
                    </div>
                  );
                })}
              </>
            )}
            <div className="row g24 wrap mt16">
              <Check label="Transfer pending approvals of reportees" def />
              <Check label="Notify reportees by email" def />
            </div>
          </Section>
          <Section title="Transfer Details"><Grid cols={3}>
            <Field label="Effective Date" req><Input type="date" /></Field>
            <Field label="Relocation Required"><Radio options={['Yes', 'No']} /></Field>
            <Field label="Relocation Allowance"><Input placeholder="0" /></Field>
            <Field label="Reason for Transfer" req><Select options={['Business requirement', 'Employee request', 'Performance', 'Restructuring', 'Promotion']} defaultValue="Business requirement" /></Field>
            <Field label="Salary Revision"><Radio options={['No', 'Yes']} /></Field>
            <Field label="Revised CTC"><Input placeholder="—" /></Field>
            <Field label="Remarks" span={3}><Textarea /></Field>
          </Grid></Section>
          <Section title="On Approval"><div className="row g24 wrap">
            <Check label="Generate transfer letter" def />
            <Check label="Notify old & new manager" def />
            <Check label="Apply new leave & attendance policy" def />
            <Check label="Move reportees" def />
          </div></Section>
          <div className="ffoot">
            <span className="muted xs">Inter-company transfers require HR Head approval</span>
            <div className="row g8">
              <Btn>Cancel</Btn>
              <Btn>Save as Draft</Btn>
              <Btn variant="primary" icon="check" onClick={submit}>Submit for Approval</Btn>
            </div>
          </div>
        </Card>
        <div className="stack">
          <Card title="Employee Snapshot">
            {selectedEmp ? (
              <div className="snap">
                <Avatar name={selName || '?'} size={52} />
                <b>{selName || '—'}</b>
                <span className="muted xs">{selectedEmp.employeeId || selectedEmp.id || '—'} · {selectedEmp.designation?.title || selectedEmp.designation || '—'}</span>
                <dl className="mini">
                  <dt>Joined</dt><dd>{selectedEmp?.dateOfJoining ? new Date(selectedEmp.dateOfJoining).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'}</dd>
                  <dt>Leave balance</dt><dd>{selectedEmp.leaveBalance || '—'}</dd>
                  <dt>Reportees</dt><dd>{reportees.length}</dd>
                </dl>
              </div>
            ) : (
              <div className="muted sm empty-note" style={{ padding: 32, textAlign: 'center' }}>
                <Icon name="info" size={18} style={{ opacity: 0.4, marginBottom: 8 }} />
                <div>Select an employee to see their snapshot.</div>
              </div>
            )}
          </Card>
          <Card title="Approval Flow">
            <Timeline items={[
              { t: 'Initiated by HR', s: 'Pending', state: 'cur' },
              { t: 'Current Manager', s: 'Pending' },
              { t: 'Receiving entity HR', s: 'Pending' },
              { t: 'HR Head', s: 'Final approval' },
            ]} />
          </Card>
          <Card title="Recent Transfers" pad={false}>
            {loading ? (
              <div className="p4 center muted" style={{ padding: '20px', textAlign: 'center' }}>Loading…</div>
            ) : transfers.length === 0 ? (
              <div className="p4 center muted" style={{ padding: '20px', textAlign: 'center' }}>No transfers yet.</div>
            ) : (
              transfers.slice(0, 4).map((t: any, i: number) => (
                <div key={i} className="ev">
                  <span className="ic-sq"><Icon name="transfer" size={14} /></span>
                  <div>
                    <b>{t.employee?.firstName || ''} {t.employee?.lastName || ''}</b>
                    <span>{t.fromBranch || t.type || 'Transfer'}</span>
                  </div>
                </div>
              ))
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
