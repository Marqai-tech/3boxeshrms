'use client';
import { useState, useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import {
  Icon, Badge, Btn, PageHeader, Card, Field, Input, Select, Textarea, Grid,
  Section, Toggle, toast, getAuthHeaders, apiUrl, useEmployeeOptions,
} from '@/components/emp-ui';
import '../emp-styles.css';

const WF_TYPES: [string, string, string, string][] = [
  ['update_profile', 'Profile Update Request', '/employees/update-requests', 'Employee self-service profile change requests'],
  ['probation_confirmation', 'Probation Confirmation', '/employees/probation', 'Probation review → confirm/extend/terminate'],
  ['transfer', 'Transfer', '/employees/transfer', 'Employee transfer between departments/branches/companies'],
  ['termination', 'Termination', '/employees/termination', 'Involuntary separation with compliance checks'],
  ['resignation', 'Resignation', '/employees/resignation', 'Voluntary resignation with exit survey'],
];
const APPROVER_TYPES = [
  ['reporting_manager', 'Reporting Manager'],
  ['hr_admin', 'HR Admin'],
  ['tenant_admin', 'MD / Tenant Admin'],
  ['ceo', 'CEO'],
  ['specific_employee', 'Specific Employee'],
  ['finance', 'Finance'],
];

export default function WorkflowsPage() {
  const router = useRouter();
  const [selType, setSelType] = useState('');
  const [configs, setConfigs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [designations, setDesignations] = useState<any[]>([]);
  const { employees } = useEmployeeOptions();

  useEffect(() => {
    fetch(apiUrl('/api/employees/workflow-config'), { headers: getAuthHeaders() })
      .then(r => r.json()).then(d => { setConfigs(d.configs || []); setLoading(false); })
      .catch(() => setLoading(false));
    fetch(apiUrl('/api/designations?limit=200'), { headers: getAuthHeaders() })
      .then(r => r.json()).then(d => setDesignations(d.data || d.designations || []))
      .catch(() => {});
  }, []);

  const curType = WF_TYPES.find(([k]) => k === selType);
  const curConfig = configs.find((c: any) => c.workflowType === selType);
  const curTiers = curConfig?.parsedConfig?.tiers || [];

  return (
    <div className="content-in">
      <PageHeader icon="workflow" title="Approval Workflows"
        sub="Configure approval chains for each request type"
        actions={<>
          <Btn icon="inbox" onClick={() => router.push('/employees/my-approvals')}>My Approvals</Btn>
          <Btn variant="primary" icon="plus" onClick={() => {
            if (!selType) { toast('Please select a request type first', 'red'); return; }
          }}>New Workflow</Btn>
        </>} />

      {/* DDL — Select request type */}
      <Card style={{ marginBottom: 16 }}>
        <Section title="Select Request Type" sub="Choose the request type to configure its approval flow">
          <Grid cols={2}>
            <Field label="Request Type" req>
              <div className="sel" style={{ width: '100%' }}>
                <select className="inp" style={{ height: 42, fontSize: 14 }} value={selType} onChange={(e: any) => setSelType(e.target.value)}>
                  <option value="">— Select —</option>
                  {WF_TYPES.map(([k, label]) => {
                    const cfg = configs.find((c: any) => c.workflowType === k);
                    const tierCount = cfg?.parsedConfig?.tiers?.length || 0;
                    return <option key={k} value={k}>{label} {tierCount > 0 ? `· ${tierCount} level${tierCount > 1 ? 's' : ''}` : '· Not configured'}</option>;
                  })}
                </select>
                <Icon name="down" size={14} />
              </div>
            </Field>
            {curType && <Field label="Description"><Input value={curType[3]} readOnly className="inp ro" /></Field>}
          </Grid>
        </Section>
      </Card>

      {/* Left nav */}
      {!loading && (
        <div className="cfg">
          <Card pad={false}>
            <div className="cfg-nav">
              {WF_TYPES.map(([k, label]) => {
                const cfg = configs.find((c: any) => c.workflowType === k);
                const tierCount = cfg?.parsedConfig?.tiers?.length || 0;
                return (
                  <a key={k} className={selType === k ? 'on' : ''} onClick={() => setSelType(k)}>
                    <div><div>{label}</div><small>{tierCount > 0 ? `${tierCount} level${tierCount > 1 ? 's' : ''}` : 'Not configured'}</small></div>
                    {tierCount === 0 ? <Badge>Draft</Badge> : <Badge tone="green">Active</Badge>}
                  </a>
                );
              })}
            </div>
          </Card>

          {selType && curType ? (
            <TierEditor key={selType} workflowType={selType} workflowName={curType[1]} existingTiers={curTiers} designations={designations} employees={employees} />
          ) : (
            <Card>
              <div style={{ padding: 60, textAlign: 'center' }}>
                <Icon name="workflow" size={32} style={{ opacity: 0.3, marginBottom: 12 }} />
                <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 4 }}>Select a Request Type</div>
                <div className="muted xs">Choose a type from the dropdown above</div>
              </div>
            </Card>
          )}
        </div>
      )}

      {loading && (
        <Card><div style={{ padding: 40, textAlign: 'center' }}><span className="spin" style={{ display: 'inline-block', marginRight: 8 }} />Loading…</div></Card>
      )}
    </div>
  );
}

function TierEditor({ workflowType, workflowName, existingTiers, designations, employees }: any) {
  const [tiers, setTiers] = useState<any[]>(existingTiers.length > 0 ? existingTiers.map((t: any) => ({ ...t })) : [{ approverType: 'reporting_manager', approverName: 'Reporting Manager' }]);
  const [saving, setSaving] = useState(false);
  const [active, setActive] = useState(true);

  const addTier = () => setTiers([...tiers, { approverType: 'hr_admin', approverName: 'HR Admin' }]);
  const removeTier = (i: number) => setTiers(tiers.filter((_, idx) => idx !== i));
  const updateTier = (i: number, patch: any) => setTiers(tiers.map((t, idx) => idx === i ? { ...t, ...patch } : t));

  // Filter employees by the selected designation for a tier
  const getEmployeesForDesignation = (desigId: string) => {
    if (!desigId) return employees;
    return employees.filter((e: any) => e.designationId === desigId);
  };

  const save = async () => {
    for (let i = 0; i < tiers.length; i++) {
      const t = tiers[i];
      if (t.approverType === 'specific_employee' && t.employeeId && t.designationId) {
        const emp = employees.find((e: any) => e.id === t.employeeId);
        const empDesigId = emp?.designationId;
        if (empDesigId && t.designationId !== empDesigId && !t.alternateApproverReason?.trim()) {
          toast(`Level ${i + 1}: Reason for alternate approver is mandatory`, 'red'); return;
        }
      }
    }
    setSaving(true);
    try {
      const res = await fetch(apiUrl('/api/employees/workflow-config'), {
        method: 'POST', headers: getAuthHeaders(),
        body: JSON.stringify({ workflowType, name: workflowName + ' Approval Workflow', tiers, isActive: active }),
      });
      const d = await res.json();
      if (d.error) toast(d.error, 'red'); else toast(`${workflowName} workflow saved`);
    } catch (e: any) { toast('Failed: ' + (e.message || ''), 'red'); }
    setSaving(false);
  };

  return (
    <Card title={`${workflowName} Approval Workflow`} sub="Configure approval levels — select designation from masters, then pick employee"
      actions={<Toggle on={active} onChange={setActive} label="Active" />}>
      <Section title="Approval Levels" right={<Btn small icon="plus" onClick={addTier}>Add Level</Btn>}>
        {tiers.map((t, i) => {
          const filteredEmps = getEmployeesForDesignation(t.designationId || '');
          const emp = employees.find((e: any) => e.id === t.employeeId);
          const empDesigId = emp?.designationId;
          const empDesigName = designations.find((d: any) => d.id === empDesigId)?.title || '—';
          const isAlternate = t.approverType === 'specific_employee' && t.designationId && empDesigId && t.designationId !== empDesigId;

          return (
            <div key={i} style={{ border: '1px solid #e2e8f0', borderRadius: 10, marginBottom: 12, overflow: 'hidden' }}>
              {/* Level header */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                <span style={{ background: '#16a34a', color: '#fff', borderRadius: 6, padding: '2px 8px', fontSize: 12, fontWeight: 700 }}>L{i + 1}</span>
                <div className="sel" style={{ flex: 1 }}>
                  <select className="inp" value={t.approverType} onChange={(e: any) => updateTier(i, { approverType: e.target.value, approverName: APPROVER_TYPES.find(([k]) => k === e.target.value)?.[1] })}>
                    {APPROVER_TYPES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                  </select>
                  <Icon name="down" size={14} />
                </div>
                <Btn small variant="ghost" icon="trash" onClick={() => removeTier(i)} />
              </div>

              {/* Level body — shown when approverType is specific_employee */}
              {t.approverType === 'specific_employee' && (
                <div style={{ padding: 14, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  {/* Designation dropdown — fetched from Company Masters */}
                  <Field label="Designation (from Masters)" req>
                    <div className="sel">
                      <select className="inp" value={t.designationId || ''} onChange={(e: any) => {
                        const desig = designations.find((d: any) => d.id === e.target.value);
                        // When designation changes, clear the employee selection
                        updateTier(i, { designationId: e.target.value, designationName: desig?.title || '', employeeId: '', employeeName: '' });
                      }}>
                        <option value="">Select designation</option>
                        {designations.map((d: any) => <option key={d.id} value={d.id}>{d.title}</option>)}
                      </select>
                      <Icon name="down" size={14} />
                    </div>
                  </Field>

                  {/* Employee dropdown — filtered by selected designation */}
                  <Field label={t.designationId ? `Employee (${filteredEmps.length} with this designation)` : 'Employee'} req>
                    <div className="sel">
                      <select className="inp" value={t.employeeId || ''} disabled={!t.designationId} onChange={(e: any) => {
                        const emp = employees.find((em: any) => em.id === e.target.value);
                        updateTier(i, { employeeId: e.target.value, employeeName: emp ? `${emp.firstName} ${emp.lastName}`.trim() : '' });
                      }}>
                        <option value="">{t.designationId ? 'Select employee' : 'Select designation first'}</option>
                        {filteredEmps.map((em: any) => <option key={em.id} value={em.id}>{em.firstName} {em.lastName} ({em.employeeId})</option>)}
                      </select>
                      <Icon name="down" size={14} />
                    </div>
                  </Field>

                  {/* Alternate approver warning */}
                  {isAlternate && (
                    <div style={{ gridColumn: 'span 2', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, padding: 10 }}>
                      <div style={{ fontSize: 12, color: '#dc2626', fontWeight: 600, marginBottom: 4 }}>
                        <Icon name="alert" size={13} /> Alternate Approver — Designation Mismatch
                      </div>
                      <div style={{ fontSize: 11, color: '#7f1d1d' }}>
                        Employee's designation is "{empDesigName}" but the selected designation is "{t.designationName}". Justification is mandatory.
                      </div>
                    </div>
                  )}

                  {/* Mandatory justification */}
                  {isAlternate && (
                    <Field label="Reason for Selecting Alternate Approver" req span={2}>
                      <Textarea rows={2} value={t.alternateApproverReason || ''} onChange={(e: any) => updateTier(i, { alternateApproverReason: e.target.value })}
                        placeholder="Explain why this employee needs approval access despite designation mismatch..." />
                    </Field>
                  )}

                  {/* Existing justification display */}
                  {t.alternateApproverReason && !isAlternate && (
                    <div style={{ gridColumn: 'span 2', background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 8, padding: 10 }}>
                      <div style={{ fontSize: 11, color: '#15803d' }}>
                        <Icon name="check" size={12} stroke={3} /> {t.alternateApproverReason}
                        {t.alternateApproverAssignedAt && <span className="muted" style={{ marginLeft: 8 }}>— {new Date(t.alternateApproverAssignedAt).toLocaleString()}</span>}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </Section>

      <Section title="Options">
        <Toggle on label="Skip level if approver is the requester" />
        <Toggle on label="Allow delegation when approver is on leave" />
        <Toggle on label="Email + in-app notifications at each level" />
      </Section>

      <div className="ffoot">
        <span className="muted xs">Designation fetched from Company Masters · employees filtered by selected designation</span>
        <div className="row g8">
          <Btn>Cancel</Btn>
          <Btn variant="primary" icon="check" disabled={saving} onClick={save}>{saving ? 'Saving...' : 'Save Workflow'}</Btn>
        </div>
      </div>
    </Card>
  );
}
