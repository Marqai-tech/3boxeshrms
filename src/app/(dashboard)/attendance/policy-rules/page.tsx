'use client';

/**
 * Attendance Policy Rules — the 8-step policy wizard (rebuilt).
 *
 * Steps: Policy Information → Policy Applicability → Grace and Late Approval
 * → Working hours and Evaluation → Overtime → Weekend rules → Auto-Present
 * → Review & configure. Field set, defaults, helpers and option sets are
 * cloned from the uploaded screen specification; every value lives in the
 * TDD-tested model at src/lib/attendance-policy-wizard/model.ts.
 *
 * Saving creates a new immutable AttendancePolicyVersion row (never
 * overwrites); the latest saved version prefills the wizard for editing and
 * the version label is pre-bumped for the next save.
 *
 * Replaces the former screen: the localStorage settings panel and the
 * tenant-specific Marqaitech preview are superseded by this wizard.
 */

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { FiCheck, FiChevronLeft, FiChevronRight, FiSave, FiSliders } from 'react-icons/fi';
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
  companies: [],
  locations: [{ value: '', label: 'All locations' }],
  departments: [{ value: '', label: 'All departments' }],
  shifts: [{ value: '', label: 'All shifts' }],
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
  versionStatus: string;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  description: string;
  documentName: string | null;
  documentSize: number | null;
  scope: Record<string, string | null>;
  graceLate: Record<string, unknown>;
  workingHours: Record<string, unknown>;
  overtime: Record<string, unknown>;
  weekend: Record<string, unknown>;
  autoPresent: Record<string, unknown>;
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

export default function AttendancePolicyRulesPage() {
  const { user } = useAuthStore();
  const isAdmin = !!user && ADMIN_ROLES.includes(user.role);

  const [draft, setDraft] = useState<PolicyDraft>(createDefaultPolicyDraft());
  const [baseDraft, setBaseDraft] = useState<PolicyDraft>(createDefaultPolicyDraft());
  const [step, setStep] = useState(0);
  const [visited, setVisited] = useState(0);
  const [showErrors, setShowErrors] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [scope, setScope] = useState<ScopeOptions>(EMPTY_SCOPE);
  const [versions, setVersions] = useState<SavedVersion[]>([]);
  const [savedInfo, setSavedInfo] = useState<string | null>(null);

  /* live per-step validation; rendered only after the user tries to advance */
  const stepKey = WIZARD_STEPS[step]?.key ?? 'policy-info';
  const stepErrors = useMemo(
    () => (stepKey === 'review' ? { ok: true, errors: {} } : validateStep(stepKey, draft)),
    [stepKey, draft]
  );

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
    const [companies, branches, departments, shifts, employees] = await Promise.all([
      safe<{ companies: { id: string; name: string }[] }>('/api/companies'),
      safe<{ data: { id: string; name: string }[] }>('/api/branches?limit=100'),
      safe<{ data: { id: string; name: string }[] }>('/api/departments?limit=100'),
      safe<{ data: { id: string; name: string }[] }>('/api/shifts?limit=100'),
      safe<{ employees: { id: string; firstName: string; lastName: string; employeeId?: string }[] }>(
        '/api/employees?limit=100&status=active'
      ),
    ]);
    setScope({
      companies: (companies?.companies ?? []).map((c) => ({ value: c.id, label: c.name })),
      locations: [
        { value: '', label: 'All locations' },
        ...(branches?.data ?? []).map((b) => ({ value: b.id, label: b.name })),
      ],
      departments: [
        { value: '', label: 'All departments' },
        ...(departments?.data ?? []).map((d) => ({ value: d.id, label: d.name })),
      ],
      shifts: [
        { value: '', label: 'All shifts' },
        ...(shifts?.data ?? []).map((s) => ({
          value: s.id,
          label: s.name ?? 'Shift',
        })),
      ],
      employees: [
        { value: '', label: 'None — apply to the scope above' },
        ...(employees?.employees ?? []).map((e) => ({
          value: e.id,
          label: `${e.firstName ?? ''} ${e.lastName ?? ''}${e.employeeId ? ' — ' + e.employeeId : ''}`.trim(),
        })),
      ],
    });
    return companies?.companies ?? [];
  }, []);

  const loadVersions = useCallback(async () => {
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
      const companies = await loadScopeOptions();
      const data = await loadVersions();
      setVersions(data);
      const latest = data[0];
      if (latest) {
        /* prefill from the latest version; the next save bumps the version */
        const d = draftFromSaved(latest as unknown as Record<string, unknown>);
        d.version = nextVersion(latest.version);
        setDraft(d);
        setBaseDraft(draftFromSaved(latest as unknown as Record<string, unknown>));
      } else {
        const d = createDefaultPolicyDraft();
        if (companies.length === 1) d.scope.companyId = companies[0].id;
        setDraft(d);
        setBaseDraft(d);
      }
      setLoaded(true);
    })();
  }, [loadScopeOptions, loadVersions]);

  /* ── navigation ── */
  const goNext = () => {
    if (stepKey !== 'review' && !stepErrors.ok) {
      setShowErrors(true);
      toast.error('Fix the highlighted fields before continuing');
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
    if (window.confirm('Discard unsaved changes and reset the wizard to the last saved version?')) {
      setDraft(baseDraft);
      setStep(0);
      setVisited(0);
      setShowErrors(false);
      toast.success('Wizard reset');
    }
  };

  /* ── save: new immutable version ── */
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
      setSavedInfo(`${j.data.policyCode} ${j.data.version} · ${j.data.name}`);
      const d = draftFromSaved(j.data as unknown as Record<string, unknown>);
      d.version = nextVersion(j.data.version);
      setDraft(d);
      setBaseDraft(draftFromSaved(j.data as unknown as Record<string, unknown>));
      setVersions(await loadVersions());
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

  const errorsShown = showErrors ? stepErrors.errors : {};

  return (
    <div className="p-4 md:p-6 max-w-6xl mx-auto space-y-6">
      {/* header */}
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Attendance Policy Rules</h1>
        <p className="text-sm text-slate-500 mt-1">
          Configure the attendance policy — grace, evaluation, overtime, weekend and auto-present rules.
          Every save creates a new immutable version.
        </p>
        {versions.length > 0 ? (
          <p className="text-xs text-slate-400 mt-1">
            {versions.length} saved version{versions.length > 1 ? 's' : ''} · latest:{' '}
            {versions[0].policyCode} {versions[0].version} — {versions[0].name}
          </p>
        ) : null}
        {savedInfo ? (
          <p className="text-xs text-emerald-700 mt-1">Saved: {savedInfo}</p>
        ) : null}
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

      {/* footer */}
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
            className="inline-flex items-center gap-1.5 h-10 px-5 rounded-lg text-sm font-medium bg-slate-200 text-slate-800 hover:bg-slate-300"
          >
            Next <FiChevronRight className="w-4 h-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={onSave}
            disabled={saving || !loaded}
            className="inline-flex items-center gap-1.5 h-10 px-5 rounded-lg text-sm font-semibold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            <FiSave className="w-4 h-4" /> {saving ? 'Saving…' : 'Save Policy'}
          </button>
        )}
      </div>
    </div>
  );
}
