'use client';

/**
 * Shared UI primitives for the Employee module — converted from the zip's shell.jsx.
 */

import React, { useState } from 'react';

const AV_COLORS = ['#16a34a', '#0ea5e9', '#8b5cf6', '#f59e0b', '#ef4444', '#14b8a6', '#ec4899', '#6366f1'];
export function Avatar({ name, size = 30 }: { name: string; size?: number }) {
  const ini = (name || '?').split(' ').map(s => s[0]).slice(0, 2).join('').toUpperCase();
  const c = AV_COLORS[(name || '?').charCodeAt(0) % AV_COLORS.length];
  return <span className="av" style={{ width: size, height: size, fontSize: size * 0.38, background: c + '1f', color: c }}>{ini}</span>;
}

const STATUS_TONE: Record<string, string> = {
  Active: 'green', Probation: 'amber', 'Notice Period': 'red', Pending: 'amber',
  Approved: 'green', Rejected: 'red', Draft: 'gray', Completed: 'green',
  Scheduled: 'blue', 'In Review': 'blue', Extended: 'purple', Confirmed: 'green', Inactive: 'gray',
};
export function Badge({ tone = 'gray', children }: { tone?: string; children: React.ReactNode }) {
  return <span className={`badge b-${tone}`}>{children}</span>;
}
export function Status({ s }: { s: string }) {
  return <Badge tone={STATUS_TONE[s] || 'gray'}>{s}</Badge>;
}

export function Btn({ variant = 'default', children, small, ...p }: any) {
  return <button className={`btn btn-${variant} ${small ? 'btn-sm' : ''}`} {...p}>{children}</button>;
}

export function PageHeader({ title, sub, actions }: { title: string; sub?: string; actions?: React.ReactNode }) {
  return <div className="ph"><div><h1>{title}</h1>{sub && <p>{sub}</p>}</div><div className="ph-act">{actions}</div></div>;
}

export function Card({ title, sub, actions, children, pad = true, className = '' }: any) {
  return <div className={`card ${className}`}>{(title || actions) && <div className="card-h"><div><h3>{title}</h3>{sub && <p>{sub}</p>}</div><div className="row g8">{actions}</div></div>}<div className={pad ? 'card-b' : ''}>{children}</div></div>;
}

export function Field({ label, req, hint, span = 1, children }: any) {
  return <label className="field" style={{ gridColumn: `span ${span}` }}><span className="lbl">{label}{req && <em>*</em>}</span>{children}{hint && <span className="hint">{hint}</span>}</label>;
}
export const Input = (p: any) => <input className="inp" {...p} />;
export const Textarea = (p: any) => <textarea className="inp" rows={3} {...p} />;
export function Section({ title, children, pad = true }: any) {
  return <div className="card" style={{ padding: pad ? 16 : 0 }}><h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 12, color: '#242424' }}>{title}</h3>{children}</div>;
}
export function Select({ options = [], placeholder = 'Select', ...p }: any) {
  return <div className="sel"><select className="inp" {...p}><option value="" disabled>{placeholder}</option>{options.map((o: string) => <option key={o} value={o}>{o}</option>)}</select></div>;
}

export function Grid({ cols = 3, children }: any) {
  return <div className="fgrid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0,1fr))` }}>{children}</div>;
}

export function Stat({ label, value, tone = 'gray', sub }: { label: string; value: any; tone?: string; sub?: string }) {
  return <div className={`stat st-${tone}`}><span>{label}</span><b>{value}</b>{sub && <small>{sub}</small>}</div>;
}

export function Tabs({ tabs, value, onChange }: any) {
  return <div className="tabs">{tabs.map((t: any) => { const [k, n] = Array.isArray(t) ? t : [t]; return <button key={k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>{k}{n != null && <span>{n}</span>}</button>; })}</div>;
}

export function Modal({ open, onClose, title, sub, children, footer, w = 560 }: any) {
  if (!open) return null;
  return <div className="mdl-bg" onClick={onClose}><div className="mdl" style={{ width: w }} onClick={(e: any) => e.stopPropagation()}><div className="card-h"><div><h3>{title}</h3>{sub && <p>{sub}</p>}</div><Btn small variant="ghost" onClick={onClose}>✕</Btn></div><div className="card-b">{children}</div>{footer && <div className="mdl-f">{footer}</div>}</div></div>;
}

export function Table({ cols, rows, onRow }: any) {
  return <div className="tbl-wrap"><table className="tbl"><thead><tr>{cols.map((c: any) => <th key={c.k} style={{ width: c.w, textAlign: c.align }}>{c.h}</th>)}</tr></thead><tbody>{rows.map((r: any, i: number) => <tr key={i} onClick={onRow ? () => onRow(r) : undefined} className={onRow ? 'click' : ''}>{cols.map((c: any) => <td key={c.k} style={{ textAlign: c.align }}>{c.r ? c.r(r) : r[c.k]}</td>)}</tr>)}</tbody></table></div>;
}

export function EmpCell({ e }: { e: any }) {
  const name = e.name || `${e.firstName || ''} ${e.lastName || ''}`.trim();
  return <div className="row g10"><Avatar name={name} /><div><div className="strong">{name}</div><div className="muted xs">{e.id || e.employeeId} · {e.desig || e.designation?.title || '—'}</div></div></div>;
}

export function SearchBox({ placeholder = 'Search…', w = 260, value, onChange }: any) {
  return <div className="sbox" style={{ width: w }}><input placeholder={placeholder} value={value} onChange={onChange} /></div>;
}

export function FormFooter({ primary = 'Submit', onCancel, onSubmit }: any) {
  return <div className="ffoot"><span className="muted xs">Fields marked <em className="req">*</em> are mandatory</span><div className="row g8"><Btn onClick={onCancel}>Cancel</Btn><Btn variant="primary" onClick={onSubmit}>{primary}</Btn></div></div>;
}

export function Timeline({ items }: { items: Array<{ t: string; s?: string; state?: string }> }) {
  return <div className="tl">{items.map((it, i) => <div key={i} className={`tl-i ${it.state || ''}`}><i /><div><div className="strong sm">{it.t}</div>{it.s && <div className="muted xs">{it.s}</div>}</div></div>)}</div>;
}

export function Dropzone({ label = 'Drag & drop files or browse', sub = 'PDF, JPG, PNG up to 5 MB' }: any) {
  return <div className="dz"><div><b>{label}</b><span>{sub}</span></div></div>;
}
