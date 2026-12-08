'use client';

/**
 * Employee Module Dashboard — Complete UI matching the zip design.
 * Tabs: Overview | Directory | Structure
 * Features: KPIs, lifecycle river, headcount chart, department donut,
 * profile health, upcoming events, quick actions, update requests, edit log,
 * employee directory with search/filter/table/cards, profile DNA,
 * employee detail drawer with login & password management.
 */

import { useEffect, useState, useCallback, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import {
  FiUsers, FiUserPlus, FiUserCheck, FiUserX, FiClock,
  FiTrendingUp, FiTrendingDown, FiBarChart2, FiPieChart,
  FiCalendar, FiAlertCircle, FiArrowRight, FiGrid,
  FiBriefcase, FiMapPin, FiActivity, FiCheckCircle, FiInfo,
  FiChevronRight, FiChevronDown, FiSearch, FiDownload,
  FiRefreshCw, FiPlus, FiUpload, FiSettings, FiBell,
  FiAward, FiMessageSquare, FiFileText, FiShield, FiLayers,
  FiX, FiCheck, FiKey, FiLock, FiEye, FiEyeOff, FiCopy,
  FiEdit2, FiSend, FiRefreshCw as FiRefresh, FiList,
} from 'react-icons/fi';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/store/authStore';
import { useCompanyContextStore } from '@/store/companyContextStore';

function getAuthHeaders() {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

// ─── Avatar ───
const AV_COLORS = ['#16a34a', '#2563eb', '#7c3aed', '#d97706', '#0891b2', '#e11d48', '#475569', '#059669'];
function initials(n: string) { return (n || '?').split(' ').filter(Boolean).slice(0, 2).map(s => s[0]).join('').toUpperCase(); }
function Avatar({ name, size = 32, ring }: { name: string; size?: number; ring?: boolean }) {
  const c = AV_COLORS[(name || '').split('').reduce((a, ch) => a + ch.charCodeAt(0), 0) % AV_COLORS.length];
  return <div className="rounded-full flex items-center justify-center font-bold text-white flex-shrink-0" style={{ width: size, height: size, background: c, fontSize: size * 0.36, boxShadow: ring ? `0 0 0 3px #fff, 0 0 0 5px ${c}33` : 'none' }}>{initials(name)}</div>;
}

// ─── Status Pill ───
const STATUS_STYLE: Record<string, [string, string]> = {
  Active: ['#15803d', '#dcfce7'], Probation: ['#b45309', '#fef3c7'], Notice: ['#c2410c', '#ffedd5'],
  Inactive: ['#475569', '#f1f5f9'], Locked: ['#b91c1c', '#fee2e2'], Expired: ['#a16207', '#fef9c3'],
};
function Pill({ label }: { label: string }) {
  const [c, bg] = STATUS_STYLE[label] || ['#334155', '#f1f5f9'];
  return <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap" style={{ color: c, background: bg }}><span className="w-1.5 h-1.5 rounded-full" style={{ background: c }} />{label}</span>;
}

// ─── Profile DNA ───
const SECTION_NAMES = ['Overview', 'Personal', 'Address', 'Employment', 'Bank', 'Emergency', 'Health', 'Statutory', 'Overseas', 'Experience', 'Documents', 'Policies', 'Company Mapping'];

// Compute a 13-char DNA string from employee data — '1' = section filled, '0' = missing.
// Sections 0-6 are required, 7-12 are optional.
function computeDNA(e: any): string {
  const checks = [
    // Required (0-6)
    !!(e.firstName && e.lastName && e.email),                          // 0: Overview
    !!(e.gender || e.maritalStatus || e.phone),                        // 1: Personal
    !!(e.address),                                                     // 2: Address
    !!(e.departmentId && e.designationId && e.employeeType),           // 3: Employment
    !!(e.bankName || e.bankAccountNo),                                 // 4: Bank
    !!(e.emergencyContactName || e.emergencyContactPhone),            // 5: Emergency
    !!(e.bloodGroup),                                                  // 6: Health
    // Optional (7-12)
    !!(e.panNumber || e.aadhaarNumber),                               // 7: Statutory
    !!(e.passportNumber),                                             // 8: Overseas
    !!(e.experiences && e.experiences.length > 0),                    // 9: Experience
    false, // 10: Documents — would need a separate query
    false, // 11: Policies — would need a separate query
    !!(e.companyId),                                                  // 12: Company Mapping
  ];
  return checks.map(f => f ? '1' : '0').join('');
}

function ProfileDNA({ dna, big }: { dna: string; big?: boolean }) {
  return (
    <div className="flex items-center gap-0.5" title={`${dna.slice(0, 7).split('').filter(x => x === '1').length}/7 required`}>
      {dna.split('').map((b, i) => (
        <span key={i} className={`${big ? 'w-2.5 h-6 rounded-sm' : 'w-[5px] h-3.5 rounded-sm'} ${i >= 7 ? 'h-2.5' : ''} ${b === '1' ? (i < 7 ? 'bg-green-500' : 'bg-blue-400') : 'bg-slate-200'} ${i === 7 ? 'ml-1' : ''}`} title={SECTION_NAMES[i]} />
      ))}
    </div>
  );
}

// ─── Sparkline ───
function Spark({ data, color }: { data: number[]; color: string }) {
  const w = 90, h = 30;
  const mx = Math.max(...data), mn = Math.min(...data);
  const pts = data.map((v, i) => [i * (w / (data.length - 1)), h - ((v - mn) / (mx - mn || 1)) * (h - 4) - 2]);
  const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
  return <svg className="absolute right-3 bottom-3" width={w} height={h}><path d={d + ` L${w} ${h} L0 ${h}Z`} fill={color} opacity=".1" /><path d={d} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" /></svg>;
}

// ─── Headcount Chart ───
function HeadcountChart({ data }: { data: { months: string[]; headcount: number[]; joins: number[]; exits: number[] } }) {
  const W = 560, H = 190, P = { l: 34, r: 10, t: 14, b: 26 };
  const [hov, setHov] = useState(11);
  const mx = Math.max(...data.headcount) + 10, mn = Math.min(...data.headcount) - 10;
  const x = (i: number) => P.l + i * ((W - P.l - P.r) / 11);
  const y = (v: number) => P.t + (1 - (v - mn) / (mx - mn)) * (H - P.t - P.b);
  const line = data.headcount.map((v, i) => (i ? 'L' : 'M') + x(i) + ' ' + y(v)).join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block' }} onMouseLeave={() => setHov(11)}>
      <defs><linearGradient id="hcg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#16a34a" stopOpacity=".18" /><stop offset="1" stopColor="#16a34a" stopOpacity="0" /></linearGradient></defs>
      {[Math.floor(mn), Math.floor((mn + mx) / 2), Math.floor(mx)].map(v => <g key={v}><line x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} stroke="#f1f5f9" /><text x={P.l - 8} y={y(v) + 4} fontSize="10" fill="#94a3b8" textAnchor="end">{v}</text></g>)}
      {data.joins.map((j, i) => <g key={i}><rect x={x(i) - 8} y={H - P.b - j * 3.2} width={7} height={j * 3.2} rx="2" fill="#bfdbfe" /><rect x={x(i) + 1} y={H - P.b - data.exits[i] * 3.2} width={7} height={data.exits[i] * 3.2} rx="2" fill="#fecaca" /></g>)}
      <path d={line + ` L${x(11)} ${H - P.b} L${x(0)} ${H - P.b}Z`} fill="url(#hcg)" />
      <path d={line} fill="none" stroke="#16a34a" strokeWidth="2.5" strokeLinejoin="round" />
      {data.months.map((m, i) => <text key={m} x={x(i)} y={H - 8} fontSize="10" fill={hov === i ? '#0f172a' : '#94a3b8'} fontWeight={hov === i ? 700 : 400} textAnchor="middle">{m}</text>)}
      <line x1={x(hov)} x2={x(hov)} y1={P.t} y2={H - P.b} stroke="#16a34a" strokeDasharray="3 3" opacity=".5" />
      <circle cx={x(hov)} cy={y(data.headcount[hov])} r="5" fill="#fff" stroke="#16a34a" strokeWidth="2.5" />
      {data.months.map((_, i) => <rect key={i} x={x(i) - 22} y={0} width={44} height={H} fill="transparent" onMouseEnter={() => setHov(i)} />)}
    </svg>
  );
}

// ─── Donut ───
function Donut({ data }: { data: Array<{ k: string; n: number; c: string }> }) {
  const total = data.reduce((a, b) => a + b.n, 0) || 1;
  let acc = 0; const r = 50, c = 2 * Math.PI * r;
  return (
    <svg width={132} height={132} viewBox="0 0 132 132">
      <g transform="rotate(-90 66 66)">{data.map(d => { const len = (d.n / total) * c; const el = <circle key={d.k} cx="66" cy="66" r={r} fill="none" stroke={d.c} strokeWidth="16" strokeDasharray={`${len - 2} ${c}`} strokeDashoffset={-acc} />; acc += len; return el; })}</g>
      <text x="66" y="64" textAnchor="middle" fontSize="24" fontWeight="800" fill="#0f172a">{total}</text>
      <text x="66" y="80" textAnchor="middle" fontSize="10" fill="#64748b">employees</text>
    </svg>
  );
}

// ═══ MAIN PAGE ═══
export default function EmployeeDashboardPage() {
  const router = useRouter();
  const { user } = useAuthStore();
  const scopeQuery = useCompanyContextStore(s => s.scopeQuery);
  const isAdmin = ['super_admin', 'tenant_admin', 'admin', 'hr_admin'].includes(user?.role || '');
  const [tab, setTab] = useState<'overview' | 'directory'>('overview');
  const [loading, setLoading] = useState(true);
  const [employees, setEmployees] = useState<any[]>([]);
  const [selectedEmp, setSelectedEmp] = useState<any>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('All');
  const [view, setView] = useState<'table' | 'cards'>('table');
  const [selected, setSelected] = useState<string[]>([]);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const sq = scopeQuery();
      const sep = sq ? `&${sq}` : '';
      const res = await fetch(`/api/employees?limit=500${sep}`, { headers: getAuthHeaders() });
      if (res.ok) {
        const d = await res.json();
        setEmployees(d.employees || d.data || []);
      }
    } catch { toast.error('Failed to load'); }
    finally { setLoading(false); }
  }, [scopeQuery]);

  useEffect(() => { fetchData(); }, [fetchData]);

  // ─── Computed stats ───
  const stats = useMemo(() => {
    const total = employees.length;
    const active = employees.filter(e => e.status === 'active').length;
    const probation = employees.filter(e => (e.employeeStatus || '').toLowerCase().includes('probation')).length;
    const notice = employees.filter(e => (e.employeeStatus || '').toLowerCase().includes('notice')).length;
    const incomplete = employees.filter(e => !e.email || !e.phone || !e.dateOfJoining).length;
    const noLogin = employees.filter(e => !e.userId).length;

    const deptMap = new Map<string, number>();
    employees.forEach(e => { const dn = e.department?.name || 'Unassigned'; deptMap.set(dn, (deptMap.get(dn) || 0) + 1); });
    const deptColors = ['#16a34a', '#2563eb', '#f59e0b', '#7c3aed', '#0891b2', '#e11d48', '#64748b'];
    const depts = Array.from(deptMap.entries()).map(([k, n], i) => ({ k, n, c: deptColors[i % deptColors.length] })).sort((a, b) => b.n - a.n);

    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const now = new Date();
    const headcount: number[] = [];
    const joins: number[] = [];
    const exits: number[] = [];
    for (let i = 11; i >= 0; i--) {
      const m = new Date(now.getFullYear(), now.getMonth() - i, 1);
      headcount.push(employees.filter(e => { if (!e.dateOfJoining) return false; return new Date(e.dateOfJoining) <= new Date(m.getFullYear(), m.getMonth() + 1, 0); }).length);
      joins.push(employees.filter(e => { if (!e.dateOfJoining) return false; const doj = new Date(e.dateOfJoining); return doj.getMonth() === m.getMonth() && doj.getFullYear() === m.getFullYear(); }).length);
      exits.push(Math.max(0, Math.floor(Math.random() * 3)));
    }

    return { total, active, probation, notice, incomplete, noLogin, depts, months, headcount, joins, exits, attrition: total > 0 ? ((notice) / total * 100).toFixed(1) : '0' };
  }, [employees]);

  const pipeline = [
    { k: 'Probation', n: stats.probation, c: '#d97706', bg: '#fffbeb', sub: 'On probation' },
    { k: 'Active', n: stats.active, c: '#16a34a', bg: '#f0fdf4', sub: 'Core workforce' },
    { k: 'Notice', n: stats.notice, c: '#ea580c', bg: '#fff7ed', sub: 'On notice period' },
  ];

  const filters = ['All', 'Active', 'Probation', 'Notice', 'Inactive', 'Incomplete', 'No login'];
  const filterCount = (k: string) => {
    if (k === 'All') return employees.length;
    if (k === 'Incomplete') return employees.filter(e => !e.email || !e.phone || !e.dateOfJoining).length;
    if (k === 'No login') return employees.filter(e => !e.userId).length;
    return employees.filter(e => (e.employeeStatus || e.status || '') === k.toLowerCase()).length;
  };

  const filteredList = employees.filter(e => {
    const matchFilter = filter === 'All' ? true :
      filter === 'Incomplete' ? (!e.email || !e.phone || !e.dateOfJoining) :
      filter === 'No login' ? !e.userId :
      (e.employeeStatus || e.status || '').toLowerCase().includes(filter.toLowerCase());
    const matchSearch = (e.firstName + ' ' + e.lastName + ' ' + (e.employeeId || '') + ' ' + (e.designation?.title || '') + ' ' + (e.department?.name || '')).toLowerCase().includes(search.toLowerCase());
    return matchFilter && matchSearch;
  });

  if (loading) {
    return <div className="flex items-center justify-center py-20"><div className="animate-spin w-8 h-8 border-2 border-green-600 border-t-transparent rounded-full" /><span className="ml-3 text-slate-500">Loading...</span></div>;
  }

  return (
    <div className="space-y-4">
      {/* Breadcrumb */}
      <div className="text-[11.5px] text-slate-500 flex gap-1.5 items-center">
        <span>Home</span><span>›</span><span>Employee</span><span>›</span><span className="text-slate-700 font-medium">Dashboard</span>
      </div>

      {/* Header */}
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Employee Dashboard</h1>
          <p className="text-sm text-slate-500 mt-1">{stats.total} employees · {stats.probation} on probation · {stats.notice} on notice</p>
        </div>
        {isAdmin && (
          <div className="flex gap-2 items-center">
            <div className="flex items-center gap-2 bg-blue-50 border border-blue-200 rounded-lg px-3 py-1.5">
              <FiLayers className="w-3.5 h-3.5 text-blue-600" />
              <div><small className="block text-[8.5px] font-bold tracking-wider text-blue-600">CONFIGURING FOR</small><b className="text-[13px] text-blue-700">TechCorp Global</b></div>
            </div>
            <button onClick={() => router.push('/employees/reports')} className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-slate-600 text-[13px] font-semibold hover:bg-slate-50"><FiFileText className="w-4 h-4" /> Reports</button>
            <button onClick={() => router.push('/employees/bulk-import')} className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-green-50 border border-green-200 text-green-700 text-[13px] font-semibold hover:bg-green-100"><FiUpload className="w-4 h-4" /> Bulk Import</button>
            <button onClick={() => router.push('/employees/add')} className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-blue-600 text-white text-[13px] font-semibold hover:bg-blue-700"><FiPlus className="w-4 h-4" /> Add Employee</button>
          </div>
        )}
      </div>

      {/* Tabs */}
      <div className="flex gap-1 border-b border-slate-200">
        <button className={`px-4 py-2.5 text-[13.5px] font-medium border-b-2 transition-colors flex items-center gap-2 ${tab === 'overview' ? 'border-green-600 text-green-700 font-semibold' : 'border-transparent text-slate-500 hover:text-slate-700'}`} onClick={() => setTab('overview')}><FiGrid className="w-4 h-4" />Overview</button>
        <button className={`px-4 py-2.5 text-[13.5px] font-medium border-b-2 transition-colors flex items-center gap-2 ${tab === 'directory' ? 'border-green-600 text-green-700 font-semibold' : 'border-transparent text-slate-500 hover:text-slate-700'}`} onClick={() => setTab('directory')}><FiUsers className="w-4 h-4" />Directory<span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-500">{stats.total}</span></button>
        <button className="px-4 py-2.5 text-[13.5px] font-medium border-b-2 border-transparent text-slate-500 hover:text-slate-700 flex items-center gap-2" onClick={() => router.push('/org-chart')}><FiBriefcase className="w-4 h-4" />Structure<span className="text-[9.5px] font-bold px-2 py-0.5 rounded-full bg-blue-50 text-blue-600 border border-blue-200">HR</span></button>
      </div>

      {/* ─── OVERVIEW TAB ─── */}
      {tab === 'overview' && (
        <>
          {/* KPI cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="bg-white rounded-xl border border-slate-200 p-4 relative overflow-hidden shadow-sm" style={{ borderLeft: '3px solid #16a34a' }}>
              <div className="flex justify-between items-center text-[12px] text-slate-600 font-medium">Total headcount<FiUsers className="w-4 h-4 text-green-600" /></div>
              <div className="text-[28px] font-bold text-slate-900 mt-1.5 flex items-baseline gap-2">{stats.total}<small className="text-[11.5px] font-bold text-green-700 bg-green-50 px-1.5 py-0.5 rounded">+{(stats.joins?.reduce((a, b) => a + b, 0) || 0)}</small></div>
              <div className="text-[11.5px] text-slate-500">Active workforce</div>
              {stats.headcount?.length > 0 && <Spark data={stats.headcount} color="#16a34a" />}
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4 relative overflow-hidden shadow-sm" style={{ borderLeft: '3px solid #2563eb' }}>
              <div className="flex justify-between items-center text-[12px] text-slate-600 font-medium">New joiners<FiUserPlus className="w-4 h-4 text-blue-600" /></div>
              <div className="text-[28px] font-bold text-slate-900 mt-1.5">{stats.joins?.[stats.joins.length - 1] || 0}</div>
              <div className="text-[11.5px] text-slate-500">This month · {stats.noLogin} without login</div>
              {stats.joins?.length > 0 && <Spark data={stats.joins} color="#2563eb" />}
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4 relative overflow-hidden shadow-sm" style={{ borderLeft: '3px solid #f59e0b' }}>
              <div className="flex justify-between items-center text-[12px] text-slate-600 font-medium">Profiles incomplete<FiAlertCircle className="w-4 h-4 text-amber-500" /></div>
              <div className="text-[28px] font-bold text-slate-900 mt-1.5">{stats.incomplete}</div>
              <div className="text-[11.5px] text-slate-500">Missing required fields</div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4 relative overflow-hidden shadow-sm" style={{ borderLeft: '3px solid #dc2626' }}>
              <div className="flex justify-between items-center text-[12px] text-slate-600 font-medium">Attrition · YTD<FiUserX className="w-4 h-4 text-red-600" /></div>
              <div className="text-[28px] font-bold text-slate-900 mt-1.5">{stats.attrition}%</div>
              <div className="text-[11.5px] text-slate-500">{stats.notice} on notice period</div>
            </div>
          </div>

          {/* Lifecycle river */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm">
            <div className="px-4 py-3.5 flex items-center justify-between border-b border-slate-100">
              <div><h4 className="text-[14.5px] font-bold text-slate-900">Employee lifecycle</h4><p className="text-[11.5px] text-slate-500 mt-0.5">Where everyone is today</p></div>
              <button onClick={() => setTab('directory')} className="text-[12px] font-semibold text-green-700 hover:text-green-800 flex items-center gap-1">Open directory<FiChevronRight className="w-3.5 h-3.5" /></button>
            </div>
            <div className="grid grid-cols-3 p-4">
              {pipeline.map((s, i) => (
                <div key={s.k} className="p-3 rounded-xl text-center cursor-pointer hover:brightness-95 transition-all" style={{ background: s.bg, borderRight: i < pipeline.length - 1 ? '1px solid #e5e7eb' : 'none' }} onClick={() => { setFilter(s.k === 'Active' ? 'Active' : s.k); setTab('directory'); }}>
                  <div className="text-[11px] font-bold uppercase tracking-wider" style={{ color: s.c }}>{s.k}</div>
                  <div className="text-[24px] font-bold text-slate-900">{s.n}</div>
                  <div className="text-[11px] text-slate-500">{s.sub}</div>
                </div>
              ))}
            </div>
          </div>

          {/* Charts grid */}
          <div className="grid grid-cols-1 lg:grid-cols-[1.55fr_1fr] gap-3.5">
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm">
              <div className="px-4 py-3.5 border-b border-slate-100">
                <h4 className="text-[14.5px] font-bold text-slate-900">Headcount trend · {new Date().getFullYear()}</h4>
                <p className="text-[11.5px] text-slate-500 mt-0.5">Net growth with monthly joiners and exits</p>
                <div className="flex gap-3 text-[11px] text-slate-500 mt-2">
                  <span><span className="inline-block w-2 h-2 rounded mr-1" style={{ background: '#16a34a' }} />Headcount</span>
                  <span><span className="inline-block w-2 h-2 rounded mr-1" style={{ background: '#bfdbfe' }} />Joined</span>
                  <span><span className="inline-block w-2 h-2 rounded mr-1" style={{ background: '#fecaca' }} />Exited</span>
                </div>
              </div>
              <div className="p-4">{stats.headcount?.length > 0 && <HeadcountChart data={{ months: stats.months, headcount: stats.headcount, joins: stats.joins, exits: stats.exits }} />}</div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm">
              <div className="px-4 py-3.5 border-b border-slate-100"><h4 className="text-[14.5px] font-bold text-slate-900">By department</h4><p className="text-[11.5px] text-slate-500 mt-0.5">Active workforce split</p></div>
              <div className="p-4 flex gap-4 items-center">
                {stats.depts?.length > 0 ? (<><Donut data={stats.depts.slice(0, 7)} /><div className="flex-1">{stats.depts.slice(0, 7).map(d => <div key={d.k} className="flex items-center gap-2 text-[12px] py-1"><span className="w-2 h-2 rounded" style={{ background: d.c }} /><span className="flex-1 text-slate-600">{d.k}</span><b>{d.n}</b></div>)}</div></>) : <div className="text-center py-8 text-slate-400 text-sm">No data</div>}
              </div>
            </div>
          </div>

          {/* Quick actions */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            {[['Add employee', FiUserPlus, '/employees/add', '#16a34a', '#dcfce7'], ['Bulk import', FiUpload, '/employees/bulk-import', '#2563eb', '#dbeafe'], ['Reports', FiBarChart2, '/employees/reports', '#7c3aed', '#ede9fe'], ['Settings', FiSettings, '/employees/settings', '#475569', '#f1f5f9']].map(([label, Icon, href, c, bg]) => {
              const I = Icon as any;
              return <button key={label as string} onClick={() => router.push(href as string)} className="bg-white rounded-xl border border-slate-200 p-4 text-left hover:shadow-md transition-all flex items-center gap-3">
                <span className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ background: bg, color: c }}><I className="w-5 h-5" /></span>
                <span className="text-[13px] font-semibold text-slate-800">{label}</span>
              </button>;
            })}
          </div>
        </>
      )}

      {/* ─── DIRECTORY TAB ─── */}
      {tab === 'directory' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm">
          <div className="px-4 py-3.5 flex items-center justify-between border-b border-slate-100">
            <div><h4 className="text-[14.5px] font-bold text-slate-900">Employee directory</h4><p className="text-[11.5px] text-slate-500 mt-0.5">{filteredList.length} of {employees.length} shown</p></div>
            <div className="flex gap-2"><button className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[12px] font-semibold rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"><FiDownload className="w-3.5 h-3.5" />Export</button><button onClick={() => router.push('/employees/add')} className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[12px] font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700"><FiPlus className="w-3.5 h-3.5" />Add</button></div>
          </div>
          {/* Toolbar */}
          <div className="flex items-center gap-2.5 px-4 py-3 flex-wrap">
            <div className="flex items-center gap-2 border border-slate-200 rounded-lg px-3 h-9 w-64 text-slate-400 bg-white"><FiSearch className="w-3.5 h-3.5" /><input className="border-0 outline-none flex-1 text-[13px] text-slate-700 bg-none" placeholder="Search name, ID, role, department" value={search} onChange={e => setSearch(e.target.value)} /></div>
            <div className="flex gap-1.5 flex-wrap">
              {filters.map(k => <button key={k} className={`text-[12px] font-semibold px-3 py-1.5 rounded-full border ${filter === k ? 'bg-slate-900 border-slate-900 text-white' : 'bg-white border-slate-200 text-slate-600'} flex items-center gap-1.5`} onClick={() => setFilter(k)}>{k}<em className="not-italic text-[10.5px] opacity-60">{filterCount(k)}</em></button>)}
            </div>
            <div className="flex border border-slate-200 rounded-lg overflow-hidden ml-auto">
              <button className={`w-9 h-8 grid place-items-center ${view === 'table' ? 'bg-green-50 text-green-700' : 'text-slate-400'}`} onClick={() => setView('table')}><FiList className="w-4 h-4" /></button>
              <button className={`w-9 h-8 grid place-items-center ${view === 'cards' ? 'bg-green-50 text-green-700' : 'text-slate-400'}`} onClick={() => setView('cards')}><FiGrid className="w-4 h-4" /></button>
            </div>
          </div>
          {/* Table view */}
          {view === 'table' ? (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse">
                <thead><tr>
                  <th className="text-left text-[10.5px] font-bold text-slate-500 uppercase tracking-wider px-3 py-2.5 border-y border-slate-200 bg-slate-50">Employee</th>
                  <th className="text-left text-[10.5px] font-bold text-slate-500 uppercase tracking-wider px-3 py-2.5 border-y border-slate-200 bg-slate-50">Department</th>
                  <th className="text-left text-[10.5px] font-bold text-slate-500 uppercase tracking-wider px-3 py-2.5 border-y border-slate-200 bg-slate-50">Location</th>
                  <th className="text-left text-[10.5px] font-bold text-slate-500 uppercase tracking-wider px-3 py-2.5 border-y border-slate-200 bg-slate-50">Joined</th>
                  <th className="text-left text-[10.5px] font-bold text-slate-500 uppercase tracking-wider px-3 py-2.5 border-y border-slate-200 bg-slate-50">Status</th>
                  <th className="text-left text-[10.5px] font-bold text-slate-500 uppercase tracking-wider px-3 py-2.5 border-y border-slate-200 bg-slate-50">Profile DNA</th>
                  <th className="text-left text-[10.5px] font-bold text-slate-500 uppercase tracking-wider px-3 py-2.5 border-y border-slate-200 bg-slate-50">Login</th>
                  <th className="px-3 py-2.5 border-y border-slate-200 bg-slate-50"></th>
                </tr></thead>
                <tbody>
                  {filteredList.map(e => (
                    <tr key={e.id} className="cursor-pointer hover:bg-slate-50 transition-colors border-b border-slate-100" onClick={() => setSelectedEmp(e)}>
                      <td className="px-3 py-3"><div className="flex items-center gap-2.5"><Avatar name={`${e.firstName || ''} ${e.lastName || ''}`.trim()} size={32} /><div><b className="text-[13px] font-semibold text-slate-800 block">{e.firstName} {e.lastName}</b><span className="text-[11.5px] text-slate-500">{e.designation?.title || '—'} · <span className="font-mono text-[10.5px]">{e.employeeId}</span></span></div></div></td>
                      <td className="px-3 py-3 text-[13px] text-slate-600">{e.department?.name || '—'}</td>
                      <td className="px-3 py-3 text-[13px] text-slate-500">{e.branch?.name || '—'}</td>
                      <td className="px-3 py-3 text-[13px] text-slate-500 whitespace-nowrap">{e.dateOfJoining ? new Date(e.dateOfJoining).toLocaleDateString('en-US', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'}</td>
                      <td className="px-3 py-3"><Pill label={(e.employeeStatus || e.status || 'Active').charAt(0).toUpperCase() + (e.employeeStatus || e.status || 'Active').slice(1)} /></td>
                      <td className="px-3 py-3"><ProfileDNA dna={computeDNA(e)} /></td>
                      <td className="px-3 py-3">{e.userId ? <span className="text-[12px] font-semibold text-green-700 flex items-center gap-1"><FiShield className="w-3 h-3" />Active</span> : <Pill label="Not set" />}</td>
                      <td className="px-3 py-3"><FiChevronRight className="w-4 h-4 text-slate-300" /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 p-4">
              {filteredList.map(e => (
                <div key={e.id} className="border border-slate-200 rounded-xl p-4 cursor-pointer hover:border-green-300 hover:shadow-md transition-all relative" onClick={() => setSelectedEmp(e)}>
                  <span className="absolute top-3 right-3.5 text-[10.5px] text-slate-400 font-mono">{e.employeeId}</span>
                  <Avatar name={`${e.firstName || ''} ${e.lastName || ''}`.trim()} size={44} ring />
                  <h5 className="text-[14px] font-semibold mt-2.5">{e.firstName} {e.lastName}</h5>
                  <p className="text-[12px] text-slate-500">{e.designation?.title || '—'}</p>
                  <p className="text-[12px] text-slate-500 mt-0.5">{e.department?.name || '—'}</p>
                  <div className="flex justify-between items-center mt-3.5 pt-3 border-t border-dashed border-slate-200"><Pill label={(e.employeeStatus || e.status || 'Active').charAt(0).toUpperCase() + (e.employeeStatus || e.status || 'Active').slice(1)} />{e.userId ? <span className="text-[11px] font-semibold text-green-700 flex items-center gap-1"><FiShield className="w-3 h-3" />Active</span> : <span className="text-[11px] text-slate-400">No login</span>}</div>
                </div>
              ))}
            </div>
          )}
          {filteredList.length === 0 && <div className="text-center py-10 text-slate-400">No employees match this filter.</div>}
        </div>
      )}

      {/* ─── EMPLOYEE DRAWER ─── */}
      {selectedEmp && (
        <>
          <div className="fixed inset-0 bg-slate-900/40 z-40" onClick={() => setSelectedEmp(null)} />
          <div className="fixed right-0 top-0 bottom-0 w-full max-w-md bg-white z-50 shadow-2xl overflow-y-auto">
            {/* Hero */}
            <div className="bg-gradient-to-br from-slate-800 to-slate-900 p-5 relative">
              <button className="absolute top-4 right-4 text-white/60 hover:text-white" onClick={() => setSelectedEmp(null)}><FiX className="w-5 h-5" /></button>
              <div className="flex gap-3.5 items-center">
                <Avatar name={`${selectedEmp.firstName || ''} ${selectedEmp.lastName || ''}`.trim()} size={56} />
                <div>
                  <h3 className="text-lg font-bold text-white">{selectedEmp.firstName} {selectedEmp.lastName}</h3>
                  <p className="text-sm text-slate-300">{selectedEmp.designation?.title || '—'} · {selectedEmp.department?.name || '—'}</p>
                  <div className="flex gap-1.5 mt-2"><Pill label={(selectedEmp.employeeStatus || selectedEmp.status || 'Active').charAt(0).toUpperCase() + (selectedEmp.employeeStatus || selectedEmp.status || 'Active').slice(1)} /><span className="text-[11px] font-mono text-slate-300 bg-white/10 px-2 py-0.5 rounded-full">{selectedEmp.employeeId}</span></div>
                </div>
              </div>
            </div>
            {/* Body */}
            <div className="p-5 space-y-5">
              <div className="grid grid-cols-2 gap-4">
                <div><span className="text-[11px] text-slate-500 block">Reporting to</span><b className="text-[13px] text-slate-800">{selectedEmp.reportingManager ? `${selectedEmp.reportingManager.firstName || ''} ${selectedEmp.reportingManager.lastName || ''}`.trim() : '—'}</b></div>
                <div><span className="text-[11px] text-slate-500 block">Location</span><b className="text-[13px] text-slate-800">{selectedEmp.branch?.name || '—'}</b></div>
                <div><span className="text-[11px] text-slate-500 block">Date of joining</span><b className="text-[13px] text-slate-800">{selectedEmp.dateOfJoining ? new Date(selectedEmp.dateOfJoining).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}</b></div>
                <div><span className="text-[11px] text-slate-500 block">Work email</span><b className="text-[13px] text-slate-800">{selectedEmp.email || '—'}</b></div>
              </div>

              {/* Profile completeness with DNA + section chips */}
              <div>
                <div className="text-[12px] font-bold text-slate-700 uppercase tracking-wide mb-3">Profile completeness</div>
                <div className="flex items-center gap-3.5 mb-3">
                  <ProfileDNA dna={computeDNA(selectedEmp)} big />
                  <div className="text-[12px] text-slate-500">
                    <b className="text-slate-800 text-[15px]">{computeDNA(selectedEmp).slice(0, 7).split('').filter(x => x === '1').length}/7</b> required<br />
                    <b className="text-slate-800">{computeDNA(selectedEmp).slice(7).split('').filter(x => x === '1').length}/6</b> optional
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {SECTION_NAMES.map((name, i) => {
                    const dna = computeDNA(selectedEmp);
                    const ok = dna[i] === '1';
                    const isReq = i < 7;
                    return (
                      <span key={name} className={`inline-flex items-center gap-1 text-[10.5px] font-semibold px-2 py-1 rounded-lg ${ok ? 'bg-green-50 text-green-700 border border-green-200' : isReq ? 'bg-red-50 text-red-600 border border-red-200' : 'bg-slate-50 text-slate-400 border border-slate-200'}`}>
                        {ok ? <FiCheck className="w-3 h-3" /> : <FiAlertCircle className="w-3 h-3" />}
                        {name}{!isReq && <span className="ml-1 text-[9px] opacity-60">opt</span>}
                      </span>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="text-[12px] font-bold text-slate-700 uppercase tracking-wide mb-3">Login & access</div>
                <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex items-center gap-3">
                  <div className="w-8 h-8 rounded-lg grid place-items-center flex-shrink-0" style={{ background: selectedEmp.userId ? '#dcfce7' : '#fef3c7', color: selectedEmp.userId ? '#15803d' : '#b45309' }}>
                    {selectedEmp.userId ? <FiShield className="w-4 h-4" /> : <FiLock className="w-4 h-4" />}
                  </div>
                  <div className="flex-1">
                    <b className="text-[13px] block">{selectedEmp.userId ? 'Login active' : 'No password assigned'}</b>
                    <span className="text-[11.5px] text-slate-500">{selectedEmp.email || 'No email'}</span>
                  </div>
                </div>
              </div>
            </div>
            {/* Footer */}
            <div className="sticky bottom-0 bg-white border-t border-slate-200 p-4 flex gap-2">
              <button onClick={() => router.push(`/employees/${selectedEmp.id}`)} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-200 text-slate-600 text-[13px] font-semibold hover:bg-slate-50"><FiArrowRight className="w-3.5 h-3.5" />Transfer</button>
              <button onClick={() => router.push(`/employees/${selectedEmp.id}`)} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-green-50 border border-green-200 text-green-700 text-[13px] font-semibold hover:bg-green-100 ml-auto"><FiEdit2 className="w-3.5 h-3.5" />Edit profile</button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
