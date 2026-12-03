'use client';

/**
 * Attendance Policy Rules — list screen + 8-step policy wizard.
 *
 * The menu opens the LIST screen (uploaded reference image): a policy table
 * (Policy | Version | Effective | Status | Actions) with search, an
 * "Add Policy" button and view (eye) / edit (pencil) / delete (dustbin)
 * actions per row. "Add Policy" starts the 8-step wizard from step one:
 * Policy Information → Applicability → Grace, Late and Early Logs → Working
 * hours and Evaluation → Overtime → Weekend rules → Auto-Present → Review &
 * configure. Every save creates a new immutable AttendancePolicyVersion row
 * which then appears in the list.
 *
 * Revision 2 (change list 1-8, see model.ts):
 *  - Next glows green only when the current step's mandatory fields are valid
 *    (disabled until then) on every step.
 *  - Field-level changes live in steps.tsx / model.ts (TDD-tested).
 *  - Edit loads a saved version into the wizard (save = new version);
 *    View shows the read-only configuration; Delete removes the row.
 */

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import {
  FiChevronLeft, FiChevronRight, FiCheck, FiEdit2, FiEye, FiFileText,
  FiPlus, FiSave, FiSearch, FiSliders, FiTrash2,
} from 'react-icons/fi';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/store/authStore';
import { getAuthHeaders as getSessionAuthHeaders } from '@/lib/token-storage';
import {
  WIZARD_STEPS,
  createDefaultPolicyDraft,
  draftFromSaved,
  validateStep,
  validateAll,
  nextVersion,
  buildSavePayload,
  summarizeForReview,
  SCOPE_ALL,
  type PolicyDraft,
} from '@/lib/attendance-policy-wizard/model';
import {
  StepPolicyInfo,
  StepApplicability,
  StepGraceLate,
  StepWorkingHours,
  StepOvertime,
  StepWeekendRules,
  StepAutoPresent,
  StepReview,
  type ScopeOptions,
  type StepProps,
} from './steps';

const ADMIN_ROLES = ['super_admin', 'tenant_admin', 'admin'];

const EMPTY_SCOPE: ScopeOptions = {
  locations: [{ value: SCOPE_ALL, label: 'All locations' }],
  departments: [{ value: SCOPE_ALL, label: 'All departments' }],
  shifts: [{ value: SCOPE_ALL, label: 'All shifts' }],
  employees: [{ value: '', label: 'None — apply to the scope above' }],
};

/* immutable nested set: set(draft, 'graceLate.gracePeriodMinutes', 10) */
function setIn<T>(obj: T, path: string, value: unknown): T {
  const keys = path.split('.');
  const clone: Record<string, unknown> = Array.isArray(obj) ? [...(obj as unknown[])] : { ...(obj as Record<string, unknown>) };
  let cur = clone;
  for (let i = 0; i < keys.length - 1; i++) {
    const k = keys[i];
    const nextVal = cur[k];
    cur[k] = Array.isArray(nextVal) ? [...(nextVal as unknown[])] : { ...(nextVal as Record<string, unknown>) };
    cur = cur[k] as Record<string, unknown>;
  }
  cur[keys[keys.length - 1]] = value;
  return clone as unknown as T;
}

interface SavedVersion {
  id: string;
  policyCode: string;
  version: string;
  name: string;
  policyStatus: string;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  description: string;
  documentName: string | null;
  documentSize: number | null;
  scope: Record<string, unknown>;
  graceLate: Record<string, unknown>;
  workingHours: Record<string, unknown>;
  overtime: Record<string, unknown>;
  weekend: Record<string, unknown>;
  autoPresent: Record<string, unknown>;
  status: string;
  createdAt: string;
}

const STEP_BODIES: ((p: StepProps) => JSX.Element)[] = [
  StepPolicyInfo,
  StepApplicability,
  StepGraceLate,
  StepWorkingHours,
  StepOvertime,
  StepWeekendRules,
  StepAutoPresent,
  StepReview,
];

const fmtDate = (s: string | null | undefined): string =>
  s && /^\d{4}-\d{2}-\d{2}$/.test(s.slice(0, 10)) ? s.slice(0, 10) : '—';

type Mode = 'list' | 'wizard' | 'view';

export default function AttendancePolicyRulesPage() {
  const { user } = useAuthStore();
  const isAdmin = !!user && ADMIN_ROLES.includes(user.role);

  /* list state */
  const [mode, setMode] = useState<Mode>('list');
  const [versions, setVersions] = useState<SavedVersion[]>([]);
  const [search, setSearch] = useState('');
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [viewing, setViewing] = useState<SavedVersion | null>(null);

  /* wizard state */
  const [draft, setDraft] = useState<PolicyDraft>(createDefaultPolicyDraft());
  const [baseDraft, setBaseDraft] = useState<PolicyDraft>(createDefaultPolicyDraft());
  const [step, setStep] = useState(0);
  const [visited, setVisited] = useState(0);
  const [showErrors, setShowErrors] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [scope, setScope] = useState<ScopeOptions>(EMPTY_SCOPE);

  /* live per-step validation — drives the glowing Next button */
  const stepKey = WIZARD_STEPS[step]?.key ?? 'policy-info';
  const stepErrors = useMemo(
    () => (stepKey === 'review' ? { ok: true, errors: {} } : validateStep(stepKey, draft)),
    [stepKey, draft]
  );
  const stepValid = stepKey === 'review' || stepErrors.ok;

  const set = useCallback((path: string, value: unknown) => {
    setDraft((d) => setIn(d, path, value));
  }, []);

  const loadScopeOptions = useCallback(async () => {
    const headers = getSessionAuthHeaders();
    const safe = async <T,>(url: string): Promise<T | null> => {
      try {
        const res = await fetch(url, { headers });
        if (!res.ok) return null;
        return (await res.json()) as T;
      } catch {
        return null;
      }
    };
    const [branches, departments, shifts, employees] = await Promise.all([
      safe<{ data: { id: string; name: string }[] }>('/api/branches?limit=100'),
      safe<{ data: { id: string; name: string }[] }>('/api/departments?limit=100'),
      safe<{ data: { id: string; name: string }[] }>('/api/shifts?limit=100'),
      safe<{ employees: { id: string; firstName: string; lastName: string; employeeId?: string }[] }>(
        '/api/employees?limit=100&status=active'
      ),
    ]);
    setScope({
      locations: [
        { value: SCOPE_ALL, label: 'All locations' },
        ...(branches?.data ?? []).map((b) => ({ value: b.id, label: b.name })),
      ],
      departments: [
        { value: SCOPE_ALL, label: 'All departments' },
        ...(departments?.data ?? []).map((d) => ({ value: d.id, label: d.name })),
      ],
      shifts: [
        { value: SCOPE_ALL, label: 'All shifts' },
        ...(shifts?.data ?? []).map((s) => ({ value: s.id, label: s.name ?? 'Shift' })),
      ],
      employees: [
        { value: '', label: 'None — apply to the scope above' },
        ...(employees?.employees ?? []).map((e) => ({
          value: e.id,
          label: `${e.firstName ?? ''} ${e.lastName ?? ''}${e.employeeId ? ' — ' + e.employeeId : ''}`.trim(),
        })),
      ],
    });
  }, []);

  const loadVersions = useCallback(async (): Promise<SavedVersion[]> => {
    try {
      const res = await fetch('/api/attendance-policy-versions', { headers: getSessionAuthHeaders() });
      if (!res.ok) return [];
      const j = (await res.json()) as { data?: SavedVersion[] };
      return j.data ?? [];
    } catch {
      return [];
    }
  }, []);

  useEffect(() => {
    (async () => {
      await loadScopeOptions();
      setVersions(await loadVersions());
      setLoaded(true);
    })();
  }, [loadScopeOptions, loadVersions]);

  /* ── list actions ── */
  const startAdd = () => {
    setDraft(createDefaultPolicyDraft());
    setBaseDraft(createDefaultPolicyDraft());
    setStep(0);
    setVisited(0);
    setShowErrors(false);
    setMode('wizard');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const startEdit = (v: SavedVersion) => {
    /* edit a saved version: prefill it; saving creates the next version */
    const d = draftFromSaved(v as unknown as Record<string, unknown>);
    d.version = nextVersion(latestVersionForCode(versions, v.policyCode));
    setDraft(d);
    setBaseDraft(draftFromSaved(v as unknown as Record<string, unknown>));
    setStep(0);
    setVisited(0);
    setShowErrors(false);
    setMode('wizard');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const startView = (v: SavedVersion) => {
    setViewing(v);
    setMode('view');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDelete = async () => {
    if (!deleteConfirmId) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/attendance-policy-versions?id=${deleteConfirmId}`, {
        method: 'DELETE',
        headers: getSessionAuthHeaders(),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        toast.error(j.error || 'Delete failed');
        return;
      }
      toast.success('Policy version deleted');
      setVersions(await loadVersions());
    } catch {
      toast.error('Delete failed — network error');
    } finally {
      setDeleting(false);
      setDeleteConfirmId(null);
    }
  };

  /* ── wizard navigation ── */
  const goNext = () => {
    if (!stepValid) {
      setShowErrors(true);
      return;
    }
    setShowErrors(false);
    setStep((s) => Math.min(s + 1, WIZARD_STEPS.length - 1));
    setVisited((v) => Math.max(v, Math.min(step + 1, WIZARD_STEPS.length - 1)));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const goPrev = () => {
    setShowErrors(false);
    setStep((s) => Math.max(s - 1, 0));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const jumpTo = (i: number) => {
    if (i <= visited && i !== step) {
      setShowErrors(false);
      setStep(i);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const onCancel = () => {
    if (JSON.stringify(draft) !== JSON.stringify(baseDraft)) {
      if (!window.confirm('Discard unsaved changes and return to the policy list?')) return;
    }
    setMode('list');
    setStep(0);
    setVisited(0);
    setShowErrors(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  /* ── save: new immutable version, then back to the list ── */
  const onSave = async () => {
    const v = validateAll(draft);
    if (!v.ok) {
      setShowErrors(true);
      const firstKey = Object.keys(v.errors)[0];
      const firstStep = WIZARD_STEPS.findIndex((s) => firstKey.startsWith(s.key + '.'));
      if (firstStep >= 0) {
        setStep(firstStep);
        setVisited((x) => Math.max(x, firstStep));
      }
      toast.error('Fix the highlighted fields before saving');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/attendance-policy-versions', {
        method: 'POST',
        headers: getSessionAuthHeaders(),
        body: JSON.stringify(buildSavePayload(draft)),
      });
      const j = (await res.json().catch(() => ({}))) as {
        message?: string;
        error?: string;
        data?: SavedVersion;
      };
      if (!res.ok || !j.data) {
        toast.error(j.error || 'Save failed');
        return;
      }
      toast.success(j.message || 'Saved — new immutable version created');
      setVersions(await loadVersions());
      /* saved policy now lists on the first screen with its actions */
      setMode('list');
      setStep(0);
      setVisited(0);
      setShowErrors(false);
      setDraft(createDefaultPolicyDraft());
      setBaseDraft(createDefaultPolicyDraft());
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch {
      toast.error('Save failed — network error');
    } finally {
      setSaving(false);
    }
  };

  /* ── access control ── */
  if (!isAdmin) {
    return (
      <div className="p-6 max-w-6xl mx-auto">
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-8 text-center">
          <FiSliders className="w-8 h-8 text-slate-300 mx-auto mb-3" />
          <h1 className="text-lg font-semibold text-slate-900">Attendance Policy Rules</h1>
          <p className="text-sm text-slate-500 mt-1">
            You need tenant administrator access to configure attendance policy rules.
          </p>
        </div>
      </div>
    );
  }

  /* ───────────────────────── LIST MODE (uploaded image) ───────────────────────── */
  if (mode === 'list') {
    const q = search.trim().toLowerCase();
    const fVersions = q
      ? versions.filter(
          (v) =>
            v.name.toLowerCase().includes(q) ||
            v.policyCode.toLowerCase().includes(q) ||
            v.version.toLowerCase().includes(q)
        )
      : versions;
    return (
      <div className="space-y-6">
        {/* header */}
        <div className="flex items-center gap-2">
          <FiSliders className="w-5 h-5 text-teal-500" />
          <h1 className="text-lg font-semibold text-thb-text-primary">Attendance Policy Rules</h1>
          <span className="text-xs text-thb-text-muted">({versions.length})</span>
        </div>
        <p className="text-sm text-thb-text-secondary -mt-3">
          Configure the attendance policy — grace, evaluation, overtime, weekend and auto-present
          rules. Every save creates a new immutable version.
        </p>

        {/* add policy */}
        <div className="flex items-center justify-end">
          <button
            onClick={startAdd}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-teal-500 text-white rounded-lg hover:bg-teal-600 font-medium text-sm shadow-sm shadow-teal-500/25 transition-colors"
          >
            <FiPlus className="w-4 h-4" /> Add Policy
          </button>
        </div>

        {/* search */}
        <div className="relative">
          <FiSearch className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-thb-text-muted" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by title..."
            className="w-full pl-10 pr-4 py-2.5 rounded-lg border border-thb-border bg-white text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400"
          />
        </div>

        {/* table */}
        {loaded ? (
          <div className="thb-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr>
                    {['Policy', 'Version', 'Effective', 'Status', 'Actions'].map((h, i) => (
                      <th
                        key={h}
                        className={
                          'px-4 py-3 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider border-b border-thb-border bg-slate-50/50 ' +
                          (i === 4 ? 'text-right' : 'text-left')
                        }
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {fVersions.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-12 text-center">
                        <FiFileText className="w-10 h-10 text-thb-text-muted mx-auto mb-3" />
                        <p className="text-thb-text-secondary font-medium">
                          {versions.length === 0 ? 'No attendance policies found' : 'No policies match your search'}
                        </p>
                      </td>
                    </tr>
                  ) : (
                    fVersions.map((v) => (
                      <tr
                        key={v.id}
                        className={`transition-colors ${deleteConfirmId === v.id ? 'bg-red-50' : 'hover:bg-slate-50/50'}`}
                      >
                        {deleteConfirmId === v.id ? (
                          <td colSpan={5} className="px-4 py-3">
                            <div className="flex items-center justify-between gap-3">
                              <div className="flex items-center gap-2">
                                <FiTrash2 className="w-4 h-4 text-red-500" />
                                <span className="text-sm text-red-600">
                                  Delete <b>{v.name}</b> ({v.policyCode} {v.version})?
                                </span>
                              </div>
                              <div className="flex items-center gap-2">
                                <button
                                  onClick={() => setDeleteConfirmId(null)}
                                  className="px-3 py-1 text-xs font-medium rounded-lg border border-thb-border hover:bg-slate-50"
                                >
                                  Cancel
                                </button>
                                <button
                                  onClick={handleDelete}
                                  disabled={deleting}
                                  className="px-3 py-1 text-xs font-medium rounded-lg bg-red-500 text-white hover:bg-red-600 disabled:opacity-50"
                                >
                                  {deleting ? 'Deleting...' : 'Delete'}
                                </button>
                              </div>
                            </div>
                          </td>
                        ) : (
                          <>
                            <td className="px-4 py-3 border-b border-thb-border/50">
                              <p className="text-sm font-medium text-thb-text-primary">{v.name}</p>
                              <p className="text-xs text-thb-text-muted">
                                {v.policyCode}
                                {v.documentName ? ' · ' + v.documentName : ''}
                              </p>
                            </td>
                            <td className="px-4 py-3 text-sm text-thb-text-secondary border-b border-thb-border/50">
                              {v.version}
                            </td>
                            <td className="px-4 py-3 text-sm text-thb-text-secondary border-b border-thb-border/50">
                              {fmtDate(v.effectiveFrom)} → {v.effectiveTo ? fmtDate(v.effectiveTo) : 'Open'}
                            </td>
                            <td className="px-4 py-3 text-sm border-b border-thb-border/50">
                              <span
                                className={
                                  'inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ' +
                                  (v.policyStatus === 'Active'
                                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                    : 'bg-slate-100 text-slate-600 border border-slate-200')
                                }
                              >
                                {v.policyStatus}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-sm text-right border-b border-thb-border/50">
                              <div className="flex items-center justify-end gap-1">
                                <button
                                  onClick={() => startView(v)}
                                  className="p-1.5 rounded-lg text-thb-text-muted hover:text-teal-500 hover:bg-teal-50 transition-colors"
                                  title="View"
                                >
                                  <FiEye className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  onClick={() => startEdit(v)}
                                  className="p-1.5 rounded-lg text-thb-text-muted hover:text-green-500 hover:bg-green-50 transition-colors"
                                  title="Edit (saving creates a new version)"
                                >
                                  <FiEdit2 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  onClick={() => setDeleteConfirmId(v.id)}
                                  className="p-1.5 rounded-lg text-thb-text-muted hover:text-red-500 hover:bg-red-50 transition-colors"
                                  title="Delete"
                                >
                                  <FiTrash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-center py-12">
            <FiSliders className="w-8 h-8 animate-spin text-teal-400" />
          </div>
        )}
      </div>
    );
  }

  /* ───────────────────────── VIEW MODE ───────────────────────── */
  if (mode === 'view' && viewing) {
    const d = draftFromSaved(viewing as unknown as Record<string, unknown>);
    const sections = summarizeForReview(d);
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FiEye className="w-5 h-5 text-teal-500" />
            <h1 className="text-lg font-semibold text-thb-text-primary">
              {viewing.name} — {viewing.policyCode} {viewing.version}
            </h1>
          </div>
          <button
            onClick={() => setMode('list')}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50 transition-colors"
          >
            <FiChevronLeft className="w-4 h-4" /> Back to list
          </button>
        </div>
        <div className="thb-card p-5 grid grid-cols-1 md:grid-cols-4 gap-4 text-sm">
          <div>
            <p className="text-xs text-thb-text-muted mb-0.5">Policy status</p>
            <p className="font-medium text-thb-text-primary">{viewing.policyStatus}</p>
          </div>
          <div>
            <p className="text-xs text-thb-text-muted mb-0.5">Effective from</p>
            <p className="font-medium text-thb-text-primary">{fmtDate(viewing.effectiveFrom)}</p>
          </div>
          <div>
            <p className="text-xs text-thb-text-muted mb-0.5">Effective to</p>
            <p className="font-medium text-thb-text-primary">
              {viewing.effectiveTo ? fmtDate(viewing.effectiveTo) : 'Open-ended'}
            </p>
          </div>
          <div>
            <p className="text-xs text-thb-text-muted mb-0.5">Policy document</p>
            <p className="font-medium text-thb-text-primary truncate">
              {viewing.documentName ?? '—'}
            </p>
          </div>
        </div>
        {sections.map((s) => (
          <div key={s.title} className="thb-card p-5">
            <h3 className="text-sm font-semibold text-thb-text-primary mb-3">{s.title}</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-2">
              {s.fields.map((f) => (
                <div
                  key={f.label}
                  className="flex items-baseline justify-between gap-4 border-b border-thb-border/50 py-1.5"
                >
                  <span className="text-sm text-thb-text-secondary">{f.label}</span>
                  <span className="text-sm font-medium text-thb-text-primary text-right">{f.value}</span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    );
  }

  /* ───────────────────────── WIZARD MODE ───────────────────────── */
  const errorsShown = showErrors ? stepErrors.errors : {};
  return (
    <div className="space-y-6">
      {/* header + back */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold text-thb-text-primary">Attendance Policy Rules</h1>
          <p className="text-sm text-thb-text-secondary mt-0.5">
            Configure the attendance policy step by step. Every save creates a new immutable version.
          </p>
        </div>
        <button
          onClick={() => setMode('list')}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50 transition-colors"
        >
          <FiChevronLeft className="w-4 h-4" /> Policy list
        </button>
      </div>

      {/* stepper */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm px-4 py-4 overflow-x-auto">
        <div className="flex items-center min-w-[760px]">
          {WIZARD_STEPS.map((s, i) => {
            const done = i < step;
            const active = i === step;
            return (
              <Fragment key={s.key}>
                <button
                  type="button"
                  onClick={() => jumpTo(i)}
                  disabled={i > visited}
                  className="flex items-center gap-2 group disabled:cursor-default"
                >
                  <span
                    className={
                      'flex items-center justify-center w-8 h-8 rounded-full text-sm font-semibold transition-colors ' +
                      (done
                        ? 'bg-emerald-600 text-white'
                        : active
                          ? 'bg-emerald-600 text-white ring-4 ring-emerald-100'
                          : 'bg-slate-200 text-slate-500 group-hover:bg-slate-300')
                    }
                  >
                    {done ? <FiCheck className="w-4 h-4" /> : i + 1}
                  </span>
                  <span
                    className={
                      'text-xs whitespace-nowrap ' +
                      (active ? 'text-emerald-700 font-semibold' : done ? 'text-slate-600' : 'text-slate-400')
                    }
                  >
                    {s.title}
                  </span>
                </button>
                {i < WIZARD_STEPS.length - 1 ? (
                  <span className={'flex-1 h-0.5 mx-2 ' + (i < step ? 'bg-emerald-500' : 'bg-slate-200')} />
                ) : null}
              </Fragment>
            );
          })}
        </div>
      </div>

      {/* step body */}
      {loaded ? (
        STEP_BODIES[step]({ draft, set, errors: errorsShown, scope })
      ) : (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-10 text-center text-sm text-slate-400">
          Loading policy…
        </div>
      )}

      {/* footer — Next glows green when the step's mandatory fields are valid */}
      <div className="flex items-center justify-end gap-3 pb-6">
        <button
          type="button"
          onClick={goPrev}
          disabled={step === 0}
          className={
            'inline-flex items-center gap-1.5 h-10 px-4 rounded-lg text-sm font-medium border border-emerald-300 text-emerald-700 ' +
            'hover:bg-emerald-50 disabled:opacity-40 disabled:cursor-default'
          }
        >
          <FiChevronLeft className="w-4 h-4" /> Previous
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="h-10 px-4 rounded-lg text-sm font-medium bg-slate-900 text-white hover:bg-slate-800"
        >
          Cancel
        </button>
        {step < WIZARD_STEPS.length - 1 ? (
          <button
            type="button"
            onClick={goNext}
            disabled={!stepValid}
            title={stepValid ? 'Continue to the next step' : 'Fill all mandatory fields to continue'}
            className={
              'inline-flex items-center gap-1.5 h-10 px-5 rounded-lg text-sm font-semibold transition-all ' +
              (stepValid
                ? 'bg-emerald-500 text-white shadow-[0_0_16px_rgba(16,185,129,0.55)] hover:bg-emerald-600'
                : 'bg-slate-200 text-slate-400 cursor-not-allowed')
            }
          >
            Next <FiChevronRight className="w-4 h-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={onSave}
            disabled={saving || !loaded}
            className="inline-flex items-center gap-1.5 h-10 px-5 rounded-lg text-sm font-semibold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 shadow-[0_0_16px_rgba(16,185,129,0.55)]"
          >
            <FiSave className="w-4 h-4" /> {saving ? 'Saving…' : 'Save Policy'}
          </button>
        )}
      </div>
    </div>
  );
}

/* the edit wizard pre-bumps the version to the latest saved for that code */
function latestVersionForCode(versions: SavedVersion[], policyCode: string): string | null {
  const forCode = versions.filter((v) => v.policyCode === policyCode);
  return forCode.length ? forCode[0].version : null;
}
