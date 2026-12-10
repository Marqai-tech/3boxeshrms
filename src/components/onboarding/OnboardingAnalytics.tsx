'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';

type Screen = 'dashboard' | 'list' | 'profile' | 'review' | 'bgv' | 'joining-documents' | 'assets' | 'finance' | 'manager-buddy' | 'training' | 'policies' | 'follow-ups' | 'completion' | 'tasks' | 'templates' | 'settings' | 'reports';
type Point = { label: string; value: number; secondary?: number };
type Task = { id: string; task: string; category: string; status: string; priority?: string; dueDate?: string | null; completedDate?: string | null; createdAt?: string | null; employeeId: string; employee?: { firstName?: string; lastName?: string; employeeId?: string } };
type ProgressRow = { employeeId: string; name: string; code?: string; total: number; completed: number; inProgress: number; pending: number; overdue: number; completionPct: number; nextDue?: { dueDate?: string | null } | null; onboardingCompleted?: boolean };
type Candidate = { documents?: Array<{ status?: string }> };
type Settings = Record<string, unknown>;

const SCREEN_META: Record<Screen, { title: string; chart: string; kind: string; infographic: string }> = {
  dashboard: { title: 'Onboarding progress', chart: 'Employee completion mix', kind: 'donut', infographic: 'Joining journey' },
  list: { title: 'New hire progress', chart: 'Completion by employee', kind: 'ranked', infographic: 'Employee roster' },
  profile: { title: 'Employee journey', chart: 'Task status for this employee', kind: 'segments', infographic: 'Employee profile' },
  review: { title: 'Review readiness', chart: 'Document review funnel', kind: 'funnel', infographic: 'Document review' },
  bgv: { title: 'Verification overview', chart: 'Verification status trend', kind: 'line', infographic: 'Verification shield' },
  'joining-documents': { title: 'Joining documents', chart: 'Agreement status by type', kind: 'columns', infographic: 'Signed documents' },
  assets: { title: 'IT provisioning', chart: 'Provisioning checklist', kind: 'waffle', infographic: 'Devices and access' },
  finance: { title: 'Finance setup', chart: 'Payroll task completion', kind: 'waterfall', infographic: 'Payroll setup' },
  'manager-buddy': { title: 'People support', chart: 'Manager and buddy tasks', kind: 'paired', infographic: 'Manager and buddy' },
  training: { title: 'Learning progress', chart: 'Training completion trend', kind: 'area', infographic: 'Learning path' },
  policies: { title: 'Policy acknowledgement', chart: 'Acknowledgement progress', kind: 'rings', infographic: 'Policy acknowledgement' },
  'follow-ups': { title: 'Follow-up schedule', chart: 'Tasks by due date', kind: 'calendar', infographic: 'Check-in calendar' },
  completion: { title: 'Completion review', chart: 'Employee completion stages', kind: 'stairs', infographic: 'Completion review' },
  tasks: { title: 'Task ownership', chart: 'Open tasks by category', kind: 'treemap', infographic: 'Task board' },
  templates: { title: 'Template coverage', chart: 'Tasks and templates by category', kind: 'grouped', infographic: 'Task templates' },
  settings: { title: 'Workflow configuration', chart: 'Enabled workflow rules', kind: 'matrix', infographic: 'Workflow controls' },
  reports: { title: 'Onboarding trends', chart: 'Assigned and completed tasks', kind: 'dual-line', infographic: 'Report trends' },
};

const COLORS = ['#07966f', '#5275df', '#f0ae43', '#d96072'];
const authHeaders = () => {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
};
const asArray = <T,>(value: unknown): T[] => Array.isArray(value) ? value as T[] : [];
const countBy = <T,>(rows: T[], key: (row: T) => string) => rows.reduce<Record<string, number>>((acc, row) => { const k = key(row) || 'Other'; acc[k] = (acc[k] || 0) + 1; return acc; }, {});

function completedByDay(tasks: Task[]): Point[] {
  const days = Array.from({ length: 7 }, (_, i) => { const date = new Date(); date.setDate(date.getDate() - (6 - i)); date.setHours(0, 0, 0, 0); return date; });
  return days.map(day => {
    const next = new Date(day); next.setDate(next.getDate() + 1);
    return { label: day.toLocaleDateString(undefined, { weekday: 'short' }), value: tasks.filter(t => t.status === 'completed' && t.completedDate && new Date(t.completedDate) >= day && new Date(t.completedDate) < next).length };
  });
}

function getData(screen: Screen, tasks: Task[], progress: ProgressRow[], templates: Array<{ id: string; name?: string; category?: string }>, settings: Settings, extra: unknown, employeeId?: string): Point[] {
  const scopeTasks = employeeId ? tasks.filter(t => t.employeeId === employeeId) : tasks;
  const scopeProgress = employeeId ? progress.filter(r => r.employeeId === employeeId) : progress;
  const countStatuses = (rows: Task[]) => [
    { label: 'Completed', value: rows.filter(t => t.status === 'completed').length },
    { label: 'In progress', value: rows.filter(t => t.status === 'in_progress').length },
    { label: 'Pending', value: rows.filter(t => t.status === 'pending' || t.status === 'submitted').length },
    { label: 'Overdue', value: rows.filter(t => t.status !== 'completed' && t.dueDate && new Date(t.dueDate).getTime() < Date.now()).length },
  ];
  const byCategory = (rows: Task[]) => Object.entries(countBy(rows, t => t.category)).map(([label, value]) => ({ label: label.replaceAll('_', ' '), value }));
  switch (screen) {
    case 'dashboard': {
      const done = scopeProgress.filter(r => r.onboardingCompleted).length;
      const working = scopeProgress.filter(r => r.total > 0 && !r.onboardingCompleted && r.completed > 0).length;
      const starting = scopeProgress.filter(r => r.total > 0 && r.completed === 0).length;
      const overdue = scopeProgress.filter(r => r.overdue > 0).length;
      return [{ label: 'Completed', value: done }, { label: 'In progress', value: working }, { label: 'Not started', value: starting }, { label: 'Overdue', value: overdue }];
    }
    case 'list':
      return [...scopeProgress].sort((a, b) => b.completionPct - a.completionPct).slice(0, 6).map(r => ({ label: r.name, value: r.completionPct }));
    case 'profile': return countStatuses(scopeTasks);
    case 'review': {
      const candidates = (extra as { candidates?: Candidate[] } | Candidate[] | null);
      const list = Array.isArray(candidates) ? candidates : asArray<Candidate>(candidates?.candidates);
      const docs = list.flatMap(c => c.documents || []);
      return [
        { label: 'Approved', value: docs.filter(d => d.status === 'approved').length },
        { label: 'Awaiting review', value: docs.filter(d => ['pending', 'submitted'].includes(String(d.status))).length },
        { label: 'Needs correction', value: docs.filter(d => ['rejected', 'needs_correction'].includes(String(d.status))).length },
      ];
    }
    case 'bgv': {
      const requests = asArray<Record<string, unknown>>((extra as { requests?: unknown[] } | null)?.requests);
      return [
        { label: 'Awaiting assignment', value: requests.filter(r => r.status === 'awaiting_assignment' || r.status === 'awaiting_information').length },
        { label: 'In progress', value: requests.filter(r => r.status === 'assigned' || r.status === 'in_progress').length },
        { label: 'HR review / rework', value: requests.filter(r => r.status === 'submitted_for_hr_review' || r.status === 'rework_required').length },
        { label: 'Finalized', value: requests.filter(r => r.status === 'approved_by_hr' || r.status === 'rejected_by_hr' || r.status === 'cancelled').length },
      ];
    }
    case 'joining-documents': return countStatuses(scopeTasks.filter(t => ['joining_document', 'hr_docs', 'compliance'].includes(t.category)));
    case 'assets': return countStatuses(scopeTasks.filter(t => t.category === 'it_setup'));
    case 'finance': return countStatuses(scopeTasks.filter(t => t.category === 'payroll_setup'));
    case 'manager-buddy': return ['introduction', 'buddy_setup'].map(cat => ({ label: cat === 'buddy_setup' ? 'Buddy plan' : 'Manager plan', value: scopeTasks.filter(t => t.category === cat && t.status === 'completed').length, secondary: scopeTasks.filter(t => t.category === cat).length }));
    case 'training': return completedByDay(scopeTasks.filter(t => t.category === 'training'));
    case 'policies': return countStatuses(scopeTasks.filter(t => t.category === 'compliance'));
    case 'follow-ups': {
      const due = scopeTasks.filter(t => t.dueDate && t.status !== 'completed');
      return ['Overdue', 'Today', 'Next 7 days', 'Later'].map((label, idx) => ({ label, value: due.filter(t => { const delta = (new Date(t.dueDate as string).getTime() - Date.now()) / 86400000; return idx === 0 ? delta < 0 : idx === 1 ? delta >= 0 && delta < 1 : idx === 2 ? delta >= 1 && delta <= 7 : delta > 7; }).length }));
    }
    case 'completion': return [
      { label: '100%', value: scopeProgress.filter(r => r.completionPct === 100).length },
      { label: '75–99%', value: scopeProgress.filter(r => r.completionPct >= 75 && r.completionPct < 100).length },
      { label: '50–74%', value: scopeProgress.filter(r => r.completionPct >= 50 && r.completionPct < 75).length },
      { label: '1–49%', value: scopeProgress.filter(r => r.completionPct > 0 && r.completionPct < 50).length },
    ];
    case 'tasks': return byCategory(scopeTasks.filter(t => t.status !== 'completed'));
    case 'templates': {
      const tCounts = countBy(templates, t => t.category || 'Uncategorized');
      const taskCounts = countBy(scopeTasks, t => t.category);
      return Object.keys({ ...tCounts, ...taskCounts }).map(label => ({ label: label.replaceAll('_', ' '), value: tCounts[label] || 0, secondary: taskCounts[label] || 0 }));
    }
    case 'settings': return Object.entries(settings).filter(([, v]) => typeof v === 'boolean').map(([label, value]) => ({ label: label.replace(/([A-Z])/g, ' $1'), value: value ? 1 : 0 }));
    case 'reports': {
      const months = Array.from({ length: 6 }, (_, i) => { const d = new Date(); d.setMonth(d.getMonth() - (5 - i)); return d; });
      return months.map(month => { const end = new Date(month.getFullYear(), month.getMonth() + 1, 1); const starts = new Date(month.getFullYear(), month.getMonth(), 1); return { label: month.toLocaleDateString(undefined, { month: 'short' }), value: tasks.filter(t => t.createdAt && new Date(t.createdAt) >= starts && new Date(t.createdAt) < end).length, secondary: tasks.filter(t => t.completedDate && new Date(t.completedDate) >= starts && new Date(t.completedDate) < end).length }; });
    }
  }
  return [];
}

function Donut({ points }: { points: Point[] }) {
  const total = points.reduce((sum, p) => sum + p.value, 0); let offset = 0;
  return <div className="flex items-center gap-6"><svg viewBox="0 0 160 160" className="h-36 w-36 shrink-0" role="img" aria-label="Onboarding status distribution"><circle cx="80" cy="80" r="57" fill="none" stroke="#edf1f6" strokeWidth="20" />{total > 0 && points.map((p, i) => { const dash = p.value / total * 358; const el = <circle key={p.label} cx="80" cy="80" r="57" fill="none" stroke={COLORS[i % COLORS.length]} strokeWidth="20" strokeDasharray={`${dash} ${358 - dash}`} strokeDashoffset={-offset} transform="rotate(-90 80 80)" />; offset += dash; return el; })}<text x="80" y="77" textAnchor="middle" className="fill-slate-800" fontSize="24" fontWeight="700">{total}</text><text x="80" y="96" textAnchor="middle" className="fill-slate-400" fontSize="9">EMPLOYEES</text></svg><Legend points={points} /></div>;
}
function Legend({ points }: { points: Point[] }) { return <div className="grid gap-2">{points.map((p, i) => <div key={p.label} className="flex items-center gap-2 text-xs text-slate-600"><i className="h-2.5 w-2.5 rounded-full" style={{ background: COLORS[i % COLORS.length] }} />{p.label}<b className="ml-auto pl-3 text-slate-800">{p.value}</b></div>)}</div>; }

function Graph({ kind, points }: { kind: string; points: Point[] }) {
  const max = Math.max(1, ...points.map(p => Math.max(p.value, p.secondary || 0)));
  if (kind === 'donut') return <Donut points={points} />;
  if (!points.length) return <p className="py-12 text-center text-sm text-slate-400">No records are available for this chart yet.</p>;
  if (kind === 'ranked') return <div className="grid gap-3 py-3">{points.map((p, i) => <div key={p.label} className="grid grid-cols-[110px_1fr_44px] items-center gap-3 text-xs"><span className="truncate text-slate-500">{p.label}</span><div className="h-2.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full" style={{ width: `${Math.max(1, p.value / max * 100)}%`, background: COLORS[i % COLORS.length] }} /></div><b className="text-right text-slate-700">{p.value}%</b></div>)}</div>;
  if (kind === 'segments') { const total = points.reduce((n,p)=>n+p.value,0); return <div className="py-8"><div className="flex h-8 overflow-hidden rounded-full bg-slate-100">{points.map((p,i)=><span key={p.label} title={`${p.label}: ${p.value}`} style={{width:`${total?p.value/total*100:0}%`,background:COLORS[i]}}/>)}</div><div className="mt-5"><Legend points={points}/></div></div>; }
  if (kind === 'waterfall') return <svg viewBox="0 0 480 190" className="h-44 w-full" role="img" aria-label="Payroll setup completion steps"><path d="M28 158H462" stroke="#e6ebf2"/>{points.slice(0,7).map((p,i)=>{const x=42+i*58,h=p.value/max*120,y=158-h;return <g key={p.label}><rect x={x} y={y} width="34" height={h} rx="5" fill={COLORS[i%4]}/>{i<points.length-1&&<path d={`M${x+34} ${y}h24`} stroke="#bfc9d8" strokeDasharray="3 3"/>}<text x={x+17} y={Math.max(12,y-6)} textAnchor="middle" fill="#52617c" fontSize="10">{p.value}</text><text x={x+17} y="177" textAnchor="middle" fill="#71809a" fontSize="9">{p.label.slice(0,7)}</text></g>})}</svg>;
  if (kind === 'funnel') return <svg viewBox="0 0 480 190" className="h-44 w-full" role="img" aria-label="Document review stages">{points.slice(0, 4).map((p, i) => { const w = 390 - i * 62, x = (480 - w) / 2, y = 12 + i * 42; return <g key={p.label}><path d={`M${x} ${y}h${w}l-20 32H${x + 20}z`} fill={COLORS[i % COLORS.length]} opacity={0.92 - i * 0.1} /><text x="240" y={y + 21} textAnchor="middle" fill="white" fontSize="12" fontWeight="700">{p.label}: {p.value}</text></g>; })}</svg>;
  if (kind === 'line' || kind === 'area' || kind === 'dual-line') {
    const coords = points.map((p, i) => [32 + (i * 416 / Math.max(1, points.length - 1)), 160 - (p.value / max * 125)] as const);
    const path = coords.map(([x, y], i) => `${i ? 'L' : 'M'}${x},${y}`).join(' ');
    const second = points.map((p, i) => [32 + (i * 416 / Math.max(1, points.length - 1)), 160 - ((p.secondary || 0) / max * 125)] as const);
    return <svg viewBox="0 0 480 190" className="h-44 w-full" role="img" aria-label="Onboarding trend chart"><path d="M28 30H460M28 72H460M28 114H460M28 156H460" stroke="#edf1f6" />{kind === 'area' && <path d={`${path} L${coords[coords.length - 1][0]},160 L${coords[0][0]},160Z`} fill="#07966f" opacity=".12" />}<path d={path} fill="none" stroke="#07966f" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />{kind === 'dual-line' && <path d={second.map(([x,y],i)=>`${i?'L':'M'}${x},${y}`).join(' ')} fill="none" stroke="#5275df" strokeWidth="3" strokeDasharray="7 5" />}{coords.map(([x, y], i) => <g key={points[i].label}><circle cx={x} cy={y} r="5" fill="white" stroke="#07966f" strokeWidth="3" /><text x={x} y="181" textAnchor="middle" fill="#78869d" fontSize="10">{points[i].label}</text></g>)}</svg>;
  }
  if (kind === 'columns' || kind === 'grouped') return <svg viewBox="0 0 480 190" className="h-44 w-full" role="img" aria-label="Onboarding category chart"><path d="M25 160H462" stroke="#e6ebf2" />{points.slice(0, 8).map((p, i) => { const x = 40 + i * (400 / Math.max(1, Math.min(points.length, 8))), h = p.value / max * 125; return <g key={p.label}><rect x={x} y={160 - h} width={kind === 'grouped' ? 18 : 30} height={h} rx="5" fill={COLORS[i % COLORS.length]} />{kind === 'grouped' && <rect x={x + 20} y={160 - (p.secondary || 0) / max * 125} width="18" height={(p.secondary || 0) / max * 125} rx="5" fill="#b8c8fb" />}<text x={x + 16} y="178" textAnchor="middle" fill="#71809a" fontSize="9">{p.label.slice(0, 8)}</text></g>; })}</svg>;
  if (kind === 'waffle') return <div className="grid max-w-lg grid-cols-10 gap-2 py-4">{Array.from({ length: Math.min(50, Math.max(points.reduce((a,p)=>a+p.value,0), 1)) }, (_, i) => { const total = points.reduce((a,p)=>a+p.value,0); const index = points.findIndex((p, j) => i < points.slice(0,j+1).reduce((a,x)=>a+x.value,0)); return <span key={i} className="aspect-square rounded-[5px]" style={{ background: COLORS[Math.max(0,index) % COLORS.length] }} title={points[Math.max(0,index)]?.label} data-total={total} />; })}</div>;
  if (kind === 'paired') return <div className="grid gap-4 py-3">{points.map((p, i) => <div key={p.label}><div className="mb-1 flex justify-between text-xs"><span className="capitalize text-slate-500">{p.label}</span><b>{p.value} / {p.secondary || 0} complete</b></div><div className="flex h-3 overflow-hidden rounded-full bg-slate-100"><span style={{ width: `${(p.secondary ? p.value / p.secondary : 0) * 100}%`, background: COLORS[i] }} /><span style={{ width: `${100 - (p.secondary ? p.value / p.secondary : 0) * 100}%`, background: '#e7ebf2' }} /></div></div>)}</div>;
  if (kind === 'rings') return <div className="flex items-center gap-6"><svg viewBox="0 0 180 180" className="h-40 w-40" role="img" aria-label="Policy task completion rings">{points.slice(0,3).map((p,i)=>{const r=70-i*20, c=2*Math.PI*r, pct=p.value/max; return <g key={p.label}><circle cx="90" cy="90" r={r} fill="none" stroke="#edf1f6" strokeWidth="11"/><circle cx="90" cy="90" r={r} fill="none" stroke={COLORS[i]} strokeWidth="11" strokeDasharray={`${c*pct} ${c*(1-pct)}`} transform="rotate(-90 90 90)"/></g>})}</svg><Legend points={points.slice(0,3)} /></div>;
  if (kind === 'calendar') return <div className="grid grid-cols-7 gap-2 py-3">{points.map((p,i)=><div key={p.label} className="rounded-lg border border-slate-100 p-2 text-center"><span className="block text-[10px] capitalize text-slate-400">{p.label}</span><b className="mt-1 block text-lg" style={{color:COLORS[i%4]}}>{p.value}</b></div>)}</div>;
  if (kind === 'stairs') return <div className="flex h-40 items-end gap-2 py-3">{points.map((p,i)=><div key={p.label} className="flex flex-1 flex-col items-center justify-end gap-1"><span className="text-xs font-bold text-slate-600">{p.value}</span><div className="w-full rounded-t-md" style={{height:`${Math.max(8,p.value/max*110)}px`,background:COLORS[i%4]}}/><span className="text-center text-[9px] text-slate-500">{p.label}</span></div>)}</div>;
  if (kind === 'treemap') return <div className="grid grid-cols-2 gap-2 py-3">{points.slice(0,6).map((p,i)=><div key={p.label} className="flex min-h-16 items-end justify-between rounded-lg p-3 text-white" style={{background:COLORS[i%4],opacity:.72 + .28*p.value/max}}><span className="text-xs capitalize">{p.label}</span><b>{p.value}</b></div>)}</div>;
  if (kind === 'matrix') return <div className="grid grid-cols-2 gap-2 py-3 sm:grid-cols-3">{points.map((p,i)=><div key={p.label} className="rounded-lg border p-3" style={{borderColor:p.value?'#bde9d7':'#e7ebf2',background:p.value?'#f0faf5':'#f8f9fb'}}><span className="block truncate text-[11px] capitalize text-slate-500">{p.label}</span><b className="mt-1 block text-sm" style={{color:p.value?COLORS[0]:'#9aa5b7'}}>{p.value?'Enabled':'Disabled'}</b></div>)}</div>;
  return <div className="grid gap-3 py-3">{points.map((p,i)=><div key={p.label} className="grid grid-cols-[100px_1fr_auto] items-center gap-2 text-xs"><span className="capitalize text-slate-500">{p.label}</span><div className="h-2 rounded-full bg-slate-100"><div className="h-2 rounded-full" style={{width:`${p.value/max*100}%`,background:COLORS[i%4]}}/></div><b>{p.value}</b></div>)}</div>;
}

function Infographic({ screen, progress, totalTasks }: { screen: Screen; progress: ProgressRow[]; totalTasks: number }) {
  const count = progress.length;
  const icons: Record<Screen, ReactNode> = {
    dashboard: <><path d="M36 83H284" stroke="#b9dece" strokeWidth="6" strokeLinecap="round"/><circle cx="54" cy="83" r="18" fill="#d8f2e7"/><circle cx="130" cy="83" r="18" fill="#07966f"/><circle cx="206" cy="83" r="18" fill="#e3eaf8"/><circle cx="282" cy="83" r="18" fill="#e3eaf8"/><path d="M45 83l6 6 12-14" fill="none" stroke="#07966f" strokeWidth="4"/><text x="24" y="126" fill="#62718b" fontSize="12">{count} employees · {totalTasks} tasks</text></>,
    list: <>{[55,145,235].map((x,i)=><g key={x}><circle cx={x} cy="55" r="20" fill={COLORS[i]}/><circle cx={x} cy="50" r="7" fill="white"/><path d={`M${x-13} 69q13-16 26 0`} fill="white"/><rect x={x-30} y="91" width="60" height="8" rx="4" fill="#dbe3ef"/><rect x={x-30} y="91" width={progress[i]?.completionPct*0.6||0} height="8" rx="4" fill={COLORS[i]}/></g>)}</>,
    profile: <><rect x="52" y="25" width="138" height="100" rx="13" fill="white" stroke="#d5e0eb" strokeWidth="2"/><circle cx="89" cy="60" r="20" fill="#e3f5ed"/><circle cx="89" cy="54" r="7" fill="#07966f"/><path d="M74 76q15-17 30 0" fill="#86d7b7"/><path d="M120 50h48M120 67h48M72 101h97" stroke="#dce3ed" strokeWidth="6" strokeLinecap="round"/><circle cx="237" cy="77" r="31" fill="none" stroke="#dceee7" strokeWidth="9"/><path d="M223 77l9 9 19-22" fill="none" stroke="#07966f" strokeWidth="5"/></>,
    review: <><rect x="78" y="20" width="116" height="116" rx="12" fill="white" stroke="#d8e1eb" strokeWidth="2"/><path d="M98 49h76M98 66h76M98 83h53" stroke="#ccd7e5" strokeWidth="7" strokeLinecap="round"/><circle cx="224" cy="89" r="26" fill="#edf5ff" stroke="#5275df" strokeWidth="4"/><path d="M243 108l19 18" stroke="#5275df" strokeWidth="7" strokeLinecap="round"/><text x="40" y="152" fontSize="11" fill="#63718b">{totalTasks} reviewable workflow records</text></>,
    bgv: <><path d="M132 18l48 16v36c0 32-20 52-48 68-28-16-48-36-48-68V34z" fill="#e5f6ee" stroke="#07966f" strokeWidth="4"/><path d="M108 70l17 17 33-38" fill="none" stroke="#07966f" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round"/><path d="M212 48h52M212 67h42M212 86h49" stroke="#c5d1df" strokeWidth="7" strokeLinecap="round"/></>,
    'joining-documents': <><path d="M96 20h102l27 26v94H96z" fill="white" stroke="#d5dfeb" strokeWidth="3"/><path d="M198 20v28h27" fill="#edf8f3" stroke="#d5dfeb" strokeWidth="3"/><path d="M117 69h82M117 86h82M117 103h49" stroke="#ccd7e5" strokeWidth="7" strokeLinecap="round"/><path d="M177 122q18-15 37 0" fill="none" stroke="#07966f" strokeWidth="4"/></>,
    assets: <><rect x="50" y="35" width="176" height="94" rx="11" fill="#dcecff" stroke="#9db4d2" strokeWidth="3"/><rect x="62" y="46" width="152" height="72" rx="5" fill="#f9fcff"/><path d="M106 142h64l18 9H88z" fill="#7990bd"/><rect x="242" y="59" width="37" height="72" rx="8" fill="white" stroke="#8ca2c2" strokeWidth="3"/><circle cx="260" cy="119" r="3" fill="#07966f"/></>,
    finance: <><rect x="57" y="22" width="133" height="124" rx="11" fill="white" stroke="#d5dfeb" strokeWidth="3"/><path d="M78 50h91M78 68h91M78 86h52" stroke="#ccd7e5" strokeWidth="7" strokeLinecap="round"/><rect x="78" y="107" width="91" height="23" rx="6" fill="#e5f6ee"/><text x="91" y="123" fontSize="10" fontWeight="700" fill="#087a5d">PAYROLL</text><circle cx="230" cy="62" r="26" fill="#fff1d6"/><text x="230" y="70" textAnchor="middle" fontSize="22" fill="#bb7d1d">₹</text></>,
    'manager-buddy': <><circle cx="99" cy="60" r="23" fill="#e5f6ee"/><circle cx="99" cy="52" r="8" fill="#07966f"/><path d="M80 82q19-20 38 0" fill="#8bd9bb"/><circle cx="221" cy="60" r="23" fill="#e9edfb"/><circle cx="221" cy="52" r="8" fill="#5275df"/><path d="M202 82q19-20 38 0" fill="#9aaff5"/><path d="M128 62q30-28 63 0M128 78q30 27 63 0" fill="none" stroke="#e7ac4b" strokeWidth="4"/></>,
    training: <><path d="M49 42q40-20 82 0v88q-42-20-82 0zM131 42q40-20 82 0v88q-42-20-82 0z" fill="#eaf7f2" stroke="#83cdb0" strokeWidth="3"/><path d="M70 67h41M70 84h41M151 67h41M151 84h41" stroke="#9bb3a7" strokeWidth="5" strokeLinecap="round"/><circle cx="245" cy="74" r="24" fill="#fff1d6" stroke="#e6ad4f" strokeWidth="3"/><path d="M234 74l8 8 14-17" fill="none" stroke="#b77916" strokeWidth="4"/></>,
    policies: <><path d="M79 20h120l28 28v97H79z" fill="white" stroke="#d5dfeb" strokeWidth="3"/><path d="M199 20v29h28" fill="#edf6f2" stroke="#d5dfeb" strokeWidth="3"/><path d="M104 65h81M104 83h81M104 101h53" stroke="#cbd6e4" strokeWidth="7" strokeLinecap="round"/><circle cx="226" cy="121" r="22" fill="#e9f7f1" stroke="#07966f" strokeWidth="3"/><path d="M216 121l7 7 13-16" fill="none" stroke="#07966f" strokeWidth="4"/></>,
    'follow-ups': <><rect x="55" y="32" width="210" height="111" rx="12" fill="white" stroke="#d7e0eb" strokeWidth="3"/><rect x="55" y="32" width="210" height="29" rx="12" fill="#e8f6ef"/><path d="M55 52v9h210v-9" fill="#e8f6ef"/><path d="M86 78h156M86 98h156M86 118h156" stroke="#edf1f6" strokeWidth="2"/><circle cx="133" cy="98" r="10" fill="#07966f"/><circle cx="207" cy="118" r="10" fill="#f0ae43"/></>,
    completion: <><path d="M108 24h104l-9 55-43 30-43-30z" fill="#fff0d5" stroke="#e4ac4d" strokeWidth="3"/><path d="M126 47h68M126 63h68" stroke="#d89d3b" strokeWidth="6" strokeLinecap="round"/><path d="M160 109l-25 39 25-11 25 11-25-39" fill="#f0bd62"/><circle cx="238" cy="54" r="22" fill="#e9f7f1"/><path d="M228 54l7 7 14-16" fill="none" stroke="#07966f" strokeWidth="4"/></>,
    tasks: <><rect x="42" y="25" width="69" height="112" rx="9" fill="#eff5ff" stroke="#d9e2ed"/><rect x="126" y="25" width="69" height="112" rx="9" fill="#f0faf5" stroke="#d9e2ed"/><rect x="210" y="25" width="69" height="112" rx="9" fill="#fff7e9" stroke="#d9e2ed"/><path d="M55 50h43M55 66h34M139 50h43M139 66h34M223 50h42M223 66h30" stroke="#bcc9da" strokeWidth="6" strokeLinecap="round"/><circle cx="77" cy="109" r="10" fill="#07966f"/><circle cx="161" cy="109" r="10" fill="#5275df"/><circle cx="245" cy="109" r="10" fill="#f0ae43"/></>,
    templates: <><rect x="55" y="27" width="125" height="103" rx="10" fill="#eff5ff" stroke="#d7e0eb" strokeWidth="2"/><rect x="87" y="42" width="127" height="103" rx="10" fill="#f0faf5" stroke="#bde4d4" strokeWidth="2"/><rect x="121" y="56" width="127" height="103" rx="10" fill="white" stroke="#d7e0eb" strokeWidth="2"/><path d="M139 82h89M139 99h72M139 116h54" stroke="#cbd6e4" strokeWidth="6" strokeLinecap="round"/></>,
    settings: <><path d="M60 45h200M60 83h200M60 121h200" stroke="#d9e2ed" strokeWidth="8" strokeLinecap="round"/><circle cx="118" cy="45" r="13" fill="#07966f" stroke="white" strokeWidth="4"/><circle cx="205" cy="83" r="13" fill="#5275df" stroke="white" strokeWidth="4"/><circle cx="151" cy="121" r="13" fill="#f0ae43" stroke="white" strokeWidth="4"/></>,
    reports: <><rect x="48" y="20" width="206" height="129" rx="11" fill="white" stroke="#d8e1eb" strokeWidth="3"/><path d="M72 124V97h26v27M112 124V74h26v50M152 124V53h26v71M192 124V86h26v38" fill="#8bd9bb"/><path d="M67 66q36-21 66-8t64-17" fill="none" stroke="#5275df" strokeWidth="4"/><circle cx="197" cy="41" r="5" fill="#5275df"/></>,
  };
  return <svg viewBox="0 0 320 170" className="h-36 w-full rounded-xl bg-gradient-to-br from-emerald-50 to-indigo-50" role="img" aria-label={`${SCREEN_META[screen].infographic} infographic`}><g>{icons[screen]}</g></svg>;
}

export default function OnboardingAnalytics({ screen, employeeId }: { screen: Screen; employeeId?: string }) {
  const [tasks, setTasks] = useState<Task[]>([]); const [progress, setProgress] = useState<ProgressRow[]>([]); const [templates, setTemplates] = useState<Array<{ id: string; name?: string; category?: string }>>([]); const [settings, setSettings] = useState<Settings>({}); const [extra, setExtra] = useState<unknown>(null); const [loading, setLoading] = useState(true); const [error, setError] = useState(''); const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true); setError('');
    try {
      setExtra(null);
      if (!localStorage.getItem('tb_token')) throw new Error('Sign in to view live onboarding analytics.');
      const headers = authHeaders();
      const [taskRes, progressRes, templateRes, settingsRes] = await Promise.all([
        fetch('/api/onboarding?limit=1000&page=1', { headers, signal }),
        fetch('/api/onboarding/progress', { headers, signal }),
        fetch('/api/onboarding/templates?isActive=true', { headers, signal }),
        fetch('/api/onboarding/settings', { headers, signal }),
      ]);
      if (!taskRes.ok || !progressRes.ok) throw new Error('Onboarding data could not be loaded for your current access scope.');
      const [taskJson, progressJson, templateJson, settingsJson] = await Promise.all([taskRes.json(), progressRes.json(), templateRes.ok ? templateRes.json() : Promise.resolve({}), settingsRes.ok ? settingsRes.json() : Promise.resolve({})]);
      const totalPages = Math.max(1, Number(taskJson.pagination?.totalPages || 1));
      const remainingPages = await Promise.all(Array.from({ length: Math.max(0, totalPages - 1) }, (_, i) => fetch(`/api/onboarding?limit=1000&page=${i + 2}`, { headers, signal }).then(res => res.ok ? res.json() : { tasks: [] })));
      const allTasks = [...asArray<Task>(taskJson.tasks), ...remainingPages.flatMap(page => asArray<Task>(page.tasks))];
      setTasks(allTasks); setProgress(asArray<ProgressRow>(progressJson.rows)); setTemplates(asArray(templateJson.templates)); setSettings((settingsJson.settings || {}) as Settings);
      if (screen === 'review') {
        const res = await fetch('/api/onboarding/pipeline', { headers, signal });
        if (res.ok) setExtra(await res.json());
      } else if (screen === 'bgv') {
        const res = await fetch('/api/bgv/requests', { headers, signal });
        if (res.ok) setExtra(await res.json());
      }
      setUpdatedAt(new Date());
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return;
      setError(e instanceof Error ? e.message : 'Could not load onboarding analytics.');
    } finally { if (!signal?.aborted) setLoading(false); }
  }, [screen]);
  useEffect(() => { const controller = new AbortController(); void load(controller.signal); const timer = window.setInterval(() => void load(), 60000); return () => { controller.abort(); window.clearInterval(timer); }; }, [load, employeeId]);

  const meta = SCREEN_META[screen];
  const points = useMemo(() => getData(screen, tasks, progress, templates, settings, extra, employeeId), [screen, tasks, progress, templates, settings, extra, employeeId]);
  const hasData = screen === 'settings' ? points.length > 0 : points.some(p => p.value > 0 || (p.secondary || 0) > 0);
  return <section className="my-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6" aria-label={`${meta.title} live analytics`}>
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3"><div><p className="text-[10px] font-bold uppercase tracking-[.16em] text-emerald-700">Live · authorized onboarding data</p><h2 className="mt-1 text-lg font-bold tracking-tight text-slate-900">{meta.title}</h2><p className="mt-1 text-xs text-slate-500">{meta.chart}{updatedAt ? ` · Updated ${updatedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}</p></div><button type="button" onClick={() => void load()} disabled={loading} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50">{loading ? 'Refreshing…' : '↻ Refresh'}</button></div>
    {error ? <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div> : loading ? <div className="grid gap-4 lg:grid-cols-[1.15fr_.85fr]"><div className="h-52 animate-pulse rounded-xl bg-slate-100"/><div className="h-52 animate-pulse rounded-xl bg-slate-100"/></div> : !hasData ? <div className="grid gap-4 lg:grid-cols-[1.15fr_.85fr]"><div className="flex min-h-44 items-center justify-center rounded-xl border border-dashed border-slate-200 text-sm text-slate-400">No records available for this visualization yet.</div><div className="rounded-xl border border-slate-100 bg-slate-50 p-3"><Infographic screen={screen} progress={progress} totalTasks={tasks.length}/></div></div> : <div className="grid gap-4 lg:grid-cols-[1.15fr_.85fr]"><div className="rounded-xl border border-slate-100 bg-slate-50/70 p-4"><Graph kind={meta.kind} points={points}/></div><div className="rounded-xl border border-slate-100 bg-slate-50/70 p-4"><div className="mb-2"><h3 className="text-sm font-semibold text-slate-800">{meta.infographic}</h3><p className="text-[11px] text-slate-500">Illustration from current onboarding records</p></div><Infographic screen={screen} progress={progress} totalTasks={tasks.length}/></div></div>}
  </section>;
}
