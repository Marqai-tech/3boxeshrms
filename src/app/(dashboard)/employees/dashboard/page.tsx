'use client';

/**
 * Employee Module Dashboard — HR view (zip2 design).
 *
 * Tabs: Overview | Directory | Structure
 * Real data sources:
 *   - GET /api/employees?limit=100            -> employee directory + DNA
 *   - GET /api/employees/update-requests?scope=all&limit=8  -> pending approvals
 *   - GET /api/super-admin/audit-logs?module=employees&limit=8 -> edit log
 * All KPIs, dept split, lifecycle pipeline, section-health, headcount trend
 * and "coming up" lists are derived from the live employee list.
 */

import '../emp-dashboard-styles.css';
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import {
  Icon,
  Avatar,
  Pill,
  ProfileDNA,
  Field,
  Input,
  Select,
  Seg,
  Toggle,
  PasswordAssigner,
  Modal,
  Crumb,
  Configuring,
  toast,
  getAuthHeaders, apiUrl,
  SECTION_NAMES,
} from '@/components/emp-dashboard-ui';

// ─── Static config (not from window.EMP_DATA) ──────────────────────────────
const PW_POLICY = { length: 12, upper: true, number: true, symbol: true };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DEPT_COLORS: Record<string, string> = {
  Engineering: '#16a34a',
  Sales: '#2563eb',
  Operations: '#f59e0b',
  Product: '#7c3aed',
  Finance: '#0891b2',
  Support: '#e11d48',
  'Human Resources': '#64748b',
};
const FALLBACK_DEPT_COLORS = ['#475569', '#059669', '#d97706', '#e11d48', '#0891b2', '#7c3aed', '#2563eb'];

// ─── computeDNA: 13-char string from employee fields ───────────────────────
// 0-6 required, 7-12 optional. '1' = section filled, '0' = missing.
function computeDNA(e: any): string {
  const checks: boolean[] = [
    !!(e.firstName && e.lastName && (e.email || e.employeeId)), // 0 Overview
    !!(e.gender || e.maritalStatus || e.phone),                 // 1 Personal
    !!(e.address),                                             // 2 Address
    !!(e.departmentId && e.designationId && e.employeeType),    // 3 Employment
    !!(e.bankName || e.bankAccountNo),                          // 4 Bank
    !!(e.emergencyContactName || e.emergencyContactPhone),      // 5 Emergency
    !!(e.bloodGroup),                                           // 6 Health
    !!(e.panNumber || e.aadhaarNumber),                         // 7 Statutory
    !!(e.passportNumber),                                       // 8 Overseas
    !!((e.experienceYears && e.experienceYears > 0) || (e.experiences && e.experiences.length > 0)), // 9 Experience
    false, // 10 Documents — would need a separate query
    false, // 11 Policies — would need a separate query
    !!(e.companyId),                                            // 12 Company Mapping
  ];
  return checks.map((f) => (f ? '1' : '0')).join('');
}

// ─── mappers: API record -> display object ─────────────────────────────────
const STATUS_MAP: Record<string, string> = {
  active: 'Active',
  probation: 'Probation',
  on_leave: 'Notice',
  notice: 'Notice',
  terminated: 'Inactive',
  resigned: 'Inactive',
  inactive: 'Inactive',
};

function fmtDoj(iso: any): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function mapEmployee(e: any): any {
  const fullName = `${e.firstName || ''} ${e.lastName || ''}`.trim() || e.email || 'Unknown';
  const statusRaw = String(e.status || 'active').toLowerCase();
  // BUG_230 fix: also check employeeStatus for probation/confirmed
  const empStatus = String(e.employeeStatus || '').toLowerCase();
  let status = STATUS_MAP[statusRaw] || 'Active';
  if (empStatus === 'probation') status = 'Probation';
  else if (empStatus === 'notice' || empStatus.includes('notice')) status = 'Notice';
  else if (empStatus === 'confirmed') status = 'Active';
  let login = 'None';
  if (e.user && e.user.email) login = 'Active';
  else if (e.loginPending) login = 'None';
  const mgr =
    e.reportingManager && (e.reportingManager.firstName || e.reportingManager.lastName)
      ? `${e.reportingManager.firstName || ''} ${e.reportingManager.lastName || ''}`.trim()
      : '—';
  return {
    id: e.employeeId || e.id,
    name: fullName,
    role: e.designation?.title || e.employeeType || '—',
    dept: e.department?.name || '—',
    loc: e.branch?.name || '—',
    doj: fmtDoj(e.dateOfJoining),
    status,
    login,
    mgr,
    dna: computeDNA(e),
    _raw: e,
  };
}

// Friendly icon per request category / field
function requestIcon(category: string, fieldName: string): string {
  const hay = `${category || ''} ${fieldName || ''}`.toLowerCase();
  if (hay.includes('bank')) return 'bank';
  if (hay.includes('address')) return 'mapPin';
  if (hay.includes('emergency') || hay.includes('contact')) return 'phone';
  if (hay.includes('name')) return 'user';
  if (hay.includes('health') || hay.includes('blood')) return 'alert';
  if (hay.includes('id') || hay.includes('pan') || hay.includes('aadhaar')) return 'idcard';
  if (hay.includes('document')) return 'file';
  return 'pen';
}

function requestTypeLabel(category: string, fieldName: string): string {
  if (category) return category.charAt(0).toUpperCase() + category.slice(1);
  if (!fieldName) return 'Profile update';
  return fieldName
    .replace(/([A-Z])/g, ' $1')
    .replace(/[_-]/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function isRiskSensitive(category: string, fieldName: string): boolean {
  const hay = `${category || ''} ${fieldName || ''}`.toLowerCase();
  return (
    hay.includes('bank') ||
    hay.includes('pan') ||
    hay.includes('aadhaar') ||
    hay.includes('salary') ||
    hay.includes('legal')
  );
}

function mapRequest(r: any): any {
  const emp = r.employee || {};
  const name = `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || emp.email || 'Employee';
  // BUG_248 fix: mask sensitive bank account numbers
  const maskSensitive = (val: string, field: string) => {
    if (!val) return '';
    const f = field.toLowerCase();
    if (f.includes('bankaccount') || f.includes('accountno') || f.includes('account_number') || f.includes('aadhaar')) {
      return val.length > 4 ? '••••' + val.slice(-4) : '••••';
    }
    return val;
  };
  const field = r.fieldName || r.category || '';
  const oldVal = r.oldValue ? maskSensitive(String(r.oldValue), field) : '';
  const newVal = r.newValue ? maskSensitive(String(r.newValue), field) : '';
  let change = newVal;
  if (oldVal && newVal) change = `${oldVal} → ${newVal}`;
  else if (!newVal) change = r.reason || '—';
  return {
    id: r.id,
    name,
    type: requestTypeLabel(r.category, r.fieldName),
    change,
    age: ageFromNow(r.createdAt),
    icon: requestIcon(r.category, r.fieldName),
    risk: isRiskSensitive(r.category, r.fieldName),
    status: r.status,
    _raw: r,
  };
}

function ageFromNow(iso: any): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const diff = Date.now() - d.getTime();
  const min = Math.floor(diff / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  if (day === 1) return 'Yesterday';
  if (day < 7) return `${day} days ago`;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
}

function timeFromNow(iso: any): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const diff = Date.now() - d.getTime();
  const hr = Math.floor(diff / 3600000);
  if (hr < 12)
    return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
  const day = Math.floor(hr / 24);
  if (day === 1) return 'Yesterday';
  if (day < 7) return `${day} days ago`;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
}

// Build the edit-log feed. Prefers super-admin audit logs; falls back to a
// synthesized feed from recent hires + pending requests so non-super-admins
// still see meaningful activity.
function buildEditLog(auditLogs: any[], employees: any[], requests: any[]): any[] {
  if (auditLogs && auditLogs.length > 0) {
    return auditLogs.slice(0, 8).map((l: any) => {
      const who = l.user?.name || l.user?.email || 'System';
      const detail = l.details || l.summary || '';
      return {
        who,
        what: `${(l.action || 'updated').replace(/_/g, ' ').toLowerCase()} —`,
        target: '',
        detail,
        when: timeFromNow(l.createdAt),
      };
    });
  }
  // Fallback: recent hires + pending requests
  const out: any[] = [];
  const recent = [...employees]
    .sort((a, b) => {
      const da = new Date(a._raw?.dateOfJoining || a._raw?.createdAt || 0).getTime();
      const db = new Date(b._raw?.dateOfJoining || b._raw?.createdAt || 0).getTime();
      return db - da;
    })
    .slice(0, 4);
  for (const e of recent) {
    out.push({
      who: 'HR',
      what: 'added',
      target: e.name,
      detail: `New joiner · ${e.dept}`,
      when: e.doj,
    });
  }
  for (const r of requests.slice(0, 4)) {
    out.push({
      who: r.name,
      what: 'requested',
      target: r.type,
      detail: r.change,
      when: r.age,
    });
  }
  return out.slice(0, 8);
}

// ─── derivations from the live employee list ───────────────────────────────
function buildDepts(employees: any[]): any[] {
  const counts: Record<string, number> = {};
  for (const e of employees) {
    const k = e.dept || '—';
    counts[k] = (counts[k] || 0) + 1;
  }
  let i = 0;
  return Object.entries(counts)
    .map(([k, n]) => ({
      k,
      n,
      c: DEPT_COLORS[k] || FALLBACK_DEPT_COLORS[i++ % FALLBACK_DEPT_COLORS.length],
    }))
    .sort((a, b) => b.n - a.n);
}

function buildPipeline(employees: any[]): any[] {
  const probation = employees.filter((e) => e.status === 'Probation').length;
  const confirmed = employees.filter((e) => e.status === 'Active').length;
  const notice = employees.filter((e) => e.status === 'Notice').length;
  const exited = employees.filter((e) => e.status === 'Inactive').length;
  return [
    { k: 'Pre-joining', n: 0, c: '#6366f1', bg: '#eef2ff', sub: 'Offer accepted' },
    { k: 'Probation', n: probation, c: '#d97706', bg: '#fffbeb', sub: probation ? `${probation} on probation` : 'No one currently' },
    { k: 'Confirmed', n: confirmed, c: '#16a34a', bg: '#f0fdf4', sub: 'Core workforce' },
    { k: 'Transfer', n: 0, c: '#0284c7', bg: '#f0f9ff', sub: 'In progress' },
    { k: 'Notice period', n: notice, c: '#ea580c', bg: '#fff7ed', sub: notice ? `${notice} serving notice` : 'None currently' },
    { k: 'Exited', n: exited, c: '#dc2626', bg: '#fef2f2', sub: exited ? `${exited} separated` : 'No exits' },
  ];
}

function buildSectionHealth(employees: any[]): any[] {
  const required = SECTION_NAMES.slice(0, 7);
  return required.map((k, i) => {
    const filled = employees.filter((e) => (e.dna || '')[i] === '1').length;
    const v = employees.length ? Math.round((filled / employees.length) * 100) : 0;
    return { k, v };
  });
}

function buildHeadcountTrend(employees: any[]): any {
  const now = new Date();
  const months: string[] = [];
  const headcount: number[] = [];
  const joins: number[] = [];
  const exits: number[] = [];
  for (let i = 11; i >= 0; i--) {
    const m = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const mEnd = new Date(now.getFullYear(), now.getMonth() - i + 1, 0, 23, 59, 59);
    months.push(MONTHS[m.getMonth()]);
    let hc = 0;
    let j = 0;
    for (const e of employees) {
      const doj = e._raw?.dateOfJoining ? new Date(e._raw.dateOfJoining) : null;
      if (doj && doj <= mEnd) hc += 1;
      if (doj && doj.getMonth() === m.getMonth() && doj.getFullYear() === m.getFullYear()) j += 1;
    }
    headcount.push(hc);
    joins.push(j);
    exits.push(0); // exit date not carried on the employee record
  }
  return { months, headcount, joins, exits };
}

function buildUpcoming(employees: any[]): any {
  const now = new Date();
  // Probation endings: probation employees, estimate end = doj + 6 months
  const probation = employees
    .filter((e) => e.status === 'Probation' && e._raw?.dateOfJoining)
    .map((e) => {
      const doj = new Date(e._raw.dateOfJoining);
      const end = new Date(doj);
      end.setMonth(end.getMonth() + 6);
      const days = Math.round((end.getTime() - now.getTime()) / 86400000);
      let when = end.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
      if (days <= 0) when = 'Overdue';
      else if (days <= 14) when = `${days}d left`;
      return {
        name: e.name,
        meta: `${e.role} · ${Math.max(0, Math.round((now.getTime() - doj.getTime()) / (86400000 * 30)))} mo`,
        when,
      };
    })
    .sort((a, b) => (a.when > b.when ? 1 : -1))
    .slice(0, 4);

  // Work anniversaries: next upcoming anniversary from dateOfJoining
  const anniversaries = employees
    .filter((e) => e._raw?.dateOfJoining)
    .map((e) => {
      const doj = new Date(e._raw.dateOfJoining);
      let next = new Date(now.getFullYear(), doj.getMonth(), doj.getDate());
      if (next < now) next = new Date(now.getFullYear() + 1, doj.getMonth(), doj.getDate());
      const years = next.getFullYear() - doj.getFullYear();
      const days = Math.round((next.getTime() - now.getTime()) / 86400000);
      return {
        name: e.name,
        meta: `${years} year${years === 1 ? '' : 's'} · ${e.dept}`,
        when: days <= 0 ? 'Today' : next.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }),
        _days: days,
      };
    })
    .sort((a, b) => a._days - b._days)
    .slice(0, 4)
    .map(({ name, meta, when }: any) => ({ name, meta, when }));

  // Birthdays: birthDate not on the employee record — empty
  const birthdays: any[] = [];
  return { probation, birthdays, anniversaries };
}

// ─── Spark ────────────────────────────────────────────────────────────────
function Spark({ data, color, w = 90, h = 30 }: any) {
  const mx = Math.max(...data),
    mn = Math.min(...data);
  const pts = data.map(
    (v: number, i: number) =>
      [i * (w / (data.length - 1)), h - ((v - mn) / (mx - mn || 1)) * (h - 4) - 2] as [number, number],
  );
  const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
  return (
    <svg className="spark" width={w} height={h}>
      <path d={d + ` L${w} ${h} L0 ${h}Z`} fill={color} opacity=".1" />
      <path d={d} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

// ─── HeadcountChart ────────────────────────────────────────────────────────
function HeadcountChart({ trend }: any) {
  const W = 560,
    H = 190,
    P = { l: 34, r: 10, t: 14, b: 26 };
  const [hov, setHov] = useState(trend.headcount.length - 1);
  const hc = trend.headcount;
  const mx = Math.max(...hc, 1) + 10;
  const mn = Math.max(0, Math.min(...hc) - 10);
  const x = (i: number) => P.l + i * ((W - P.l - P.r) / (hc.length - 1));
  const y = (v: number) => P.t + (1 - (v - mn) / (mx - mn || 1)) * (H - P.t - P.b);
  const line = hc.map((v: number, i: number) => (i ? 'L' : 'M') + x(i) + ' ' + y(v)).join(' ');
  const jMax = Math.max(...trend.joins, ...trend.exits, 1);
  const barH = (n: number) => (n / jMax) * 24;
  const bw = 7;
  const hovSafe = Math.min(hov, hc.length - 1);
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      style={{ width: '100%', height: 'auto', display: 'block' }}
      onMouseLeave={() => setHov(hc.length - 1)}
    >
      <defs>
        <linearGradient id="hcg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#16a34a" stopOpacity=".18" />
          <stop offset="1" stopColor="#16a34a" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[mn, (mn + mx) / 2, mx].map((v, i) => (
        <g key={i}>
          <line x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} stroke="#f1f5f9" />
          <text x={P.l - 8} y={y(v) + 4} fontSize="10" fill="#94a3b8" textAnchor="end">
            {Math.round(v)}
          </text>
        </g>
      ))}
      {trend.joins.map((j: number, i: number) => (
        <g key={i}>
          <rect x={x(i) - bw - 1} y={H - P.b - barH(j)} width={bw} height={barH(j)} rx="2" fill="#bfdbfe" />
          <rect x={x(i) + 1} y={H - P.b - barH(trend.exits[i])} width={bw} height={barH(trend.exits[i])} rx="2" fill="#fecaca" />
        </g>
      ))}
      <path d={line + ` L${x(hc.length - 1)} ${H - P.b} L${x(0)} ${H - P.b}Z`} fill="url(#hcg)" />
      <path d={line} fill="none" stroke="#16a34a" strokeWidth="2.5" strokeLinejoin="round" />
      {trend.months.map((m: string, i: number) => (
        <text
          key={m + i}
          x={x(i)}
          y={H - 8}
          fontSize="10"
          fill={hovSafe === i ? '#0f172a' : '#94a3b8'}
          fontWeight={hovSafe === i ? 700 : 400}
          textAnchor="middle"
        >
          {m}
        </text>
      ))}
      <line x1={x(hovSafe)} x2={x(hovSafe)} y1={P.t} y2={H - P.b} stroke="#16a34a" strokeDasharray="3 3" opacity=".5" />
      <circle cx={x(hovSafe)} cy={y(hc[hovSafe])} r="5" fill="#fff" stroke="#16a34a" strokeWidth="2.5" />
      <g transform={`translate(${Math.min(x(hovSafe) + 10, W - 130)}, ${Math.max(y(hc[hovSafe]) - 50, 4)})`}>
        <rect width="118" height="44" rx="8" fill="#0f172a" />
        <text x="10" y="18" fontSize="11" fill="#fff" fontWeight="700">
          {trend.months[hovSafe]} · {hc[hovSafe]} staff
        </text>
        <text x="10" y="34" fontSize="10" fill="#93c5fd">
          +{trend.joins[hovSafe]} joined
        </text>
        <text x="66" y="34" fontSize="10" fill="#fca5a5">
          −{trend.exits[hovSafe]} exited
        </text>
      </g>
      {trend.months.map((_m: string, i: number) => (
        <rect
          key={i}
          x={x(i) - 22}
          y={0}
          width={44}
          height={H}
          fill="transparent"
          onMouseEnter={() => setHov(i)}
        />
      ))}
    </svg>
  );
}

// ─── Donut ──────────────────────────────────────────────────────────────────
function Donut({ data, size = 132 }: any) {
  const total = data.reduce((a: number, b: any) => a + b.n, 0) || 1;
  const r = 50,
    c = 2 * Math.PI * r;
  // Precompute each segment's arc length and cumulative offset (pure, no
  // reassignment during render — keeps the React Compiler happy).
  const lens: number[] = data.map((d: any) => (d.n / total) * c);
  const offsets: number[] = lens.map((_: number, i: number) =>
    lens.slice(0, i).reduce((a: number, b: number) => a + b, 0),
  );
  return (
    <svg width={size} height={size} viewBox="0 0 132 132">
      <g transform="rotate(-90 66 66)">
        {data.map((d: any, i: number) => (
          <circle
            key={d.k}
            cx="66"
            cy="66"
            r={r}
            fill="none"
            stroke={d.c}
            strokeWidth="16"
            strokeDasharray={`${Math.max(lens[i] - 2, 0)} ${c}`}
            strokeDashoffset={-offsets[i]}
          />
        ))}
      </g>
      <text x="66" y="64" textAnchor="middle" fontSize="24" fontWeight="800" fill="#0f172a">
        {total}
      </text>
      <text x="66" y="80" textAnchor="middle" fontSize="10" fill="#64748b">
        employees
      </text>
    </svg>
  );
}

// ─── OverviewTab ────────────────────────────────────────────────────────────
function OverviewTab({ go, openEmp, toast, employees, requests, editLog, trend, depts, sectionHealth, pipeline, upcoming }: any) {
  const [up, setUp] = useState('probation');
  const [reqs, setReqs] = useState<any[]>(requests);
  useEffect(() => {
    setReqs(requests);
  }, [requests]);

  const act = (r: any, ok: boolean) => {
    setReqs(reqs.filter((x) => x !== r));
    toast(`${r.type} for ${r.name} ${ok ? 'approved' : 'rejected'}`);
  };
  const upList = upcoming[up === 'probation' ? 'probation' : up === 'bday' ? 'birthdays' : 'anniversaries'] || [];

  const total = employees.length;
  const monthAgo = new Date();
  monthAgo.setMonth(monthAgo.getMonth() - 1);
  const newJoiners = employees.filter((e: any) => {
    const doj = e._raw?.dateOfJoining ? new Date(e._raw.dateOfJoining) : null;
    return doj && doj >= monthAgo;
  });
  const incomplete = employees.filter((e: any) => e.dna.slice(0, 7).includes('0'));
  const exited = employees.filter((e: any) => e.status === 'Inactive');
  const attritionRate = total ? ((exited.length / total) * 100).toFixed(1) : '0.0';
  const lastMonthCount = trend.headcount[trend.headcount.length - 2] || 0;
  const growthPct = lastMonthCount ? (((total - lastMonthCount) / lastMonthCount) * 100).toFixed(1) : '0.0';

  return (
    <>
      <div className="kpis">
        <div className="card kpi" style={{ '--acc': '#16a34a' } as any}>
          <div className="top">
            Total headcount <Icon name="users" size={16} />
          </div>
          <div className="v">
            {total}
            {lastMonthCount > 0 && <small>{Number(growthPct) >= 0 ? '+' : ''}{growthPct}%</small>}
          </div>
          <div className="s">vs. {lastMonthCount} last month</div>
          <Spark data={trend.headcount} color="#16a34a" />
        </div>
        <div className="card kpi" style={{ '--acc': '#2563eb' } as any}>
          <div className="top">
            New joiners · 30d <Icon name="userPlus" size={16} />
          </div>
          <div className="v">{newJoiners.length}</div>
          <div className="s">
            {newJoiners.filter((e: any) => e.login === 'None').length} without login set up
          </div>
          <Spark data={trend.joins} color="#2563eb" />
        </div>
        <div className="card kpi" style={{ '--acc': '#f59e0b' } as any}>
          <div className="top">
            Profiles incomplete <Icon name="alert" size={16} />
          </div>
          <div className="v">{incomplete.length}</div>
          <div className="s">Missing a required section</div>
        </div>
        <div className="card kpi" style={{ '--acc': '#dc2626' } as any}>
          <div className="top">
            Attrition <Icon name="userX" size={16} />
          </div>
          <div className="v">{attritionRate}%</div>
          <div className="s">
            {exited.length} exits · {employees.filter((e: any) => e.status === 'Notice').length} on notice
          </div>
          <Spark data={trend.exits.length ? trend.exits : [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]} color="#dc2626" />
        </div>
      </div>

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="card-h">
          <div>
            <h4>Employee lifecycle</h4>
            <p>Where everyone is today. Click a stage to filter the directory.</p>
          </div>
          <button className="link" onClick={() => go('list')}>
            Open directory <Icon name="chevRight" size={14} />
          </button>
        </div>
        <div className="river">
          {pipeline.map((s: any) => (
            <div
              key={s.k}
              className="stage"
              style={{ '--bg-s': s.bg, '--c': s.c } as any}
              onClick={() => go('list')}
            >
              <div className="k">{s.k}</div>
              <div className="n">{s.n}</div>
              <div className="s">{s.sub}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-h">
            <div>
              <h4>Headcount trend · 12 months</h4>
              <p>Net growth with monthly joiners and exits</p>
            </div>
            <div className="dna-legend">
              <span>
                <i style={{ background: '#16a34a' }} />
                Headcount
              </span>
              <span>
                <i style={{ background: '#bfdbfe' }} />
                Joined
              </span>
              <span>
                <i style={{ background: '#fecaca' }} />
                Exited
              </span>
            </div>
          </div>
          <div className="card-b">
            <HeadcountChart trend={trend} />
          </div>
        </div>
        <div className="card">
          <div className="card-h">
            <div>
              <h4>By department</h4>
              <p>Active workforce split</p>
            </div>
          </div>
          <div className="card-b" style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
            <Donut data={depts} />
            <div style={{ flex: 1 }}>
              {depts.map((d: any) => (
                <div
                  key={d.k}
                  style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, padding: '3.5px 0' }}
                >
                  <i style={{ width: 8, height: 8, borderRadius: 2, background: d.c }} />
                  <span style={{ flex: 1, color: 'var(--ink-2)' }}>{d.k}</span>
                  <b>{d.n}</b>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="grid-3">
        <div className="card">
          <div className="card-h">
            <div>
              <h4>Profile health</h4>
              <p>Required sections complete, company-wide</p>
            </div>
          </div>
          <div className="card-b">
            {sectionHealth.map((s: any) => (
              <div className="bar-row" key={s.k}>
                <span>{s.k}</span>
                <div className="track">
                  <i
                    style={{
                      width: s.v + '%',
                      background: s.v >= 90 ? '#16a34a' : s.v >= 75 ? '#f59e0b' : '#ef4444',
                    }}
                  />
                </div>
                <b>{s.v}%</b>
              </div>
            ))}
            <button
              className="btn btn-soft sm"
              style={{ marginTop: 10, width: '100%', justifyContent: 'center' }}
              onClick={() =>
                toast(`Reminder sent to ${incomplete.length} employees to complete their profiles`)
              }
            >
              <Icon name="send" size={13} />
              Remind {incomplete.length} employees
            </button>
          </div>
        </div>

        <div className="card">
          <div className="card-h">
            <div>
              <h4>Coming up</h4>
            </div>
            <div className="subtabs">
              <button className={up === 'probation' ? 'on' : ''} onClick={() => setUp('probation')}>
                <Icon name="hourglass" size={12} />
                Probation
              </button>
              <button className={up === 'bday' ? 'on' : ''} onClick={() => setUp('bday')}>
                <Icon name="cake" size={12} />
                Birthdays
              </button>
              <button className={up === 'anniv' ? 'on' : ''} onClick={() => setUp('anniv')}>
                <Icon name="award" size={12} />
                Work anniv.
              </button>
            </div>
          </div>
          <div className="card-b mini-list">
            {upList.length === 0 && (
              <div style={{ textAlign: 'center', padding: 24, color: 'var(--mute)' }}>
                <Icon name="check" size={22} style={{ color: 'var(--green)' }} />
                <p style={{ margin: '6px 0 0' }}>Nothing scheduled.</p>
              </div>
            )}
            {upList.map((u: any) => (
              <div className="mini" key={u.name + u.when}>
                <Avatar name={u.name} size={30} />
                <div className="t">
                  <b>{u.name}</b>
                  <span>{u.meta}</span>
                </div>
                <span className={'when' + (u.when === 'Today' ? ' today' : '')}>{u.when}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="card">
          <div className="card-h">
            <div>
              <h4>Quick actions</h4>
            </div>
          </div>
          <div className="card-b qa">
            {[
              ['Add employee', 'userPlus', 'add', '#16a34a', '#dcfce7'],
              ['Bulk import', 'upload', 'import', '#2563eb', '#dbeafe'],
              ['Reset password', 'key', 'settings', '#7c3aed', '#ede9fe'],
              ['Transfer', 'arrows', 'transfer', '#0284c7', '#e0f2fe'],
              ['Confirm probation', 'userCheck', 'probation', '#d97706', '#fef3c7'],
              ['Org chart', 'org', 'org', '#475569', '#f1f5f9'],
            ].map(([l, ic, r, c, bg]: any) => (
              <button key={l} onClick={() => go(r)} style={{ '--qc': c, '--qbg': bg } as any}>
                <span className="qi">
                  <Icon name={ic} size={17} />
                </span>
                {l}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-h">
            <div>
              <h4>
                Update requests{' '}
                <span className="pill" style={{ background: '#fef3c7', color: '#b45309', marginLeft: 6 }}>
                  {reqs.length} pending
                </span>
              </h4>
              <p>Changes employees made in self-service, waiting for HR approval</p>
            </div>
            <button className="link" onClick={() => go('requests')}>
              View all <Icon name="chevRight" size={14} />
            </button>
          </div>
          <div className="card-b">
            {reqs.length === 0 && (
              <div style={{ textAlign: 'center', padding: 30, color: 'var(--mute)' }}>
                <Icon name="check" size={28} style={{ color: 'var(--green)' }} />
                <p>All caught up. No pending requests.</p>
              </div>
            )}
            {reqs.map((r: any) => (
              <div className="req-item" key={r.id || r.name + r.type}>
                <div className={'req-ic' + (r.risk ? ' risk' : '')}>
                  <Icon name={r.icon} size={15} />
                </div>
                <div className="t">
                  <b>{r.name}</b>
                  <span className="ty">{r.type}</span>
                  {r.risk && (
                    <span
                      className="pill"
                      style={{ background: '#fef2f2', color: '#dc2626', marginLeft: 6, padding: '1px 7px', fontSize: 10.5 }}
                    >
                      Payroll-sensitive
                    </span>
                  )}
                  <p>{r.change}</p>
                  <small>{r.age}</small>
                </div>
                <div className="req-acts">
                  <button className="no-b" onClick={() => act(r, false)} title="Reject">
                    <Icon name="x" size={14} />
                  </button>
                  <button className="ok-b" onClick={() => act(r, true)} title="Approve">
                    <Icon name="check" size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="card">
          <div className="card-h">
            <div>
              <h4>Edit log</h4>
              <p>Latest profile changes</p>
            </div>
            <button className="link" onClick={() => go('editlog')}>
              Full log <Icon name="chevRight" size={14} />
            </button>
          </div>
          <div className="card-b log">
            {editLog.length === 0 && (
              <div style={{ textAlign: 'center', padding: 24, color: 'var(--mute)' }}>
                <p style={{ margin: 0 }}>No recent activity.</p>
              </div>
            )}
            {editLog.map((l: any, i: number) => (
              <div className="log-i" key={i}>
                <span className="w">{l.when}</span>
                <b>{l.who}</b> {l.what} <b>{l.target}</b>
                <div className="d">{l.detail}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}

// ─── DirectoryTab ──────────────────────────────────────────────────────────
function DirectoryTab({ openEmp, toast, go, employees }: any) {
  const [q, setQ] = useState('');
  const [f, setF] = useState('All');
  const [view, setView] = useState('table');
  const [sel, setSel] = useState<any[]>([]);
  const filters = ['All', 'Active', 'Probation', 'Notice', 'Inactive', 'Incomplete', 'No login'];

  function match(e: any, k: string) {
    if (k === 'All') return true;
    if (k === 'Incomplete') return e.dna.slice(0, 7).includes('0');
    if (k === 'No login') return e.login === 'None' || e.login === 'Expired';
    return e.status === k;
  }
  const count = (k: string) => employees.filter((e: any) => match(e, k)).length;
  const list = employees.filter(
    (e: any) =>
      match(e, f) &&
      (e.name + e.id + e.role + e.dept).toLowerCase().includes(q.toLowerCase()),
  );
  const all = list.length > 0 && list.every((e: any) => sel.includes(e.id));
  const tog = (id: any) =>
    setSel(sel.includes(id) ? sel.filter((x: any) => x !== id) : [...sel, id]);

  return (
    <div className="card">
      <div className="card-h">
        <div>
          <h4>Employee directory</h4>
          <p>
            {list.length} of {employees.length} shown · Profile DNA: green = required sections, blue =
            optional
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn sm">
            <Icon name="download" size={14} />
            Export
          </button>
          <button className="btn btn-primary sm" onClick={() => go('add')}>
            <Icon name="plus" size={14} />
            Add employee
          </button>
        </div>
      </div>
      <div className="toolbar">
        <div className="search-in">
          <Icon name="search" size={15} />
          <input
            placeholder="Search name, ID, role, department"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <div className="chips">
          {filters.map((k) => (
            <button key={k} className={'chip' + (f === k ? ' on' : '')} onClick={() => setF(k)}>
              {k}
              <em>{count(k)}</em>
            </button>
          ))}
        </div>
        <div className="view-t">
          <button className={view === 'table' ? 'on' : ''} onClick={() => setView('table')}>
            <Icon name="list" />
          </button>
          <button className={view === 'cards' ? 'on' : ''} onClick={() => setView('cards')}>
            <Icon name="grid" />
          </button>
        </div>
      </div>
      {sel.length > 0 && (
        <div className="bulkbar">
          <b>{sel.length} selected</b>
          <span className="grow" />
          <button
            onClick={() => {
              toast(`Passwords generated and emailed to ${sel.length} employees`);
              setSel([]);
            }}
          >
            <Icon name="key" size={13} />
            Generate passwords
          </button>
          <button
            onClick={() => {
              toast(`Reminder sent to ${sel.length} employees`);
              setSel([]);
            }}
          >
            <Icon name="send" size={13} />
            Remind to complete
          </button>
          <button>
            <Icon name="download" size={13} />
            Export
          </button>
          <button onClick={() => setSel([])}>
            <Icon name="x" size={13} />
          </button>
        </div>
      )}
      {view === 'table' ? (
        <table className="tbl">
          <thead>
            <tr>
              <th style={{ width: 36 }}>
                <input
                  type="checkbox"
                  className="cb"
                  checked={all}
                  onChange={() => setSel(all ? [] : list.map((e: any) => e.id))}
                />
              </th>
              <th>Employee</th>
              <th>Department</th>
              <th>Location</th>
              <th>Joined</th>
              <th>Status</th>
              <th>Profile DNA</th>
              <th>Login</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {list.map((e: any) => (
              <tr
                key={e.id}
                className={sel.includes(e.id) ? 'sel' : ''}
                onClick={() => openEmp(e)}
              >
                <td onClick={(ev) => ev.stopPropagation()}>
                  <input
                    type="checkbox"
                    className="cb"
                    checked={sel.includes(e.id)}
                    onChange={() => tog(e.id)}
                  />
                </td>
                <td>
                  <div className="who">
                    <Avatar name={e.name} size={32} />
                    <div>
                      <b>{e.name}</b>
                      <span>
                        {e.role} · <span className="mono" style={{ fontSize: 10.5 }}>{e.id}</span>
                      </span>
                    </div>
                  </div>
                </td>
                <td>{e.dept}</td>
                <td style={{ color: 'var(--mute)' }}>{e.loc}</td>
                <td style={{ color: 'var(--mute)', whiteSpace: 'nowrap' }}>{e.doj}</td>
                <td>
                  <Pill label={e.status} />
                </td>
                <td>
                  <ProfileDNA dna={e.dna} />
                </td>
                <td>
                  {e.login === 'Active' ? (
                    <span
                      style={{
                        color: 'var(--green-d)',
                        fontSize: 12,
                        fontWeight: 600,
                        display: 'flex',
                        gap: 5,
                        alignItems: 'center',
                      }}
                    >
                      <Icon name="shield" size={13} />
                      Active
                    </span>
                  ) : (
                    <Pill label={e.login === 'None' ? 'Not set' : e.login} tone={e.login} />
                  )}
                </td>
                <td>
                  <Icon name="chevRight" size={15} style={{ color: 'var(--mute-2)' }} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="ecards">
          {list.map((e: any) => (
            <div className="ecard" key={e.id} onClick={() => openEmp(e)}>
              <span className="id">{e.id}</span>
              <Avatar name={e.name} size={44} ring />
              <h5>{e.name}</h5>
              <p>{e.role}</p>
              <p style={{ marginTop: 2 }}>
                {e.dept} · {e.loc}
              </p>
              <div className="row">
                <Pill label={e.status} />
                <ProfileDNA dna={e.dna} />
              </div>
            </div>
          ))}
        </div>
      )}
      {list.length === 0 && (
        <div style={{ textAlign: 'center', padding: 40, color: 'var(--mute)' }}>
          No employees match this filter.
        </div>
      )}
    </div>
  );
}

// ─── EmployeeDrawer ──────────────────────────────────────────────────────────
function EmployeeDrawer({ emp, onClose, toast, policy }: any) {
  const router = useRouter();
  const [pwOpen, setPwOpen] = useState(false);
  const [pwState, setPwState] = useState<any>({});
  if (!emp) return null;
  const names = SECTION_NAMES;
  const req = emp.dna.slice(0, 7).split('').filter((x: string) => x === '1').length;
  const opt = emp.dna.slice(7).split('').filter((x: string) => x === '1').length;
  const username = emp.name.split(' ')[0].toLowerCase() + '@techcorp.com';
  return (
    <>
      <div className="drawer-bg" onClick={onClose} />
      <div className="drawer">
        <div className="dr-hero">
          <button className="close" onClick={onClose}>
            <Icon name="x" />
          </button>
          <div style={{ display: 'flex', gap: 14, alignItems: 'center', position: 'relative', zIndex: 1 }}>
            <Avatar name={emp.name} size={56} />
            <div>
              <h3 style={{ margin: 0 }}>{emp.name}</h3>
              <p>
                {emp.role} · {emp.dept}
              </p>
              <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                <Pill label={emp.status} />
                <span
                  className="pill mono"
                  style={{ background: 'rgba(255,255,255,.1)', color: '#cbd5e1' }}
                >
                  {emp.id}
                </span>
              </div>
            </div>
          </div>
        </div>
        <div className="dr-body">
          <div className="kv">
            <div>
              <span>Reporting to</span>
              <b>{emp.mgr}</b>
            </div>
            <div>
              <span>Location</span>
              <b>{emp.loc}</b>
            </div>
            <div>
              <span>Date of joining</span>
              <b>{emp.doj}</b>
            </div>
            <div>
              <span>Work email</span>
              <b>{username}</b>
            </div>
          </div>

          <div className="fsec-t" style={{ marginTop: 22 }}>
            Profile completeness
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 12 }}>
            <ProfileDNA dna={emp.dna} big />
            <div style={{ fontSize: 12, color: 'var(--mute)' }}>
              <b style={{ color: 'var(--ink)', fontSize: 15 }}>{req}/7</b> required
              <br />
              <b style={{ color: 'var(--ink)' }}>{opt}/6</b> optional
            </div>
          </div>
          <div className="sec-list">
            {names.map((n: string, i: number) => {
              const ok = emp.dna[i] === '1';
              return (
                <div
                  key={n}
                  className={'sec-chip ' + (ok ? 'ok' : 'miss' + (i < 7 ? ' req' : ''))}
                >
                  <Icon name={ok ? 'check' : i < 7 ? 'alert' : 'plus'} size={13} />
                  {n}
                  {i >= 7 && (
                    <span style={{ marginLeft: 'auto', fontSize: 10, opacity: 0.7 }}>opt</span>
                  )}
                </div>
              );
            })}
          </div>

          <div className="fsec-t">Login &amp; access</div>
          <div className="card" style={{ padding: 14, display: 'flex', alignItems: 'center', gap: 12 }}>
            <div
              className="req-ic"
              style={{
                background: emp.login === 'Active' ? '#dcfce7' : '#fef3c7',
                color: emp.login === 'Active' ? '#15803d' : '#b45309',
              }}
            >
              <Icon name={emp.login === 'Active' ? 'shield' : 'lock'} size={16} />
            </div>
            <div style={{ flex: 1 }}>
              <b style={{ fontSize: 13 }}>
                {emp.login === 'Active'
                  ? 'Login active'
                  : emp.login === 'None'
                    ? 'No password assigned'
                    : 'Login ' + emp.login.toLowerCase()}
              </b>
              <div style={{ fontSize: 11.5, color: 'var(--mute)' }}>
                Username · <span className="mono">{username}</span>
              </div>
            </div>
            <button className="btn btn-primary sm" onClick={() => setPwOpen(true)}>
              <Icon name="key" size={13} />
              {emp.login === 'None' ? 'Assign' : 'Reset'}
            </button>
          </div>
        </div>
        <div className="modal-f" style={{ borderRadius: 0, paddingBottom: 60 }}>
          <button className="btn" onClick={() => router.push('/employees/transfer')}>
            <Icon name="arrows" size={14} />
            Transfer
          </button>
          <button className="btn btn-green" style={{ marginLeft: 'auto' }} onClick={() => router.push(`/employees/${emp._raw?.id || emp.id}`)}>
            <Icon name="pen" size={14} />
            Edit profile
          </button>
        </div>
      </div>
      <Modal
        open={pwOpen}
        onClose={() => setPwOpen(false)}
        title={(emp.login === 'None' ? 'Assign' : 'Reset') + ' password'}
        sub={`Set login credentials for ${emp.name}`}
        width={540}
        footer={
          <>
            <button className="btn" onClick={() => setPwOpen(false)}>
              Cancel
            </button>
            <button
              className="btn btn-primary"
              disabled={!pwState.valid}
              onClick={() => {
                setPwOpen(false);
                toast(
                  `Password ${pwState.mode === 'auto' ? 'generated' : 'set'} for ${emp.name}. Credentials emailed.`,
                );
              }}
            >
              <Icon name="check" size={14} />
              Save &amp; notify
            </button>
          </>
        }
      >
        <PasswordAssigner
          policy={policy}
          username={username}
          onChange={setPwState}
        />
        <div style={{ marginTop: 14, borderTop: '1px solid var(--line-2)' }}>
          <Toggle
            on={true}
            onChange={() => {}}
            label="Ask for a new password at first login"
            sub="Recommended"
          />
          <Toggle
            on={true}
            onChange={() => {}}
            label="Email credentials to employee"
            sub={username}
          />
        </div>
      </Modal>
    </>
  );
}

// ─── Dashboard ──────────────────────────────────────────────────────────────
function Dashboard({ go, toast, policy, employees, requests, editLog }: any) {
  const [tab, setTab] = useState('overview');
  const [emp, setEmp] = useState<any>(null);

  const trend = buildHeadcountTrend(employees);
  const depts = buildDepts(employees);
  const sectionHealth = buildSectionHealth(employees);
  const pipeline = buildPipeline(employees);
  const upcoming = buildUpcoming(employees);

  return (
    <div>
      <Crumb items={[['Home'], ['Employee', 'dash'], ['Dashboard']]} go={go} />
      <div className="page-h">
        <div>
          <h2>Employee Dashboard</h2>
          <p>
            {employees.length} employees · {requests.length} profile updates waiting for review
          </p>
        </div>
        <div className="acts">
          <Configuring />
          <button className="btn" onClick={() => go('reports')}>
            <Icon name="file" size={15} />
            Employee Reports
          </button>
          <button className="btn btn-green" onClick={() => go('import')}>
            <Icon name="upload" size={15} />
            Bulk Import
          </button>
          <button className="btn btn-primary" onClick={() => go('add')}>
            <Icon name="plus" size={15} />
            Add Employee
          </button>
        </div>
      </div>
      <div className="tabs">
        <button className={'tab' + (tab === 'overview' ? ' on' : '')} onClick={() => setTab('overview')}>
          <Icon name="grid" size={15} />
          Overview
        </button>
        <button className={'tab' + (tab === 'list' ? ' on' : '')} onClick={() => setTab('list')}>
          <Icon name="users" size={15} />
          Directory<span className="cnt">{employees.length}</span>
        </button>
        <button className="tab" onClick={() => go('org')}>
          <Icon name="org" size={15} />
          Structure<span className="tag">HR</span>
        </button>
      </div>
      {tab === 'overview' ? (
        <OverviewTab
          go={(k: string) => (k === 'list' ? setTab('list') : go(k))}
          openEmp={setEmp}
          toast={toast}
          employees={employees}
          requests={requests}
          editLog={editLog}
          trend={trend}
          depts={depts}
          sectionHealth={sectionHealth}
          pipeline={pipeline}
          upcoming={upcoming}
        />
      ) : (
        <DirectoryTab openEmp={setEmp} toast={toast} go={go} employees={employees} />
      )}
      <EmployeeDrawer emp={emp} onClose={() => setEmp(null)} toast={toast} policy={policy} />
    </div>
  );
}

// ─── page (default export) ─────────────────────────────────────────────────
export default function EmployeeDashboardPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [employees, setEmployees] = useState<any[]>([]);
  const [requests, setRequests] = useState<any[]>([]);
  const [editLog, setEditLog] = useState<any[]>([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const headers = getAuthHeaders();
        const [empRes, reqRes, logRes] = await Promise.all([
          fetch(apiUrl('/api/employees?limit=100'), { headers }),
          fetch(apiUrl('/api/employees/update-requests?scope=all&limit=8'), { headers }),
          fetch(apiUrl('/api/super-admin/audit-logs?module=employees&limit=8'), { headers }).catch(() => null),
        ]);

        const empJson = empRes.ok ? await empRes.json().catch(() => ({})) : {};
        const reqJson = reqRes.ok ? await reqRes.json().catch(() => ({})) : {};
        let auditLogs: any[] = [];
        if (logRes && logRes.ok) {
          const logJson = await logRes.json().catch(() => ({}));
          auditLogs = Array.isArray(logJson.logs) ? logJson.logs : [];
        }

        if (cancelled) return;
        const empList: any[] = Array.isArray(empJson.employees) ? empJson.employees.map(mapEmployee) : [];
        const reqList: any[] = Array.isArray(reqJson.requests)
          ? reqJson.requests.map(mapRequest)
          : [];
        const logList = buildEditLog(auditLogs, empList, reqList);

        setEmployees(empList);
        setRequests(reqList);
        setEditLog(logList);
      } catch (err) {
        // Network / auth failure — render with empty state rather than crash.
        console.error('[employee-dashboard] fetch failed', err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const go = (key: string) => {
    const map: Record<string, string> = {
      dash: '/employees/dashboard',
      list: '/employees',
      management: '/employees/management',
      add: '/employees/add',
      import: '/employees/bulk-import',
      reports: '/employees/reports',
      requests: '/employees/update-requests',
      editlog: '/employees/edit-log',
      org: '/org-chart',
      transfer: '/employees/transfer',
      probation: '/employees/probation',
      settings: '/employees/settings',
      notice: '/employees/notice-period',
    };
    const path = map[key] || `/employees/${key}`;
    router.push(path);
  };

  if (loading) {
    return <div className="center muted" style={{ padding: 40 }}>Loading…</div>;
  }

  return (
    <Dashboard
      go={go}
      toast={toast}
      policy={PW_POLICY}
      employees={employees}
      requests={requests}
      editLog={editLog}
    />
  );
}
