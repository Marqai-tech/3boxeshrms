'use client';

/**
 * Employee Self-Service — Apply Resignation (zip6 design).
 *
 * Renders the EmpResign screen from the zip6 portal-screens reference.
 * The previously-hardcoded ME constant is fetched live:
 *
 *   • GET /api/employees?own=1&limit=1
 *
 * Sub-components ExitQ + EXIT_QS are self-contained in this file.
 * The submission toast is shown on click — wire to a real separation
 * endpoint when one exists in the tenant.
 */

import { useEffect, useState } from 'react';
import {
  Icon, PageHeader, Card, Btn, Status, Section, Grid, Field,
  Input, Textarea, LockedInput, Select, Dropzone, Timeline, getAuthHeaders, apiUrl, toast,
} from '@/components/emp-ui';

import '../../employees/emp-styles.css';
import '../../portal-styles.css';

/* ───────────────────── helpers ───────────────────── */

function fmtDate(d: any): string {
  if (!d) return '—';
  try {
    const dt = new Date(d);
    if (isNaN(dt.getTime())) return '—';
    return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  } catch { return '—'; }
}

function addDays(d: Date, days: number): Date {
  const t = new Date(d);
  t.setDate(t.getDate() + days);
  return t;
}

function todayInput(): string {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/* ───────────────────── ExitQ + EXIT_QS (self-contained) ───────────────────── */

const EXIT_QS: any[] = [
  { q: 'What is the main reason you are leaving?', type: 'chips',
    opts: ['Better opportunity', 'Compensation', 'Career growth', 'Higher studies', 'Relocation', 'Personal / Family', 'Work-life balance', 'Manager relationship'], multi: true },
  { q: 'How satisfied were you with your role overall?', type: 'scale' },
  { q: 'How would you rate support from your manager?', type: 'scale' },
  { q: 'Would you recommend us as a place to work?', type: 'chips', opts: ['Yes', 'Maybe', 'No'] },
  { q: 'Would you consider rejoining in future?', type: 'chips', opts: ['Yes', 'Maybe', 'No'] },
];

function ExitQ({ n, item, val, set }: any) {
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
              <span key={o} className={`chip ${on ? 'on' : ''}`}
                onClick={() => set(item.multi
                  ? (on ? val.filter((x: any) => x !== o) : [...(val || []), o])
                  : o)}>
                {o}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ───────────────────── EmpResign ───────────────────── */

export default function MyResignPage() {
  const [me, setMe] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  const [ans, setAns] = useState<any>({});
  const [buy, setBuy] = useState('No');
  const [ack, setAck] = useState(false);
  const [sent, setSent] = useState(false);
  const [resignDate, setResignDate] = useState(todayInput());

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const res = await fetch(apiUrl('/api/employees?own=1&limit=1'), { headers: getAuthHeaders() });
        const json = await res.json().catch(() => ({}));
        if (cancelled) return;
        const emp = (json.employees || json.data || [])[0] || null;
        if (!emp) { setMe(null); setLoading(false); return; }
        const first = emp.firstName || '';
        const last = emp.lastName || '';
        const full = `${first} ${last}`.trim() || emp.email || 'Employee';
        const mgr = emp.reportingManager
          ? `${emp.reportingManager.firstName || ''} ${emp.reportingManager.lastName || ''}`.trim()
          : '—';
        setMe({
          id: emp.employeeId || emp.id || '—',
          name: full,
          dept: emp.department?.name || '—',
          desig: emp.designation?.title || '—',
          mgr,
          doj: fmtDate(emp.dateOfJoining),
          notice: emp.noticePeriodDays || 30,
          email: emp.email || emp.user?.email || '—',
          phone: emp.phone || '—',
        });
      } catch {
        // leave empty
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const done = Object.keys(ans).filter(k => ans[k] && (!Array.isArray(ans[k]) || ans[k].length)).length;

  if (loading) {
    return (
      <div className="content-in" style={{ padding: '40px 0' }}>
        <div className="center muted" style={{ textAlign: 'center', padding: 60 }}>
          <div style={{ width: 36, height: 36, border: '3px solid #eef2f0', borderTopColor: '#16a34a', borderRadius: '50%', animation: 'spin 1s linear infinite', margin: '0 auto 12px' }} />
          Loading your details…
        </div>
      </div>
    );
  }

  if (!me) {
    return (
      <div className="content-in">
        <PageHeader icon="logout" title="Apply Resignation" sub="Submit your resignation and a short exit survey." />
        <Card>
          <div className="empty-st">
            We couldn&apos;t load your employee record. Please contact HR if this looks wrong.
          </div>
        </Card>
      </div>
    );
  }

  const lwdDate = (() => {
    try {
      const base = new Date(resignDate);
      if (isNaN(base.getTime())) return '';
      return fmtDate(addDays(base, me.notice));
    } catch { return ''; }
  })();
  const todayLbl = fmtDate(new Date());

  if (sent) {
    return (
      <div className="content-in">
        <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
        <PageHeader icon="logout" title="Apply Resignation" sub="Your resignation has been submitted" />
        <div className="cols-2-1">
          <Card title="Resignation submitted" sub={`RES-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 9000) + 1000)} · ${todayLbl}`}
            actions={<Status s="In Review" />}>
            <div className="notice-calc">
              <div><span>Resignation date</span><b>{fmtDate(resignDate)}</b></div>
              <div><span>Notice period</span><b>{me.notice} days</b></div>
              <div><span>Last working day (tentative)</span><b>{lwdDate || '—'}</b></div>
            </div>
            <Timeline items={[
              { t: 'Submitted by you', s: todayLbl, state: 'done' },
              { t: 'Reporting Manager', s: `${me.mgr} · Pending`, state: 'cur' },
              { t: 'HR Review', s: 'HR Admin' },
              { t: 'Notice period & handover', s: 'Tracked by HR' },
              { t: 'Exit clearance & F&F', s: 'IT, Admin, Finance, Payroll' },
            ]} />
            <div className="ffoot">
              <span className="muted xs">You can withdraw before your manager approves</span>
              <Btn icon="x" onClick={() => { setSent(false); toast('Resignation withdrawn', 'blue'); }}>Withdraw</Btn>
            </div>
          </Card>
        </div>
      </div>
    );
  }

  return (
    <div className="content-in">
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>

      <PageHeader icon="logout" title="Apply Resignation"
        sub="Submit your resignation and a short exit survey. Your manager and HR will review it." />

      <div className="cols-2-1">
        <Card>
          <Section title="Your Details" sub="Pre-filled from your profile">
            <Grid cols={3}>
              <Field label="Employee"><LockedInput value={me.name} /></Field>
              <Field label="Employee ID"><LockedInput value={me.id} /></Field>
              <Field label="Department"><LockedInput value={me.dept} /></Field>
              <Field label="Designation"><LockedInput value={me.desig} /></Field>
              <Field label="Reporting Manager"><LockedInput value={me.mgr} /></Field>
              <Field label="Date of Joining"><LockedInput value={me.doj} /></Field>
            </Grid>
          </Section>

          <Section title="Resignation Details">
            <Grid cols={3}>
              <Field label="Resignation Date" req>
                <Input type="date" value={resignDate} onChange={(e: any) => setResignDate(e.target.value)} />
              </Field>
              <Field label="Notice Period" hint="As per your policy">
                <LockedInput value={`${me.notice} days`} />
              </Field>
              <Field label="Last Working Day" hint="Auto-calculated">
                <LockedInput value={lwdDate || '—'} />
              </Field>
              <Field label="Request early release / buyout?">
                <div className="radios">
                  {['No', 'Yes'].map(o => (
                    <span key={o} className={`rad ${buy === o ? 'on' : ''}`} onClick={() => setBuy(o)}>
                      <i />{o}
                    </span>
                  ))}
                </div>
              </Field>
              {buy === 'Yes' && (
                <Field label="Preferred Last Working Day" req hint="Needs manager + HR approval">
                  <Input type="date" />
                </Field>
              )}
              {buy === 'Yes' && (
                <Field label="Shortfall days" hint="Recovered in F&F if not waived">
                  <LockedInput value="—" />
                </Field>
              )}
              <Field label="Reason for Resignation" req span={buy === 'Yes' ? 3 : 1}>
                <Select options={['Better opportunity', 'Higher studies', 'Relocation', 'Personal / Family', 'Health', 'Other']} />
              </Field>
              <Field label="Personal Email (post-exit)" req hint="For relieving letter & F&F">
                <Input defaultValue={me.email} />
              </Field>
              <Field label="Personal Mobile" req>
                <Input defaultValue={me.phone} />
              </Field>
              <Field label="Resignation Letter / Message to Manager" req span={3}>
                <Textarea rows={3} placeholder={`Dear ${me.mgr}, I would like to formally resign from my position as ${me.desig}…`} />
              </Field>
            </Grid>
          </Section>

          <Section title="Quick exit survey" sub="Confidential · shared only with HR"
            right={<span className="muted xs"><b style={{ color: '#15803d' }}>{done}</b>/5 answered</span>}>
            <div className="bar" style={{ marginBottom: 14 }}>
              <i style={{ width: `${done / 5 * 100}%`, animation: 'none' }} />
            </div>
            {EXIT_QS.map((q, k) => (
              <ExitQ key={k} n={k + 1} item={q} val={ans[k]} set={(v: any) => setAns({ ...ans, [k]: v })} />
            ))}
            <Field label="Anything else you'd like to share? (optional)">
              <Textarea rows={2} />
            </Field>
          </Section>

          <Section title="Attachment">
            <Dropzone label="Upload signed resignation letter (optional)" />
          </Section>

          <Section title="Declaration">
            <span className="chk" onClick={() => setAck(!ack)}>
              <span className={`cbx ${ack ? 'on' : ''}`}>{ack && <Icon name="check" size={11} stroke={3} />}</span>
              I confirm this is accurate and I&apos;ll complete handover and return company assets before my last working day.
            </span>
          </Section>

          <div className="ffoot">
            <span className="muted xs">Goes to {me.mgr} → HR Admin (HR)</span>
            <div className="row g8">
              <Btn>Cancel</Btn>
              <Btn variant="primary" icon="send" disabled={!ack}
                onClick={() => { setSent(true); toast('Resignation submitted to your manager'); }}>
                Submit Resignation
              </Btn>
            </div>
          </div>
        </Card>

        <div className="stack">
          <Card title="What happens next">
            <Timeline items={[
              { t: 'You submit', s: 'Today' },
              { t: 'Manager review', s: me.mgr },
              { t: 'HR review', s: 'HR Admin · confirms LWD' },
              { t: 'Notice period & handover', s: `${me.notice} days` },
              { t: 'Exit clearance & F&F', s: 'Settled within 45 days of LWD' },
            ]} />
          </Card>
          <Card title="Assets to return" sub="As issued to you">
            <div className="ev-list">
              {[
                ['laptop', 'Laptop · issued asset tag'],
                ['idcard', 'ID & access card'],
                ['key', 'GitHub, Jira, VPN access'],
              ].map(([ic, t]: any) => (
                <div key={t} className="ev">
                  <span className="ic-sq"><Icon name={ic} size={13} /></span>
                  <div><b>{t}</b></div>
                </div>
              ))}
            </div>
          </Card>
          <div className="info-b">
            <Icon name="info" size={15} />
            <div>Leave balance is adjusted against notice period as per policy. Unused EL is encashed in F&amp;F.</div>
          </div>
        </div>
      </div>
    </div>
  );
}


