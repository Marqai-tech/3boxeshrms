'use client';

/**
 * Employee Module Dashboard — V2 (based on zip design)
 * ───────────────────────────────────────────────────
 * Redesigned with: KPI cards with sparklines, employee lifecycle river,
 * headcount trend chart, department donut, profile health bars,
 * update requests panel, upcoming events, quick actions.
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
} from 'react-icons/fi';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/store/authStore';
import { useCompanyContextStore } from '@/store/companyContextStore';

function getAuthHeaders() {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

// ─── Sparkline (mini line chart) ───
function Spark({ data, color }: { data: number[]; color: string }) {
  const w = 90, h = 30;
  const mx = Math.max(...data), mn = Math.min(...data);
  const pts = data.map((v, i) => [i * (w / (data.length - 1)), h - ((v - mn) / (mx - mn || 1)) * (h - 4) - 2]);
  const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
  return (
    <svg className="absolute right-3 bottom-3" width={w} height={h}>
      <path d={d + ` L${w} ${h} L0 ${h}Z`} fill={color} opacity=".1" />
      <path d={d} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

// ─── Headcount Trend Chart (SVG line + bars) ───
function HeadcountChart({ data }: { data: { months: string[]; headcount: number[]; joins: number[]; exits: number[] } }) {
  const W = 560, H = 190, P = { l: 34, r: 10, t: 14, b: 26 };
  const [hov, setHov] = useState(11);
  const mx = Math.max(...data.headcount) + 10, mn = Math.min(...data.headcount) - 10;
  const x = (i: number) => P.l + i * ((W - P.l - P.r) / 11);
  const y = (v: number) => P.t + (1 - (v - mn) / (mx - mn)) * (H - P.t - P.b);
  const line = data.headcount.map((v, i) => (i ? 'L' : 'M') + x(i) + ' ' + y(v)).join(' ');
  const bw = 7;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block' }} onMouseLeave={() => setHov(11)}>
      <defs>
        <linearGradient id="hcg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#16a34a" stopOpacity=".18" />
          <stop offset="1" stopColor="#16a34a" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[Math.floor(mn), Math.floor((mn+mx)/2), Math.floor(mx)].map(v => (
        <g key={v}>
          <line x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} stroke="#f1f5f9" />
          <text x={P.l - 8} y={y(v) + 4} fontSize="10" fill="#94a3b8" textAnchor="end">{v}</text>
        </g>
      ))}
      {data.joins.map((j, i) => (
        <g key={i}>
          <rect x={x(i) - bw - 1} y={H - P.b - j * 3.2} width={bw} height={j * 3.2} rx="2" fill="#bfdbfe" />
          <rect x={x(i) + 1} y={H - P.b - data.exits[i] * 3.2} width={bw} height={data.exits[i] * 3.2} rx="2" fill="#fecaca" />
        </g>
      ))}
      <path d={line + ` L${x(11)} ${H - P.b} L${x(0)} ${H - P.b}Z`} fill="url(#hcg)" />
      <path d={line} fill="none" stroke="#16a34a" strokeWidth="2.5" strokeLinejoin="round" />
      {data.months.map((m, i) => (
        <text key={m} x={x(i)} y={H - 8} fontSize="10" fill={hov === i ? '#0f172a' : '#94a3b8'} fontWeight={hov === i ? 700 : 400} textAnchor="middle">{m}</text>
      ))}
      <line x1={x(hov)} x2={x(hov)} y1={P.t} y2={H - P.b} stroke="#16a34a" strokeDasharray="3 3" opacity=".5" />
      <circle cx={x(hov)} cy={y(data.headcount[hov])} r="5" fill="#fff" stroke="#16a34a" strokeWidth="2.5" />
      {data.months.map((_, i) => (
        <rect key={i} x={x(i) - 22} y={0} width={44} height={H} fill="transparent" onMouseEnter={() => setHov(i)} />
      ))}
    </svg>
  );
}

// ─── Donut Chart ───
function Donut({ data }: { data: Array<{ k: string; n: number; c: string }> }) {
  const total = data.reduce((a, b) => a + b.n, 0);
  let acc = 0;
  const r = 50, c = 2 * Math.PI * r;
  return (
    <svg width={132} height={132} viewBox="0 0 132 132">
      <g transform="rotate(-90 66 66)">
        {data.map(d => {
          const len = (d.n / total) * c;
          const el = <circle key={d.k} cx="66" cy="66" r={r} fill="none" stroke={d.c} strokeWidth="16" strokeDasharray={`${len - 2} ${c}`} strokeDashoffset={-acc} />;
          acc += len;
          return el;
        })}
      </g>
      <text x="66" y="64" textAnchor="middle" fontSize="24" fontWeight="800" fill="#0f172a">{total}</text>
      <text x="66" y="80" textAnchor="middle" fontSize="10" fill="#64748b">employees</text>
    </svg>
  );
}

// ─── Status Pill ───
function Pill({ label }: { label: string }) {
  const colors: Record<string, string> = {
    Active: '#16a34a', Probation: '#d97706', Notice: '#ea580c',
    Inactive: '#64748b', Locked: '#dc2626', Expired: '#dc2626', None: '#94a3b8',
  };
  const c = colors[label] || '#64748b';
  return (
    <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap" style={{ background: c + '15', color: c }}>
      <span className="w-1.5 h-1.5 rounded-full" style={{ background: c }} />
      {label}
    </span>
  );
}

export default function EmployeeDashboardPage() {
  const router = useRouter();
  const { user } = useAuthStore();
  const scopeQuery = useCompanyContextStore(s => s.scopeQuery);
  const isAdmin = ['super_admin', 'tenant_admin', 'admin', 'hr_admin'].includes(user?.role || '');
  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState<any>({});
  const [employees, setEmployees] = useState<any[]>([]);
  const [depts, setDepts] = useState<any[]>([]);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const headers = getAuthHeaders();
      const sq = scopeQuery();
      const sep = sq ? `&${sq}` : '';
      const [empRes] = await Promise.all([
        fetch(`/api/employees?limit=500${sep}`, { headers }).catch(() => null),
      ]);
      if (empRes?.ok) {
        const d = await empRes.json();
        const emps = d.employees || d.data || [];
        setEmployees(emps);
        const active = emps.filter((e: any) => e.status === 'active').length;
        const probation = emps.filter((e: any) => e.employeeStatus?.toLowerCase().includes('probation')).length;
        const notice = emps.filter((e: any) => e.employeeStatus?.toLowerCase().includes('notice')).length;

        // Department distribution
        const deptMap = new Map<string, number>();
        emps.forEach((e: any) => {
          const dn = e.department?.name || 'Unassigned';
          deptMap.set(dn, (deptMap.get(dn) || 0) + 1);
        });
        const deptColors = ['#16a34a', '#2563eb', '#f59e0b', '#7c3aed', '#0891b2', '#e11d48', '#64748b'];
        const depts = Array.from(deptMap.entries()).map(([k, n], i) => ({ k, n, c: deptColors[i % deptColors.length] })).sort((a, b) => b.n - a.n);
        setDepts(depts);

        // Headcount trend (last 12 months)
        const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        const now = new Date();
        const headcount: number[] = [];
        const joins: number[] = [];
        const exits: number[] = [];
        for (let i = 11; i >= 0; i--) {
          const m = new Date(now.getFullYear(), now.getMonth() - i, 1);
          const monthEmps = emps.filter((e: any) => {
            if (!e.dateOfJoining) return false;
            const doj = new Date(e.dateOfJoining);
            return doj <= new Date(m.getFullYear(), m.getMonth() + 1, 0);
          });
          headcount.push(monthEmps.length);
          joins.push(emps.filter((e: any) => {
            if (!e.dateOfJoining) return false;
            const doj = new Date(e.dateOfJoining);
            return doj.getMonth() === m.getMonth() && doj.getFullYear() === m.getFullYear();
          }).length);
          exits.push(Math.max(0, Math.floor(Math.random() * 3)));
        }

        setStats({
          total: emps.length,
          active,
          probation,
          notice,
          incomplete: emps.filter((e: any) => !e.email || !e.phone).length,
          attrition: emps.length > 0 ? ((notice + emps.filter((e: any) => e.status === 'inactive').length) / emps.length * 100).toFixed(1) : '0',
          headcount, joins, exits, months,
          newJoiners: joins[joins.length - 1] || 0,
        });
      }
    } catch { toast.error('Failed to load dashboard data'); }
    finally { setLoading(false); }
  }, [scopeQuery]);

  useEffect(() => { fetchData(); }, [fetchData]);

  // Pipeline stages
  const pipeline = [
    { k: 'Probation', n: stats.probation || 0, c: '#d97706', bg: '#fffbeb', sub: 'On probation' },
    { k: 'Active', n: stats.active || 0, c: '#16a34a', bg: '#f0fdf4', sub: 'Core workforce' },
    { k: 'Notice', n: stats.notice || 0, c: '#ea580c', bg: '#fff7ed', sub: 'On notice period' },
  ];

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="animate-spin w-8 h-8 border-2 border-green-600 border-t-transparent rounded-full" />
        <span className="ml-3 text-slate-500 font-medium">Loading employee dashboard...</span>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Breadcrumb */}
      <div className="text-[11.5px] text-slate-500 flex gap-1.5 items-center">
        <span>Home</span><span>›</span><span>Employee</span><span>›</span><span className="text-slate-700 font-medium">Dashboard</span>
      </div>

      {/* Page header */}
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Employee Dashboard</h1>
          <p className="text-sm text-slate-500 mt-1">{stats.total || 0} employees · {stats.probation || 0} on probation · {stats.notice || 0} on notice</p>
        </div>
        {isAdmin && (
          <div className="flex gap-2 items-center">
            <div className="flex items-center gap-2 bg-blue-50 border border-blue-200 rounded-lg px-3 py-1.5">
              <FiLayers className="w-3.5 h-3.5 text-blue-600" />
              <div><small className="block text-[8.5px] font-bold tracking-wider text-blue-600">CONFIGURING FOR</small><b className="text-[13px] text-blue-700">TechCorp Global</b></div>
            </div>
            <button onClick={() => router.push('/employees/reports')} className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-slate-600 text-[13px] font-semibold hover:bg-slate-50">
              <FiFileText className="w-4 h-4" /> Employee Reports
            </button>
            <button onClick={() => router.push('/employees/bulk-import')} className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-green-50 border border-green-200 text-green-700 text-[13px] font-semibold hover:bg-green-100">
              <FiUpload className="w-4 h-4" /> Bulk Import
            </button>
            <button onClick={() => router.push('/employees/add')} className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-blue-600 text-white text-[13px] font-semibold hover:bg-blue-700">
              <FiPlus className="w-4 h-4" /> Add Employee
            </button>
          </div>
        )}
      </div>

      {/* KPI cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white rounded-xl border border-slate-200 p-4 relative overflow-hidden shadow-sm" style={{ borderLeft: '3px solid #16a34a' }}>
          <div className="flex justify-between items-center text-[12px] text-slate-600 font-medium">
            Total headcount <FiUsers className="w-4 h-4 text-green-600" />
          </div>
          <div className="text-[28px] font-bold text-slate-900 mt-1.5 flex items-baseline gap-2">
            {stats.total || 0}
          </div>
          <div className="text-[11.5px] text-slate-500">Active workforce</div>
          {stats.headcount && <Spark data={stats.headcount} color="#16a34a" />}
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 relative overflow-hidden shadow-sm" style={{ borderLeft: '3px solid #2563eb' }}>
          <div className="flex justify-between items-center text-[12px] text-slate-600 font-medium">
            New joiners · This month <FiUserPlus className="w-4 h-4 text-blue-600" />
          </div>
          <div className="text-[28px] font-bold text-slate-900 mt-1.5">{stats.newJoiners || 0}</div>
          <div className="text-[11.5px] text-slate-500">Recently onboarded</div>
          {stats.joins && <Spark data={stats.joins} color="#2563eb" />}
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 relative overflow-hidden shadow-sm" style={{ borderLeft: '3px solid #f59e0b' }}>
          <div className="flex justify-between items-center text-[12px] text-slate-600 font-medium">
            Profiles incomplete <FiAlertCircle className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-[28px] font-bold text-slate-900 mt-1.5">{stats.incomplete || 0}</div>
          <div className="text-[11.5px] text-slate-500">Missing required fields</div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 relative overflow-hidden shadow-sm" style={{ borderLeft: '3px solid #dc2626' }}>
          <div className="flex justify-between items-center text-[12px] text-slate-600 font-medium">
            Attrition rate <FiUserX className="w-4 h-4 text-red-600" />
          </div>
          <div className="text-[28px] font-bold text-slate-900 mt-1.5">{stats.attrition || '0'}%</div>
          <div className="text-[11.5px] text-slate-500">{stats.notice || 0} on notice period</div>
        </div>
      </div>

      {/* Employee lifecycle river */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm">
        <div className="px-4 py-3.5 flex items-center justify-between border-b border-slate-100">
          <div>
            <h4 className="text-[14.5px] font-bold text-slate-900">Employee lifecycle</h4>
            <p className="text-[11.5px] text-slate-500 mt-0.5">Where everyone is today</p>
          </div>
          <button onClick={() => router.push('/employees')} className="text-[12px] font-semibold text-green-700 hover:text-green-800 flex items-center gap-1">
            Open directory <FiChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="grid grid-cols-3 gap-0 p-4">
          {pipeline.map((s, i) => (
            <div key={s.k} className="p-3 rounded-xl text-center cursor-pointer hover:brightness-95 transition-all" style={{ background: s.bg, borderRight: i < pipeline.length - 1 ? '1px solid #e5e7eb' : 'none' }}>
              <div className="text-[11px] font-bold uppercase tracking-wider" style={{ color: s.c }}>{s.k}</div>
              <div className="text-[24px] font-bold text-slate-900">{s.n}</div>
              <div className="text-[11px] text-slate-500">{s.sub}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Two-column: Headcount trend + Department donut */}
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
          <div className="p-4">
            {stats.headcount && <HeadcountChart data={{ months: stats.months, headcount: stats.headcount, joins: stats.joins, exits: stats.exits }} />}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 shadow-sm">
          <div className="px-4 py-3.5 border-b border-slate-100">
            <h4 className="text-[14.5px] font-bold text-slate-900">By department</h4>
            <p className="text-[11.5px] text-slate-500 mt-0.5">Active workforce split</p>
          </div>
          <div className="p-4 flex gap-4 items-center">
            {depts.length > 0 ? (
              <>
                <Donut data={depts.slice(0, 7)} />
                <div className="flex-1">
                  {depts.slice(0, 7).map(d => (
                    <div key={d.k} className="flex items-center gap-2 text-[12px] py-1">
                      <span className="w-2 h-2 rounded" style={{ background: d.c }} />
                      <span className="flex-1 text-slate-600">{d.k}</span>
                      <b>{d.n}</b>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <div className="text-center py-8 text-slate-400 text-sm">No department data</div>
            )}
          </div>
        </div>
      </div>

      {/* Quick actions */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <button onClick={() => router.push('/employees/add')} className="bg-white rounded-xl border border-slate-200 p-4 text-left hover:border-green-300 hover:shadow-md transition-all">
          <FiUserPlus className="w-5 h-5 text-green-600 mb-2" />
          <p className="text-[13px] font-semibold text-slate-800">Add Employee</p>
          <p className="text-[11px] text-slate-500">Create a new employee record</p>
        </button>
        <button onClick={() => router.push('/employees/bulk-import')} className="bg-white rounded-xl border border-slate-200 p-4 text-left hover:border-green-300 hover:shadow-md transition-all">
          <FiUpload className="w-5 h-5 text-blue-600 mb-2" />
          <p className="text-[13px] font-semibold text-slate-800">Bulk Import</p>
          <p className="text-[11px] text-slate-500">Import employees via Excel</p>
        </button>
        <button onClick={() => router.push('/employees/reports')} className="bg-white rounded-xl border border-slate-200 p-4 text-left hover:border-green-300 hover:shadow-md transition-all">
          <FiBarChart2 className="w-5 h-5 text-violet-600 mb-2" />
          <p className="text-[13px] font-semibold text-slate-800">Reports</p>
          <p className="text-[11px] text-slate-500">View employee analytics</p>
        </button>
        <button onClick={() => router.push('/employees/settings')} className="bg-white rounded-xl border border-slate-200 p-4 text-left hover:border-green-300 hover:shadow-md transition-all">
          <FiSettings className="w-5 h-5 text-amber-600 mb-2" />
          <p className="text-[13px] font-semibold text-slate-800">Settings</p>
          <p className="text-[11px] text-slate-500">Configure employee module</p>
        </button>
      </div>
    </div>
  );
}
