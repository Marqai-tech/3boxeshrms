'use client';
/* ═══════════════════════════════════════════════════════════════════════════
   Role & Permission Settings — page-level permission matrix.

   Implemented from the supplied design reference (role-permission-settings
   mock): the company selector drives a deduplicated RBAC role list (company
   role preferred over tenant-level duplicate), three module tabs (Recruitment
   15 pages, Pre-boarding 7, On-boarding 16) stay isolated, and a module-level
   access switch is saved with the page matrix for one selected company+role.
   One selected company+role is kept while switching tabs; Copy Permissions is
   intentionally removed.
   tabs. Save persists per-page action grants (View/Create/Edit/Delete/
   Approve/Submit/Export/Configure), record scopes, sensitive-data and
   document-download switches to /api/rbac/role-module-permissions — real
   persistence, real audit history.

   This page is route content only: the global HRMS shell/sidebar stays
   mounted (this route lives inside the (dashboard) group layout).
   ═══════════════════════════════════════════════════════════════════════════ */

import { useEffect, useState, useCallback, useMemo } from 'react';
import { FiRefreshCw, FiSave, FiRotateCcw, FiSearch, FiShield, FiEye, FiFileText, FiClock } from 'react-icons/fi';
import toast from 'react-hot-toast';
import { BackButton } from '@/components/hrms/BackButton';
import { useAuthStore } from '@/store/authStore';

function getAuthHeaders() {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

/* ── Types ── */
interface Company { id: string; name: string; code?: string }
interface Role { id: string; name: string; key: string; companyId: string | null; isSystem: boolean; _count?: { userRoles: number } }
interface PageGrant { key: string; label: string; actions: string[] }
interface AccessSettings { recordScope: string; scopeDepartmentId?: string | null; sensitiveData: boolean; downloadDocuments: boolean }
interface AuditEntry { id: string; summary: string; actorEmail: string | null; createdAt: string }

const MODULES = [
  { key: 'recruitment', label: 'Recruitment' },
  { key: 'preboarding', label: 'Pre-boarding' },
  { key: 'onboarding', label: 'On-boarding' },
];
const ACTIONS: { key: string; label: string }[] = [
  { key: 'view', label: 'View' },
  { key: 'create', label: 'Create' },
  { key: 'edit', label: 'Edit' },
  { key: 'delete', label: 'Delete' },
  { key: 'approve', label: 'Approve' },
  { key: 'submit', label: 'Submit' },
  { key: 'export', label: 'Export' },
  { key: 'configure', label: 'Configure' },
];
const SCOPES: { key: string; label: string; hint: string }[] = [
  { key: 'all_records', label: 'All Records', hint: 'Access all records in this module' },
  { key: 'own_records', label: 'Own Records Only', hint: 'Access only records created by this user' },
  { key: 'reporting_team', label: 'Reporting Team', hint: 'Access records owned by their reporting team' },
  { key: 'department', label: 'Department-wise', hint: 'Limit access to a selected department' },
  { key: 'assigned', label: 'Assigned Records', hint: 'Access records assigned to this user' },
];

const BTN = 'h-9 px-4 rounded-[7px] text-sm font-semibold inline-flex items-center gap-1.5 transition';
const BTN_SOFT = `${BTN} border border-slate-200 bg-white text-slate-600 hover:bg-slate-50`;

export default function RolePermissionSettingsPage() {
  const { user } = useAuthStore();
  const isAdmin = ['super_admin', 'tenant_admin', 'ceo'].includes(user?.role || '');

  /* company + role (kept across module tabs) */
  const [companies, setCompanies] = useState<Company[]>([]);
  const [companyId, setCompanyId] = useState('');
  const [roles, setRoles] = useState<Role[]>([]);
  const [roleId, setRoleId] = useState('');

  /* module tab state */
  const [moduleKey, setModuleKey] = useState('recruitment');
  const [pages, setPages] = useState<PageGrant[]>([]);
  const [moduleEnabled, setModuleEnabled] = useState(true);
  const [access, setAccess] = useState<AccessSettings>({ recordScope: 'all_records', sensitiveData: false, downloadDocuments: false });
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [search, setSearch] = useState('');

  /* ui state */
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [showAudit, setShowAudit] = useState(false);
  const [catalogCounts, setCatalogCounts] = useState<Record<string, number>>({});

  /* ── Load companies (Company module) ── */
  const fetchCompanies = useCallback(async () => {
    try {
      const res = await fetch('/api/companies', { headers: getAuthHeaders() });
      const data = await res.json();
      const list: Company[] = (Array.isArray(data) ? data : data.companies || data.data || []) as Company[];
      setCompanies(list);
      if (list.length && !companyId) setCompanyId(list[0].id);
    } catch {
      toast.error('Failed to load companies');
    }
  }, [companyId]);

  /* ── Load roles for selected company (RBAC role source, company + tenant-level) ── */
  const fetchRoles = useCallback(async (cid: string) => {
    if (!cid) return;
    try {
      const res = await fetch(`/api/rbac/roles?companyId=${encodeURIComponent(cid)}&limit=200`, { headers: getAuthHeaders() });
      const data = await res.json();
      const incoming: Role[] = (Array.isArray(data) ? data : data.roles || data.data || []) as Role[];
      // The roles endpoint can include both the company copy and its
      // tenant-level counterpart. Prefer the selected company's role and
      // show one option per role name.
      const deduped = new Map<string, Role>();
      [...incoming]
        .sort((a, b) => Number(b.companyId === cid) - Number(a.companyId === cid))
        .forEach((r) => {
          const key = r.name.trim().toLocaleLowerCase();
          if (key && !deduped.has(key)) deduped.set(key, r);
        });
      const list = [...deduped.values()].sort((a, b) => a.name.localeCompare(b.name));
      setRoles(list);
      // keep the selected role when still valid for the new company, else first role
      setRoleId((prev) => (list.some((r) => r.id === prev) ? prev : list[0]?.id || ''));
    } catch {
      toast.error('Failed to load roles');
    }
  }, []);

  /* ── Load the matrix for (role, module) ── */
  const fetchMatrix = useCallback(async (rid: string, mKey: string) => {
    if (!rid || !mKey) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/rbac/role-module-permissions?roleId=${encodeURIComponent(rid)}&moduleKey=${mKey}`, { headers: getAuthHeaders() });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load');
      setPages(data.pages || []);
      setModuleEnabled(data.moduleEnabled !== false);
      setAccess({
        recordScope: data.access?.recordScope || 'all_records',
        scopeDepartmentId: data.access?.scopeDepartmentId || null,
        sensitiveData: !!data.access?.sensitiveData,
        downloadDocuments: !!data.access?.downloadDocuments,
      });
      setAudit(data.audit || []);
      setCatalogCounts((prev) => ({ ...prev, [mKey]: (data.pages || []).length }));
      setDirty(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to load permissions');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchCompanies(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  useEffect(() => { if (companyId) fetchRoles(companyId); }, [companyId, fetchRoles]);
  useEffect(() => { if (roleId) fetchMatrix(roleId, moduleKey); }, [roleId, moduleKey, fetchMatrix]);

  const role = roles.find((r) => r.id === roleId) || null;
  const company = companies.find((c) => c.id === companyId) || null;
  const moduleTab = MODULES.find((m) => m.key === moduleKey)!;

  /* filtered pages by search */
  const filteredPages = useMemo(
    () => pages.filter((p) => p.label.toLowerCase().includes(search.trim().toLowerCase())),
    [pages, search]
  );

  /* toggle one action on one page */
  const toggleAction = (pageKey: string, action: string) => {
    setPages((prev) =>
      prev.map((p) =>
        p.key === pageKey
          ? { ...p, actions: p.actions.includes(action) ? p.actions.filter((a) => a !== action) : [...p.actions, action] }
          : p
      )
    );
    setDirty(true);
  };
  const setRowAll = (pageKey: string, on: boolean) => {
    setPages((prev) =>
      prev.map((p) => (p.key === pageKey ? { ...p, actions: on ? ACTIONS.map((a) => a.key) : [] } : p))
    );
    setDirty(true);
  };
  const setAll = (on: boolean) => {
    setPages((prev) => prev.map((p) => ({ ...p, actions: on ? ACTIONS.map((a) => a.key) : [] })));
    setDirty(true);
  };

  /* ── SAVE — persists page grants + access settings ── */
  const save = async () => {
    if (!roleId) return;
    setSaving(true);
    try {
      const res = await fetch('/api/rbac/role-module-permissions', {
        method: 'PUT',
        headers: getAuthHeaders(),
        body: JSON.stringify({ roleId, moduleKey, moduleEnabled, pages, access }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save');
      toast.success(`Permissions saved — ${data.pages?.length ?? pages.length} pages for ${role?.name || 'role'} (${moduleKey})`);
      setDirty(false);
      fetchMatrix(roleId, moduleKey);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to save permissions');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50/60">
      <div className="mx-auto max-w-[1600px] px-4 py-5 sm:px-6">
        {/* breadcrumb + back */}
        <div className="mb-4 flex items-center gap-3 text-xs text-slate-500">
          <BackButton fallbackHref="/recruitment" label="Back" />
          <span>Recruitment › Role Permissions</span>
        </div>

        {/* title card */}
        <div className="mb-3 flex flex-wrap items-center gap-4 rounded-2xl border border-slate-200 bg-white p-5">
          <div className="grid h-12 w-12 place-items-center rounded-xl bg-emerald-50 text-2xl text-emerald-600">
            <FiShield />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-bold tracking-tight text-slate-800">Role &amp; Permission Settings</h1>
            <p className="text-xs text-slate-500">Manage Recruitment, Pre-boarding, and Onboarding access for each company role.</p>
          </div>
        </div>

        {/* selectors: company → role (company drives the role list) */}
        <div className="mb-3 grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 md:grid-cols-2 xl:grid-cols-4">
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">Company</span>
            <select
              value={companyId}
              onChange={(e) => { setCompanyId(e.target.value); }}
              className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 focus:border-green-500 focus:outline-none"
            >
              {companies.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            <span className="mt-1 block text-[11px] text-slate-400">{companies.length} companies · from the Company module</span>
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">Role (scoped to company)</span>
            <select
              value={roleId}
              onChange={(e) => setRoleId(e.target.value)}
              className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 focus:border-green-500 focus:outline-none"
            >
              {roles.map((r) => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </select>
            <span className="mt-1 block text-[11px] text-slate-400">
              {roles.length} unique roles · sourced from the selected company
            </span>
          </label>
          <div className="flex flex-col justify-end">
            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">Module access</span>
            <button
              type="button"
              role="switch"
              aria-checked={moduleEnabled}
              onClick={() => { setModuleEnabled((enabled) => !enabled); setDirty(true); }}
              className="flex h-10 items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 text-left hover:bg-slate-50"
            >
              <span className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${moduleEnabled ? 'bg-emerald-500' : 'bg-slate-300'}`}>
                <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${moduleEnabled ? 'translate-x-4' : 'translate-x-0.5'}`} />
              </span>
              <span className="min-w-0">
                <span className="block text-xs font-semibold text-slate-700">{moduleEnabled ? 'Module enabled' : 'Module disabled'}</span>
                <span className="block text-[10px] text-slate-400">{moduleEnabled ? 'Allow access to this module' : 'Block access for this role'}</span>
              </span>
            </button>
          </div>
          <div className="flex items-end gap-2">
            <label className="relative block flex-1">
              <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">Filter pages</span>
              <FiSearch className="pointer-events-none absolute left-3 top-[38px] text-slate-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search pages…"
                className="h-10 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-sm text-slate-700 focus:border-green-500 focus:outline-none"
              />
            </label>
            <button onClick={() => fetchMatrix(roleId, moduleKey)} className={BTN_SOFT} title="Reload">
              <FiRefreshCw /> Reload
            </button>
          </div>
        </div>

        {/* module tabs — page lists stay isolated per module */}
        <div className="mb-3 flex flex-wrap items-center gap-1.5 rounded-2xl border border-slate-200 bg-white p-2">
          {MODULES.map((m) => (
            <button
              key={m.key}
              onClick={() => { setModuleKey(m.key); setSearch(''); }}
              className={`${BTN} ${moduleKey === m.key ? 'bg-green-600 text-white' : 'text-slate-600 hover:bg-slate-100'}`}
            >
              {m.label}
              <span className="ml-1 rounded bg-black/10 px-1.5 py-0.5 text-[10px] font-bold">
                {catalogCounts[m.key] ?? ''}
              </span>
            </button>
          ))}
          <span className="ml-auto flex items-center gap-2 pr-2 text-[11px] text-slate-400">
            {dirty ? <span className="font-semibold text-amber-600">● unsaved changes</span> : 'All changes saved'}
          </span>
        </div>

        {!isAdmin && (
          <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-700">
            You are viewing permissions; only super/tenant admins can save changes.
          </div>
        )}

        {/* matrix + side panel */}
        <div className="grid gap-3 xl:grid-cols-[1fr_340px]">
          {/* permission matrix */}
          <div className="rounded-2xl border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 p-3">
              <button onClick={() => setAll(true)} className={BTN_SOFT}>Select All</button>
              <button onClick={() => setAll(false)} className={BTN_SOFT}>Clear All</button>
              <span className="ml-auto text-xs text-slate-500">
                {filteredPages.length} pages · {moduleTab.label}
              </span>
            </div>
            <div className="max-h-[540px] overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur">
                  <tr className="text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    <th className="px-4 py-2.5">Pages / Screens</th>
                    {ACTIONS.map((a) => (
                      <th key={a.key} className="px-2 py-2.5 text-center">{a.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr><td colSpan={9} className="p-8 text-center text-sm text-slate-400">Loading…</td></tr>
                  ) : filteredPages.length === 0 ? (
                    <tr><td colSpan={9} className="p-8 text-center text-sm text-slate-400">No pages match this search.</td></tr>
                  ) : (
                    filteredPages.map((p) => (
                      <tr key={p.key} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5">
                          <button
                            onClick={() => setRowAll(p.key, p.actions.length !== ACTIONS.length)}
                            className="text-left text-[13px] font-medium text-slate-700 hover:text-green-700"
                            title="Toggle all actions for this page"
                          >
                            {p.label}
                          </button>
                        </td>
                        {ACTIONS.map((a) => (
                          <td key={a.key} className="px-2 py-2 text-center">
                            <input
                              type="checkbox"
                              checked={p.actions.includes(a.key)}
                              onChange={() => toggleAction(p.key, a.key)}
                              className="h-4 w-4 cursor-pointer accent-green-600"
                            />
                          </td>
                        ))}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* data access rules + additional switches */}
          <div className="space-y-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <h2 className="text-sm font-bold text-slate-800">Data Access Rules</h2>
              <p className="mb-3 text-[11px] text-slate-500">Which records this company role can access in {moduleTab.label}.</p>
              <div className="space-y-2.5">
                {SCOPES.map((s) => (
                  <label key={s.key} className={`block cursor-pointer rounded-lg border p-2.5 transition ${access.recordScope === s.key ? 'border-green-300 bg-green-50/60' : 'border-slate-200 hover:bg-slate-50'}`}>
                    <span className="flex items-center gap-2 text-[13px] font-semibold text-slate-700">
                      <input
                        type="radio"
                        name="recordScope"
                        checked={access.recordScope === s.key}
                        onChange={() => { setAccess((a) => ({ ...a, recordScope: s.key })); setDirty(true); }}
                        className="accent-green-600"
                      />
                      {s.label}
                    </span>
                    <span className="mt-0.5 block pl-6 text-[11px] leading-snug text-slate-500">{s.hint}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <h3 className="text-sm font-bold text-slate-800">Additional Permissions</h3>
              <div className="mt-3 space-y-3">
                <label className="flex items-center justify-between text-[13px] font-medium text-slate-700">
                  Sensitive Data Access
                  <input
                    type="checkbox"
                    checked={access.sensitiveData}
                    onChange={(e) => { setAccess((a) => ({ ...a, sensitiveData: e.target.checked })); setDirty(true); }}
                    className="h-4 w-4 accent-green-600"
                  />
                </label>
                <label className="flex items-center justify-between text-[13px] font-medium text-slate-700">
                  Download Documents
                  <input
                    type="checkbox"
                    checked={access.downloadDocuments}
                    onChange={(e) => { setAccess((a) => ({ ...a, downloadDocuments: e.target.checked })); setDirty(true); }}
                    className="h-4 w-4 accent-green-600"
                  />
                </label>
              </div>
            </div>
          </div>
        </div>

        {/* permission preview + audit history — real data */}
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            <div className="flex items-center gap-2">
              <FiEye className="text-green-600" />
              <b className="text-sm text-slate-800">Permission Preview</b>
            </div>
            <p className="mt-1 text-[11px] text-slate-500">Pages and actions {role?.name || 'this role'} can access in {moduleTab.label}.</p>
            <button onClick={() => setShowPreview((v) => !v)} className={`${BTN_SOFT} mt-2`}>
              {showPreview ? 'Hide' : 'View'} Preview
            </button>
            {showPreview && (
              <div className="mt-3 max-h-48 overflow-auto rounded-lg bg-slate-50 p-3">
                {pages.filter((p) => p.actions.length > 0).length === 0 ? (
                  <p className="text-xs text-slate-400">No pages granted yet in this module.</p>
                ) : (
                  <ul className="space-y-1.5 text-xs text-slate-600">
                    {pages.filter((p) => p.actions.length > 0).map((p) => (
                      <li key={p.key} className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-slate-700">{p.label}</span>
                        {p.actions.map((a) => (
                          <span key={a} className="rounded bg-green-100 px-1.5 py-0.5 text-[10px] font-bold text-green-700">{a}</span>
                        ))}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            <div className="flex items-center gap-2">
              <FiClock className="text-green-600" />
              <b className="text-sm text-slate-800">Audit History</b>
            </div>
            <p className="mt-1 text-[11px] text-slate-500">Previous permission changes for this role and module.</p>
            <button onClick={() => setShowAudit((v) => !v)} className={`${BTN_SOFT} mt-2`}>
              {showAudit ? 'Hide' : 'View'} History
            </button>
            {showAudit && (
              <div className="mt-3 max-h-48 overflow-auto rounded-lg bg-slate-50 p-3">
                {audit.length === 0 ? (
                  <p className="text-xs text-slate-400">No changes recorded yet for this module.</p>
                ) : (
                  <ul className="space-y-2 text-xs text-slate-600">
                    {audit.map((a) => (
                      <li key={a.id} className="border-b border-slate-200 pb-1.5 last:border-0">
                        <span className="font-semibold text-slate-700">{a.summary}</span>
                        <span className="block text-[10px] text-slate-400">
                          {a.actorEmail || 'unknown'} · {new Date(a.createdAt).toLocaleString()}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </div>

        {/* footer — save bar */}
        <div className="sticky bottom-0 mt-3 flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white/95 p-3 backdrop-blur">
          <span className="text-xs text-slate-500">
            Showing {filteredPages.length} {moduleTab.label} pages for <b>{role?.name || '…'}</b>
            {company ? <> at <b>{company.name}</b></> : null}
          </span>
          <div className="ml-auto flex items-center gap-2">
            <button
              onClick={() => fetchMatrix(roleId, moduleKey)}
              className={BTN_SOFT}
              title="Discard unsaved edits and reload"
            >
              <FiRotateCcw /> Reset
            </button>
            <button
              onClick={save}
              disabled={saving || !isAdmin || !roleId}
              className={`${BTN} bg-green-600 text-white hover:bg-green-700 disabled:cursor-not-allowed disabled:opacity-50`}
            >
              <FiSave /> {saving ? 'Saving…' : 'Save Permissions'}
            </button>
          </div>
        </div>
        <div className="h-6" />
      </div>
    </div>
  );
}
