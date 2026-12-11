'use client';
import { useState, useEffect } from 'react';
import {
  Icon, Badge, Btn, PageHeader, Card, Field, Input, Select, Textarea, Grid,
  Section, Toggle, FormFooter, toast, getAuthHeaders, apiUrl, useEmployeeOptions,
} from '@/components/emp-ui';
import '../emp-styles.css';

// All employee module pages that need approval workflows
// [workflowType, displayLabel, pageRoute, description]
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
  ['specific_user', 'Specific User'],
  ['specific_employee', 'Specific Employee'],
  ['finance', 'Finance'],
];

export default function WorkflowsPage() {
  const [selType, setSelType] = useState('');
  const [configs, setConfigs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [designations, setDesignations] = useState<any[]>([]);
  const { empOptions, employees } = useEmployeeOptions();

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
        sub="Select a request type below and configure its approval chain"
        actions={<Btn variant="primary" icon="plus" onClick={() => {
          if (!selType) { toast('Please select a request type first', 'red'); return; }
          toast('New tier added — configure below');
        }}>Add Workflow</Btn>} />

      {/* DDL — Select which page/request type needs approval */}
      <Card style={{ marginBottom: 16 }}>
        <Section title="Select Request Type" sub="Choose the employee module page that needs an approval flow">
          <Grid cols={2}>
            <Field label="Request Type / Page" req hint="When a request is raised from this page, the approval flow below will be triggered">
              <div className="sel" style={{ width: '100%' }}>
                <select className="inp" style={{ height: 42, fontSize: 14 }} value={selType} onChange={(e: any) => setSelType(e.target.value)}>
                  <option value="">— Select a page —</option>
                  {WF_TYPES.map(([k, label, route, desc]) => {
                    const cfg = configs.find((c: any) => c.workflowType === k);
                    const tierCount = cfg?.parsedConfig?.tiers?.length || 0;
                    return (
                      <option key={k} value={k}>
                        {label} ({route}) {tierCount > 0 ? `· ${tierCount} level${tierCount > 1 ? 's' : ''} configured` : '· Not configured'}
                      </option>
                    );
                  })}
                </select>
                <Icon name="down" size={14} />
              </div>
            </Field>
            {curType && (
              <Field label="Description">
                <Input value={curType[3]} readOnly className="inp ro" />
              </Field>
            )}
          </Grid>
          {curType && (
            <div className="info-b" style={{ marginTop: 12 }}>
              <Icon name="info" size={15} />
              <div>
                <b>{curType[1]}</b> — When an employee raises a request from <a onClick={() => window.open(curType[2], '_blank')} style={{ cursor: 'pointer', color: '#2563eb' }}>{curType[2]}</a>,
                the approval chain configured below will be triggered. The request will route through each approval level in order until approved or rejected.
              </div>
            </div>
          )}
        </Section>
      </Card>

      {/* Left nav — quick reference of all workflow types */}
      {!loading && (
        <div className="cfg">
          <Card pad={false}>
            <div className="cfg-nav">
              {WF_TYPES.map(([k, label, route, desc]) => {
                const cfg = configs.find((c: any) => c.workflowType === k);
                const tierCount = cfg?.parsedConfig?.tiers?.length || 0;
                const isSelected = selType === k;
                return (
                  <a key={k} className={isSelected ? 'on' : ''} onClick={() => setSelType(k)}>
                    <div>
                      <div>{label}</div>
                      <small>{route} · {tierCount > 0 ? `${tierCount} level${tierCount > 1 ? 's' : ''}` : 'Not configured'}</small>
                    </div>
                    {tierCount === 0 && <Badge>Draft</Badge>}
                    {tierCount > 0 && <Badge tone="green">Active</Badge>}
                  </a>
                );
              })}
            </div>
          </Card>

          {/* Tier editor — shown when a request type is selected */}
          {selType && curType ? (
            <TierEditor
              key={selType}
              workflowType={selType}
              workflowName={curType[1]}
              workflowRoute={curType[2]}
              existingTiers={curTiers}
              designations={designations}
              empOptions={empOptions}
              employees={employees}
            />
          ) : (
            <Card>
              <div className="p4 center muted" style={{ padding: 60, textAlign: 'center' }}>
                <Icon name="workflow" size={32} style={{ opacity: 0.3, marginBottom: 12 }} />
                <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 4 }}>Select a Request Type</div>
                <div className="muted xs">Choose a page from the dropdown above to configure its approval workflow</div>
              </div>
            </Card>
          )}
        </div>
      )}

      {loading && (
        <Card><div className="p4 center muted" style={{ padding: 40, textAlign: 'center' }}>
          <span className="spin" style={{ display: 'inline-block', marginRight: 8 }} />Loading workflows…
        </div></Card>
      )}
    </div>
  );
}

function TierEditor({ workflowType, workflowName, workflowRoute, existingTiers, designations, empOptions, employees }: any) {
  const [tiers, setTiers] = useState<any[]>(existingTiers.length > 0 ? existingTiers.map((t: any) => ({ ...t })) : [{ approverType: 'reporting_manager', approverName: 'Reporting Manager' }]);
  const [saving, setSaving] = useState(false);
  const [active, setActive] = useState(true);

  const addTier = () => setTiers([...tiers, { approverType: 'hr_admin', approverName: 'HR Admin' }]);
  const removeTier = (i: number) => setTiers(tiers.filter((_, idx) => idx !== i));
  const updateTier = (i: number, patch: any) => setTiers(tiers.map((t, idx) => idx === i ? { ...t, ...patch } : t));

  const save = async () => {
    for (let i = 0; i < tiers.length; i++) {
      const t = tiers[i];
      if (t.approverType === 'specific_employee' && t.employeeId && t.designationId) {
        const emp = employees.find((e: any) => e.id === t.employeeId);
        const empDesigId = emp?.designationId;
        if (empDesigId && t.designationId !== empDesigId && !t.alternateApproverReason?.trim()) {
          toast(`Tier ${i + 1}: Reason for alternate approver is mandatory`, 'red');
          return;
        }
      }
    }
    setSaving(true);
    try {
      const res = await fetch(apiUrl('/api/employees/workflow-config'), {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ workflowType, name: workflowName + ' Approval Workflow', tiers, isActive: active }),
      });
      const d = await res.json();
      if (d.error) { toast(d.error, 'red'); }
      else { toast(`${workflowName} workflow saved — requests from ${workflowRoute} will use this approval chain`); }
    } catch (e: any) { toast('Failed to save: ' + (e.message || ''), 'red'); }
    setSaving(false);
  };

  return (
    <Card title={`${workflowName} Approval Workflow`} sub={`Triggers when a request is raised from ${workflowRoute}`}
      actions={<Toggle on={active} onChange={setActive} label="Active" />}>
      <Section title="Approval Levels" right={<Btn small icon="plus" onClick={addTier}>Add Level</Btn>}>
        <div className="wf">
          <div className="wf-start"><Icon name="user" size={14} />Request raised from {workflowRoute}</div>
          {tiers.map((t, i) => (
            <div key={i}>
              <div className="wf-lvl" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8, padding: '12px' }}>
                <div className="row g8" style={{ alignItems: 'center' }}>
                  <Icon name="drag" size={14} className="muted" />
                  <span className="wf-n">L{i + 1}</span>
                  <div className="sel" style={{ flex: 1 }}>
                    <select className="inp" value={t.approverType} onChange={(e: any) => updateTier(i, { approverType: e.target.value, approverName: APPROVER_TYPES.find(([k]) => k === e.target.value)?.[1] })}>
                      {APPROVER_TYPES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                    </select>
                    <Icon name="down" size={14} />
                  </div>
                  <Btn small variant="ghost" icon="trash" onClick={() => removeTier(i)} />
                </div>
                {t.approverType === 'specific_employee' && (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, paddingLeft: 28 }}>
                    <Field label="Default Designation" req>
                      <div className="sel">
                        <select className="inp" value={t.designationId || ''} onChange={(e: any) => {
                          const desig = designations.find((d: any) => d.id === e.target.value);
                          updateTier(i, { designationId: e.target.value, designationName: desig?.title || '' });
                        }}>
                          <option value="">Select designation</option>
                          {designations.map((d: any) => <option key={d.id} value={d.id}>{d.title}</option>)}
                        </select>
                        <Icon name="down" size={14} />
                      </div>
                    </Field>
                    <Field label="Select Employee" req>
                      <div className="sel">
                        <select className="inp" value={t.employeeId || ''} onChange={(e: any) => {
                          const emp = employees.find((em: any) => em.id === e.target.value);
                          updateTier(i, { employeeId: e.target.value, employeeName: emp ? `${emp.firstName} ${emp.lastName}`.trim() : '' });
                        }}>
                          <option value="">Select employee</option>
                          {employees.map((em: any) => <option key={em.id} value={em.id}>{em.firstName} {em.lastName} ({em.employeeId})</option>)}
                        </select>
                        <Icon name="down" size={14} />
                      </div>
                    </Field>
                    {(() => {
                      const emp = employees.find((e: any) => e.id === t.employeeId);
                      const empDesigId = emp?.designationId;
                      const empDesigName = designations.find((d: any) => d.id === empDesigId)?.title || '—';
                      const isAlternate = t.designationId && empDesigId && t.designationId !== empDesigId;
                      return (
                        <>
                          {isAlternate && (
                            <div style={{ gridColumn: 'span 2', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, padding: 10, marginBottom: 4 }}>
                              <div style={{ fontSize: 12, color: '#dc2626', fontWeight: 600, marginBottom: 4 }}>
                                <Icon name="alert" size={13} /> Alternate Approver Detected
                              </div>
                              <div style={{ fontSize: 11, color: '#7f1d1d' }}>
                                Selected employee has designation "{empDesigName}" which doesn't match the default "{t.designationName}". A justification is mandatory.
                              </div>
                            </div>
                          )}
                          {isAlternate && (
                            <Field label="Reason for Selecting Alternate Approver" req span={2}>
                              <Textarea rows={2} value={t.alternateApproverReason || ''} onChange={(e: any) => updateTier(i, { alternateApproverReason: e.target.value })}
                                placeholder="Explain why this particular employee needs approval access..." />
                            </Field>
                          )}
                          {t.alternateApproverReason && !isAlternate && (
                            <div style={{ gridColumn: 'span 2', background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 8, padding: 10 }}>
                              <div style={{ fontSize: 11, color: '#15803d' }}>
                                <Icon name="check" size={12} stroke={3} /> {t.alternateApproverReason}
                                {t.alternateApproverAssignedAt && <span className="muted" style={{ marginLeft: 8 }}>Assigned: {new Date(t.alternateApproverAssignedAt).toLocaleString()}</span>}
                              </div>
                            </div>
                          )}
                        </>
                      );
                    })()}
                  </div>
                )}
              </div>
            </div>
          ))}
          <div className="wf-start end"><Icon name="check" size={14} />Approved — changes applied to employee record</div>
        </div>
      </Section>
      <Section title="Options">
        <Toggle on label="Skip level if approver is the requester" />
        <Toggle on label="Allow delegation when approver is on leave" />
        <Toggle on label="Email + in-app notifications at each level" />
      </Section>
      <div className="ffoot">
        <span className="muted xs">When a request is raised from {workflowRoute}, it routes through this approval chain · alternate approvers need justification</span>
        <div className="row g8">
          <Btn>Cancel</Btn>
          <Btn variant="primary" icon="check" disabled={saving} onClick={save}>{saving ? 'Saving...' : 'Save Workflow'}</Btn>
        </div>
      </div>
    </Card>
  );
}
