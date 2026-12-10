'use client';
import { useState, useEffect } from 'react';
import {
  Icon, Badge, Btn, PageHeader, Card, Field, Input, Select, Textarea, Grid,
  Section, Radio, Check, Dropzone, FormFooter, Timeline, toast, getAuthHeaders, apiUrl,
  useEmployeeOptions,
} from '@/components/emp-ui';
import '../emp-styles.css';

export default function TerminationPage() {
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const { empOptions, employees } = useEmployeeOptions();

  // Form state
  const [selEmpOpt, setSelEmpOpt] = useState('');
  const [termType, setTermType] = useState('Performance');
  const [termDate, setTermDate] = useState('');
  const [lwd, setLwd] = useState('');
  const [noticeServed, setNoticeServed] = useState(false);
  const [reasonCat, setReasonCat] = useState('Performance');
  const [detailedReason, setDetailedReason] = useState('');
  const [finalSettlement, setFinalSettlement] = useState(true);

  useEffect(() => {
    fetch(apiUrl('/api/employees/termination?limit=50'), { headers: getAuthHeaders() })
      .then(r => r.json())
      .then(d => {
        const list = d.terminations || d.data || d.items || [];
        setItems(list);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  const selEmp = employees.find((e: any) => {
    const name = `${(e.firstName || '').trim()} ${(e.lastName || '').trim()}`.trim();
    const id = e.employeeId || e.id || '';
    return `${name} · ${id}` === selEmpOpt;
  }) || null;

  const submit = async () => {
    if (!selEmp) { toast('Please select an employee', 'red'); return; }
    if (!termDate) { toast('Please enter termination date', 'red'); return; }
    if (!detailedReason.trim()) { toast('Please enter detailed reason', 'red'); return; }
    setSubmitting(true);
    try {
      const res = await fetch(apiUrl('/api/employees/termination'), {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          employeeId: selEmp.id,
          terminationType: termType,
          terminationDate: termDate,
          lastWorkingDate: lwd || undefined,
          noticePeriodServed: noticeServed,
          reasonCategory: reasonCat,
          detailedReason: detailedReason,
          assetsToReturn: 'Laptop, ID card, Access card',
          finalSettlementRequired: finalSettlement,
        }),
      });
      const data = await res.json();
      if (data.error) {
        toast(data.error, 'red');
      } else {
        toast('Termination submitted for HR approval');
        // Reset form
        setSelEmpOpt('');
        setTermDate('');
        setLwd('');
        setDetailedReason('');
        // Reload list
        fetch(apiUrl('/api/employees/termination?limit=50'), { headers: getAuthHeaders() })
          .then(r => r.json())
          .then(d => setItems(d.terminations || d.data || []));
      }
    } catch (e: any) {
      toast('Failed to submit: ' + (e.message || 'error'), 'red');
    }
    setSubmitting(false);
  };

  return (
    <div className="content-in">
      <PageHeader icon="userX" title="Termination"
        sub="Initiate involuntary separation with compliance checks and exit clearance"
        actions={<Btn icon="list" onClick={() => toast('Records opened')}>Separation Records</Btn>} />
      <div className="warn">
        <Icon name="alert" size={16} />Termination is irreversible once approved. Ensure documented warnings and HR review are complete.
      </div>
      <div className="cols-2-1">
        <Card>
          <Section title="Employee"><Grid cols={3}>
            <Field label="Select Employee" req span={2}>
              <div className="sel">
                <select className="inp" value={selEmpOpt} onChange={(e: any) => setSelEmpOpt(e.target.value)}>
                  <option value="" disabled>Select employee</option>
                  {empOptions.map((o: string) => <option key={o} value={o}>{o}</option>)}
                </select>
                <Icon name="down" size={14} />
              </div>
            </Field>
            <Field label="Current Status"><Input value={selEmp?.status || '—'} readOnly className="inp ro" /></Field>
          </Grid></Section>
          <Section title="Termination Details"><Grid cols={3}>
            <Field label="Termination Type" req>
              <div className="sel">
                <select className="inp" value={termType} onChange={(e: any) => setTermType(e.target.value)}>
                  {['Performance', 'Misconduct', 'Absconding', 'Redundancy / Layoff', 'Probation failure', 'Contract end', 'Policy violation'].map(o => <option key={o}>{o}</option>)}
                </select>
                <Icon name="down" size={14} />
              </div>
            </Field>
            <Field label="Termination Date" req><Input type="date" value={termDate} onChange={(e: any) => setTermDate(e.target.value)} /></Field>
            <Field label="Last Working Day" req><Input type="date" value={lwd} onChange={(e: any) => setLwd(e.target.value)} /></Field>
            <Field label="Notice Period Served">
              <div className="sel">
                <select className="inp" value={noticeServed ? 'Yes' : 'No'} onChange={(e: any) => setNoticeServed(e.target.value === 'Yes')}>
                  <option>No</option><option>Yes</option>
                </select>
                <Icon name="down" size={14} />
              </div>
            </Field>
            <Field label="Reason Category" req>
              <div className="sel">
                <select className="inp" value={reasonCat} onChange={(e: any) => setReasonCat(e.target.value)}>
                  {['Performance', 'Misconduct', 'Absconding', 'Redundancy', 'Policy violation', 'Other'].map(o => <option key={o}>{o}</option>)}
                </select>
                <Icon name="down" size={14} />
              </div>
            </Field>
            <Field label="Final Settlement Required">
              <div className="sel">
                <select className="inp" value={finalSettlement ? 'Yes' : 'No'} onChange={(e: any) => setFinalSettlement(e.target.value === 'Yes')}>
                  <option>Yes</option><option>No</option>
                </select>
                <Icon name="down" size={14} />
              </div>
            </Field>
            <Field label="Detailed Reason" req span={3}><Textarea rows={4} value={detailedReason} onChange={(e: any) => setDetailedReason(e.target.value)} placeholder="Describe the grounds for termination" /></Field>
          </Grid></Section>
          <Section title="Compliance Checklist"><div className="stack g10">
            <Check label="Written warning(s) issued and acknowledged" />
            <Check label="Performance Improvement Plan (PIP) documented" />
            <Check label="Disciplinary hearing conducted" />
            <Check label="Legal / HR head review completed" />
          </div></Section>
          <Section title="Evidence"><Dropzone label="Upload warning letters, PIP, hearing minutes" /></Section>
          <div className="ffoot">
            <span className="muted xs">Submits to HR for approval · termination is irreversible once approved</span>
            <div className="row g8">
              <Btn>Cancel</Btn>
              <Btn variant="primary" icon="check" disabled={submitting || !selEmp || !termDate} onClick={submit}>{submitting ? 'Submitting...' : 'Submit for HR Approval'}</Btn>
            </div>
          </div>
        </Card>
        <div className="stack">
          <Card title="Exit Clearance" sub="Auto-assigned on approval">
            {[
              ['IT', 'Laptop, email & access revocation'],
              ['Admin', 'ID card, access card, locker'],
              ['Finance', 'Advances, reimbursements'],
              ['Reporting Manager', 'Knowledge transfer'],
              ['HR', 'Exit interview, documents'],
            ].map(([d, s]) => (
              <div key={d} className="ev">
                <span className="ic-sq"><Icon name="shield" size={14} /></span>
                <div><b>{d}</b><span>{s}</span></div>
              </div>
            ))}
          </Card>
          <Card title="Recent Terminations" pad={false}>
            {loading ? (
              <div className="p4 center muted" style={{ padding: '20px', textAlign: 'center' }}>Loading…</div>
            ) : items.length === 0 ? (
              <div className="p4 center muted" style={{ padding: '20px', textAlign: 'center' }}>No termination records.</div>
            ) : (
              items.slice(0, 5).map((it: any, i: number) => (
                <div key={i} className="ev">
                  <span className="ic-sq"><Icon name="userX" size={14} /></span>
                  <div>
                    <b>{it.employeeName || `${it.employee?.firstName || ''} ${it.employee?.lastName || ''}`}</b>
                    <span>{it.terminationType || 'Termination'} · {it.lastWorkingDate || it.terminationDate || ''}</span>
                  </div>
                  <Badge tone={it.status === 'Completed' || it.status === 'approved' ? 'green' : 'amber'}>{it.status || 'Pending'}</Badge>
                </div>
              ))
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
