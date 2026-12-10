'use client';
import { useState, useEffect, useCallback } from 'react';
import {
  Icon, Badge, Btn, PageHeader, Card, Field, Input, Select, Textarea, Grid, Section,
  Toggle, FormFooter, toast, getAuthHeaders, apiUrl, useEmployeeOptions,
} from '@/components/emp-ui';
import '../emp-styles.css';

// ─── Approver type: display label <-> API value ───
const APPROVER_TYPES = [
  'Reporting Manager',
  'HR Admin',
  'MD / Tenant Admin',
  'CEO',
  'Specific User',
  'Specific Employee',
  'Finance',
];
const LABEL_TO_TYPE: Record<string, string> = {
  'Reporting Manager': 'reporting_manager',
  'HR Admin': 'hr_admin',
  'MD / Tenant Admin': 'tenant_admin',
  'CEO': 'ceo',
  'Specific User': 'specific_user',
  'Specific Employee': 'specific_employee',
  'Finance': 'finance',
};
const TYPE_TO_LABEL: Record<string, string> = Object.fromEntries(
  Object.entries(LABEL_TO_TYPE).map(([l, t]) => [t, l]),
);

// ─── The 5 workflow types supported by the API ───
const WF_TYPES: { type: string; label: string; module: string; defaultTiers: any[] }[] = [
  {
    type: 'update_profile',
    label: 'Profile Update Request',
    module: 'Update Requests',
    defaultTiers: [
      { approverType: 'reporting_manager', approverName: 'Reporting Manager' },
      { approverType: 'hr_admin', approverName: 'HR Admin' },
    ],
  },
  {
    type: 'probation_confirmation',
    label: 'Probation Confirmation',
    module: 'Lifecycle',
    defaultTiers: [
      { approverType: 'hr_admin', approverName: 'HR Review' },
      { approverType: 'tenant_admin', approverName: 'MD / Tenant Admin' },
    ],
  },
  {
    type: 'termination',
    label: 'Termination',
    module: 'Separation',
    defaultTiers: [
      { approverType: 'reporting_manager', approverName: 'Reporting Manager' },
      { approverType: 'hr_admin', approverName: 'HR Admin' },
      { approverType: 'tenant_admin', approverName: 'MD / Tenant Admin' },
    ],
  },
  {
    type: 'resignation',
    label: 'Resignation',
    module: 'Separation',
    defaultTiers: [
      { approverType: 'reporting_manager', approverName: 'Reporting Manager' },
      { approverType: 'hr_admin', approverName: 'HR Admin' },
      { approverType: 'tenant_admin', approverName: 'MD / Tenant Admin' },
    ],
  },
  {
    type: 'transfer',
    label: 'Transfer',
    module: 'Lifecycle',
    defaultTiers: [
      { approverType: 'reporting_manager', approverName: 'Reporting Manager' },
      { approverType: 'hr_admin', approverName: 'HR Admin' },
      { approverType: 'tenant_admin', approverName: 'MD / Tenant Admin' },
    ],
  },
];

// ─── Helpers ───
function empDisplay(e: any): string {
  if (!e) return '';
  const name = `${(e.firstName || '').trim()} ${(e.lastName || '').trim()}`.trim();
  const id = e.employeeId || e.id || '';
  if (!name) return '';
  return `${name} · ${id}`;
}
function findEmpByOption(employees: any[], option: string): any | null {
  if (!option) return null;
  return employees.find((e: any) => empDisplay(e) === option) || null;
}
function findDesignationByTitle(designations: any[], title: string): any | null {
  if (!title) return null;
  return designations.find((d: any) => (d.title || d.name) === title) || null;
}
function desigTitle(d: any): string {
  return d ? (d.title || d.name || '') : '';
}
function formatDate(s: any): string {
  if (!s) return '—';
  try {
    return new Date(s).toLocaleString();
  } catch {
    return String(s);
  }
}

// =====================================================================
// TierEditor — owns the editable tiers for one workflow.
// State resets cleanly via remount (key) when the workflow changes,
// avoiding setState-in-effect.
// =====================================================================
function TierEditor({
  config,
  designations,
  empOptions,
  employees,
  onSaved,
}: {
  config: any;
  designations: any[];
  empOptions: string[];
  employees: any[];
  onSaved: (savedConfig: any) => void;
}) {
  const initialTiers: any[] = (config.parsedConfig?.tiers || []).map((t: any) => ({ ...t }));
  const [tiers, setTiers] = useState<any[]>(initialTiers);
  const [wfName, setWfName] = useState<string>(
    config.name || `${config._label} Approval Workflow`,
  );
  const [saving, setSaving] = useState(false);

  const updateTier = (idx: number, patch: any) => {
    setTiers((prev) => prev.map((t, i) => (i === idx ? { ...t, ...patch } : t)));
  };

  const addTier = () => {
    if (tiers.length >= 6) {
      toast('A maximum of 6 approval levels is supported', 'red');
      return;
    }
    setTiers((prev) => [
      ...prev,
      { approverType: 'reporting_manager', approverName: 'Reporting Manager' },
    ]);
  };

  const removeTier = (idx: number) => {
    setTiers((prev) => prev.filter((_, i) => i !== idx));
  };

  // Resolve the Employee record for a tier (by employeeId UUID, or by saved option string)
  const empForTier = (t: any): any | null => {
    if (!t || t.approverType !== 'specific_employee') return null;
    if (t.employeeId) {
      const byId = employees.find((e: any) => e.id === t.employeeId);
      if (byId) return byId;
    }
    if (t._empOption) return findEmpByOption(employees, t._empOption);
    return null;
  };

  // Resolve the employee's actual designation name
  const empDesignationName = (emp: any): string => {
    if (!emp) return '—';
    if (emp.designation?.title) return emp.designation.title;
    if (emp.designationId) {
      const d = designations.find((x: any) => x.id === emp.designationId);
      if (d) return desigTitle(d);
    }
    return '—';
  };

  // Mismatch rule: specific_employee whose designationId != tier's designationId
  const isMismatch = (t: any): boolean => {
    if (t.approverType !== 'specific_employee') return false;
    const emp = empForTier(t);
    const empDesigId = emp?.designationId || null;
    const tierDesigId = t.designationId || null;
    return !!(tierDesigId && empDesigId && tierDesigId !== empDesigId);
  };

  const designationOptions = Array.from(
    new Set(designations.map(desigTitle).filter(Boolean)),
  );

  const save = () => {
    // Validation pass
    for (const [idx, t] of tiers.entries()) {
      const at = t.approverType;
      if (at === 'specific_employee') {
        if (!t.employeeId) {
          toast(`Level ${idx + 1}: "Specific Employee" requires a selected employee`, 'red');
          return;
        }
        if (isMismatch(t)) {
          if (!t.alternateApproverReason || !String(t.alternateApproverReason).trim()) {
            toast(
              `Level ${idx + 1}: "Reason for Selecting Alternate Approver" is required — the employee's designation doesn't match the default designation for this tier`,
              'red',
            );
            return;
          }
        }
      } else if (at === 'specific_user') {
        if (!t.approverName || !String(t.approverName).trim()) {
          toast(`Level ${idx + 1}: "Specific User" requires an approver name`, 'red');
          return;
        }
      }
    }

    // Build POST body
    const body: any = {
      workflowType: config.workflowType,
      name: wfName || `${config._label} Approval Workflow`,
      tiers: tiers.map((t) => {
        const approverType = t.approverType;
        const out: any = { approverType };
        if (approverType === 'specific_employee') {
          const emp = empForTier(t);
          out.approverName = emp
            ? `${(emp.firstName || '').trim()} ${(emp.lastName || '').trim()}`.trim()
            : (t.employeeName || '');
          out.designationId = t.designationId || null;
          out.designationName = t.designationName || null;
          out.employeeId = t.employeeId || null;
          if (t.alternateApproverReason) out.alternateApproverReason = t.alternateApproverReason;
        } else if (approverType === 'specific_user') {
          out.approverName = t.approverName || '';
        } else {
          out.approverName = t.approverName || TYPE_TO_LABEL[approverType] || approverType;
        }
        return out;
      }),
    };

    setSaving(true);
    fetch(apiUrl('/api/employees/workflow-config'), {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify(body),
    })
      .then((r) => r.json())
      .then((d) => {
        setSaving(false);
        if (d.error) {
          toast(d.error, 'red');
          return;
        }
        toast('Approval workflow saved');
        // Use the server-normalized tiers (includes audit fields set by the API)
        const savedTiers: any[] = d.config?.parsedConfig?.tiers || [];
        if (savedTiers.length > 0) {
          setTiers(savedTiers.map((t) => ({ ...t })));
        }
        onSaved({
          id: d.config?.id || config.id,
          workflowType: config.workflowType,
          name: body.name,
          parsedConfig: { tiers: savedTiers },
        });
      })
      .catch(() => {
        setSaving(false);
        toast('Failed to save workflow', 'red');
      });
  };

  return (
    <Card
      title={config._label}
      sub="Edit the approver chain. When a tier uses Specific Employee and the employee's designation differs from the default, a justification is mandatory."
      actions={<Toggle on label="Active" />}
    >
      <Section title="Workflow Details">
        <Grid cols={2}>
          <Field label="Workflow Name" req>
            <Input value={wfName} onChange={(e: any) => setWfName(e.target.value)} />
          </Field>
          <Field label="Workflow Type" hint="System-defined key">
            <input className="inp ro" value={config.workflowType} readOnly />
          </Field>
        </Grid>
      </Section>

      <Section
        title="Approval Levels"
        sub="Each level represents one approval step in the chain"
        right={
          <Btn small icon="plus" onClick={addTier}>
            Add Level
          </Btn>
        }
      >
        <div className="wf">
          <div className="wf-start">
            <Icon name="user" size={14} />
            Request raised
          </div>

          {tiers.map((t: any, i: number) => {
            const at = t.approverType;
            const isSpecEmp = at === 'specific_employee';
            const isSpecUser = at === 'specific_user';
            const emp = empForTier(t);
            const empDesigName = empDesignationName(emp);
            const mismatch = isMismatch(t);

            return (
              <div
                key={i}
                style={{
                  marginLeft: 16,
                  border: '1px solid var(--bd)',
                  borderRadius: 10,
                  padding: 12,
                  background: '#fcfdfd',
                }}
              >
                {/* Tier header */}
                <div
                  className="row jb"
                  style={{ alignItems: 'center', marginBottom: 10, gap: 8 }}
                >
                  <div className="row g8" style={{ alignItems: 'center' }}>
                    <Icon name="drag" size={14} className="muted" />
                    <span className="wf-n">L{i + 1}</span>
                    <span className="muted xs">Approval Level {i + 1}</span>
                  </div>
                  <Btn small variant="ghost" icon="trash" onClick={() => removeTier(i)} />
                </div>

                {/* Core row: Approver Type · SLA · On breach */}
                <Grid cols={3}>
                  <Field label="Approver Type" req>
                    <Select
                      options={APPROVER_TYPES}
                      defaultValue={TYPE_TO_LABEL[at] || at}
                      onChange={(e: any) => {
                        const newType = LABEL_TO_TYPE[e.target.value] || e.target.value;
                        const patch: any = { approverType: newType };
                        // Clear specific-employee fields when switching away
                        if (newType !== 'specific_employee') {
                          patch.employeeId = null;
                          patch.employeeName = null;
                          patch._empOption = '';
                          if (newType !== 'specific_user') {
                            patch.approverName = TYPE_TO_LABEL[newType] || newType;
                          }
                        }
                        updateTier(i, patch);
                      }}
                    />
                  </Field>
                  <Field label="SLA" hint="Max time to act">
                    <Select
                      options={['24 hrs', '48 hrs', '72 hrs', '5 days']}
                      defaultValue="48 hrs"
                      onChange={(e: any) => updateTier(i, { sla: e.target.value })}
                    />
                  </Field>
                  <Field label="On SLA breach">
                    <Select
                      options={['Escalate to next', 'Auto-approve', 'Auto-reject', 'Remind only']}
                      defaultValue="Escalate to next"
                      onChange={(e: any) => updateTier(i, { onBreach: e.target.value })}
                    />
                  </Field>
                </Grid>

                {/* Specific User — name input */}
                {isSpecUser && (
                  <div style={{ marginTop: 10 }}>
                    <Field label="Approver Name" req>
                      <Input
                        defaultValue={t.approverName || ''}
                        placeholder="Name of the specific user who should approve"
                        onChange={(e: any) => updateTier(i, { approverName: e.target.value })}
                      />
                    </Field>
                  </div>
                )}

                {/* Specific Employee — designation + employee pickers */}
                {isSpecEmp && (
                  <div
                    style={{
                      marginTop: 12,
                      paddingTop: 10,
                      borderTop: '1px dashed var(--bd)',
                    }}
                  >
                    <Grid cols={2}>
                      <Field
                        label="Default Designation"
                        req
                        hint="Expected designation for this tier"
                      >
                        <Select
                          options={designationOptions}
                          defaultValue={t.designationName || ''}
                          placeholder="Select designation"
                          onChange={(e: any) => {
                            const d = findDesignationByTitle(designations, e.target.value);
                            updateTier(i, {
                              designationId: d?.id || null,
                              designationName: desigTitle(d) || e.target.value,
                            });
                          }}
                        />
                      </Field>
                      <Field label="Employee" req hint="Person assigned as approver">
                        <Select
                          options={empOptions}
                          defaultValue={emp ? empDisplay(emp) : t._empOption || ''}
                          placeholder="Select employee"
                          onChange={(e: any) => {
                            const emp2 = findEmpByOption(employees, e.target.value);
                            updateTier(i, {
                              employeeId: emp2?.id || null,
                              employeeName: emp2
                                ? `${(emp2.firstName || '').trim()} ${(emp2.lastName || '').trim()}`.trim()
                                : '',
                              _empOption: e.target.value,
                            });
                          }}
                        />
                      </Field>
                    </Grid>

                    {/* Employee snapshot — current designation vs default */}
                    {t.employeeId && (
                      <div
                        className="xs muted"
                        style={{
                          marginTop: 8,
                          display: 'flex',
                          gap: 16,
                          flexWrap: 'wrap',
                        }}
                      >
                        <span>
                          <b>Selected employee:</b>{' '}
                          {emp ? empDisplay(emp).split(' · ')[0] : t.employeeName || '—'}
                        </span>
                        <span>
                          <b>Employee&apos;s designation:</b> {empDesigName}
                        </span>
                        <span>
                          <b>Tier default designation:</b> {t.designationName || '—'}
                        </span>
                      </div>
                    )}

                    {/* Mandatory justification when designations don't match */}
                    {mismatch && (
                      <div style={{ marginTop: 10 }}>
                        <div
                          style={{
                            display: 'flex',
                            gap: 8,
                            padding: 10,
                            background: '#fef2f2',
                            border: '1px solid #fecaca',
                            borderRadius: 8,
                            marginBottom: 8,
                          }}
                        >
                          <Icon
                            name="alert"
                            size={16}
                            style={{ color: '#dc2626', flex: 'none', marginTop: 1 }}
                          />
                          <div className="xs" style={{ lineHeight: 1.5 }}>
                            <b style={{ color: '#b91c1c' }}>
                              Alternate approver justification required.
                            </b>{' '}
                            The selected employee&apos;s designation is <b>{empDesigName}</b>, which
                            doesn&apos;t match the default designation{' '}
                            <b>{t.designationName || '—'}</b> for this tier. Please record a reason
                            for assigning an alternate approver.
                          </div>
                        </div>
                        <Field label="Reason for Selecting Alternate Approver" req>
                          <Textarea
                            rows={3}
                            defaultValue={t.alternateApproverReason || ''}
                            placeholder="Explain why this employee is being assigned as approver instead of someone holding the default designation (e.g. the role is currently vacant, the employee is acting-cover, the default designate is on extended leave, etc.)"
                            onChange={(e: any) =>
                              updateTier(i, { alternateApproverReason: e.target.value })
                            }
                          />
                        </Field>
                      </div>
                    )}

                    {/* Read-only assignment record (audit) — shown when a reason was previously persisted */}
                    {t.alternateApproverAssignedBy &&
                      (t.alternateApproverReason || t.alternateApproverAssignedAt) && (
                        <div
                          style={{
                            marginTop: 10,
                            padding: 12,
                            background: '#f0f3f2',
                            border: '1px solid var(--bd)',
                            borderLeft: '3px solid var(--g)',
                            borderRadius: 8,
                          }}
                        >
                          <div
                            className="row g8"
                            style={{ alignItems: 'center', marginBottom: 8 }}
                          >
                            <Icon name="info" size={14} style={{ color: 'var(--g)' }} />
                            <b className="sm">Alternate Approver — Assignment Record</b>
                          </div>
                          <div
                            className="xs"
                            style={{
                              display: 'grid',
                              gridTemplateColumns: '1fr 1fr',
                              gap: '6px 18px',
                              color: 'var(--tx)',
                            }}
                          >
                            <div>
                              <b>Assigned employee:</b> {t.employeeName || '—'}
                            </div>
                            <div>
                              <b>Default designation:</b> {t.designationName || '—'}
                            </div>
                            <div>
                              <b>Employee&apos;s actual designation:</b> {empDesigName}
                            </div>
                            <div>
                              <b>Assigned by:</b> {t.alternateApproverAssignedBy}
                            </div>
                            <div style={{ gridColumn: 'span 2' }}>
                              <b>Assigned at:</b> {formatDate(t.alternateApproverAssignedAt)}
                            </div>
                          </div>
                          {t.alternateApproverReason && (
                            <div
                              className="xs"
                              style={{
                                marginTop: 8,
                                padding: 10,
                                background: '#fff',
                                borderRadius: 6,
                                border: '1px solid var(--bd)',
                                lineHeight: 1.55,
                              }}
                            >
                              <b style={{ color: 'var(--g)' }}>Reason:</b> {t.alternateApproverReason}
                            </div>
                          )}
                        </div>
                      )}
                  </div>
                )}
              </div>
            );
          })}

          <div className="wf-start end">
            <Icon name="check" size={14} />
            Approved — apply changes
          </div>
        </div>
      </Section>

      <Section title="Options">
        <Toggle on label="Skip level if approver is the requester" />
        <Toggle label="Parallel approval" sub="All approvers at a level must approve" />
        <Toggle on label="Allow delegation when approver is on leave" />
        <Toggle on label="Email + in-app notifications at each level" />
      </Section>

      <FormFooter
        primary={saving ? 'Saving…' : 'Save Workflow'}
        secondary="Test Run"
        note={
          <>
            When a tier uses <b>Specific Employee</b> and the employee&apos;s designation differs from
            the default, a <b>reason</b> is mandatory.
          </>
        }
        onSubmit={save}
      />
    </Card>
  );
}

// =====================================================================
// Page — left nav (5 workflow types) + TierEditor
// =====================================================================
export default function WorkflowsPage() {
  const [sel, setSel] = useState(0);
  const [configs, setConfigs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [designations, setDesignations] = useState<any[]>([]);
  const { empOptions, employees } = useEmployeeOptions();

  // ─── Fetch all workflow configs + merge with the 5 known types ───
  const loadConfigs = useCallback(() => {
    fetch(apiUrl('/api/employees/workflow-config'), { headers: getAuthHeaders() })
      .then((r) => r.json())
      .then((d) => {
        const apiConfigs: any[] = d.configs || [];
        const merged = WF_TYPES.map((wf) => {
          const cfg = apiConfigs.find((c: any) => c.workflowType === wf.type);
          if (cfg) {
            const cfgTiers = (cfg.parsedConfig?.tiers || wf.defaultTiers).map((t: any) => ({
              ...t,
            }));
            return {
              ...cfg,
              _label: wf.label,
              _module: wf.module,
              parsedConfig: { tiers: cfgTiers },
            };
          }
          return {
            id: null,
            workflowType: wf.type,
            name: `${wf.label} Approval Workflow`,
            parsedConfig: { tiers: wf.defaultTiers.map((t) => ({ ...t })) },
            status: 'Draft',
            _label: wf.label,
            _module: wf.module,
          };
        });
        setConfigs(merged);
        setLoading(false);
      })
      .catch(() => {
        setConfigs(
          WF_TYPES.map((wf) => ({
            id: null,
            workflowType: wf.type,
            name: `${wf.label} Approval Workflow`,
            parsedConfig: { tiers: wf.defaultTiers.map((t) => ({ ...t })) },
            status: 'Draft',
            _label: wf.label,
            _module: wf.module,
          })),
        );
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    loadConfigs();
  }, [loadConfigs]);

  // ─── Fetch designations (id, title, departmentId) ───
  useEffect(() => {
    fetch(apiUrl('/api/designations?limit=200'), { headers: getAuthHeaders() })
      .then((r) => r.json())
      .then((d) => {
        const list: any[] = d.data || d.designations || [];
        setDesignations(list);
      })
      .catch(() => {});
  }, []);

  const cur = configs[sel];

  // After a save, update configs so the nav reflects the persisted id/tiers
  const handleSaved = (savedConfig: any) => {
    setConfigs((prev) =>
      prev.map((c) =>
        c.workflowType === savedConfig.workflowType
          ? {
              ...c,
              id: savedConfig.id || c.id,
              name: savedConfig.name || c.name,
              parsedConfig: savedConfig.parsedConfig || c.parsedConfig,
            }
          : c,
      ),
    );
  };

  return (
    <div className="content-in">
      <PageHeader
        icon="workflow"
        title="Approval Workflows"
        sub="Configure multi-level approval chains for employee actions — profile updates, probation, termination, resignation and transfer"
        actions={
          <Btn variant="primary" icon="refresh" onClick={() => loadConfigs()}>
            Refresh
          </Btn>
        }
      />

      {loading ? (
        <Card>
          <div className="muted" style={{ padding: '40px', textAlign: 'center' }}>
            <span className="spin" style={{ display: 'inline-block', marginRight: 8 }} />
            Loading workflows…
          </div>
        </Card>
      ) : (
        <div className="cfg">
          {/* ─── Left nav: all 5 workflow types ─── */}
          <Card pad={false}>
            <div className="cfg-nav">
              {configs.map((w: any, i: number) => {
                const tcount = w.parsedConfig?.tiers?.length || 0;
                const isDraft = !w.id;
                return (
                  <a
                    key={w.workflowType}
                    className={sel === i ? 'on' : ''}
                    onClick={() => setSel(i)}
                  >
                    <div>
                      <div>{w._label}</div>
                      <small>
                        {w._module} · {tcount} level{tcount !== 1 ? 's' : ''}
                      </small>
                    </div>
                    {isDraft && <Badge>Draft</Badge>}
                  </a>
                );
              })}
            </div>
          </Card>

          {/* ─── Edit panel ─── */}
          {cur ? (
            <TierEditor
              key={`${cur.workflowType}-${cur.id || 'draft'}`}
              config={cur}
              designations={designations}
              empOptions={empOptions}
              employees={employees}
              onSaved={handleSaved}
            />
          ) : (
            <Card>
              <div className="muted" style={{ padding: '40px', textAlign: 'center' }}>
                No workflow selected.
              </div>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
