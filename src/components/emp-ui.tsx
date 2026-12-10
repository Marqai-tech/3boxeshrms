'use client';
import React, { useState, useEffect } from 'react';
export function getAuthHeaders(): Record<string, string> {
  const t = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) };
}
// Returns the company-switcher scope query string (e.g. "tenantId=xxx&companyId=yyy")
// for the current role. Append to API URLs so pages respect the selected company.
export function scopeQuery(): string {
  if (typeof window === 'undefined') return '';
  try {
    const raw = localStorage.getItem('tb_company_ctx_v3');
    if (!raw) return '';
    const parsed = JSON.parse(raw);
    const st = parsed?.state;
    if (!st) return '';
    const r = (st.role || 'employee').toLowerCase();
    const p = new URLSearchParams();
    if (r === 'super_admin') {
      if (st.selectedTenantId) p.set('tenantId', st.selectedTenantId);
      if (st.selectedCompanyId) p.set('companyId', st.selectedCompanyId);
    } else if (r === 'tenant_admin' || r === 'ceo') {
      if (st.selectedTenantId) p.set('tenantId', st.selectedTenantId);
      if (st.selectedCompanyId) p.set('companyId', st.selectedCompanyId);
    } else {
      if (st.selectedCompanyId) p.set('companyId', st.selectedCompanyId);
    }
    return p.toString();
  } catch { return ''; }
}
// Builds a scoped API URL: appends the company-switcher params to the path.
export function apiUrl(path: string): string {
  const sq = scopeQuery();
  if (!sq) return path;
  return path + (path.includes('?') ? '&' : '?') + sq;
}
export function toast(msg: string, tone: 'green' | 'red' | 'blue' = 'green') {
  if (typeof window !== 'undefined') { import('react-hot-toast').then(t => { if (tone === 'red') t.default.error(msg); else if (tone === 'blue') t.default(msg, { icon: 'ℹ' }); else t.default.success(msg); }); }
}

// ─── Company options hook ───
// Fetches departments, branches, designations from their APIs.
// Used by employee module pages to populate dropdowns dynamically
// instead of using hardcoded arrays.
export function useCompanyOptions() {
  const [departments, setDepartments] = useState<string[]>([]);
  const [branches, setBranches] = useState<string[]>([]);
  const [designations, setDesignations] = useState<string[]>([]);
  const [grades, setGrades] = useState<string[]>([]);

  useEffect(() => {
    const h = getAuthHeaders();
    // Departments
    fetch(apiUrl('/api/departments?limit=200'), { headers: h })
      .then(r => r.json()).then(d => {
        const list = d.data || d.departments || [];
        setDepartments(list.map((x: any) => x.name || x.title || '').filter(Boolean));
      }).catch(() => {});
    // Branches
    fetch(apiUrl('/api/branches?limit=200'), { headers: h })
      .then(r => r.json()).then(d => {
        const list = d.data || d.branches || [];
        setBranches(list.map((x: any) => x.name || x.title || '').filter(Boolean));
      }).catch(() => {});
    // Designations
    fetch(apiUrl('/api/designations?limit=500'), { headers: h })
      .then(r => r.json()).then(d => {
        const list = d.data || d.designations || [];
        const titles = list.map((x: any) => x.title || x.name || '').filter(Boolean);
        setDesignations(titles);
        // Grades are derived from designation.grade field
        const gradeSet = new Set<string>();
        list.forEach((x: any) => { if (x.grade) gradeSet.add(x.grade); });
        setGrades(Array.from(gradeSet));
      }).catch(() => {});
  }, []);

  return { departments, branches, designations, grades };
}

// ─── Employee options hook ───
// Fetches employees from the API and derives:
//  - empOptions: ["Name · EMP001", ...] for employee picker dropdowns
//  - managers: ["Manager Name", ...] for reporting-manager dropdowns
//  - employees: the raw API response for any custom mapping
// All scoped to the selected company via apiUrl().
export function useEmployeeOptions() {
  const [empOptions, setEmpOptions] = useState<string[]>([]);
  const [managers, setManagers] = useState<string[]>([]);
  const [employees, setEmployees] = useState<any[]>([]);

  useEffect(() => {
    fetch(apiUrl('/api/employees?limit=500'), { headers: getAuthHeaders() })
      .then(r => r.json()).then(d => {
        const list = d.employees || d.data || [];
        setEmployees(list);
        setEmpOptions(list.map((e: any) =>
          `${(e.firstName || '').trim()} ${(e.lastName || '').trim()}`.trim() + ' · ' + (e.employeeId || e.id || '')
        ).filter((x: string) => !x.startsWith(' · ')));
        // Managers = employees who have direct reports OR management role
        const mgrSet = new Set<string>();
        list.forEach((e: any) => {
          const role = e.user?.role || '';
          if (['manager', 'admin', 'hr_admin', 'tenant_admin', 'super_admin', 'ceo'].includes(role) || e.isManagement) {
            const name = `${(e.firstName || '').trim()} ${(e.lastName || '').trim()}`.trim();
            if (name) mgrSet.add(name);
          }
        });
        // Also include anyone who appears as a reportingManager
        list.forEach((e: any) => {
          if (e.reportingManager) {
            const name = `${(e.reportingManager.firstName || '').trim()} ${(e.reportingManager.lastName || '').trim()}`.trim();
            if (name) mgrSet.add(name);
          }
        });
        setManagers(Array.from(mgrSet));
      }).catch(() => {});
  }, []);

  return { empOptions, managers, employees };
}

// ─── Company info hook ───
// Returns the current company name and ID from the company switcher.
// Used to pre-fill forms (e.g. Add Employee's Legal Entity field).
export function useCompanyInfo() {
  const [companyName, setCompanyName] = useState<string>('');
  const [companyId, setCompanyId] = useState<string>('');
  const [tenantId, setTenantId] = useState<string>('');

  useEffect(() => {
    try {
      const raw = localStorage.getItem('tb_company_ctx_v3');
      if (!raw) return;
      const st = JSON.parse(raw)?.state;
      if (!st) return;
      setCompanyId(st.selectedCompanyId || st.ownCompanyId || '');
      setTenantId(st.selectedTenantId || st.tenantId || '');
      // Company name from the tenant or company object
      const name = st.ownCompany?.name || st.tenant?.name || '';
      setCompanyName(name);
    } catch {}
  }, []);

  return { companyName, companyId, tenantId };
}
const IP: Record<string, string> = {
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2|M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z|M22 21v-2a4 4 0 0 0-3-3.87|M16 3.13a4 4 0 0 1 0 7.75',
  user: 'M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2|M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  userPlus: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2|M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z|M19 8v6|M22 11h-6',
  userCheck: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2|M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z|M16 11l2 2 4-4',
  userMinus: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2|M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z|M22 11h-6',
  userX: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2|M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z|M17 8l5 5|M22 8l-5 5',
  rejoin: 'M3 12a9 9 0 1 0 3-6.7L3 8|M3 3v5h5|M12 8v4l3 2',
  file: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z|M14 2v6h6|M16 13H8|M16 17H8|M10 9H8',
  edit: 'M12 20h9|M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4|M16 17l5-5-5-5|M21 12H9',
  list: 'M8 6h13|M8 12h13|M8 18h13|M3 6h.01|M3 12h.01|M3 18h.01',
  briefcase: 'M20 7H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2z|M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16',
  dashboard: 'M3 3h7v9H3z|M14 3h7v5h-7z|M14 12h7v9h-7z|M3 16h7v5H3z',
  inbox: 'M22 12h-6l-2 3h-4l-2-3H2|M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z',
  clock: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z|M12 6v6l4 2',
  transfer: 'M17 3l4 4-4 4|M3 7h18|M7 21l-4-4 4-4|M21 17H3',
  org: 'M9 2h6v6H9z|M2 16h6v6H2z|M16 16h6v6h-6z|M5 16v-4h14v4|M12 8v4',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z|M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
  sliders: 'M4 21v-7|M4 10V3|M12 21v-9|M12 8V3|M20 21v-5|M20 12V3|M1 14h6|M9 8h6|M17 16h6',
  upload: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4|M17 8l-5-5-5 5|M12 3v12',
  download: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4|M7 10l5 5 5-5|M12 15V3',
  workflow: 'M3 3h6v6H3z|M15 15h6v6h-6z|M6 9v3a3 3 0 0 0 3 3h6',
  chart: 'M3 3v18h18|M8 17V11|M13 17V7|M18 17v-4',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z|M21 21l-4.35-4.35',
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9|M13.73 21a2 2 0 0 1-3.46 0',
  mail: 'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z|M22 6l-10 7L2 6',
  chat: 'M21 11.5a8.4 8.4 0 0 1-9 8.4 8.5 8.5 0 0 1-3.8-.9L3 21l1.9-5.7A8.5 8.5 0 1 1 21 11.5z',
  down: 'M6 9l6 6 6-6', left: 'M15 18l-6-6 6-6', right: 'M9 18l6-6-6-6',
  plus: 'M12 5v14|M5 12h14', x: 'M18 6L6 18|M6 6l12 12', check: 'M20 6L9 17l-5-5',
  filter: 'M22 3H2l8 9.46V19l4 2v-8.54z',
  trash: 'M3 6h18|M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6|M10 11v6|M14 11v6|M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2',
  eye: 'M1 12s4-8 11-8 11 8 11 8-4 8-11 8S1 12 1 12z|M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  calendar: 'M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z|M16 2v4|M8 2v4|M3 10h18',
  building: 'M4 22V4a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v18|M2 22h20|M9 6h1|M14 6h1|M9 10h1|M14 10h1|M9 14h1|M14 14h1|M10 22v-4h4v4',
  shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
  grid: 'M3 3h7v7H3z|M14 3h7v7h-7z|M14 14h7v7h-7z|M3 14h7v7H3z',
  more: 'M12 12h.01|M19 12h.01|M5 12h.01',
  menu: 'M3 12h18|M3 6h18|M3 18h18',
  expand: 'M15 3h6v6|M9 21H3v-6|M21 3l-7 7|M3 21l7-7',
  paperclip: 'M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48',
  info: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z|M12 16v-4|M12 8h.01',
  alert: 'M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z|M12 9v4|M12 17h.01',
  sparkle: 'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z',
  trend: 'M23 6l-9.5 9.5-5-5L1 18|M17 6h6v6',
  phone: 'M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z',
  cake: 'M20 21v-8a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8|M4 16s.5-1 2-1 2.5 2 4 2 2.5-2 4-2 2.5 2 4 2 2-1 2-1|M2 21h20|M7 8v3|M12 8v3|M17 8v3',
  drag: 'M9 5h.01|M9 12h.01|M9 19h.01|M15 5h.01|M15 12h.01|M15 19h.01',
  zoomIn: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z|M21 21l-4.35-4.35|M11 8v6|M8 11h6',
  zoomOut: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z|M21 21l-4.35-4.35|M8 11h6',
  lock: 'M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z|M7 11V7a5 5 0 0 1 10 0v4',
  key: 'M21 2l-2 2|M15.5 7.5l3 3L22 7l-3-3|M11.39 11.61a5.5 5.5 0 1 1-7.78 7.78 5.5 5.5 0 0 1 7.78-7.78z|M11.4 11.6L19 4',
  laptop: 'M4 5h16v11H4z|M2 20h20',
  send: 'M22 2L11 13|M22 2l-7 20-4-9-9-4z',
  hourglass: 'M5 22h14|M5 2h14|M17 22v-4.17a2 2 0 0 0-.59-1.42L12 12l-4.41 4.41A2 2 0 0 0 7 17.83V22|M7 2v4.17a2 2 0 0 0 .59 1.42L12 12l4.41-4.41A2 2 0 0 0 17 6.17V2',
  idcard: 'M3 5h18v14H3z|M7 10a2 2 0 1 0 4 0 2 2 0 0 0-4 0|M5.5 16c.5-1.5 1.8-2 3.5-2s3 .5 3.5 2|M15 10h3|M15 14h3',
  refresh: 'M23 4v6h-6|M1 20v-6h6|M3.51 9a9 9 0 0 1 14.85-3.36L23 10|M1 14l4.64 4.36A9 9 0 0 0 20.49 15',
  link: 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71|M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71',
  camera: 'M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z|M12 9a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
};
export function Icon({ name, size = 16, stroke = 1.8, style, className }: any) {
  const d = (IP[name] || IP.file).split('|');
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" style={style} className={className}>{d.map((p: string, i: number) => <path key={i} d={p} />)}</svg>;
}
const AVC = ['#16a34a', '#0ea5e9', '#8b5cf6', '#f59e0b', '#ef4444', '#14b8a6', '#ec4899', '#6366f1'];
export function Avatar({ name, size = 30 }: any) {
  const s = name || '?'; const ini = s.split(' ').map((x: string) => x[0]).slice(0, 2).join('').toUpperCase();
  const c = AVC[s.charCodeAt(0) % AVC.length];
  return <span className="av" style={{ width: size, height: size, fontSize: size * 0.38, background: c + '1f', color: c }}>{ini}</span>;
}
export function Badge({ tone = 'gray', children }: any) { return <span className={`badge b-${tone}`}>{children}</span>; }
const ST: Record<string, string> = { Active: 'green', Probation: 'amber', 'Notice Period': 'red', Pending: 'amber', Approved: 'green', Rejected: 'red', Draft: 'gray', Completed: 'green', Scheduled: 'blue', 'In Review': 'blue', Extended: 'purple', Confirmed: 'green', Inactive: 'gray' };
export function Status({ s }: any) { return <Badge tone={ST[s] || 'gray'}>{s}</Badge>; }
export function Btn({ variant = 'default', icon, children, small, ...p }: any) { return <button className={`btn btn-${variant} ${small ? 'btn-sm' : ''}`} {...p}>{icon && <Icon name={icon} size={small ? 13 : 15} />}{children}</button>; }
export function PageHeader({ icon, title, sub, actions }: any) { return <div className="ph"><div><h1>{icon && <span className="ph-ic"><Icon name={icon} size={20} /></span>}{title}</h1>{sub && <p>{sub}</p>}</div><div className="ph-act">{actions}</div></div>; }
export function Card({ title, sub, actions, children, pad = true, className = '', style }: any) { return <div className={`card ${className}`} style={style}>{(title || actions) && <div className="card-h"><div><h3>{title}</h3>{sub && <p>{sub}</p>}</div><div className="row g8">{actions}</div></div>}<div className={pad ? 'card-b' : ''}>{children}</div></div>; }
export function Field({ label, req, hint, span = 1, children }: any) { return <label className="field" style={{ gridColumn: `span ${span}` }}><span className="lbl">{label}{req && <em>*</em>}</span>{children}{hint && <span className="hint">{hint}</span>}</label>; }
export const Input = (p: any) => <input className="inp" {...p} />;
export const Textarea = (p: any) => <textarea className="inp" rows={p.rows || 3} {...p} />;
export function Select({ options = [], placeholder = 'Select', ...p }: any) { return <div className="sel"><select className="inp" defaultValue={p.defaultValue ?? ''} {...p}><option value="" disabled>{placeholder}</option>{options.map((o: string) => <option key={o} value={o}>{o}</option>)}</select><Icon name="down" size={14} /></div>; }
export function Grid({ cols = 3, children, gap = 16 }: any) { return <div className="fgrid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0,1fr))`, gap }}>{children}</div>; }
export function Section({ title, sub, children, right }: any) { return <div className="fsec"><div className="fsec-h"><div><h4>{title}</h4>{sub && <p>{sub}</p>}</div>{right}</div>{children}</div>; }
export function Toggle({ on: init = false, label, sub }: any) { const [on, set] = useState(init); return <div className="tgl-row" onClick={() => set(!on)}><div><div className="tgl-l">{label}</div>{sub && <div className="tgl-s">{sub}</div>}</div><span className={`tgl ${on ? 'on' : ''}`}><i /></span></div>; }
export function Check({ label, def = false }: any) { const [on, set] = useState(def); return <span className="chk" onClick={() => set(!on)}><span className={`cbx ${on ? 'on' : ''}`}>{on && <Icon name="check" size={11} stroke={3} />}</span>{label}</span>; }
export function Radio({ options, def }: any) { const [v, set] = useState(def ?? options[0]); return <div className="radios">{options.map((o: string) => <span key={o} className={`rad ${v === o ? 'on' : ''}`} onClick={() => set(o)}><i />{o}</span>)}</div>; }
export function Tabs({ tabs, value, onChange }: any) { return <div className="tabs">{tabs.map((t: any) => { const [k, n] = Array.isArray(t) ? t : [t]; return <button key={k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>{k}{n != null && <span>{n}</span>}</button>; })}</div>; }
export function CountUp({ to, dur = 900 }: any) { const [v, set] = useState(0); useEffect(() => { let s: any = null, raf: any; const f = (t: number) => { if (s == null) s = t; const p = Math.min(1, (t - s) / dur); set(Math.round(to * (1 - Math.pow(1 - p, 3)))); if (p < 1) raf = requestAnimationFrame(f); }; raf = requestAnimationFrame(f); return () => cancelAnimationFrame(raf); }, [to]); return <>{v.toLocaleString('en-IN')}</>; }
export function Stat({ label, value, tone = 'gray', sub }: any) { const num = typeof value === 'number' ? value : (/^\d+$/.test(String(value)) ? +value : null); return <div className={`stat st-${tone}`}><span>{label}</span><b>{num != null ? <CountUp to={num} /> : value}</b>{sub && <small>{sub}</small>}</div>; }
export function Modal({ open, onClose, title, sub, children, footer, w = 560 }: any) { if (!open) return null; return <div className="mdl-bg" onClick={onClose}><div className="mdl" style={{ width: w }} onClick={(e: any) => e.stopPropagation()}><div className="card-h"><div><h3>{title}</h3>{sub && <p>{sub}</p>}</div><Btn small variant="ghost" icon="x" onClick={onClose} /></div><div className="card-b">{children}</div>{footer && <div className="mdl-f">{footer}</div>}</div></div>; }
export function LockedInput({ value, hint }: any) { return <div className="locked" title={hint || 'System-generated'}><Icon name="lock" size={13} /><span>{value}</span></div>; }
export function Table({ cols, rows, onRow }: any) { return <div className="tbl-wrap"><table className="tbl"><thead><tr>{cols.map((c: any) => <th key={c.k} style={{ width: c.w, textAlign: c.align }}>{c.h}</th>)}</tr></thead><tbody>{rows.map((r: any, i: number) => <tr key={i} onClick={onRow ? () => onRow(r) : undefined} className={onRow ? 'click' : ''}>{cols.map((c: any) => <td key={c.k} style={{ textAlign: c.align }}>{c.r ? c.r(r) : r[c.k]}</td>)}</tr>)}</tbody></table></div>; }
export function EmpCell({ e }: any) { const name = e.name || `${e.firstName || ''} ${e.lastName || ''}`.trim() || '—'; const id = e.id || e.employeeId || e.employeeCode || ''; const desig = e.desig || e.designation?.title || e.designation || ''; return <div className="row g10"><Avatar name={name} /><div><div className="strong">{name}</div><div className="muted xs">{id}{desig ? ` · ${desig}` : ''}</div></div></div>; }
export function Dropzone({ label = 'Drag & drop files or browse', sub = 'PDF, JPG, PNG up to 5 MB' }: any) { return <div className="dz"><Icon name="upload" size={20} /><div><b>{label}</b><span>{sub}</span></div></div>; }
export function SearchBox({ placeholder = 'Search…', w = 260, value, onChange }: any) { return <div className="sbox" style={{ width: w }}><Icon name="search" size={14} /><input placeholder={placeholder} value={value} onChange={onChange} /></div>; }
export function FormFooter({ primary = 'Submit', secondary = 'Save as Draft', note, onCancel, onSubmit }: any) { return <div className="ffoot"><span className="muted xs">{note || <>Fields marked <em className="req">*</em> are mandatory</>}</span><div className="row g8">{onCancel && <Btn onClick={onCancel}>Cancel</Btn>}<Btn>{secondary}</Btn><Btn variant="primary" icon="check" onClick={onSubmit}>{primary}</Btn></div></div>; }
export function Timeline({ items }: any) { return <div className="tl">{items.map((it: any, i: number) => <div key={i} className={`tl-i ${it.state || ''}`}><i /><div><div className="strong sm">{it.t}</div><div className="muted xs">{it.s}</div></div></div>)}</div>; }
