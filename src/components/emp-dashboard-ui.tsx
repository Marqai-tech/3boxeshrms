'use client';
import React, { useState, useEffect } from 'react';
export function getAuthHeaders(): Record<string, string> {
  const t = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) };
}
export function scopeQuery(): string {
  if (typeof window === 'undefined') return '';
  try {
    const raw = localStorage.getItem('tb_company_ctx_v3');
    if (!raw) return '';
    const st = JSON.parse(raw)?.state; if (!st) return '';
    const r = (st.role || 'employee').toLowerCase(); const p = new URLSearchParams();
    if (r === 'super_admin' || r === 'tenant_admin' || r === 'ceo') {
      if (st.selectedTenantId) p.set('tenantId', st.selectedTenantId);
      if (st.selectedCompanyId) p.set('companyId', st.selectedCompanyId);
    } else { if (st.selectedCompanyId) p.set('companyId', st.selectedCompanyId); }
    return p.toString();
  } catch { return ''; }
}
export function apiUrl(path: string): string {
  const sq = scopeQuery();
  if (!sq) return path;
  return path + (path.includes('?') ? '&' : '?') + sq;
}
export function toast(msg: string) { if (typeof window !== 'undefined') { import('react-hot-toast').then(t => t.default.success(msg)); } }
const IC: Record<string, React.ReactNode> = {
  grid: <><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></>,
  users: <><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></>,
  user: <><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></>,
  userPlus: <><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6M22 11h-6"/></>,
  userCheck: <><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="m16 11 2 2 4-4"/></>,
  userX: <><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="m17 8 5 5M22 8l-5 5"/></>,
  refresh: <><path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M21 3v5h-5M21 12a9 9 0 0 1-15 6.7L3 16"/><path d="M3 21v-5h5"/></>,
  inbox: <><path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/></>,
  logout: <><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5M21 12H9"/></>,
  list: <><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></>,
  briefcase: <><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/></>,
  hourglass: <><path d="M5 22h14M5 2h14M17 22v-4.17a2 2 0 0 0-.59-1.42L12 12l-4.41 4.41A2 2 0 0 0 7 17.83V22M7 2v4.17a2 2 0 0 0 .59 1.42L12 12l4.41-4.41A2 2 0 0 0 17 6.17V2"/></>,
  arrows: <><path d="m16 3 4 4-4 4M20 7H4M8 21l-4-4 4-4M4 17h16"/></>,
  org: <><rect x="9" y="2" width="6" height="5" rx="1"/><rect x="2" y="17" width="6" height="5" rx="1"/><rect x="16" y="17" width="6" height="5" rx="1"/><path d="M12 7v5M5 17v-2a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v2"/></>,
  settings: <><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></>,
  sliders: <><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/></>,
  upload: <><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5M12 3v12"/></>,
  workflow: <><rect x="3" y="3" width="8" height="8" rx="2"/><path d="M7 11v4a2 2 0 0 0 2 2h4"/><rect x="13" y="13" width="8" height="8" rx="2"/></>,
  file: <><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z"/><path d="M14 2v4a2 2 0 0 0 2 2h4M16 13H8M16 17H8M10 9H8"/></>,
  chart: <><path d="M3 3v18h18"/><path d="M18 17V9M13 17V5M8 17v-3"/></>,
  search: <><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></>,
  bell: <><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></>,
  mail: <><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/></>,
  menu: <><path d="M4 6h16M4 12h16M4 18h16"/></>,
  expand: <><path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/></>,
  sparkles: <><path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3z"/></>,
  chevDown: <path d="m6 9 6 6 6-6"/>, chevRight: <path d="m9 18 6-6-6-6"/>, chevLeft: <path d="m15 18-6-6 6-6"/>,
  plus: <path d="M12 5v14M5 12h14"/>, check: <path d="M20 6 9 17l-5-5"/>, x: <path d="M18 6 6 18M6 6l12 12"/>,
  key: <><circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6M15.5 7.5l3 3L22 7l-3-3"/></>,
  lock: <><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></>,
  shield: <><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/></>,
  eye: <><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7"/><circle cx="12" cy="12" r="3"/></>,
  eyeOff: <><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68M6.61 6.61A13.53 13.53 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61M2 2l20 20"/></>,
  copy: <><rect x="8" y="8" width="14" height="14" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></>,
  pen: <><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/></>,
  calendar: <><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></>,
  cake: <><path d="M20 21v-8a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8M4 16s.5-1 2-1 2.5 2 4 2 2.5-2 4-2 2.5 2 4 2 2-1 2-1M2 21h20M7 8v3M12 8v3M17 8v3"/></>,
  award: <><circle cx="12" cy="8" r="6"/><path d="M15.48 12.89 17 22l-5-3-5 3 1.52-9.11"/></>,
  mapPin: <><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/></>,
  building: <><rect x="4" y="2" width="16" height="20" rx="2"/><path d="M9 22v-4h6v4M8 6h.01M16 6h.01M12 6h.01M12 10h.01M12 14h.01M16 10h.01M16 14h.01M8 10h.01M8 14h.01"/></>,
  phone: <><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92"/></>,
  idcard: <><rect x="2" y="5" width="20" height="14" rx="2"/><circle cx="8" cy="12" r="2"/><path d="M5 16c.5-1.2 1.6-2 3-2s2.5.8 3 2M14 10h5M14 14h3"/></>,
  send: <><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></>,
  download: <><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5M12 15V3"/></>,
  alert: <><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></>,
  clock: <><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></>,
  more: <><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/></>,
};
export function Icon({ name, size = 16, stroke = 2, style, className }: any) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, ...style }} className={className}>{IC[name] || null}</svg>;
}
const AVC = ['#16a34a', '#2563eb', '#7c3aed', '#d97706', '#0891b2', '#e11d48', '#475569', '#059669'];
function ini(n: string) { return (n || '?').split(' ').filter(Boolean).slice(0, 2).map(s => s[0]).join('').toUpperCase(); }
export function Avatar({ name, size = 32, ring }: any) {
  const c = AVC[(name || '').split('').reduce((a, ch) => a + ch.charCodeAt(0), 0) % AVC.length];
  return <div className="av" style={{ width: size, height: size, background: c, fontSize: size * 0.36, boxShadow: ring ? `0 0 0 3px #fff, 0 0 0 5px ${c}33` : 'none' }}>{ini(name)}</div>;
}
const SS: Record<string, [string, string]> = { Active: ['#15803d', '#dcfce7'], Probation: ['#b45309', '#fef3c7'], Notice: ['#c2410c', '#ffedd5'], Inactive: ['#475569', '#f1f5f9'], Locked: ['#b91c1c', '#fee2e2'], Expired: ['#a16207', '#fef9c3'], None: ['#64748b', '#f1f5f9'] };
export function Pill({ label, tone }: any) { const [c, bg] = SS[tone || label] || ['#334155', '#f1f5f9']; return <span className="pill" style={{ color: c, background: bg }}><i style={{ background: c }} />{label}</span>; }
export const SECTION_NAMES = ['Overview', 'Personal', 'Address', 'Employment', 'Bank', 'Emergency', 'Health', 'Statutory', 'Overseas', 'Experience', 'Documents', 'Policies', 'Company Mapping'];
export function ProfileDNA({ dna, big }: any) {
  return <div className={'dna' + (big ? ' big' : '')} title={`${dna.slice(0, 7).split('').filter((x: string) => x === '1').length}/7 required · ${dna.slice(7).split('').filter((x: string) => x === '1').length}/6 optional`}>{dna.split('').map((b: string, i: number) => <span key={i} className={(i < 7 ? 'req' : 'opt') + (b === '1' ? ' on' : '') + (i === 7 ? ' gap' : '')} title={SECTION_NAMES[i]} />)}</div>;
}
export function Field({ label, req, hint, children, span }: any) { return <label className="field" style={span ? { gridColumn: `span ${span}` } : null}><span className="flabel">{label}{req && <b>*</b>}</span>{children}{hint && <span className="fhint">{hint}</span>}</label>; }
export function Input(props: any) { return <input className="inp" {...props} />; }
export function Select({ options, ...p }: any) { return <div className="selwrap"><select className="inp" {...p}>{options.map((o: string) => <option key={o}>{o}</option>)}</select><Icon name="chevDown" size={14} /></div>; }
export function Seg({ value, onChange, options }: any) { return <div className="seg">{options.map((o: any) => { const v = typeof o === 'string' ? o : o.v; return <button key={v} type="button" className={value === v ? 'on' : ''} onClick={() => onChange(v)}>{o.icon && <Icon name={o.icon} size={14} />}{typeof o === 'string' ? o : o.l}</button>; })}</div>; }
export function Toggle({ on, onChange, label, sub }: any) { return <div className="tog-row" onClick={() => onChange(!on)}><div><div className="tog-l">{label}</div>{sub && <div className="tog-s">{sub}</div>}</div><span className={'tog' + (on ? ' on' : '')}><i /></span></div>; }
function genPW(p: any) { const L = 'abcdefghjkmnpqrstuvwxyz', U = 'ABCDEFGHJKLMNPQRSTUVWXYZ', N = '23456789', S = '!@#$%&*?'; const len = p.length || 12; let pools = [L]; if (p.upper) pools.push(U); if (p.number) pools.push(N); if (p.symbol) pools.push(S); const rnd = (n: number) => { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] % n; }; let out: string[] = pools.map(pool => pool[rnd(pool.length)]); const all = pools.join(''); while (out.length < len) out.push(all[rnd(all.length)]); for (let i = out.length - 1; i > 0; i--) { const j = rnd(i + 1); [out[i], out[j]] = [out[j], out[i]]; } return out.join(''); }
function chkPW(pw: string, p: any) { const rules = [{ k: `At least ${p.length} characters`, ok: pw.length >= p.length }, p.upper && { k: 'One uppercase letter', ok: /[A-Z]/.test(pw) }, p.number && { k: 'One number', ok: /\d/.test(pw) }, p.symbol && { k: 'One special character', ok: /[^A-Za-z0-9]/.test(pw) }, { k: 'No spaces', ok: pw.length > 0 && !/\s/.test(pw) }].filter(Boolean); const passed = rules.filter((r: any) => r.ok).length; let score = pw.length === 0 ? 0 : Math.min(4, Math.round((passed / rules.length) * 3 + (pw.length >= 14 ? 1 : 0))); return { rules, score, valid: rules.every((r: any) => r.ok) }; }
const STR: [string, string][] = [['—', '#cbd5e1'], ['Weak', '#ef4444'], ['Fair', '#f59e0b'], ['Good', '#22c55e'], ['Strong', '#16a34a']];
export function PasswordAssigner({ policy, username, compact, onChange }: any) {
  const [mode, setMode] = useState('auto'); const [pw, setPw] = useState(() => genPW(policy)); const [manual, setManual] = useState(''); const [confirm, setConfirm] = useState(''); const [show, setShow] = useState(false); const [copied, setCopied] = useState(false); const [spin, setSpin] = useState(0);
  const value = mode === 'auto' ? pw : manual; const chk = chkPW(value, policy); const match = mode === 'auto' || (confirm.length > 0 && confirm === manual);
  useEffect(() => { onChange && onChange({ mode, value, valid: chk.valid && match }); }, [mode, value, confirm]);
  const regen = () => { setPw(genPW(policy)); setSpin(s => s + 1); setCopied(false); };
  const copy = () => { navigator.clipboard && navigator.clipboard.writeText(value).catch(() => {}); setCopied(true); setTimeout(() => setCopied(false), 1400); };
  return <div className={'pwa' + (compact ? ' compact' : '')}>
    <Seg value={mode} onChange={setMode} options={[{ v: 'auto', l: 'Auto-generate', icon: 'sparkles' }, { v: 'manual', l: 'Set manually', icon: 'pen' }]} />
    {username && <div className="pwa-user"><Icon name="user" size={14} /><span>Username</span><b>{username}</b></div>}
    {mode === 'auto' ? <div className="pw-vault"><div className="pw-chars" key={spin}>{(show ? pw : pw.replace(/./g, '•')).split('').map((ch, i) => <span key={i} style={{ animationDelay: i * 22 + 'ms' }} className={/[0-9]/.test(ch) ? 'n' : /[^A-Za-z•]/.test(ch) ? 's' : ''}>{ch}</span>)}</div><div className="pw-actions"><button className="icon-btn" type="button" onClick={() => setShow(!show)}><Icon name={show ? 'eyeOff' : 'eye'} /></button><button className="icon-btn" type="button" onClick={copy}>{copied ? <Icon name="check" style={{ color: '#16a34a' }} /> : <Icon name="copy" />}</button><button className="btn btn-soft sm" type="button" onClick={regen}><Icon name="refresh" size={14} />Regenerate</button></div></div>
    : <div className="pw-manual"><Field label="New password" req><div className="inp-icon"><input className="inp" type={show ? 'text' : 'password'} value={manual} onChange={e => setManual(e.target.value)} placeholder="Type a password" /><button type="button" onClick={() => setShow(!show)}><Icon name={show ? 'eyeOff' : 'eye'} /></button></div></Field><Field label="Confirm password" req><input className={'inp' + (confirm && !match ? ' err' : '')} type={show ? 'text' : 'password'} value={confirm} onChange={e => setConfirm(e.target.value)} placeholder="Re-type password" /></Field></div>}
    <div className="pw-meter"><div className="bars">{[1, 2, 3, 4].map(i => <i key={i} style={{ background: chk.score >= i ? STR[chk.score][1] : '#e2e8f0' }} />)}</div><span style={{ color: STR[chk.score][1] }}>{STR[chk.score][0]}</span></div>
    <ul className="pw-rules">{chk.rules.map((r: any) => <li key={r.k} className={r.ok ? 'ok' : ''}><Icon name={r.ok ? 'check' : 'x'} size={12} stroke={3} />{r.k}</li>)}{mode === 'manual' && <li className={match ? 'ok' : ''}><Icon name={match ? 'check' : 'x'} size={12} stroke={3} />Passwords match</li>}</ul>
  </div>;
}
export function Modal({ open, onClose, title, sub, children, footer, width = 560 }: any) { if (!open) return null; return <div className="modal-bg" onClick={onClose}><div className="modal" style={{ width }} onClick={(e: any) => e.stopPropagation()}><div className="modal-h"><div><h3>{title}</h3>{sub && <p>{sub}</p>}</div><button className="icon-btn" onClick={onClose}><Icon name="x" /></button></div><div className="modal-b">{children}</div>{footer && <div className="modal-f">{footer}</div>}</div></div>; }
export function Crumb({ items, go }: any) { return <div className="crumb">{items.map(([l, r]: any, i: number) => <span key={i}>{i > 0 && <Icon name="chevRight" size={13} />}{r ? <button onClick={() => go(r)}>{l}</button> : <b>{l}</b>}</span>)}</div>; }
export function Configuring() { return <button className="btn icon-btn" title="Configure"><Icon name="settings" size={16} /></button>; }
