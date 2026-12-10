'use client';
import { useState, useEffect, useMemo } from 'react';
import {
  Icon, Avatar, Badge, Btn, PageHeader, Card, Tabs, Stat, Timeline, Check,
  CountUp, toast, getAuthHeaders, apiUrl,
} from '@/components/emp-ui';
import '../emp-styles.css';

function fmtName(e: any): string {
  if (!e) return '—';
  return e.name || `${e.firstName || ''} ${e.lastName || ''}`.trim() || '—';
}

function fmtDate(d: any): string {
  if (!d) return '—';
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return String(d);
  return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function daysBetween(a: any, b: any): number {
  const a1 = new Date(a).getTime();
  const b1 = new Date(b).getTime();
  if (isNaN(a1) || isNaN(b1)) return 0;
  return Math.max(0, Math.round((b1 - a1) / 86400000));
}

function daysSince(a: any): number {
  if (!a) return 0;
  const t = new Date(a).getTime();
  if (isNaN(t)) return 0;
  return Math.max(0, Math.round((Date.now() - t) / 86400000));
}

function Ring({ value, max, size = 120, color = '#16a34a', label, sub }: any) {
  const r = (size - 14) / 2;
  const c = 2 * Math.PI * r;
  const off = c * (1 - Math.min(value, max) / max);
  return (
    <div className="ring" style={{ width: size, height: size }}>
      <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#eef2f0" strokeWidth="10" />
        <circle className="arc" cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color}
          strokeWidth="10" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={off} style={{ '--len': c }} />
      </svg>
      <div className="rv-in"><b>{label}</b><span>{sub}</span></div>
    </div>
  );
}

export default function NoticePage() {
  const [tab, setTab] = useState('All');
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(apiUrl('/api/employees/resignation?limit=50'), { headers: getAuthHeaders() })
      .then(r => r.json())
      .then(d => {
        const list = d.resignations || d.data || d.items || [];
        setItems(list);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  const rows = useMemo(() => items.map((r: any) => {
    const emp = r.employee || r;
    const start = r.resignationDate || r.noticeStartDate || r.startDate || r.createdAt;
    const lwd = r.lastWorkingDay || r.relievingDate || r.endDate;
    const total = r.noticePeriodDays || daysBetween(start, lwd) || 30;
    const served = Math.min(total, daysSince(start));
    const left = Math.max(0, total - served);
    return {
      e: {
        name: fmtName(emp),
        id: emp.employeeId || emp.id || r.id || '',
        desig: emp.designation?.title || emp.designation || '—',
      },
      type: r.type || r.exitType || 'Resignation',
      start: fmtDate(start),
      lwd: fmtDate(lwd),
      total,
      served,
      buyout: r.buyoutRequested ? 'Requested · ' + (r.buyoutDays || '30d') : 'No',
      clr: r.clearanceCount ?? 0,
      s: left <= 0 ? 'Clearance' : (r.buyoutRequested ? 'Buyout pending' : 'Serving'),
      left,
    };
  }), [items]);

  const filtered = tab === 'All' ? rows : rows.filter(r => r.type === tab);

  const counts = {
    serving: rows.length,
    lwd15: rows.filter(r => r.left <= 15 && r.left > 0).length,
    buyout: rows.filter(r => r.buyout !== 'No').length,
    clearance: rows.filter(r => r.left <= 0).length,
  };

  const first = rows[0];

  return (
    <div className="content-in">
      <PageHeader icon="hourglass" title="Notice Period Tracker"
        sub="Live view of everyone serving notice — days remaining, buyouts and exit clearance"
        actions={<>
          <Btn icon="download" onClick={() => toast('Export started')}>Export</Btn>
          <Btn icon="settings" onClick={() => toast('Notice policy opened')}>Notice Policy</Btn>
        </>} />
      <div className="stats4">
        <Stat label="Serving notice" value={counts.serving} tone="red" />
        <Stat label="LWD in next 15 days" value={counts.lwd15} tone="amber" />
        <Stat label="Buyout requests" value={counts.buyout} tone="purple" sub="Awaiting HR approval" />
        <Stat label="Clearance complete" value={counts.clearance} tone="green" />
      </div>
      <div className="cols-2-1">
        <Card pad={false} title="Notice timeline"
          actions={<Tabs tabs={['All', 'Resignation', 'Termination']} value={tab} onChange={setTab} />}>
          {loading ? (
            <div className="p4 center muted" style={{ padding: '40px', textAlign: 'center' }}>
              <span className="spin" style={{ display: 'inline-block', marginRight: 8 }} />Loading notice records…
            </div>
          ) : filtered.length === 0 ? (
            <div className="p4 center muted" style={{ padding: '40px', textAlign: 'center' }}>
              <Icon name="hourglass" size={26} style={{ opacity: 0.4, marginBottom: 8 }} />
              <div>No employees serving notice.</div>
            </div>
          ) : (
            filtered.map(n => {
              const pct = n.served / n.total;
              const col = n.left <= 7 ? '#dc2626' : n.left <= 20 ? '#d97706' : '#22c55e';
              return (
                <div key={n.e.id} className="nt-row">
                  <div className="row g10">
                    <Avatar name={n.e.name} />
                    <div>
                      <div className="strong">{n.e.name}</div>
                      <div className="muted xs">{n.e.id} · {n.type}</div>
                    </div>
                  </div>
                  <div>
                    <div className="nt-track">
                      <i style={{ width: `${pct * 100}%`, background: col }} />
                    </div>
                    <div className="nt-lbl">
                      <span>{n.start}</span>
                      <span>{n.served}/{n.total} days served</span>
                      <span>LWD {n.lwd}</span>
                    </div>
                  </div>
                  <div style={{ textAlign: 'center' }}>
                    <b style={{ fontSize: 20, color: col }}><CountUp to={n.left} /></b>
                    <div className="muted xs">days left</div>
                  </div>
                  <div className="stack g8" style={{ gap: 4 }}>
                    <Badge tone={n.s === 'Clearance' ? 'green' : n.s.includes('Buyout') ? 'purple' : 'amber'}>{n.s}</Badge>
                    <span className="muted xs">Clearance {n.clr}/5</span>
                  </div>
                </div>
              );
            })
          )}
        </Card>
        <div className="stack">
          <Card title={first ? `${first.e.name} · Exit readiness` : 'Exit readiness'}>
            {first ? (
              <div className="row g16" style={{ gap: 18 }}>
                <Ring value={first.served} max={first.total} label={String(first.left)} sub="days left" color="#d97706" />
                <div className="f1">
                  <Timeline items={[
                    { t: 'IT — laptop & access', s: 'Scheduled before LWD', state: 'cur' },
                    { t: 'Admin — ID card', s: 'Pending', state: '' },
                    { t: 'Finance', s: 'Pending', state: '' },
                    { t: 'Knowledge transfer', s: 'Pending', state: '' },
                    { t: 'HR exit interview', s: 'Pending', state: '' },
                  ]} />
                </div>
              </div>
            ) : (
              <div className="muted">Select an employee on the left to view exit readiness.</div>
            )}
          </Card>
          <Card title="Auto-actions"><div className="stack g8">
            <Check label="Remind manager 7 days before LWD" def />
            <Check label="Trigger IT access revocation on LWD" def />
            <Check label="Start F&F once clearance = 5/5" def />
            <Check label="Raise backfill in Recruitment" def />
          </div></Card>
        </div>
      </div>
    </div>
  );
}
