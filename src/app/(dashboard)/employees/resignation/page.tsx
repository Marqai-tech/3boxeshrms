'use client';
import { useState, useEffect } from 'react';
import {
  Icon, Btn, PageHeader, Card, Field, Input, Select, Textarea, Grid,
  Section, Radio, Check, Dropzone, Timeline, LockedInput, toast, getAuthHeaders,
  apiUrl, useEmployeeOptions,
} from '@/components/emp-ui';
import '../emp-styles.css';

const EXIT_Q = [
  { q: 'What is the main reason you are leaving?', type: 'chips', opts: ['Better opportunity', 'Compensation', 'Career growth', 'Higher studies', 'Relocation', 'Personal / Family', 'Work-life balance', 'Manager relationship'], multi: true },
  { q: 'How satisfied were you with your role overall?', type: 'scale' },
  { q: 'How would you rate support from your manager?', type: 'scale' },
  { q: 'Would you recommend us as a place to work?', type: 'chips', opts: ['Yes', 'Maybe', 'No'] },
  { q: 'Would you consider rejoining in future?', type: 'chips', opts: ['Yes', 'Maybe', 'No'] },
];

function ExitQuestion({ n, item, val, set }: any) {
  return (
    <div className="q-card">
      <h5><span>{n}</span>{item.q}</h5>
      {item.type === 'scale' ? (
        <div className="scale">
          {[1, 2, 3, 4, 5].map(x => (
            <i key={x} className={val === x ? 'on' : ''} onClick={() => set(x)}>{x}</i>
          ))}
        </div>
      ) : (
        <div className="chips">
          {item.opts.map((o: string) => {
            const on = item.multi ? (val || []).includes(o) : val === o;
            return (
              <span key={o} className={`chip ${on ? 'on' : ''}`} onClick={() =>
                set(item.multi ? (on ? val.filter((x: string) => x !== o) : [...(val || []), o]) : o)
              }>{o}</span>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function ResignationPage() {
  const [ans, setAns] = useState<any>({});
  const [selEmp, setSelEmp] = useState<any>(null);
  const [resignDate, setResignDate] = useState('');
  const [reasonCat, setReasonCat] = useState('Better opportunity');
  const [detailedReason, setDetailedReason] = useState('');
  const [personalEmail, setPersonalEmail] = useState('');
  const [personalPhone, setPersonalPhone] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const { empOptions, employees } = useEmployeeOptions();

  // Auto-select the first employee when the list loads
  useEffect(() => {
    if (!selEmp && employees.length > 0) {
      setSelEmp(employees[0]);
    }
  }, [employees, selEmp]);

  const done = Object.keys(ans).filter(k => ans[k] && (!Array.isArray(ans[k]) || ans[k].length)).length;

  const empName = selEmp ? `${(selEmp.firstName || '').trim()} ${(selEmp.lastName || '').trim()}`.trim() : '';
  const empIdStr = selEmp?.employeeId || selEmp?.id || '';
  const empRecordId = selEmp?.id || '';  // The UUID used by the API
  const empOpt = empName && empIdStr ? `${empName} · ${empIdStr}` : '';
  const dept = selEmp?.department?.name || selEmp?.department || '';
  const desig = selEmp?.designation?.title || selEmp?.designation || '';
  const mgrName = selEmp?.reportingManager
    ? `${(selEmp.reportingManager.firstName || '').trim()} ${(selEmp.reportingManager.lastName || '').trim()}`.trim()
    : '';

  const noticeDays = 30;
  let lwd = '';
  if (resignDate) {
    const d = new Date(resignDate);
    d.setDate(d.getDate() + noticeDays);
    lwd = d.toISOString().split('T')[0];
  }

  const handleEmpChange = (opt: string) => {
    const found = employees.find((e: any) => {
      const name = `${(e.firstName || '').trim()} ${(e.lastName || '').trim()}`.trim();
      const id = e.employeeId || e.id || '';
      return `${name} · ${id}` === opt;
    });
    if (found) setSelEmp(found);
  };

  const submit = async () => {
    if (!empRecordId) { toast('Please select an employee', 'red'); return; }
    if (!resignDate) { toast('Please enter resignation date', 'red'); return; }
    if (!reasonCat) { toast('Please select a reason', 'red'); return; }
    setSubmitting(true);
    try {
      const res = await fetch(apiUrl('/api/employees/resignation'), {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          employeeId: empRecordId,
          employeeName: empName,
          employeeCode: empIdStr,
          department: dept,
          designation: desig,
          resignationDate: resignDate,
          lastWorkingDate: lwd || undefined,
          reasonCategory: reasonCat,
          detailedReason: detailedReason || (Array.isArray(ans[0]) ? ans[0].join(', ') : ans[0] || ''),
          noticePeriodDays: noticeDays,
          isNoticePeriodWaived: false,
          handoverPlan: '',
          pendingTasks: '',
        }),
      });
      const data = await res.json();
      if (data.error) {
        toast(data.error, 'red');
      } else {
        toast('Resignation submitted successfully');
        setSubmitted(true);
      }
    } catch (e: any) {
      toast('Failed to submit: ' + (e.message || 'error'), 'red');
    }
    setSubmitting(false);
  };

  if (submitted) {
    return (
      <div className="content-in">
        <PageHeader icon="logout" title="Apply Resignation" sub="Your resignation has been submitted" />
        <Card title="Resignation Submitted" sub={`${empName} · ${empIdStr}`}>
          <div className="notice-calc">
            <div><span>Resignation date</span><b>{resignDate}</b></div>
            <div><span>Notice period</span><b>{noticeDays} days</b></div>
            <div><span>Last working day (tentative)</span><b>{lwd}</b></div>
          </div>
          <Timeline items={[
            { t: 'Submitted', s: `${new Date().toLocaleString()}`, state: 'done' },
            { t: 'Reporting Manager Review', s: `${mgrName || 'Manager'} · Pending`, state: 'cur' },
            { t: 'HR Review', s: 'Pending' },
            { t: 'Notice period & handover', s: `${noticeDays} days` },
            { t: 'Exit clearance & F&F', s: 'IT, Admin, Finance, Payroll' },
          ]} />
          <div className="ffoot">
            <span className="muted xs">You can withdraw before your manager approves</span>
            <Btn icon="x" onClick={() => { setSubmitted(false); toast('Resignation withdrawn', 'blue'); }}>Withdraw</Btn>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="content-in">
      <PageHeader icon="logout" title="Apply Resignation"
        sub="Submit a resignation with a short exit survey — responses feed the attrition dashboard and Recruitment"
        actions={<span className="link-chip"><Icon name="link" size={12} />Linked to Recruitment · backfill auto-raised</span>} />
      <div className="cols-2-1">
        <Card>
          <Section title="Employee Details">
            <Grid cols={3}>
              <Field label="Employee" req span={2}>
                <div className="sel">
                  <select className="inp" value={empOpt} onChange={(e: any) => handleEmpChange(e.target.value)}>
                    <option value="" disabled>Select employee</option>
                    {empOptions.map((o: string) => <option key={o} value={o}>{o}</option>)}
                  </select>
                  <Icon name="down" size={14} />
                </div>
              </Field>
              <Field label="Employee ID"><LockedInput value={empIdStr} /></Field>
              <Field label="Department"><Input value={dept} readOnly className="inp ro" /></Field>
              <Field label="Designation"><Input value={desig} readOnly className="inp ro" /></Field>
              <Field label="Reporting Manager"><Input value={mgrName} readOnly className="inp ro" /></Field>
            </Grid>
          </Section>
          <Section title="Resignation Details">
            <Grid cols={3}>
              <Field label="Resignation Date" req><Input type="date" value={resignDate} onChange={(e: any) => setResignDate(e.target.value)} /></Field>
              <Field label="Notice Period (days)" hint="As per policy"><LockedInput value={`${noticeDays} days`} /></Field>
              <Field label="Last Working Day" hint="Auto-calculated"><LockedInput value={lwd || '—'} /></Field>
              <Field label="Reason Category" req span={2}>
                <div className="sel">
                  <select className="inp" value={reasonCat} onChange={(e: any) => setReasonCat(e.target.value)}>
                    {['Better opportunity', 'Compensation', 'Career growth', 'Higher studies', 'Relocation', 'Personal / Family', 'Health', 'Other'].map(o => <option key={o}>{o}</option>)}
                  </select>
                  <Icon name="down" size={14} />
                </div>
              </Field>
              <Field label="Personal Email (post-exit)" req><Input value={personalEmail} onChange={(e: any) => setPersonalEmail(e.target.value)} placeholder="your.email@example.com" /></Field>
              <Field label="Personal Mobile" req><Input value={personalPhone} onChange={(e: any) => setPersonalPhone(e.target.value)} placeholder="+91 ..." /></Field>
              <Field label="Detailed Reason" span={3}><Textarea rows={3} value={detailedReason} onChange={(e: any) => setDetailedReason(e.target.value)} placeholder="Please describe your reason for leaving..." /></Field>
            </Grid>
          </Section>
          <Section title="Quick exit survey" sub="5 short questions · takes under a minute"
            right={<span className="muted xs"><b style={{ color: '#15803d' }}>{done}</b>/5 answered</span>}>
            <div className="bar" style={{ marginBottom: 14 }}><i style={{ width: `${done / 5 * 100}%`, animation: 'none' }} /></div>
            {EXIT_Q.map((q, k) => (
              <ExitQuestion key={k} n={k + 1} item={q} val={ans[k]} set={(v: any) => setAns({ ...ans, [k]: v })} />
            ))}
          </Section>
          <Section title="Attachments"><Dropzone label="Upload signed resignation letter (optional)" /></Section>
          <Section title="Declaration">
            <Check label="I confirm that the information is accurate and I will complete all handover formalities before the last working day." />
          </Section>
          <div className="ffoot">
            <span className="muted xs">On approval: notice tracker starts & backfill request goes to Recruitment</span>
            <div className="row g8">
              <Btn>Cancel</Btn>
              <Btn variant="primary" icon="check" disabled={submitting || !empRecordId || !resignDate} onClick={submit}>{submitting ? 'Submitting...' : 'Submit Resignation'}</Btn>
            </div>
          </div>
        </Card>
        <div className="stack">
          <Card title="Approval Flow">
            <Timeline items={[
              { t: 'Submitted by employee', s: 'Pending submission', state: 'cur' },
              { t: 'Reporting Manager', s: `${mgrName || 'Manager'} · Pending` },
              { t: 'HR Review', s: 'Pending' },
              { t: 'Recruitment backfill', s: 'Auto-raised on approval' },
              { t: 'Exit Clearance & F&F', s: 'IT, Admin, Finance, Payroll' },
            ]} />
          </Card>
        </div>
      </div>
    </div>
  );
}
