'use client';
import { useState, useEffect, useRef } from 'react';
import {
  Icon, Btn, PageHeader, Card, Field, Input, Select, Textarea, Grid,
  Section, Radio, Check, Timeline, LockedInput, toast, getAuthHeaders,
  apiUrl, useEmployeeOptions,
} from '@/components/emp-ui';
import '../emp-styles.css';

// BUG_263: Q1 is single-select (multi: false), not multi-select
const EXIT_Q = [
  { q: 'What is the main reason you are leaving?', type: 'chips', opts: ['Better opportunity', 'Compensation', 'Career growth', 'Higher studies', 'Relocation', 'Personal / Family', 'Work-life balance', 'Manager relationship'], multi: false },
  { q: 'How satisfied were you with your role overall?', type: 'scale' },
  { q: 'How would you rate support from your manager?', type: 'scale' },
  { q: 'Would you recommend us as a place to work?', type: 'chips', opts: ['Yes', 'Maybe', 'No'] },
  { q: 'Would you consider rejoining in future?', type: 'chips', opts: ['Yes', 'Maybe', 'No'] },
];

function fmtDate(d: any): string {
  if (!d) return '—';
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return String(d);
  return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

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
            // BUG_263: respect item.multi flag — Q1 is single-select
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
  // BUG_262: Survey starts blank (0/5 answered)
  const [ans, setAns] = useState<any>({});
  // BUG_251: No auto-select — empty until user picks an employee
  const [selEmp, setSelEmp] = useState<any>(null);
  const [resignDate, setResignDate] = useState('');
  const [reasonCat, setReasonCat] = useState('');
  const [detailedReason, setDetailedReason] = useState('');
  const [personalEmail, setPersonalEmail] = useState('');
  const [personalPhone, setPersonalPhone] = useState('');
  const [declaration, setDeclaration] = useState(false); // BUG_265
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [attachment, setAttachment] = useState<any>(null); // BUG_264
  const [exitData, setExitData] = useState<any[]>([]); // BUG_257-260: real exit insights
  const fileRef = useRef<any>(null);
  const { empOptions, employees } = useEmployeeOptions();

  // BUG_257-260: Fetch real exit insights from the resignation API
  useEffect(() => {
    fetch(apiUrl('/api/employees/resignation?limit=100'), { headers: getAuthHeaders() })
      .then(r => r.json())
      .then(d => setExitData(d.resignations || d.data || []))
      .catch(() => {});
  }, []);

  // BUG_262: Survey starts at 0/5
  const done = Object.keys(ans).filter(k => ans[k] && (!Array.isArray(ans[k]) || ans[k].length)).length;

  const empName = selEmp ? `${(selEmp.firstName || '').trim()} ${(selEmp.lastName || '').trim()}`.trim() : '';
  const empIdStr = selEmp?.employeeId || '';
  const empRecordId = selEmp?.id || '';
  const empOpt = empName && empIdStr ? `${empName} · ${empIdStr}` : '';
  const dept = selEmp?.department?.name || '';
  const desig = selEmp?.designation?.title || '';
  const mgrName = selEmp?.reportingManager
    ? `${(selEmp.reportingManager.firstName || '').trim()} ${(selEmp.reportingManager.lastName || '').trim()}`.trim()
    : '';

  const noticeDays = 30;
  // BUG_255: LWD = resignation date + notice period, recalculates on every change
  // BUG_256: Format as dd-mmm-yyyy
  let lwd = '';
  let lwdFormatted = '—';
  if (resignDate) {
    const d = new Date(resignDate);
    d.setDate(d.getDate() + noticeDays);
    lwd = d.toISOString().split('T')[0];
    lwdFormatted = fmtDate(d);
  }

  const handleEmpChange = (opt: string) => {
    const found = employees.find((e: any) => {
      const name = `${(e.firstName || '').trim()} ${(e.lastName || '').trim()}`.trim();
      const id = e.employeeId || '';
      return `${name} · ${id}` === opt;
    });
    if (found) {
      setSelEmp(found);
      // BUG_253: Pre-fill personal email from the selected employee's profile
      setPersonalEmail(found.personalEmail || '');
      setPersonalPhone(found.phone || '');
    }
  };

  // BUG_264: Real file upload with validation
  const handleFile = (e: any) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { toast('File too large (max 5 MB)', 'red'); return; }
    const allowed = ['application/pdf', 'image/jpeg', 'image/png', 'image/jpg'];
    if (!allowed.includes(file.type)) { toast('Only PDF, JPG, PNG allowed', 'red'); return; }
    setAttachment({ name: file.name, size: file.size, file });
  };

  // BUG_257-260: Compute exit insights from real resignation data
  const exitInsights = (() => {
    const total = exitData.length;
    // Top reasons from detailedReason or reasonCategory
    const reasonMap: Record<string, number> = {};
    exitData.forEach((r: any) => {
      const reason = r.reasonCategory || r.detailedReason || 'Unknown';
      reasonMap[reason] = (reasonMap[reason] || 0) + 1;
    });
    const topReasons = Object.entries(reasonMap).sort((a, b) => b[1] - a[1]).slice(0, 6);
    const maxReason = topReasons[0]?.[1] || 1;

    // Would rejoin — from survey answers if stored
    let yesCount = 0, maybeCount = 0, noCount = 0;
    exitData.forEach((r: any) => {
      const rejoin = r.surveyAnswers?.rejoin || r.survey?.rejoin;
      if (rejoin === 'Yes') yesCount++;
      else if (rejoin === 'Maybe') maybeCount++;
      else if (rejoin === 'No') noCount++;
    });
    // If no survey data, show 0
    const rejoinData = total > 0
      ? [['Yes', yesCount, '#22c55e'], ['Maybe', maybeCount, '#f59e0b'], ['No', noCount, '#ef4444']].filter((d: any) => d[1] > 0)
      : [];

    // Monthly resignations (last 6 months)
    const months: [string, number][] = [];
    const now = new Date();
    for (let i = 5; i >= 0; i--) {
      const m = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const label = m.toLocaleDateString('en', { month: 'short' });
      const count = exitData.filter((r: any) => {
        const rd = new Date(r.resignationDate || r.createdAt);
        return rd.getMonth() === m.getMonth() && rd.getFullYear() === m.getFullYear();
      }).length;
      months.push([label, count]);
    }
    const maxMonth = Math.max(...months.map(m => m[1]), 1);

    // Average satisfaction from survey answers
    let satSum = 0, satCount = 0;
    exitData.forEach((r: any) => {
      const sat = r.surveyAnswers?.satisfaction || r.survey?.satisfaction;
      if (typeof sat === 'number') { satSum += sat; satCount++; }
    });
    const avgSat = satCount > 0 ? (satSum / satCount).toFixed(1) : '—';

    return { total, topReasons, maxReason, rejoinData, months, maxMonth, avgSat, responseCount: satCount };
  })();

  const submit = async () => {
    // BUG_265: Block submit until declaration is accepted
    if (!empRecordId) { toast('Please select an employee', 'red'); return; }
    if (!resignDate) { toast('Please enter resignation date', 'red'); return; }
    if (!reasonCat) { toast('Please select a reason category', 'red'); return; }
    if (!declaration) { toast('Please accept the declaration before submitting', 'red'); return; }
    setSubmitting(true);
    try {
      // BUG_269: Include survey answers in the POST body
      const surveyAnswers = {
        reason: ans[0] || reasonCat,
        satisfaction: ans[1] || null,
        managerSupport: ans[2] || null,
        recommend: ans[3] || null,
        rejoin: ans[4] || null,
        additional: '',
      };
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
          detailedReason: detailedReason || reasonCat,
          noticePeriodDays: noticeDays,
          isNoticePeriodWaived: false,
          handoverPlan: '',
          pendingTasks: '',
          personalEmail,
          personalPhone,
          surveyAnswers, // BUG_269: Store survey answers
          attachmentName: attachment?.name || null, // BUG_264: Store attachment info
        }),
      });
      const data = await res.json();
      if (data.error) {
        toast(data.error, 'red');
      } else {
        // BUG_270: Fix message — backfill is raised on approval, not on submit
        toast('Resignation submitted · pending manager & HR approval');
        setSubmitted(true);
      }
    } catch (e: any) {
      toast('Failed to submit: ' + (e.message || 'error'), 'red');
    }
    setSubmitting(false);
  };

  if (submitted) {
    return (
      <div className="content-in" style={{ paddingBottom: 80 }}>
        <PageHeader icon="logout" title="Apply Resignation" sub="Your resignation has been submitted" />
        <Card title="Resignation Submitted" sub={`${empName} · ${empIdStr}`}>
          <div className="notice-calc">
            <div><span>Resignation date</span><b>{fmtDate(resignDate)}</b></div>
            <div><span>Notice period</span><b>{noticeDays} days</b></div>
            <div><span>Last working day (tentative)</span><b>{lwdFormatted}</b></div>
          </div>
          {/* BUG_261: Approval flow built dynamically, all steps pending until approve/reject happens */}
          <Timeline items={[
            { t: 'Submitted by employee', s: `${new Date().toLocaleString()}`, state: 'done' },
            { t: 'Reporting Manager Review', s: `${mgrName || 'Manager'} · Pending`, state: 'cur' },
            { t: 'HR Review', s: 'Pending' },
            { t: 'Recruitment backfill', s: 'Raised on HR approval' },
            { t: 'Exit Clearance & F&F', s: 'IT, Admin, Finance, Payroll' },
          ]} />
          <div className="ffoot">
            <span className="muted xs">You can withdraw before your manager approves · backfill is raised on approval</span>
            <Btn icon="x" onClick={() => { setSubmitted(false); toast('Resignation withdrawn', 'blue'); }}>Withdraw</Btn>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="content-in" style={{ paddingBottom: 80 /* BUG_271: prevent chatbot overlap */ }}>
      <PageHeader icon="logout" title="Apply Resignation"
        sub="Submit a resignation with a short exit survey"
        actions={<span className="link-chip"><Icon name="link" size={12} />Linked to Recruitment · backfill raised on approval</span>} />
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
              <Field label="Employee ID"><LockedInput value={empIdStr || '—'} /></Field>
              <Field label="Department"><Input value={dept || '—'} readOnly className="inp ro" /></Field>
              <Field label="Designation"><Input value={desig || '—'} readOnly className="inp ro" /></Field>
              <Field label="Reporting Manager"><Input value={mgrName || '—'} readOnly className="inp ro" /></Field>
            </Grid>
          </Section>
          <Section title="Resignation Details">
            <Grid cols={3}>
              <Field label="Resignation Date" req><Input type="date" value={resignDate} onChange={(e: any) => setResignDate(e.target.value)} /></Field>
              <Field label="Notice Period (days)" hint="As per policy"><LockedInput value={resignDate ? `${noticeDays} days` : '—'} /></Field>
              <Field label="Last Working Day" hint="Auto-calculated"><LockedInput value={lwdFormatted} /></Field>
              <Field label="Reason Category" req span={2}>
                <div className="sel">
                  <select className="inp" value={reasonCat} onChange={(e: any) => setReasonCat(e.target.value)}>
                    <option value="">Select reason</option>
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
          <Section title="Quick exit survey" sub="5 short questions · takes under a minute · confidential"
            right={<span className="muted xs"><b style={{ color: '#15803d' }}>{done}</b>/5 answered</span>}>
            <div className="bar" style={{ marginBottom: 14 }}><i style={{ width: `${done / 5 * 100}%`, animation: 'none' }} /></div>
            {EXIT_Q.map((q, k) => (
              <ExitQuestion key={k} n={k + 1} item={q} val={ans[k]} set={(v: any) => setAns({ ...ans, [k]: v })} />
            ))}
          </Section>
          {/* BUG_264: Real file upload with validation */}
          <Section title="Attachments">
            {attachment ? (
              <div className="att"><Icon name="file" size={14} /><b>{attachment.name}</b><span className="muted xs">{(attachment.size / 1024).toFixed(0)} KB</span><div className="f1" /><Btn small variant="ghost" icon="trash" onClick={() => { setAttachment(null); if (fileRef.current) fileRef.current.value = ''; }}>Remove</Btn></div>
            ) : (
              <div onClick={() => fileRef.current?.click()} style={{ cursor: 'pointer' }}>
                <div className="dz"><Icon name="file" size={20} /><div><b>Upload signed resignation letter (optional)</b><span>PDF, JPG, PNG up to 5 MB</span></div></div>
              </div>
            )}
            <input ref={fileRef} type="file" accept=".pdf,.jpg,.jpeg,.png" style={{ display: 'none' }} onChange={handleFile} />
          </Section>
          <Section title="Declaration">
            {/* BUG_265: Declaration checkbox controls submit button */}
            <span className="chk" onClick={() => setDeclaration(!declaration)}>
              <span className={`cbx ${declaration ? 'on' : ''}`}>{declaration && <Icon name="check" size={11} stroke={3} />}</span>
              I confirm that the information is accurate and I will complete all handover formalities before the last working day.
            </span>
          </Section>
          <div className="ffoot">
            <span className="muted xs">On approval: notice tracker starts · backfill raised on HR approval</span>
            <div className="row g8">
              <Btn>Cancel</Btn>
              {/* BUG_265: Submit disabled until employee selected, date set, AND declaration checked */}
              <Btn variant="primary" icon="check" disabled={submitting || !empRecordId || !resignDate || !reasonCat || !declaration} onClick={submit}>{submitting ? 'Submitting...' : 'Submit Resignation'}</Btn>
            </div>
          </div>
        </Card>
        <div className="stack">
          {/* BUG_261: Approval flow — all pending until submission */}
          <Card title="Approval Flow">
            <Timeline items={[
              { t: 'Submitted by employee', s: 'Pending submission', state: 'cur' },
              { t: 'Reporting Manager', s: 'Pending submission' },
              { t: 'HR Review', s: 'Pending submission' },
              { t: 'Recruitment backfill', s: 'Raised on HR approval' },
              { t: 'Exit Clearance & F&F', s: 'IT, Admin, Finance, Payroll' },
            ]} />
          </Card>
          {/* BUG_257-260: Real exit insights from API data */}
          <Card title="Exit insights" sub={`Last 6 months · ${exitInsights.total} resignation${exitInsights.total !== 1 ? 's' : ''}${exitInsights.responseCount > 0 ? ` · ${exitInsights.responseCount} survey response${exitInsights.responseCount !== 1 ? 's' : ''}` : ''}`}>
            {exitInsights.topReasons.length > 0 ? (
              <>
                <div className="muted xs strong" style={{ marginBottom: 8 }}>TOP REASONS</div>
                {exitInsights.topReasons.map(([l, v]: any) => (
                  <div key={l} className="hbar"><span>{l}</span><div className="bar"><i style={{ width: `${v / exitInsights.maxReason * 100}%` }} /></div><b>{v}</b></div>
                ))}
              </>
            ) : <div className="muted xs" style={{ padding: 12 }}>No resignation data yet.</div>}
          </Card>
          {exitInsights.rejoinData.length > 0 && (
            <Card title="Would rejoin?">
              <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
                {exitInsights.rejoinData.map(([l, v, col]: any) => (
                  <div key={l} style={{ textAlign: 'center' }}>
                    <div style={{ width: 50, height: 50, borderRadius: '50%', background: col, opacity: 0.2, display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 4px' }}>
                      <b style={{ color: col }}>{v}</b>
                    </div>
                    <span className="xs muted">{l}</span>
                  </div>
                ))}
              </div>
            </Card>
          )}
          <Card title="Resignations by month">
            {exitInsights.total > 0 ? (
              <>
                <div className="vbars" style={{ marginBottom: 8 }}>
                  {exitInsights.months.map(([m, v]: any) => (
                    <div key={m} className="vbar">
                      <b className="xs">{v}</b>
                      <i style={{ height: `${v / exitInsights.maxMonth * 80}%` }} />
                      <span>{m}</span>
                    </div>
                  ))}
                </div>
                <div className="row jb">
                  <span className="muted xs">Avg. satisfaction</span>
                  <b>{exitInsights.avgSat} / 5</b>
                </div>
              </>
            ) : <div className="muted xs" style={{ padding: 12 }}>No data available.</div>}
          </Card>
        </div>
      </div>
    </div>
  );
}
