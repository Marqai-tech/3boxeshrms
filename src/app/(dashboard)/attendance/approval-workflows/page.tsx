'use client';

/**
 * Approval Workflows — request-group approval workflow wizard.
 *
 * 5-step wizard cloned from the uploaded screen specification (screens 1–8):
 *   1. Approval Hierarchy & Request-Type rule
 *   2. Approval Availability and Fail-Back and Proxy Management
 *   3. SLA and Escalations
 *   4. Workflow Preview
 *   5. Finish
 *
 * The screen-1 card set (Attendance Regularisation / On Duty (OD) /
 * Overtime (OT) / WFH-Permission-GatePass-HolidayWork-Comp-off) is
 * SELECTABLE: each card carries its uploaded illustration and switches the
 * wizard to that group. The fields are identical for every group (user spec);
 * only the title, member request types and card image differ.
 *
 * Saving maps the wizard draft onto the workflow-config API (per-group
 * levels + rules), and the proxy panel persists through
 * /api/attendance/proxy-delegations.
 */

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import {
  FiCheck, FiChevronLeft, FiChevronRight, FiGitBranch, FiRefreshCw, FiSave,
} from 'react-icons/fi';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/store/authStore';
import { getAuthHeaders as getSessionAuthHeaders } from '@/lib/token-storage';
import RegularizationReleasePanel from '@/components/attendance/RegularizationReleasePanel';
import {
  AW_STEPS,
  AW_REQUEST_GROUPS,
  awGroupByKey,
  createDefaultApprovalDraft,
  draftFromSaved,
  proxyStatusFor,
  validateStep,
  validateAll,
  buildSavePayload,
  type ApprovalWorkflowDraft,
  type AwGroupKey,
} from '@/lib/attendance-approval-wizard/model';
import {
  StepHierarchy,
  StepAvailability,
  StepSla,
  StepPreview,
  StepFinish,
  type AwScopeOptions,
} from './steps';

const ADMIN_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin'];

const EMPTY_SCOPE: AwScopeOptions = {
  organizations: [{ value: '', label: 'All organizations' }],
  departments: [{ value: 'all', label: 'All departments' }],
  grades: [{ value: 'all', label: 'All grades' }],
  approvers: [
    { value: 'reporting_manager', label: 'Reporting Manager (L1)' },
    { value: 'department_head', label: 'Department Head / HOD' },
    { value: 'hr_admin', label: 'HR Administrator' },
    { value: 'project_manager', label: 'Project Manager' },
    { value: 'vp_director', label: 'VP / Director' },
    { value: 'security', label: 'Security (Turnstile)' },
  ],
  persons: [{ value: '', label: 'Select person/role' }],
};

/* immutable nested set: set(draft, 'levels.0.approverRole', 'hr_admin') */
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

/* renders the active step as a real component (stable hooks order) */
function StepBodySwitch({ step, props }: { step: number; props: AwStepPropsShape }) {
  switch (step) {
    case 0: return <StepHierarchy {...props} />;
    case 1: return <StepAvailability {...props} />;
    case 2: return <StepSla {...props} />;
    case 3: return <StepPreview {...props} />;
    default: return <StepFinish {...props} />;
  }
}

type AwStepPropsShape = Parameters<typeof StepHierarchy>[0];

function ApprovalWorkflowsContent() {
  const { user } = useAuthStore();
  const isAdmin = !!user && ADMIN_ROLES.includes(user.role);

  /* wizard state — the active request-type group switches the whole wizard */
  const [group, setGroup] = useState<AwGroupKey>('REGULARIZATION');
  const [draft, setDraft] = useState<ApprovalWorkflowDraft>(createDefaultApprovalDraft());
  const [baseDraft, setBaseDraft] = useState<ApprovalWorkflowDraft>(createDefaultApprovalDraft());
  const [step, setStep] = useState(0);
  const [visited, setVisited] = useState(0);
  const [showErrors, setShowErrors] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [proxySaving, setProxySaving] = useState(false);
  const [scope, setScope] = useState<AwScopeOptions>(EMPTY_SCOPE);

  /* live per-step validation — drives the Next button */
  const stepKey = AW_STEPS[step]?.key ?? 'hierarchy';
  const stepErrors = useMemo(
    () => validateStep(stepKey, draft),
    [stepKey, draft],
  );
  const stepValid = stepErrors.ok;

  const set = useCallback((path: string, value: unknown) => {
    setDraft((d) => setIn(d, path, value));
  }, []);

  /* ── load scope options (departments + employees) + existing config ── */
  const loadScope = useCallback(async (): Promise<Partial<AwScopeOptions>> => {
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
    const [departments, employees] = await Promise.all([
      safe<{ data: { id: string; name: string }[] }>('/api/departments?limit=100'),
      safe<{ employees: { id: string; firstName: string; lastName: string; employeeId?: string }[] }>(
        '/api/employees?limit=100&status=active',
      ),
    ]);
    return {
      departments: [
        { value: 'all', label: 'All departments' },
        ...(departments?.data ?? []).map((d) => ({ value: d.id, label: d.name })),
      ],
      persons: [
        { value: '', label: 'Select person/role' },
        ...(employees?.employees ?? []).map((e) => ({
          value: e.id,
          label: `${e.firstName ?? ''} ${e.lastName ?? ''}${e.employeeId ? ' — ' + e.employeeId : ''}`.trim(),
        })),
      ],
    };
  }, []);

  const loadConfig = useCallback(async (groupKey: AwGroupKey) => {
    try {
      const res = await fetch('/api/attendance/workflow-config', { headers: getSessionAuthHeaders() });
      if (!res.ok) return;
      const j = await res.json();
      const cfg = j?.configs?.[groupKey];
      if (cfg?.levels) {
        const saved = {
          group: groupKey,
          name: cfg.name || `${awGroupByKey(groupKey).title} Approval Workflow`,
          levels: cfg.levels,
          requestTypes: awGroupByKey(groupKey).members,
          availability: {},
          sla: {},
        };
        const d = draftFromSaved(saved as unknown as Record<string, unknown>);
        // slaHours from the first level of the saved config
        if (cfg.levels?.[0]?.slaHours) d.sla.slaHours = cfg.levels[0].slaHours;
        setDraft(d);
        setBaseDraft(d);
      } else {
        // no saved config for this group yet — start from the group defaults
        const d = createDefaultApprovalDraft(groupKey);
        setDraft(d);
        setBaseDraft(d);
      }
    } catch {
      /* default draft stays */
    }
  }, []);

  /* load proxy rows into the wizard draft (screen 5 table) */
  const loadProxies = useCallback(async () => {
    try {
      const res = await fetch('/api/attendance/proxy-delegations', { headers: getSessionAuthHeaders() });
      if (!res.ok) return [] as Array<{ id: string; approverId: string; approverName: string; proxyName: string; startDate: string; endDate: string; scope: string; status: string }>;
      const j = await res.json();
      const rows = (j.data ?? []).map((r: Record<string, unknown>) => ({
        id: String(r.id),
        approverName: String(r.approverName ?? 'Unknown'),
        proxyName: String(r.proxyName ?? 'Unknown'),
        startDate: String(r.startDate ?? '').slice(0, 10),
        endDate: String(r.endDate ?? '').slice(0, 10),
        scope: String(r.scope ?? 'all'),
        status: proxyStatusFor(String(r.startDate ?? ''), String(r.endDate ?? '')),
      }));
      setDraft((d) => ({ ...d, proxies: rows }));
      return rows;
    } catch {
      return [];
    }
  }, []);

  useEffect(() => {
    (async () => {
      const scopePatch = await loadScope();
      setScope((s) => ({ ...s, ...scopePatch }));
      await loadConfig(group);
      await loadProxies();
      setLoaded(true);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ── proxy actions (Add Proxy modal → API) ── */
  const addProxy = async (row: { approverPerson: string; proxyPerson: string; startDate: string; endDate: string; scope: string }) => {
    setProxySaving(true);
    try {
      const res = await fetch('/api/attendance/proxy-delegations', {
        method: 'POST',
        headers: getSessionAuthHeaders(),
        body: JSON.stringify({
          approverId: row.approverPerson,
          proxyId: row.proxyPerson,
          startDate: row.startDate,
          endDate: row.endDate,
          scope: row.scope,
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(j.error || 'Failed to add proxy');
        return;
      }
      toast.success('Proxy delegation created');
      await loadProxies();
    } catch {
      toast.error('Failed to add proxy — network error');
    } finally {
      setProxySaving(false);
    }
  };

  const deleteProxy = async (id: string) => {
    try {
      const res = await fetch(`/api/attendance/proxy-delegations?id=${id}`, {
        method: 'DELETE',
        headers: getSessionAuthHeaders(),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        toast.error(j.error || 'Failed to delete proxy');
        return;
      }
      toast.success('Proxy delegation deleted');
      await loadProxies();
    } catch {
      toast.error('Failed to delete proxy — network error');
    }
  };

  /* ── group switch (screen-1 cards): reload that group's saved config ── */
  const switchGroup = async (key: AwGroupKey) => {
    if (key === group) return;
    if (JSON.stringify(draft) !== JSON.stringify(baseDraft)) {
      if (!window.confirm('Discard unsaved changes for the current request type?')) return;
    }
    setGroup(key);
    setStep(0);
    setVisited(0);
    setShowErrors(false);
    await loadConfig(key);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  /* ── wizard navigation ── */
  const goNext = () => {
    if (!stepValid) {
      setShowErrors(true);
      return;
    }
    setShowErrors(false);
    setStep((s) => Math.min(s + 1, AW_STEPS.length - 1));
    setVisited((v) => Math.max(v, Math.min(step + 1, AW_STEPS.length - 1)));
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

  /* ── save: wizard → engine config ── */
  const onSave = async () => {
    const v = validateAll(draft);
    if (!v.ok) {
      setShowErrors(true);
      toast.error('Fix the highlighted fields before saving');
      return;
    }
    setSaving(true);
    try {
      const payload = buildSavePayload(draft);
      const res = await fetch('/api/attendance/workflow-config', {
        method: 'PUT',
        headers: getSessionAuthHeaders(),
        body: JSON.stringify({
          // per-group save: REGULARIZATION / ON_DUTY / OVERTIME / UNIFIED.
          // UNIFIED saves onto each of its member engine types so the
          // engine's per-type resolution picks the chain up for every
          // member (WFH, Hourly Permission, Gate Pass, Holiday Work,
          // Comp-off).
          requestType: draft.group === 'UNIFIED' ? 'WFH' : draft.group,
          companyId: undefined,
          name: payload.name,
          levels: payload.levels.map((l) => ({
            level: l.level,
            actorType: l.actorType,
            label: l.label,
            slaHours: l.slaHours,
            onSla: l.onSla,
          })),
          rules: {
            // untouched engine defaults for the rule fields the wizard does not own
            windowDays: 5,
            monthlyCap: 3,
            overCapAction: 'review',
          },
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(j.error || 'Save failed');
        return;
      }
      // UNIFIED fan-out: replicate the same chain onto the remaining members
      if (draft.group === 'UNIFIED') {
        const members = awGroupByKey('UNIFIED').members.filter((m) => m !== 'WFH');
        await Promise.all(members.map(async (m) => {
          try {
            await fetch('/api/attendance/workflow-config', {
              method: 'PUT',
              headers: getSessionAuthHeaders(),
              body: JSON.stringify({
                requestType: m,
                companyId: undefined,
                name: payload.name,
                levels: payload.levels.map((l) => ({
                  level: l.level,
                  actorType: l.actorType,
                  label: l.label,
                  slaHours: l.slaHours,
                  onSla: l.onSla,
                })),
                rules: {
                  windowDays: 5,
                  monthlyCap: 3,
                  overCapAction: 'review',
                },
              }),
            });
          } catch { /* member fan-out best-effort */ }
        }));
      }
      toast.success(`${awGroupByKey(draft.group).title} approval workflow saved`);
      setBaseDraft(draft);
      await loadConfig(group);
    } catch {
      toast.error('Save failed — network error');
    } finally {
      setSaving(false);
    }
  };

  if (!isAdmin) {
    return (
      <div className="text-center py-12">
        <FiGitBranch className="w-12 h-12 text-slate-300 mx-auto mb-3" />
        <p className="text-slate-500">Approval workflows are restricted to HR admins.</p>
      </div>
    );
  }

  const errorsShown = showErrors ? stepErrors.errors : {};
  const stepProps = {
    draft, set, errors: errorsShown, scope,
    onAddProxy: addProxy, onDeleteProxy: deleteProxy, proxySaving,
  };

  return (
    <div className="space-y-6">
      {/* header (screen 1) */}
      <div className="flex items-center gap-3">
        <div className="p-2.5 rounded-xl bg-teal-50">
          <FiGitBranch className="w-5 h-5 text-teal-600" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-thb-text-primary">Approval Workflows</h1>
          <p className="text-sm text-thb-text-secondary">
            Multi-level approval routing, SLA windows and rule constraints for Regularization, WFH, Hourly Permission
            and Gate Pass requests. Attendance policy rules (shifts, weekends, grace, auto-present) are configured
            separately under Attendance — Attendance Policy Rules.
          </p>
        </div>
      </div>

      {/* request-type cards (screen 1) — selectable group cards, each with
       * its uploaded illustration. Same 4-card grid as before; selecting a
       * card switches the wizard to that request group (fields identical
         per the user's spec). */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
        {AW_REQUEST_GROUPS.map((g, i) => {
          const active = g.key === group;
          return (
            <button
              key={g.key}
              type="button"
              onClick={() => switchGroup(g.key)}
              aria-pressed={active}
              title={`Configure the ${g.title} approval workflow`}
              className={
                'group relative text-left bg-white rounded-xl p-4 shadow-sm overflow-hidden ' +
                'border-2 transition-all duration-300 ease-out animate-[slideInUp_0.5s_ease-out_both] ' +
                'hover:-translate-y-1 hover:shadow-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-400 ' +
                (active
                  ? 'border-teal-500 ring-1 ring-teal-200 shadow-md'
                  : 'border-slate-200 hover:border-teal-300')
              }
              style={{ animationDelay: `${i * 90}ms` }}
            >
              {/* active indicator — checkmark chip, slides in from the corner */}
              <span
                className={
                  'absolute top-2.5 right-2.5 z-10 flex items-center justify-center w-6 h-6 rounded-full ' +
                  'bg-teal-500 text-white shadow transition-all duration-300 ' +
                  (active ? 'scale-100 opacity-100' : 'scale-0 opacity-0')
                }
              >
                <FiCheck className="w-3.5 h-3.5" />
              </span>

              <p className="text-sm font-semibold text-slate-900">{g.title}</p>
              <p className="text-xs text-slate-500 mt-1.5">{g.desc}</p>

              {/* uploaded illustration — settles in with a soft blur+fade
               * on card entry and breathes gently on hover of the active card */}
              <span className="block mt-3 overflow-hidden rounded-lg">
                <img
                  src={g.image}
                  alt={`${g.title} approval workflow illustration`}
                  loading={i === 0 ? 'eager' : 'lazy'}
                  className={
                    'w-full h-auto max-h-40 object-contain block ' +
                    'transition-all duration-500 ease-out ' +
                    'opacity-0 blur-[6px] translate-y-2 ' +
                    'group-hover:scale-[1.03] '
                  }
                  onLoad={(e) => {
                    // settle-in: swap the entry classes once loaded
                    const img = e.currentTarget;
                    img.classList.remove('opacity-0', 'blur-[6px]', 'translate-y-2');
                  }}
                />
              </span>

              {/* member-type pill row (subtle fade-up on card entry) */}
              <span
                className="flex flex-wrap gap-1 mt-3 animate-[slideInUp_0.6s_ease-out_both]"
                style={{ animationDelay: `${120 + i * 90}ms` }}
              >
                {g.members.slice(0, 3).map((m) => (
                  <span
                    key={m}
                    className={
                      'px-1.5 py-0.5 rounded text-[10px] font-semibold tracking-wide transition-colors duration-300 ' +
                      (active ? 'bg-teal-50 text-teal-700' : 'bg-slate-100 text-slate-500')
                    }
                  >
                    {m.replace(/_/g, ' ')}
                  </span>
                ))}
                {g.members.length > 3 ? (
                  <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-500">
                    +{g.members.length - 3}
                  </span>
                ) : null}
              </span>
            </button>
          );
        })}
      </div>

      {/* Task 161 — release the regularization window for all employees */}
      <RegularizationReleasePanel />

      {/* wizard title (screens 2–8) — follows the selected group */}
      <div>
        <h2
          key={group}
          className="text-lg font-semibold text-thb-text-primary animate-[slideInUp_0.4s_ease-out]"
        >
          {awGroupByKey(group).title} Approval workflow
        </h2>
      </div>

      {/* stepper (screens 2–8: numbered 1..5 with sub-labels) */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm px-4 py-4 overflow-x-auto">
        <div className="flex items-center min-w-[720px]">
          {AW_STEPS.map((s, i) => {
            const done = i < step;
            const active = i === step;
            return (
              <div key={s.key} className="flex items-center">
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
                {i < AW_STEPS.length - 1 ? (
                  <span className={'flex-1 h-0.5 mx-2 ' + (i < step ? 'bg-emerald-500' : 'bg-slate-200')} />
                ) : null}
              </div>
            );
          })}
        </div>
      </div>

      {/* step body — rendered as a proper JSX component per step so React
       * keeps a stable hooks order (function calls would crash the render).
       * Keyed by group+step so a group switch or step change replays the
       * soft slide-in. */}
      {loaded ? (
        <div key={`${group}-${step}`} className="animate-[slideInUp_0.45s_ease-out]">
          <StepBodySwitch step={step} props={stepProps} />
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-10 text-center text-sm text-slate-400">
          Loading workflow…
        </div>
      )}

      {/* footer (screens 2–8: Back left, Cancel + Next/Save right) */}
      <div className="flex items-center justify-between gap-3 pb-6">
        <button
          type="button"
          onClick={goPrev}
          disabled={step === 0}
          className="inline-flex items-center gap-1.5 h-10 px-4 rounded-lg text-sm font-medium border border-slate-300 text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-default"
        >
          <FiChevronLeft className="w-4 h-4" /> Back
        </button>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => {
              if (JSON.stringify(draft) !== JSON.stringify(baseDraft)) {
                if (!window.confirm('Discard unsaved changes?')) return;
              }
              const d = createDefaultApprovalDraft(group);
              setDraft(d);
              setStep(0);
              setVisited(0);
              setShowErrors(false);
            }}
            className="h-10 px-4 rounded-lg text-sm font-medium bg-slate-900 text-white hover:bg-slate-800"
          >
            Cancel
          </button>
          {step < AW_STEPS.length - 1 ? (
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
              <FiSave className="w-4 h-4" /> {saving ? 'Saving…' : 'Save Workflow'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default function AttendanceApprovalWorkflowsPage() {
  return (
    <Suspense fallback={<div className="flex items-center justify-center py-20"><div className="animate-spin w-8 h-8 border-2 border-teal-500 border-t-transparent rounded-full" /></div>}>
      <ApprovalWorkflowsContent />
    </Suspense>
  );
}
