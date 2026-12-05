'use client';

/**
 * R74 — HR Letters module. Create any number of letter templates (manually or
 * AI-drafted), map them to modules, generate letters on the company letterhead
 * and issue them from Recruitment (offer), Onboarding (appointment), Employee
 * Termination (termination) and the Exit / F&F workflow (F&F settlement).
 */
import React, { useCallback, useEffect, useMemo, useState, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import toast from 'react-hot-toast';
import { FiFileText, FiPlus, FiEdit2, FiTrash2, FiEye, FiZap, FiImage, FiLink2, FiSend, FiX, FiMaximize2 } from 'react-icons/fi';
import { getAuthHeaders } from '@/lib/token-storage';
import { LETTER_TYPES, letterTypeMeta, wrapWithLetterhead, extractMergeFields, formatIndianNumber } from '@/lib/hr-letters-catalog';
import { LetterPreviewModal } from '@/components/hrms/letter-generator';
import { LetterSendDialog, SendDialogLetter } from '@/components/hrms/letter-send-dialog';
import { useCompanyContextStore } from '@/store/companyContextStore';

interface TemplateRow { id: string; name: string; type: string; subject: string; body: string; mergeFields: string; moduleMappings: string; aiGenerated: boolean; useLetterhead: boolean; status: string; sourceType: string; }
interface LetterRow { id: string; type: string; title: string; recipientName: string | null; recipientEmail?: string | null; sourceModule: string | null; status: string; createdAt: string; }
interface LetterheadRow { companyName: string | null; logoUrl: string | null; headerImageUrl: string | null; addressLines: string | null; contactLines?: string | null; footerHtml: string | null; signatureName: string | null; signatureTitle: string | null; signatureImageUrl?: string | null; accentColor?: string | null; }
interface CandidateOption { applicationId: string; candidateName: string; candidateEmail: string; status: string; expectedSalary: string | null; jobTitle: string; department: string; location: string; jobSalary: string | null; }
interface EmployeeOption { id: string; name: string; code: string; designation: string; department: string; joiningDate: string | null; email: string | null; }

const TABS = [
  { key: 'templates', label: 'Templates', icon: <FiFileText className="w-4 h-4" /> },
  { key: 'letters', label: 'Generated Letters', icon: <FiSend className="w-4 h-4" /> },
  { key: 'letterhead', label: 'Letterhead', icon: <FiImage className="w-4 h-4" /> },
  { key: 'integrations', label: 'Integrations', icon: <FiLink2 className="w-4 h-4" /> },
];

const MODULE_LINKS: Record<string, string> = {
  recruitment: '/recruitment',
  onboarding: '/onboarding',
  employees: '/employees/termination',
  exit: '/payroll/fnf',
};

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  try { return raw ? (JSON.parse(raw) as T) : fallback; } catch { return fallback; }
}

export default function HrLettersPage() {
  return (
    <Suspense fallback={<div className="flex items-center justify-center py-20"><div className="animate-spin w-8 h-8 border-2 border-indigo-500 border-t-transparent rounded-full" /></div>}>
      <HrLettersContent />
    </Suspense>
  );
}

function HrLettersContent() {
  const searchParams = useSearchParams();
  // R80 — honour the CompanySwitcher selection (if any) on every letters call;
  // the APIs additionally resolve the company server-side when this is empty.
  const selectedCompanyId = useCompanyContextStore((s) => s.selectedCompanyId);
  const companyQuery = selectedCompanyId ? `companyId=${encodeURIComponent(selectedCompanyId)}` : '';
  const [tab, setTab] = useState<string>(searchParams.get('tab') || 'templates');
  const [templates, setTemplates] = useState<TemplateRow[]>([]);
  const [letters, setLetters] = useState<LetterRow[]>([]);
  const [letterhead, setLetterhead] = useState<LetterheadRow | null>(null);
  const [companyName, setCompanyName] = useState<string>('');
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const [t, l, h] = await Promise.all([
        fetch(`/api/hr-letters/templates${companyQuery ? `?${companyQuery}` : ''}`, { headers: getAuthHeaders() }).then((r) => r.json()).catch(() => null),
        fetch(`/api/hr-letters/letters${companyQuery ? `?${companyQuery}` : ''}`, { headers: getAuthHeaders() }).then((r) => r.json()).catch(() => null),
        fetch(`/api/hr-letters/letterhead${companyQuery ? `?${companyQuery}` : ''}`, { headers: getAuthHeaders() }).then((r) => r.json()).catch(() => null),
      ]);
      setTemplates(t?.templates || []);
      setLetters(l?.letters || []);
      setLetterhead(h?.letterhead || null);
      setCompanyName(h?.companyName || '');
    } finally {
      setLoading(false);
    }
  }, [companyQuery]);

  useEffect(() => { reload(); }, [reload]);

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      <PageHeader letterCount={letters.length} templateCount={templates.length} />
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {TABS.map((t) => (
          <button key={t.key} onClick={() => setTab(t.key)}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold whitespace-nowrap transition-colors ${tab === t.key ? 'bg-[#16254E] text-white shadow-md' : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'}`}>
            {t.icon}{t.label}
          </button>
        ))}
      </div>
      {loading ? <div className="py-20 text-center text-slate-400 text-sm">Loading letters module…</div> : (
        <>
          {tab === 'templates' && <TemplatesTab templates={templates} reload={reload} companyQuery={companyQuery} />}
          {tab === 'letters' && <LettersTab letters={letters} templates={templates} reload={reload} companyQuery={companyQuery} />}
          {tab === 'letterhead' && <LetterheadTab letterhead={letterhead} companyName={companyName} reload={reload} companyQuery={companyQuery} />}
          {tab === 'integrations' && <IntegrationsTab templates={templates} letters={letters} />}
        </>
      )}
    </div>
  );
}

function PageHeader({ letterCount, templateCount }: { letterCount: number; templateCount: number }) {
  return (
    <div className="rounded-2xl bg-gradient-to-br from-[#16254E] to-[#1F3268] text-white p-6">
      <div className="flex items-center gap-3"><FiFileText className="w-7 h-7" />
        <div>
          <h1 className="text-xl font-bold">HR Letters</h1>
          <p className="text-xs text-blue-100 mt-0.5">AI-drafted templates · company letterhead · mapped to Recruitment, Onboarding, Termination and F&F</p>
        </div>
      </div>
      <div className="flex gap-6 mt-4 text-sm">
        <div><span className="text-2xl font-bold">{templateCount}</span><span className="text-blue-100 ml-2 text-xs">templates</span></div>
        <div><span className="text-2xl font-bold">{letterCount}</span><span className="text-blue-100 ml-2 text-xs">letters generated</span></div>
        <div><span className="text-2xl font-bold">{LETTER_TYPES.length}</span><span className="text-blue-100 ml-2 text-xs">letter types</span></div>
      </div>
    </div>
  );
}

/* ── Templates tab ─────────────────────────────────────────────────── */

function TemplatesTab({ templates, reload, companyQuery }: { templates: TemplateRow[]; reload: () => void; companyQuery: string }) {
  const [editing, setEditing] = useState<TemplateRow | null>(null);
  const [creating, setCreating] = useState(false);
  return (
    <div className="space-y-4">
      <div className="flex justify-between items-center">
        <p className="text-sm text-slate-500">{templates.length} template(s) — create any number, map each to the module it belongs to.</p>
        <button onClick={() => setCreating(true)} className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700"><FiPlus className="w-4 h-4" /> New Template</button>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {templates.map((t) => {
          const meta = letterTypeMeta(t.type);
          const mappings = parseJson<Array<{ module: string }>>(t.moduleMappings, []);
          return (
            <div key={t.id} className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-col gap-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="font-semibold text-slate-800 text-sm truncate">{t.name}</h3>
                  <span className="text-[11px] text-slate-400">{meta?.label || t.type}</span>
                </div>
                {t.aiGenerated && <span className="text-[10px] px-2 py-0.5 rounded-full bg-violet-100 text-violet-700 font-semibold shrink-0">AI</span>}
              </div>
              {mappings.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {mappings.map((m, i) => (
                    <span key={i} className="text-[10px] px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-100">{m.module}</span>
                  ))}
                </div>
              )}
              <p className="text-xs text-slate-400">{extractMergeFields(t.body).length} merge fields · letterhead {t.useLetterhead ? 'on' : 'off'} · {t.status}</p>
              <div className="flex gap-2 mt-auto pt-2">
                <button onClick={() => setEditing(t)} className="px-3 py-1.5 rounded-lg border border-slate-200 text-slate-600 text-xs font-semibold hover:bg-slate-50 inline-flex items-center gap-1"><FiEdit2 className="w-3.5 h-3.5" /> Edit</button>
                <button onClick={async () => {
                  if (!confirm(`Delete template "${t.name}"?`)) return;
                  const r = await fetch(`/api/hr-letters/templates/${t.id}`, { method: 'DELETE', headers: getAuthHeaders() });
                  if (r.ok) { toast.success('Template deleted'); reload(); } else toast.error('Delete failed');
                }} className="px-3 py-1.5 rounded-lg border border-red-100 text-red-600 text-xs font-semibold hover:bg-red-50 inline-flex items-center gap-1"><FiTrash2 className="w-3.5 h-3.5" /> Delete</button>
              </div>
            </div>
          );
        })}
        {templates.length === 0 && <div className="col-span-full text-center py-14 text-slate-400 text-sm bg-white rounded-2xl border border-dashed border-slate-200">No templates yet — create one manually or let AI draft it.</div>}
      </div>
      {(creating || editing) && (
        <TemplateEditorModal
          template={editing}
          companyQuery={companyQuery}
          onClose={() => { setCreating(false); setEditing(null); }}
          onSaved={() => { setCreating(false); setEditing(null); reload(); }}
        />
      )}
    </div>
  );
}

function TemplateEditorModal({ template, onClose, onSaved, companyQuery }: { template: TemplateRow | null; onClose: () => void; onSaved: () => void; companyQuery: string }) {
  const [name, setName] = useState(template?.name || '');
  const [type, setType] = useState(template?.type || 'offer_letter');
  const [subject, setSubject] = useState(template?.subject || '');
  const [body, setBody] = useState(template?.body || '');
  const [useLetterhead, setUseLetterhead] = useState(template?.useLetterhead !== false);
  const [mappings, setMappings] = useState<string[]>(template ? parseJson<Array<{ module: string }>>(template.moduleMappings, []).map((m) => m.module) : []);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const meta = letterTypeMeta(type);
  const integratedTypes = LETTER_TYPES.filter((t) => t.module);

  const runAi = async (persist?: boolean) => {
    setAiBusy(true);
    try {
      const res = await fetch('/api/hr-letters/templates/generate', {
        method: 'POST', headers: getAuthHeaders(),
        body: JSON.stringify({ type, prompt: aiPrompt, templateId: template?.id, persist, name: name || undefined }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(d?.error || `HTTP ${res.status}`);
      setSubject(d.subject);
      setBody(d.body);
      if (d.note) toast(d.note, { icon: 'ℹ️' }); else toast.success(d.aiGenerated ? 'AI drafted the template — review and save' : 'Standard template loaded');
      if (persist && d.template) onSaved();
    } catch (e) {
      toast.error((e as Error).message || 'AI generation failed');
    } finally {
      setAiBusy(false);
    }
  };

  const save = async () => {
    if (!name.trim()) { toast.error('Template name is required'); return; }
    if (!body.trim()) { toast.error('Template body is required'); return; }
    try {
      const payload = {
        name, type, subject, body, useLetterhead,
        moduleMappings: mappings.map((m) => ({ module: m })),
        mergeFields: extractMergeFields(body).map((k) => ({ key: k, label: k.replace(/_/g, ' ') })),
        sourceType: template?.sourceType || 'manual',
      };
      const res = template
        ? await fetch(`/api/hr-letters/templates/${template.id}${companyQuery ? `?${companyQuery}` : ''}`, { method: 'PATCH', headers: getAuthHeaders(), body: JSON.stringify(payload) })
        : await fetch(`/api/hr-letters/templates${companyQuery ? `?${companyQuery}` : ''}`, { method: 'POST', headers: getAuthHeaders(), body: JSON.stringify({ ...payload, companyId: companyQuery ? new URLSearchParams(companyQuery).get('companyId') : undefined }) });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(d?.error || `HTTP ${res.status}`);
      toast.success(template ? 'Template updated' : 'Template created');
      onSaved();
    } catch (e) {
      toast.error((e as Error).message || 'Save failed');
    }
  };

  const toggleMapping = (module: string) => setMappings((prev) => prev.includes(module) ? prev.filter((m) => m !== module) : [...prev, module]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="absolute inset-0 bg-black/40" />
      <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[92vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3 border-b border-slate-200">
          <h3 className="font-semibold text-slate-800 text-sm">{template ? 'Edit template' : 'New letter template'}</h3>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100"><FiX className="w-4 h-4 text-slate-500" /></button>
        </div>
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-xs font-semibold text-slate-500">Name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Graduate Engineer Offer 2026" className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-100" /></label>
            <label className="text-xs font-semibold text-slate-500">Letter type<select value={type} onChange={(e) => { setType(e.target.value); setMappings([]); }} className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-200 text-sm bg-white">
              {LETTER_TYPES.map((t) => <option key={t.code} value={t.code}>{t.label}{t.module ? ` · ${t.moduleLabel}` : ''}</option>)}
            </select></label>
          </div>
          <div className="rounded-xl bg-violet-50 border border-violet-100 p-3 space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-violet-700"><FiZap className="w-4 h-4" /> AI draft{meta ? ` — ${meta.label}` : ''}</div>
            <input value={aiPrompt} onChange={(e) => setAiPrompt(e.target.value)} placeholder="Optional instructions, e.g. mention 6-month performance bonus and Bengaluru location" className="w-full px-3 py-2 rounded-lg border border-violet-200 text-sm bg-white" />
            <div className="flex gap-2">
              <button onClick={() => runAi(false)} disabled={aiBusy} className="px-3 py-1.5 rounded-lg bg-violet-600 text-white text-xs font-semibold hover:bg-violet-700 disabled:opacity-50">{aiBusy ? 'Drafting…' : template ? 'Regenerate with AI' : 'Draft with AI'}</button>
              <button onClick={() => { setName((n) => n || `${meta?.label || 'Letter'} (AI)`); runAi(true); }} disabled={aiBusy} className="px-3 py-1.5 rounded-lg border border-violet-200 text-violet-700 text-xs font-semibold hover:bg-violet-100 disabled:opacity-50">Draft & save as new</button>
            </div>
          </div>
          <label className="block text-xs font-semibold text-slate-500">Subject<input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. Offer of Employment — {{candidateName}}" className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-200 text-sm" /></label>
          <label className="block text-xs font-semibold text-slate-500">Body (HTML, use {'{{'}placeholder{'}}'} merge fields)<textarea value={body} onChange={(e) => setBody(e.target.value)} rows={10} className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-200 text-sm font-mono text-xs" /></label>
          <div className="flex flex-wrap gap-1.5">
            {[...(meta?.fields || []), { key: 'companyName', label: 'Company' }, { key: 'date', label: 'Date' }, { key: 'signatoryName', label: 'Signatory Name' }, { key: 'signatoryTitle', label: 'Signatory Title' }].map((f) => (
              <button key={f.key} onClick={() => setBody((b) => `${b} {{${f.key}}}`)} title={f.label} className="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200 border border-slate-200">{'{{'}{f.key}{'}}'}</button>
            ))}
          </div>
          {meta?.module && (
            <div className="rounded-xl bg-sky-50 border border-sky-100 p-3">
              <p className="text-xs font-semibold text-sky-700 mb-2">Module mapping — this letter type belongs to <strong>{meta.moduleLabel}</strong>, and any module can use it:</p>
              <div className="flex flex-wrap gap-2">
                {integratedTypes.map((t) => (
                  <label key={t.module} className="inline-flex items-center gap-1.5 text-xs text-slate-600 bg-white border border-slate-200 rounded-lg px-2 py-1 cursor-pointer">
                    <input type="checkbox" checked={mappings.includes(t.module!)} onChange={() => toggleMapping(t.module!)} className="accent-sky-600" />{t.moduleLabel}
                  </label>
                ))}
              </div>
            </div>
          )}
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600">
            <input type="checkbox" checked={useLetterhead} onChange={(e) => setUseLetterhead(e.target.checked)} className="accent-emerald-600" />Print on company letterhead (auto-built from Letterhead tab)
          </label>
        </div>
        <div className="flex justify-end gap-2 px-5 py-3 border-t border-slate-200">
          <button onClick={onClose} className="px-4 py-2 rounded-lg border border-slate-200 text-slate-600 text-sm font-semibold hover:bg-slate-50">Cancel</button>
          <button onClick={save} className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700">Save template</button>
        </div>
      </div>
    </div>
  );
}

/* ── Letters tab ───────────────────────────────────────────────────── */

function LettersTab({ letters, templates, reload, companyQuery }: { letters: LetterRow[]; templates: TemplateRow[]; reload: () => void; companyQuery: string }) {
  const [viewing, setViewing] = useState<{ id: string; title: string; content: string; type?: string; recipientEmail?: string | null; recipientName?: string | null } | null>(null);
  const [sending, setSending] = useState<SendDialogLetter | null>(null);
  const [open, setOpen] = useState(false);
  const [genType, setGenType] = useState('offer_letter');
  const [genTemplateId, setGenTemplateId] = useState('');
  const [genRecipient, setGenRecipient] = useState('');
  const [genEmployeeId, setGenEmployeeId] = useState('');
  const [genValues, setGenValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  // R82 — recipient Email ID for the Send flow (auto-filled from the module
  // rosters, editable) + the payroll CTC-calculator integration for offer letters.
  const [genEmail, setGenEmail] = useState('');
  const [useCtc, setUseCtc] = useState(true);
  const [ctcAmount, setCtcAmount] = useState('');
  const [ctcCountry, setCtcCountry] = useState('IND');
  const [ctcType, setCtcType] = useState<'ANNUAL' | 'MONTHLY'>('ANNUAL');
  const [ctcPf, setCtcPf] = useState(true);
  const [ctcEsi, setCtcEsi] = useState(true);
  const [ctcTemplates, setCtcTemplates] = useState<Array<{ id: string; name: string }>>([]);
  const [ctcTemplateId, setCtcTemplateId] = useState('');
  const [ctcPreview, setCtcPreview] = useState<Record<string, any> | null>(null);
  const [calcBusy, setCalcBusy] = useState(false);
  // R80 — integrated sources: generate for a Recruitment candidate or an
  // Employee straight from module data (department/designation masters flow
  // in automatically), or type everything manually.
  const [genSource, setGenSource] = useState<'candidate' | 'employee' | 'manual'>('manual');
  const [genApplicationId, setGenApplicationId] = useState('');
  const [candidates, setCandidates] = useState<CandidateOption[]>([]);
  const [employees, setEmployees] = useState<EmployeeOption[]>([]);
  const [rosterLoading, setRosterLoading] = useState(false);
  const meta = letterTypeMeta(genType);
  const typeTemplates = templates.filter((t) => t.type === genType);

  // Load the integrated data when the dialog opens (candidates from
  // Recruitment ATS — jobs with their applications; employees from HR).
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setRosterLoading(true);
    Promise.all([
      fetch('/api/recruitment?limit=100', { headers: getAuthHeaders() }).then((r) => r.json()).catch(() => null),
      fetch('/api/employees?limit=200&excludeInactive=true', { headers: getAuthHeaders() }).then((r) => r.json()).catch(() => null),
    ]).then(([rec, emp]) => {
      if (!alive) return;
      const opts: CandidateOption[] = [];
      for (const j of rec?.jobPostings || []) {
        for (const a of j.applications || []) {
          opts.push({
            applicationId: a.id, candidateName: a.candidateName || 'Unnamed candidate', candidateEmail: a.candidateEmail || '',
            status: a.status || '', expectedSalary: a.expectedSalary || null,
            jobTitle: j.title || j.position || '', department: j.department?.name || '', location: j.location || '', jobSalary: j.salary || null,
          });
        }
      }
      setCandidates(opts);
      const emps: EmployeeOption[] = (emp?.employees || emp?.data?.employees || []).map((e: any) => ({
        id: e.id, name: `${e.firstName || ''} ${e.lastName || ''}`.trim(),
        code: e.employeeId || '', designation: e.designation?.title || '', department: e.department?.name || '',
        joiningDate: e.dateOfJoining || null, email: e.email || null,
      })).filter((e: EmployeeOption) => e.name);
      setEmployees(emps);
      setRosterLoading(false);
    });
    return () => { alive = false; };
  }, [open]);

  const pickCandidate = (applicationId: string) => {
    setGenApplicationId(applicationId);
    setGenEmployeeId('');
    const c = candidates.find((x) => x.applicationId === applicationId);
    if (!c) return;
    setGenRecipient(c.candidateName);
    setGenEmail(c.candidateEmail || '');
    if (c.expectedSalary || c.jobSalary) setCtcAmount(String(c.expectedSalary || c.jobSalary || '').replace(/[^0-9.]/g, ''));
    setGenValues((v) => ({
      ...v,
      candidateName: c.candidateName,
      jobTitle: v.jobTitle || c.jobTitle || '',
      department: v.department || c.department || '',
      postingLocation: v.postingLocation || c.location || '',
      candidateLocation: v.candidateLocation || c.location || '',
      ctc: v.ctc || c.expectedSalary || c.jobSalary || '',
      candidateEmail: c.candidateEmail || '',
    }));
  };

  const pickEmployee = (id: string) => {
    setGenEmployeeId(id);
    setGenApplicationId('');
    const e = employees.find((x) => x.id === id);
    if (!e) return;
    setGenRecipient(e.name);
    setGenEmail(e.email || '');
    setGenValues((v) => ({
      ...v,
      employeeName: e.name,
      employeeCode: v.employeeCode || e.code || '',
      designation: v.designation || e.designation || '',
      department: v.department || e.department || '',
      joiningDate: v.joiningDate || (e.joiningDate ? new Date(e.joiningDate).toISOString().slice(0, 10) : ''),
      employeeEmail: e.email || '',
    }));
  };

  const switchSource = (s: 'candidate' | 'employee' | 'manual') => {
    setGenSource(s);
    setGenApplicationId('');
    setGenEmployeeId('');
    setGenValues({});
    setGenEmail('');
  };

  // R82 — payroll CTC templates (from the payroll module's calculator master)
  useEffect(() => {
    if (!open || genType !== 'offer_letter') return;
    fetch('/api/payroll/ctc-calculator', { headers: getAuthHeaders() })
      .then((r) => r.json())
      .then((d) => setCtcTemplates(Array.isArray(d?.data) ? d.data.map((t: { id: string; name: string }) => ({ id: t.id, name: t.name })) : []))
      .catch(() => setCtcTemplates([]));
  }, [open, genType]);

  // R82 — debounced live CTC preview via the payroll calculator API
  useEffect(() => {
    if (!open || genType !== 'offer_letter' || !useCtc) { setCtcPreview(null); return; }
    const amt = Number(String(ctcAmount || '').replace(/[^0-9.]/g, ''));
    if (!amt || amt <= 0) { setCtcPreview(null); return; }
    setCalcBusy(true);
    const t = setTimeout(async () => {
      try {
        const payload: Record<string, unknown> = { ctcAmount: amt, countryCode: ctcCountry, ctcType };
        if (ctcTemplateId) payload.templateId = ctcTemplateId;
        if (ctcCountry === 'IND') { payload.includePF = ctcPf; payload.includeESI = ctcEsi; }
        const res = await fetch('/api/payroll/ctc-calculator', { method: 'POST', headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        const d = await res.json().catch(() => null);
        if (!res.ok) throw new Error(d?.error || `HTTP ${res.status}`);
        const result = d?.data || null;
        setCtcPreview(result);
        const annual = Number(result?.ctcAnnual || 0);
        if (annual > 0) setGenValues((v) => ({ ...v, ctc: formatIndianNumber(annual) }));
      } catch {
        setCtcPreview(null);
      } finally {
        setCalcBusy(false);
      }
    }, 500);
    return () => clearTimeout(t);
  }, [open, genType, useCtc, ctcAmount, ctcCountry, ctcType, ctcTemplateId, ctcPf, ctcEsi]);

  const sumCtcBucket = (v: unknown): number => {
    if (Array.isArray(v)) return v.reduce((s, r: any) => s + Number(r?.annual || 0), 0);
    if (v && typeof v === 'object') return Object.values(v as Record<string, any>).reduce((s: number, r: any) => s + Number(r?.annual || 0), 0);
    return 0;
  };

  const generate = async () => {
    setBusy(true);
    try {
      // R82 — attach the payroll CTC-calculator structure for offer letters
      const dataPayload: Record<string, unknown> = { ...genValues };
      if (genType === 'offer_letter' && useCtc && ctcPreview) {
        dataPayload.ctcBreakdown = ctcPreview;
        dataPayload.ctcAnnual = Number(ctcPreview.ctcAnnual || 0);
      }
      const payload: Record<string, unknown> = {
        type: genType,
        templateId: genTemplateId || undefined,
        recipientName: genRecipient || undefined,
        recipientEmail: genEmail.trim() || undefined,
        employeeId: genEmployeeId || undefined,
        candidateApplicationId: genApplicationId || undefined,
        data: dataPayload,
        sourceModule: genSource === 'candidate' ? 'recruitment' : genSource === 'employee' ? 'employees' : undefined,
        sourceId: genApplicationId || genEmployeeId || undefined,
        companyId: companyQuery ? new URLSearchParams(companyQuery).get('companyId') : undefined,
      };
      const res = await fetch('/api/hr-letters/letters', {
        method: 'POST', headers: getAuthHeaders(),
        body: JSON.stringify(payload),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(d?.error || `HTTP ${res.status}`);
      toast.success('Letter generated on the company letterhead');
      setViewing({ id: d.letter.id, title: d.letter.title, content: d.letter.content, type: genType, recipientEmail: genEmail.trim() || null, recipientName: genRecipient || null });
      setOpen(false);
      reload();
    } catch (e) {
      toast.error((e as Error).message || 'Generation failed');
    } finally {
      setBusy(false);
    }
  };

  const openLetter = async (id: string) => {
    const r = await fetch(`/api/hr-letters/letters/${id}`, { headers: getAuthHeaders() }).then((x) => x.json()).catch(() => null);
    if (r?.letter) setViewing({ id, title: r.letter.title, content: r.letter.content, type: r.letter.type, recipientEmail: r.letter.recipientEmail || null, recipientName: r.letter.recipientName || null }); else toast.error('Letter not found');
  };

  const sendFromModal = () => {
    if (!viewing) return;
    setSending({ id: viewing.id, title: viewing.title, recipientName: viewing.recipientName, recipientEmail: viewing.recipientEmail || genEmail, type: viewing.type });
  };

  const sourceBtn = (key: 'candidate' | 'employee' | 'manual', label: string, sub: string) => (
    <button onClick={() => switchSource(key)}
      className={`text-left px-3 py-2 rounded-xl border text-xs font-semibold transition-colors ${genSource === key ? 'border-emerald-500 bg-emerald-50 text-emerald-700 shadow-sm' : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50'}`}>
      <div>{label}</div>
      <div className="text-[10px] font-normal opacity-80 mt-0.5">{sub}</div>
    </button>
  );

  return (
    <div className="space-y-4">
      <button onClick={() => setOpen(!open)} className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#16254E] text-white text-sm font-semibold hover:bg-[#1F3268]"><FiPlus className="w-4 h-4" /> Generate a letter</button>
      {open && (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="text-xs font-semibold text-slate-500">Letter type<select value={genType} onChange={(e) => { setGenType(e.target.value); setGenTemplateId(''); }} className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-200 text-sm bg-white">{LETTER_TYPES.map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}</select></label>
            <label className="text-xs font-semibold text-slate-500">Template{typeTemplates.length > 0 ? '' : ' (none of this type — standard will be used)'}<select value={genTemplateId} onChange={(e) => setGenTemplateId(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-200 text-sm bg-white"><option value="">Company default</option>{typeTemplates.map((t) => <option key={t.id} value={t.id}>{t.name}{t.aiGenerated ? ' · AI' : ''}</option>)}</select></label>
            <label className="text-xs font-semibold text-slate-500">Recipient name<input value={genRecipient} onChange={(e) => setGenRecipient(e.target.value)} placeholder="Full name" className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-200 text-sm" /></label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="text-xs font-semibold text-slate-500">Email ID <span className="font-normal text-slate-400">(used by the Send action — auto-filled)</span><input type="email" value={genEmail} onChange={(e) => setGenEmail(e.target.value)} placeholder="recipient@company.com" className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-200 text-sm" /></label>
            <div className="sm:col-span-2 flex items-end"><p className="text-[11px] text-slate-400">Pick a candidate or employee below and the email flows in automatically — or type one manually. The Send action emails the letter to this address.</p></div>
          </div>
          <div className="rounded-xl bg-slate-50 border border-slate-100 p-3 space-y-2">
            <p className="text-xs font-semibold text-slate-600">Generate for — pick from module data or enter manually:</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {sourceBtn('candidate', 'Candidate (Recruitment)', 'auto-fills role, department, location & CTC')}
              {sourceBtn('employee', 'Existing Employee', 'auto-fills designation, department, code & DOJ')}
              {sourceBtn('manual', 'Manual entry', 'type the details yourself')}
            </div>
            {genSource === 'candidate' && (
              <label className="block text-xs font-semibold text-slate-500 pt-1">Candidate (from Recruitment ATS){rosterLoading ? ' — loading…' : candidates.length === 0 ? ' — no candidates yet (add applications in Recruitment)' : ''}
                <select value={genApplicationId} onChange={(e) => pickCandidate(e.target.value)} disabled={rosterLoading || candidates.length === 0} className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-200 text-sm bg-white disabled:bg-slate-100">
                  <option value="">— select a candidate —</option>
                  {candidates.map((c) => <option key={c.applicationId} value={c.applicationId}>{c.candidateName} — {c.jobTitle || 'role TBD'}{c.department ? ` (${c.department})` : ''}{c.status ? ` · ${c.status}` : ''}</option>)}
                </select>
              </label>
            )}
            {genSource === 'employee' && (
              <label className="block text-xs font-semibold text-slate-500 pt-1">Employee (from HR module){rosterLoading ? ' — loading…' : employees.length === 0 ? ' — no active employees found' : ''}
                <select value={genEmployeeId} onChange={(e) => pickEmployee(e.target.value)} disabled={rosterLoading || employees.length === 0} className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-200 text-sm bg-white disabled:bg-slate-100">
                  <option value="">— select an employee —</option>
                  {employees.map((e) => <option key={e.id} value={e.id}>{e.name}{e.designation ? ` — ${e.designation}` : ''}{e.department ? ` (${e.department})` : ''}{e.code ? ` · ${e.code}` : ''}</option>)}
                </select>
              </label>
            )}
            {genSource === 'employee' && (
              <p className="text-[11px] text-slate-400">Department and designation masters flow in from the selected employee&apos;s company records — override any field below if needed.</p>
            )}
            {genSource === 'candidate' && (
              <p className="text-[11px] text-slate-400">Job title, department, posting location and CTC flow in from the job posting the candidate applied to — override any field below if needed.</p>
            )}
          </div>
          {meta && meta.fields.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-slate-500 mb-1.5">{meta.label} fields{genSource !== 'manual' ? ' (auto-filled where possible — editable)' : ''}</p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {meta.fields.map((f) => (
                  <label key={f.key} className="text-xs text-slate-500">{f.label}<input value={genValues[f.key] || ''} onChange={(e) => setGenValues((v) => ({ ...v, [f.key]: e.target.value }))} placeholder={'{{' + f.key + '}}'} className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-200 text-sm" /></label>
                ))}
              </div>
            </div>
          )}
          {genType === 'offer_letter' && (
            <div className="rounded-xl border border-violet-200 bg-violet-50/60 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-2 text-xs font-semibold text-violet-800">
                  <input type="checkbox" checked={useCtc} onChange={(e) => setUseCtc(e.target.checked)} className="accent-violet-600" />
                  Attach CTC structure — computed by the payroll module&apos;s CTC calculator and printed as “Annexure — Compensation Structure” inside the offer letter
                </label>
                {calcBusy && <span className="text-[11px] text-violet-400">calculating…</span>}
              </div>
              {useCtc && (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <label className="text-xs text-slate-500">CTC amount<input value={ctcAmount} onChange={(e) => setCtcAmount(e.target.value)} placeholder="600000" inputMode="decimal" className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-200 text-sm bg-white" /></label>
                    <label className="text-xs text-slate-500">Country<select value={ctcCountry} onChange={(e) => setCtcCountry(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-200 text-sm bg-white"><option value="IND">India</option><option value="USA">USA</option></select></label>
                    <label className="text-xs text-slate-500">Type<select value={ctcType} onChange={(e) => setCtcType(e.target.value as 'ANNUAL' | 'MONTHLY')} className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-200 text-sm bg-white"><option value="ANNUAL">Annual</option><option value="MONTHLY">Monthly</option></select></label>
                    <label className="text-xs text-slate-500">Structure template{ctcTemplates.length ? '' : ' (standard breakup)'}<select value={ctcTemplateId} onChange={(e) => setCtcTemplateId(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-200 text-sm bg-white"><option value="">Standard calculator breakup</option>{ctcTemplates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
                  </div>
                  {ctcCountry === 'IND' && (
                    <div className="flex flex-wrap gap-4 text-xs text-slate-600">
                      <label className="flex items-center gap-1.5"><input type="checkbox" checked={ctcPf} onChange={(e) => setCtcPf(e.target.checked)} className="accent-violet-600" />Include PF</label>
                      <label className="flex items-center gap-1.5"><input type="checkbox" checked={ctcEsi} onChange={(e) => setCtcEsi(e.target.checked)} className="accent-violet-600" />Include ESI</label>
                    </div>
                  )}
                  {ctcPreview && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                      <div className="rounded-lg bg-white border border-violet-100 px-3 py-2"><div className="text-slate-400">Annual CTC</div><div className="font-bold text-violet-900">₹{formatIndianNumber(Number(ctcPreview.ctcAnnual || 0))}</div></div>
                      <div className="rounded-lg bg-white border border-violet-100 px-3 py-2"><div className="text-slate-400">Gross salary / yr</div><div className="font-bold text-violet-900">₹{formatIndianNumber(Number(ctcPreview.grossSalary?.annual || 0))}</div></div>
                      <div className="rounded-lg bg-white border border-violet-100 px-3 py-2"><div className="text-slate-400">Employer contrib. / yr</div><div className="font-bold text-violet-900">₹{formatIndianNumber(sumCtcBucket(ctcPreview.employerContributions))}</div></div>
                      <div className="rounded-lg bg-white border border-violet-100 px-3 py-2"><div className="text-slate-400">Net take-home / yr</div><div className="font-bold text-violet-900">₹{formatIndianNumber(Number(ctcPreview.netTakeHome?.annual || 0))}</div></div>
                    </div>
                  )}
                  <p className="text-[10px] text-violet-500">The Annual CTC merge field fills in automatically — you can still override it in the fields below. Deductions in the annexure are indicative (PF / ESI / PT / estimated TDS).</p>
                </>
              )}
            </div>
          )}
          <div className="flex justify-end"><button onClick={generate} disabled={busy} className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 disabled:opacity-50">{busy ? 'Generating…' : 'Generate letter'}</button></div>
        </div>
      )}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <table className="w-full text-sm">
          <thead><tr className="bg-slate-50 text-slate-500 text-xs uppercase tracking-wide"><th className="text-left px-4 py-3">Letter</th><th className="text-left px-4 py-3">Type</th><th className="text-left px-4 py-3">Recipient</th><th className="text-left px-4 py-3">Source</th><th className="text-left px-4 py-3">Date</th><th className="text-left px-4 py-3">Status</th><th className="text-right px-4 py-3">Actions</th></tr></thead>
          <tbody>
            {letters.map((l) => (
              <tr key={l.id} className="border-t border-slate-100 hover:bg-slate-50/60">
                <td className="px-4 py-3 font-medium text-slate-700 max-w-[240px] truncate">{l.title}</td>
                <td className="px-4 py-3 text-slate-500">{letterTypeMeta(l.type)?.label || l.type}</td>
                <td className="px-4 py-3 text-slate-500">{l.recipientName || '—'}</td>
                <td className="px-4 py-3"><span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">{l.sourceModule || 'manual'}</span></td>
                <td className="px-4 py-3 text-slate-500">{new Date(l.createdAt).toLocaleDateString()}</td>
                <td className="px-4 py-3"><span className={`text-[11px] px-2 py-0.5 rounded-full font-semibold ${l.status === 'sent' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>{l.status}</span></td>
                <td className="px-4 py-3 text-right whitespace-nowrap">
                  <button onClick={() => openLetter(l.id)} className="px-2 py-1 rounded-lg text-slate-500 hover:bg-slate-100" title="View letter"><FiEye className="w-4 h-4 inline" /></button>
                  <button onClick={() => setSending({ id: l.id, title: l.title, recipientName: l.recipientName, recipientEmail: l.recipientEmail || null, type: l.type })} className="px-2 py-1 rounded-lg text-emerald-600 hover:bg-emerald-50" title="Send (email + Direct Offline Hire for offers)"><FiSend className="w-4 h-4 inline" /></button>
                  <button onClick={async () => { if (!confirm('Delete this letter?')) return; await fetch(`/api/hr-letters/letters/${l.id}`, { method: 'DELETE', headers: getAuthHeaders() }); reload(); }} className="px-2 py-1 rounded-lg text-red-500 hover:bg-red-50" title="Delete"><FiTrash2 className="w-4 h-4 inline" /></button>
                </td>
              </tr>
            ))}
            {letters.length === 0 && <tr><td colSpan={7} className="px-4 py-14 text-center text-slate-400 text-sm">No letters generated yet — generate one above or from Recruitment, Onboarding, Termination or F&F.</td></tr>}
          </tbody>
        </table>
      </div>
      {viewing && <LetterPreviewModal letter={viewing} onClose={() => setViewing(null)} onSend={sendFromModal} />}
      {sending && <LetterSendDialog letter={sending} onClose={() => setSending(null)} onSent={() => { reload(); setViewing(null); }} />}
    </div>
  );
}

/* ── Letterhead tab ────────────────────────────────────────────────── */

function LetterheadTab({ letterhead, companyName, reload, companyQuery }: { letterhead: LetterheadRow | null; companyName: string; reload: () => void; companyQuery: string }) {
  const [form, setForm] = useState<LetterheadRow>({
    companyName: letterhead?.companyName || companyName || '',
    logoUrl: letterhead?.logoUrl || null,
    headerImageUrl: letterhead?.headerImageUrl || null,
    addressLines: letterhead?.addressLines || '',
    contactLines: letterhead?.contactLines || '',
    footerHtml: letterhead?.footerHtml || '',
    signatureName: letterhead?.signatureName || '',
    signatureTitle: letterhead?.signatureTitle || '',
    signatureImageUrl: letterhead?.signatureImageUrl || null,
    accentColor: letterhead?.accentColor || '',
  });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof LetterheadRow, v: string | null) => setForm((f) => ({ ...f, [k]: v }));
  const readFile = (k: 'logoUrl' | 'headerImageUrl' | 'signatureImageUrl', file: File | null) => {
    if (!file) return;
    if (file.size > 2.5 * 1024 * 1024) { toast.error('Image too large (max 2.5 MB)'); return; }
    const reader = new FileReader();
    reader.onload = () => set(k, String(reader.result));
    reader.readAsDataURL(file);
  };

  /* ── R81 — AI letterhead builder ─────────────────────────────────────
   * Upload a sample letter (PDF) or an image, or paste the sample text; the
   * AI structures it into the letterhead fields and can draft a reusable
   * letter template from the same sample. Uploaded images / logos also get
   * their dominant brand colour auto-detected client-side (canvas sampling).
   */
  interface AiTemplateDraft { name?: string; type?: string; subject?: string; body?: string }
  const [aiBusy, setAiBusy] = useState(false);
  const [aiFile, setAiFile] = useState<{ name: string; dataUrl: string; kind: 'pdf' | 'image' } | null>(null);
  const [aiSampleText, setAiSampleText] = useState('');
  const [aiHint, setAiHint] = useState('');
  const [aiDraft, setAiDraft] = useState<AiTemplateDraft | null>(null);
  const [aiSource, setAiSource] = useState('');
  const [aiSaveBusy, setAiSaveBusy] = useState(false);

  /** Dominant saturated colour of an image (skips whites/greys/blacks). */
  const dominantBrandColor = (dataUrl: string): Promise<string | null> => new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        const w = c.width = 160; const h = c.height = Math.max(1, Math.round(160 * (img.height / img.width)));
        const ctx = c.getContext('2d');
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, w, h);
        const data = ctx.getImageData(0, 0, w, h).data;
        const buckets = new Map<string, { n: number; r: number; g: number; b: number }>();
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i], g = data[i + 1], b = data[i + 2];
          const max = Math.max(r, g, b), min = Math.min(r, g, b);
          if (min > 215 || max < 30 || max - min < 30) continue; // skip white/black/grey
          const key = `${r >> 5}-${g >> 5}-${b >> 5}`;
          const cur = buckets.get(key) || { n: 0, r: 0, g: 0, b: 0 };
          cur.n++; cur.r += r; cur.g += g; cur.b += b;
          buckets.set(key, cur);
        }
        let best: { n: number; r: number; g: number; b: number } | null = null;
        for (const v of buckets.values()) if (!best || v.n > best.n) best = v;
        if (!best || best.n < 40) return resolve(null);
        const hex = (x: number) => Math.round(x).toString(16).padStart(2, '0');
        resolve(`#${hex(best.r / best.n)}${hex(best.g / best.n)}${hex(best.b / best.n)}`);
      } catch { resolve(null); }
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });

  const pickAiFile = (file: File | null) => {
    if (!file) return;
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
    const isImg = file.type.startsWith('image/');
    if (!isPdf && !isImg) { toast.error('Upload a PDF or an image of the sample letter'); return; }
    if (file.size > 3.5 * 1024 * 1024) { toast.error('File too large (max 3.5 MB)'); return; }
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = String(reader.result);
      setAiFile({ name: file.name, dataUrl, kind: isPdf ? 'pdf' : 'image' });
      if (isImg) {
        const color = await dominantBrandColor(dataUrl);
        if (color) { set('accentColor', color); toast(`Brand colour detected: ${color} — applied to the accent picker`, { icon: '🎨' }); }
      }
    };
    reader.readAsDataURL(file);
  };

  const runAiBuilder = async () => {
    if (!aiFile && !aiSampleText.trim()) { toast.error('Upload a sample letter (PDF/image) or paste its text first'); return; }
    setAiBusy(true); setAiDraft(null); setAiSource('');
    try {
      const payload: Record<string, unknown> = { hint: aiHint || undefined };
      if (aiSampleText.trim()) payload.text = aiSampleText.trim();
      if (aiFile?.kind === 'pdf') payload.pdfBase64 = aiFile.dataUrl;
      const cid = companyQuery ? new URLSearchParams(companyQuery).get('companyId') : undefined;
      if (cid) payload.companyId = cid;
      const res = await fetch('/api/hr-letters/letterhead/analyze', { method: 'POST', headers: getAuthHeaders(), body: JSON.stringify(payload) });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(d?.error || `HTTP ${res.status}`);
      const ex = d.extracted || {};
      setForm((f) => ({
        ...f,
        companyName: ex.companyName || f.companyName,
        addressLines: ex.addressLines || f.addressLines,
        contactLines: ex.contactLines || f.contactLines,
        signatureName: ex.signatureName || f.signatureName,
        signatureTitle: ex.signatureTitle || f.signatureTitle,
        accentColor: f.accentColor || ex.accentColor || '',
      }));
      setAiDraft(d.templateDraft || null);
      setAiSource(d.source || '');
      toast.success('AI designed your letterhead — review the fields below and save');
    } catch (e) {
      toast.error((e as Error).message || 'AI letterhead design failed');
    } finally {
      setAiBusy(false);
    }
  };

  const saveAiDraftTemplate = async () => {
    if (!aiDraft?.body) return;
    setAiSaveBusy(true);
    try {
      const cid = companyQuery ? new URLSearchParams(companyQuery).get('companyId') : undefined;
      const res = await fetch(`/api/hr-letters/templates${companyQuery ? `?${companyQuery}` : ''}`, {
        method: 'POST', headers: getAuthHeaders(),
        body: JSON.stringify({
          name: aiDraft.name || 'AI sample template',
          type: aiDraft.type || 'custom',
          subject: aiDraft.subject || '',
          body: aiDraft.body,
          useLetterhead: true,
          moduleMappings: [],
          aiGenerated: true,
          sourceType: 'ai',
          companyId: cid,
        }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(d?.error || `HTTP ${res.status}`);
      toast.success('Template saved from the sample letter');
      setAiDraft(null);
      reload();
    } catch (e) {
      toast.error((e as Error).message || 'Saving template failed');
    } finally {
      setAiSaveBusy(false);
    }
  };

  const save = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/hr-letters/letterhead${companyQuery ? `?${companyQuery}` : ''}`, {
        method: 'PUT', headers: getAuthHeaders(),
        body: JSON.stringify({ ...form, companyId: companyQuery ? new URLSearchParams(companyQuery).get('companyId') : undefined }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(d?.error || `HTTP ${res.status}`);
      toast.success('Letterhead saved — every letter now prints on it');
      reload();
    } catch (e) {
      toast.error((e as Error).message || 'Save failed');
    } finally {
      setBusy(false);
    }
  };
  const preview = useMemo(() => wrapWithLetterhead('<p>Dear Recipient,</p><p>This is a preview of your company letterhead. Once configured, every generated letter prints on this page automatically.</p><p>Sincerely,</p><p><strong>HR Team</strong></p>', form, companyName || form.companyName || ''), [form, companyName]);
  return (
    <div className="space-y-4">
      {/* R81 — AI letterhead builder: upload a sample letter, the AI designs the letterhead */}
      <div className="rounded-2xl border border-violet-200 bg-gradient-to-br from-violet-50 to-white p-5 space-y-3">
        <div className="flex items-center gap-2">
          <FiZap className="w-5 h-5 text-violet-600" />
          <div>
            <p className="text-sm font-semibold text-slate-800">AI Letterhead Builder — upload a sample letter, the AI designs it for you</p>
            <p className="text-xs text-slate-500 mt-0.5">Have a letter from any company? Upload it (PDF), drop an image, or paste its text — the AI fills the company name, address, website / e-mail line and signatory, detects the brand colour and can draft a matching letter template. Review everything below, then save.</p>
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <label className="text-xs font-semibold text-violet-700 md:col-span-1">Sample letter (PDF ≤ 3.5 MB — full AI extraction)
            <input type="file" accept="application/pdf,image/*" onChange={(e) => pickAiFile(e.target.files?.[0] || null)} className="mt-1 w-full text-xs file:mr-2 file:px-3 file:py-1.5 file:rounded-lg file:border-0 file:bg-violet-600 file:text-white file:text-xs file:font-semibold file:cursor-pointer" />
            {aiFile && <span className="block mt-1 text-[11px] text-slate-500 truncate">{aiFile.kind === 'pdf' ? 'PDF' : 'Image'}: {aiFile.name}</span>}
          </label>
          <label className="text-xs font-semibold text-violet-700 md:col-span-1">Or paste the sample letter text (works for scans too)
            <textarea value={aiSampleText} onChange={(e) => setAiSampleText(e.target.value)} rows={2} placeholder={'Marq AI Tech Pvt Ltd\nwww.marqaitech.com · info@marqaitech.com\n338/14, Sri Nilayam ...'} className="mt-1 w-full px-3 py-2 rounded-lg border border-violet-200 text-sm" />
          </label>
          <label className="text-xs font-semibold text-violet-700 md:col-span-1">Anything the AI should know (optional)
            <input value={aiHint} onChange={(e) => setAiHint(e.target.value)} placeholder="e.g. use the green from the logo; signatory is the FOUNDER &amp; CEO" className="mt-1 w-full px-3 py-2 rounded-lg border border-violet-200 text-sm" />
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={runAiBuilder} disabled={aiBusy} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-violet-600 text-white text-xs font-semibold hover:bg-violet-700 disabled:opacity-50">
            <FiZap className="w-3.5 h-3.5" />{aiBusy ? 'Designing your letterhead…' : 'Design my letterhead with AI'}
          </button>
          <span className="text-[11px] text-slate-400">Images also auto-detect the brand accent colour from the pixels. PDFs and pasted text give the full extraction.</span>
        </div>
        {aiDraft?.body && (
          <div className="rounded-xl border border-violet-200 bg-white p-3 space-y-2">
            <p className="text-xs font-semibold text-violet-700">AI also drafted a reusable letter template from this sample — “{aiDraft.name || 'Untitled'}” ({aiDraft.type || 'custom'}){aiSource ? ` · analysed by ${aiSource === 'ai' ? 'AI' : 'rules engine'}` : ''}</p>
            <details>
              <summary className="text-[11px] text-slate-500 cursor-pointer">Preview the drafted template</summary>
              <div className="mt-2 max-h-40 overflow-y-auto rounded-lg bg-slate-50 border border-slate-100 p-2 text-[11px] leading-relaxed text-slate-600" dangerouslySetInnerHTML={{ __html: aiDraft.body }} />
            </details>
            <button onClick={saveAiDraftTemplate} disabled={aiSaveBusy} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-violet-300 text-violet-700 text-xs font-semibold hover:bg-violet-50 disabled:opacity-50">
              <FiPlus className="w-3.5 h-3.5" />{aiSaveBusy ? 'Saving…' : 'Save as company template'}
            </button>
          </div>
        )}
      </div>
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
      <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
        <p className="text-sm font-semibold text-slate-700">Company letterhead — upload it once and the system auto-builds every letter (and payslip header address) on it.</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="text-xs font-semibold text-slate-500">Company name (as printed)<input value={form.companyName || ''} onChange={(e) => set('companyName', e.target.value)} className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-200 text-sm" /></label>
          <label className="text-xs font-semibold text-slate-500">Logo (PNG/JPG ≤ 2.5 MB)<input type="file" accept="image/*" onChange={(e) => readFile('logoUrl', e.target.files?.[0] || null)} className="mt-1 w-full text-xs" /></label>
          <label className="text-xs font-semibold text-slate-500 sm:col-span-2">Contact line (website / e-mail, shown under the company name)<input value={form.contactLines || ''} onChange={(e) => set('contactLines', e.target.value)} placeholder="www.marqaitech.com  ·  info@marqaitech.com" className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-200 text-sm" /></label>
          <label className="text-xs font-semibold text-slate-500 sm:col-span-2">Full letterhead image (optional — replaces the logo+address header)<input type="file" accept="image/*" onChange={(e) => readFile('headerImageUrl', e.target.files?.[0] || null)} className="mt-1 w-full text-xs" /></label>
        </div>
        <label className="block text-xs font-semibold text-slate-500">Registered address (one per line — letters AND payslips print this)<textarea value={form.addressLines || ''} onChange={(e) => set('addressLines', e.target.value)} rows={3} className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-200 text-sm" /></label>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="text-xs font-semibold text-slate-500">Signatory name<input value={form.signatureName || ''} onChange={(e) => set('signatureName', e.target.value)} className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-200 text-sm" /></label>
          <label className="text-xs font-semibold text-slate-500">Signatory title<input value={form.signatureTitle || ''} onChange={(e) => set('signatureTitle', e.target.value)} className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-200 text-sm" /></label>
          <label className="text-xs font-semibold text-slate-500 sm:col-span-2">Signature &amp; seal image (printed between “For COMPANY” and the signatory name — one strip containing the signature and the round seal works best)<input type="file" accept="image/*" onChange={(e) => readFile('signatureImageUrl', e.target.files?.[0] || null)} className="mt-1 w-full text-xs" /></label>
          <label className="text-xs font-semibold text-slate-500">Brand accent colour (header rule &amp; corner ribbons)<div className="mt-1 flex items-center gap-2"><input type="color" value={form.accentColor || '#16254E'} onChange={(e) => set('accentColor', e.target.value)} className="w-10 h-9 rounded border border-slate-200" /><input value={form.accentColor || ''} onChange={(e) => set('accentColor', e.target.value)} placeholder="#16254E" className="flex-1 px-3 py-2 rounded-lg border border-slate-200 text-sm" /></div></label>
        </div>
        <label className="block text-xs font-semibold text-slate-500">Footer (plain text or HTML)<textarea value={form.footerHtml || ''} onChange={(e) => set('footerHtml', e.target.value)} rows={2} className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-200 text-sm font-mono text-xs" /></label>
        <button onClick={save} disabled={busy} className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 disabled:opacity-50">{busy ? 'Saving…' : 'Save letterhead'}</button>
      </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-col">
          <p className="text-sm font-semibold text-slate-700 mb-2 flex items-center gap-2">Live preview <span className="text-[10px] font-normal text-slate-400 inline-flex items-center gap-1"><FiMaximize2 className="w-3 h-3" /> exactly how letters will print</span></p>
          <iframe title="letterhead preview" srcDoc={preview} className="flex-1 min-h-[480px] w-full bg-slate-50 rounded-xl border border-slate-100" />
        </div>
      </div>
    </div>
  );
}

/* ── Integrations tab ──────────────────────────────────────────────── */

function IntegrationsTab({ templates, letters }: { templates: TemplateRow[]; letters: LetterRow[] }) {
  const integrated = LETTER_TYPES.filter((t) => t.module);
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      {integrated.map((t) => {
        const mapped = templates.some((tpl) => tpl.type === t.code);
        const generated = letters.filter((l) => l.type === t.code).length;
        return (
          <div key={t.code} className="bg-white rounded-2xl border border-slate-200 p-5">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-slate-800 text-sm">{t.label}</h3>
              <span className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${mapped ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>{mapped ? 'template ready' : 'standard template'}</span>
            </div>
            <p className="text-xs text-slate-500 mt-1.5">Integrated with <strong>{t.moduleLabel}</strong> — generate from the module or here. {generated} letter(s) issued so far.</p>
            <div className="flex gap-2 mt-3">
              <a href={MODULE_LINKS[t.module!] || '#'} className="px-3 py-1.5 rounded-lg border border-slate-200 text-slate-600 text-xs font-semibold hover:bg-slate-50">Open {t.moduleLabel}</a>
              <a href={`/hr-letters?tab=letters`} className="px-3 py-1.5 rounded-lg border border-sky-200 text-sky-700 text-xs font-semibold hover:bg-sky-50">Generate now</a>
            </div>
          </div>
        );
      })}
      <div className="bg-white rounded-2xl border border-dashed border-slate-200 p-5 md:col-span-2">
        <h3 className="font-semibold text-slate-700 text-sm">Any module can issue letters</h3>
        <p className="text-xs text-slate-500 mt-1">Templates are mapped by type, and every module (present or future) can call the same generation API with its own data — the letter prints on the company letterhead automatically. Use the &quot;Module mapping&quot; checkboxes in a template to declare which modules use it.</p>
      </div>
    </div>
  );
}
