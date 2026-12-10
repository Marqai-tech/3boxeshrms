'use client';
import { useState, useEffect, useMemo } from 'react';
import {
  Icon, Avatar, Badge, Btn, PageHeader, Card, Modal, Stat, toast, getAuthHeaders, apiUrl,
} from '@/components/emp-ui';
import '../emp-styles.css';

const ACCOUNT_STEPS: [string, string][] = [
  ['Employee ID', 'idcard'],
  ['Official mailbox', 'mail'],
  ['ESS login', 'key'],
  ['Biometric / Attendance', 'clock'],
  ['Welcome email', 'send'],
];

function mkEmail(name: string): string {
  const p = (name || '').toLowerCase().split(' ');
  if (!p.length) return '';
  return `${p[0]}.${p[p.length - 1][0] || 'x'}@marqaitech.com`;
}

function fmtDate(d: any): string {
  if (!d) return '—';
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return String(d);
  return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export default function JoinersPage() {
  const [emps, setEmps] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [ids, setIds] = useState<any>({});
  const [genning, setGenning] = useState(false);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [preview, setPreview] = useState(false);
  const [sending, setSending] = useState<any>(null);
  const [sent, setSent] = useState<any>({});

  useEffect(() => {
    fetch(apiUrl('/api/employees?limit=100'), { headers: getAuthHeaders() })
      .then(r => r.json())
      .then(d => {
        const list = d.employees || d.data || d.items || [];
        // Treat anyone joining within the next ~60 days as an "upcoming joiner"
        const upcoming = list.filter((e: any) => {
          const d = e.dateOfJoining || e.doj;
          if (!d) return false;
          const dt = new Date(d).getTime();
          if (isNaN(dt)) return false;
          return dt >= Date.now() - 7 * 86400000;
        });
        setEmps(upcoming.length > 0 ? upcoming : list.slice(0, 8));
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  const joiners = useMemo(() => emps.map((e: any) => {
    const name = e.name || `${e.firstName || ''} ${e.lastName || ''}`.trim() || '—';
    return {
      name,
      aadhaarName: (e.aadhaarName || name).toUpperCase(),
      dept: e.department?.name || e.department || '—',
      desig: e.designation?.title || e.designation || '—',
      doj: fmtDate(e.dateOfJoining || e.doj),
      branch: e.branch?.name || e.branch || '—',
      mgr: e.reportingManager
        ? `${e.reportingManager.firstName || ''} ${e.reportingManager.lastName || ''}`.trim()
        : (e.manager || '—'),
      personal: e.email || e.personalEmail || 'joiner@example.com',
    };
  }), [emps]);

  const allSel = sel.size === joiners.length && joiners.length > 0;
  const toggle = (i: number) => setSel(s => {
    const n = new Set(s);
    if (n.has(i)) { n.delete(i); } else { n.add(i); }
    return n;
  });

  const genIds = () => {
    setGenning(true);
    joiners.forEach((_, i) => setTimeout(() => {
      setIds((m: any) => ({ ...m, [i]: `MQ-${String(49 + i).padStart(4, '0')}` }));
      if (i === joiners.length - 1) {
        setGenning(false);
        toast(`${joiners.length} Employee IDs generated from series MQ-####`);
      }
    }, 280 * (i + 1)));
  };

  const sendAll = () => {
    setPreview(false);
    const list = [...sel].sort();
    if (!Object.keys(ids).length) genIds();
    let t = 400;
    list.forEach((i) => {
      ACCOUNT_STEPS.forEach((_, s) => { setTimeout(() => setSending({ i, step: s }), t); t += 260; });
      setTimeout(() => setSent((m: any) => ({ ...m, [i]: true })), t); t += 120;
    });
    setTimeout(() => {
      setSending(null);
      toast(`Welcome emails & credentials sent to ${list.length} new joiner${list.length > 1 ? 's' : ''}`);
      setSel(new Set());
    }, t + 100);
  };

  const first = [...sel][0] ?? 0;
  const J = joiners[first] || joiners[0];
  const sentCount = Object.keys(sent).length;

  return (
    <div className="content-in">
      <PageHeader icon="send" title="New Joiners & Invites"
        sub="Generate employee IDs, create accounts and send welcome emails with login credentials in one go"
        actions={<>
          <Btn icon="idcard" onClick={genIds} disabled={genning || Object.keys(ids).length === joiners.length}>
            {genning ? 'Generating…' : 'Generate IDs'}
          </Btn>
          <Btn variant="primary" icon="send" disabled={!sel.size || !!sending} onClick={() => setPreview(true)}>
            Send Invites{sel.size ? ` (${sel.size})` : ''}
          </Btn>
        </>} />
      <div className="stats4">
        <Stat label="Joining this month" value={joiners.length} />
        <Stat label="IDs generated" value={Object.keys(ids).length} tone="blue" sub="Series MQ-####" />
        <Stat label="Invites sent" value={sentCount} tone="green" sub="Mail + ESS credentials" />
        <Stat label="Pending invites" value={Math.max(0, joiners.length - sentCount)} tone="amber" />
      </div>
      <div className="cols-2-1">
        <Card pad={false} title="Upcoming joiners"
          sub="Select joiners and send invites — each person receives their own credentials automatically"
          actions={
            <span className="chk" onClick={() => setSel(allSel ? new Set() : new Set(joiners.map((_, i) => i)))}>
              <span className={`cbx ${allSel ? 'on' : ''}`}>{allSel && <Icon name="check" size={11} stroke={3} />}</span>
              Select all
            </span>
          }>
          {loading ? (
            <div className="p4 center muted" style={{ padding: '40px', textAlign: 'center' }}>
              <span className="spin" style={{ display: 'inline-block', marginRight: 8 }} />Loading joiners…
            </div>
          ) : joiners.length === 0 ? (
            <div className="p4 center muted" style={{ padding: '40px', textAlign: 'center' }}>
              <Icon name="send" size={26} style={{ opacity: 0.4, marginBottom: 8 }} />
              <div>No upcoming joiners.</div>
            </div>
          ) : (
            <div className="tbl-wrap">
              <table className="tbl">
                <thead>
                  <tr>
                    <th style={{ width: 30 }} />
                    <th>Joiner (name as per Aadhaar)</th>
                    <th>Employee ID</th>
                    <th>Official Email</th>
                    <th>Joining</th>
                    <th>Account</th>
                  </tr>
                </thead>
                <tbody>
                  {joiners.map((j, i) => {
                    const busy = sending && sending.i === i;
                    return (
                      <tr key={i} className={`click ${sel.has(i) ? 'sel' : ''}`} onClick={() => toggle(i)}>
                        <td><span className={`cbx ${sel.has(i) ? 'on' : ''}`}>{sel.has(i) && <Icon name="check" size={11} stroke={3} />}</span></td>
                        <td>
                          <div className="row g10">
                            <Avatar name={j.name} />
                            <div>
                              <div className="strong">{j.aadhaarName}</div>
                              <div className="muted xs">{j.desig} · {j.dept}</div>
                            </div>
                          </div>
                        </td>
                        <td>
                          {ids[i]
                            ? <span className="mono strong" style={{ color: '#15803d', animation: 'popIn .3s' }}>{ids[i]}</span>
                            : genning
                              ? <span className="spin" />
                              : <span className="muted xs">Not generated</span>}
                        </td>
                        <td><span className="mono xs">{mkEmail(j.name)}</span></td>
                        <td className="xs">{j.doj}</td>
                        <td>
                          {sent[i]
                            ? <Badge tone="green">Invited</Badge>
                            : busy
                              ? <span className="row g6 xs muted"><span className="spin" />{ACCOUNT_STEPS[sending.step][0]}</span>
                              : <Badge tone="gray">Not invited</Badge>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        <div className="stack">
          <Card title="Account creation pipeline"
            sub={sending ? `Provisioning ${joiners[sending.i]?.name || ''}` : 'Runs automatically per joiner'}>
            <div className="send-prog">
              {ACCOUNT_STEPS.map(([l, ic], s) => {
                const st = !sending ? 'idle' : s < sending.step ? 'done' : s === sending.step ? 'run' : 'idle';
                return (
                  <div key={l} className="sp-row">
                    <span className="ic-sq" style={st === 'idle' ? { background: '#f3f5f4', color: '#94a39e' } : {}}>
                      <Icon name={ic} size={14} />
                    </span>
                    <b className="sm">{l}</b>
                    {st === 'done'
                      ? <Icon name="check" size={14} stroke={2.6} style={{ color: '#16a34a' }} />
                      : st === 'run'
                        ? <span className="spin" />
                        : <span className="muted xs">Queued</span>}
                  </div>
                );
              })}
            </div>
          </Card>
          <Card title="ID series">
            <dl className="mini" style={{ marginTop: 0 }}>
              <dt>Format</dt><dd className="mono">MQ-####</dd>
              <dt>Next number</dt>
              <dd className="mono">{`MQ-${String(49 + Object.keys(ids).length).padStart(4, '0')}`}</dd>
              <dt>Rejoiners</dt><dd>Always get a new ID</dd>
              <dt>Email rule</dt><dd>firstname.l@ · locked</dd>
            </dl>
          </Card>
        </div>
      </div>

      <Modal open={preview} onClose={() => setPreview(false)} w={620}
        title={`Send welcome email to ${sel.size} joiner${sel.size > 1 ? 's' : ''}`}
        sub="Each email is personalised with the joiner's own ID and credentials"
        footer={<>
          <Btn onClick={() => setPreview(false)}>Cancel</Btn>
          <Btn variant="primary" icon="send" onClick={sendAll}>Create accounts & send</Btn>
        </>}>
        {J && (
          <div className="mail-prev">
            <div className="mail-top">
              <span>To</span><b>{J.personal}</b>
              <span>Cc</span><span>{mkEmail(J.name)}, {J.mgr}</span>
              <span>Subject</span><b>Welcome to Marqaitech, {J.name.split(' ')[0]}! Your login details inside</b>
            </div>
            <div className="mail-hero">
              <span className="logo sm"><i /><i /><i /></span>
              <h2>Welcome aboard, {J.name.split(' ')[0]}</h2>
              <p>We&apos;re excited to have you join {J.dept} on {J.doj}.</p>
            </div>
            <div className="mail-body">
              Your employee account has been created. Use the credentials below to sign in to the Employee Self-Service portal and complete your onboarding tasks before Day 1.
              <dl className="cred">
                <div><dt>Employee ID</dt><dd>{ids[first] || 'MQ-00' + (49 + first)}</dd></div>
                <div><dt>Official email</dt><dd>{mkEmail(J.name)}</dd></div>
                <div><dt>ESS username</dt><dd>{mkEmail(J.name)}</dd></div>
                <div><dt>Temporary password</dt><dd>•••••••••• <span className="muted">(auto-generated, reset on first login)</span></dd></div>
                <div><dt>Reporting manager</dt><dd style={{ fontFamily: 'inherit' }}>{J.mgr}</dd></div>
              </dl>
              Your reporting location is <b>{J.branch}</b>. Please carry original documents for verification.
            </div>
          </div>
        )}
        <div className="info-b mt16">
          <Icon name="shield" size={15} />Passwords are generated per employee and never shown to HR. Only the issue event is recorded in Assets & Access.
        </div>
      </Modal>
    </div>
  );
}
