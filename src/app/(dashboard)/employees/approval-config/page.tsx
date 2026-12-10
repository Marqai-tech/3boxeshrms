'use client';
import { useState, useEffect } from 'react';
import {
  Icon, Badge, Btn, PageHeader, Card, Field, Input, Select, Grid, Section,
  Toggle, FormFooter, toast, getAuthHeaders, apiUrl,
} from '@/components/emp-ui';
import '../emp-styles.css';

const SEED_WFS = [
  ['Profile Update Request', 'Update Requests', 2, 'Active'],
  ['Resignation', 'Separation', 3, 'Active'],
  ['Transfer', 'Lifecycle', 3, 'Active'],
  ['Termination', 'Separation', 3, 'Active'],
  ['Probation Confirmation', 'Lifecycle', 2, 'Active'],
  ['New Employee Activation', 'Lifecycle', 1, 'Draft'],
];
const LEVELS = [
  ['Reporting Manager', 'Dynamic', '48 hrs'],
  ['HR Business Partner', 'Role', '72 hrs'],
  ['Department Head', 'Dynamic', '72 hrs'],
];

export default function WorkflowsPage() {
  const [sel, setSel] = useState(0);
  const [wfs, setWfs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(apiUrl('/api/employees/workflow-config'), { headers: getAuthHeaders() })
      .then(r => r.json())
      .then(d => {
        const list = d.configs || d.workflows || d.data || d.items || [];
        if (list.length > 0) {
          setWfs(list.map((w: any) => [w.name || w.workflowName, w.module || w.category || 'Lifecycle', w.levelCount || w.levels?.length || 2, w.status || 'Active']));
        } else {
          setWfs(SEED_WFS);
        }
        setLoading(false);
      })
      .catch(() => { setWfs(SEED_WFS); setLoading(false); });
  }, []);

  const cur = wfs[sel] || SEED_WFS[0];

  return (
    <div className="content-in">
      <PageHeader icon="workflow" title="Approval Workflows"
        sub="Configure multi-level approval chains for employee actions"
        actions={<Btn variant="primary" icon="plus" onClick={() => toast('New workflow')}>New Workflow</Btn>} />
      {loading ? (
        <Card><div className="p4 center muted" style={{ padding: '40px', textAlign: 'center' }}>
          <span className="spin" style={{ display: 'inline-block', marginRight: 8 }} />Loading workflows…
        </div></Card>
      ) : (
        <div className="cfg">
          <Card pad={false}>
            <div className="cfg-nav">
              {wfs.map((w: any, i: number) => (
                <a key={i} className={sel === i ? 'on' : ''} onClick={() => setSel(i)}>
                  <div>
                    <div>{w[0]}</div>
                    <small>{w[1]} · {w[2]} level{w[2] > 1 ? 's' : ''}</small>
                  </div>
                  {w[3] === 'Draft' && <Badge>Draft</Badge>}
                </a>
              ))}
            </div>
          </Card>
          <Card title={cur[0]} sub="Edit triggers, approval levels and escalation"
            actions={<Toggle on label="Active" />}>
            <Section title="Trigger"><Grid cols={3}>
              <Field label="Workflow Name" req><Input defaultValue={cur[0]} /></Field>
              <Field label="Applies To" req><Select options={['All employees', 'Department', 'Branch', 'Grade']} defaultValue="All employees" /></Field>
              <Field label="Condition" hint="Optional rule"><Select options={['None', 'Grade ≥ L2', 'Notice < 30 days', 'Inter-company']} defaultValue="None" /></Field>
            </Grid></Section>
            <Section title="Approval Levels" right={<Btn small icon="plus">Add Level</Btn>}>
              <div className="wf">
                <div className="wf-start"><Icon name="user" size={14} />Request raised</div>
                {LEVELS.slice(0, cur[2]).map(([a, t, sla], i) => (
                  <div key={i} className="wf-lvl">
                    <Icon name="drag" size={14} className="muted" />
                    <span className="wf-n">L{i + 1}</span>
                    <Select options={['Reporting Manager', 'HR Business Partner', 'Department Head', 'Tenant Admin', 'Specific employee']} defaultValue={a} />
                    <Select options={['Dynamic', 'Role', 'Specific user']} defaultValue={t} />
                    <Select options={['24 hrs', '48 hrs', '72 hrs', '5 days']} defaultValue={sla} />
                    <Select options={['Escalate to next', 'Auto-approve', 'Auto-reject', 'Remind only']} defaultValue="Escalate to next" />
                    <Icon name="trash" size={14} className="muted" />
                  </div>
                ))}
                <div className="wf-start end"><Icon name="check" size={14} />Approved — apply changes</div>
              </div>
              <div className="wf-legend xs muted">
                <span>Approver</span><span>Type</span><span>SLA</span><span>On SLA breach</span>
              </div>
            </Section>
            <Section title="Options">
              <Toggle on label="Skip level if approver is the requester" />
              <Toggle label="Parallel approval" sub="All approvers at a level must approve" />
              <Toggle on label="Allow delegation when approver is on leave" />
              <Toggle on label="Email + in-app notifications at each level" />
            </Section>
            <FormFooter primary="Save Workflow" secondary="Test Run" onSubmit={() => toast('Workflow saved')} />
          </Card>
        </div>
      )}
    </div>
  );
}
