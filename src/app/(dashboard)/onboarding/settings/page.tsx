'use client';

/**
 * /onboarding/settings — Task 4-d rebuild (BRD §10.2).
 *
 * Tabbed onboarding settings: 15 sections (General → Access & Security) with a
 * left vertical tab list on md+ and horizontal scroll chips on mobile.
 * Load: GET /api/onboarding/settings (subset tolerated — client defaults applied).
 * Persist: PUT /api/onboarding/settings with the FULL merged object (single
 * write path for every tab). HR/Admin can save; other roles get a read-only
 * banner and disabled controls.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import {
  FiSettings, FiRefreshCw, FiSave, FiSliders, FiLayout, FiList, FiUserCheck,
  FiMonitor, FiServer, FiBookOpen, FiFileText, FiUsers, FiCalendar, FiMail,
  FiBell, FiCheckCircle, FiHash, FiShield, FiInfo, FiLock, FiExternalLink,
} from 'react-icons/fi';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/store/authStore';
import { Panel } from '@/components/dashboard/smarthr-widgets';

function getAuthHeaders(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  const token = localStorage.getItem('tb_token');
  return token ? { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } : { 'Content-Type': 'application/json' };
}

/* ---------- tabs ---------- */

const TABS = [
  { key: 'general', label: 'General', icon: FiSliders },
  { key: 'templates', label: 'Onboarding Templates', icon: FiLayout },
  { key: 'tasks', label: 'Task Management', icon: FiList },
  { key: 'approval', label: 'Approval Workflow', icon: FiUserCheck },
  { key: 'assets', label: 'Asset Configuration', icon: FiMonitor },
  { key: 'it', label: 'IT Provisioning', icon: FiServer },
  { key: 'training', label: 'Training Settings', icon: FiBookOpen },
  { key: 'policy', label: 'Policy Settings', icon: FiFileText },
  { key: 'buddy', label: 'Buddy Settings', icon: FiUsers },
  { key: 'followup', label: 'Follow-up Settings', icon: FiCalendar },
  { key: 'email', label: 'Email Templates', icon: FiMail },
  { key: 'notifications', label: 'Notifications', icon: FiBell },
  { key: 'completion', label: 'Completion Rules', icon: FiCheckCircle },
  { key: 'ids', label: 'ID Configuration', icon: FiHash },
  { key: 'security', label: 'Access & Security', icon: FiShield },
] as const;

type TabKey = (typeof TABS)[number]['key'];

/* ---------- settings shape ---------- */

interface OnboardingSettings {
  // persisted server keys
  autoAssignBuddy: boolean;
  itProvisioning: boolean;
  welcomeEmail: boolean;
  defaultDeadlineDays: number;
  escalationOwner: string;
  documentReminders: boolean;
  bgvMode: string;
  accessTierPolicy: string;
  retentionMonths: number;
  requireEvidenceForCompletion: boolean;
  // client-side keys (sent with the full merged PUT payload)
  autoGenerateFromTemplates: boolean;
  waiverRequiresAdmin: boolean;
  autoAllocateLaptop: boolean;
  defaultAssetCategory: string;
  emailPattern: string;
  autoAssignBasicTrainings: boolean;
  buddyDurationDays: number;
  followUpDays: number[];
  taskReminders: boolean;
  escalationReminders: boolean;
}

const DEFAULTS: OnboardingSettings = {
  autoAssignBuddy: true,
  itProvisioning: true,
  welcomeEmail: true,
  defaultDeadlineDays: 7,
  escalationOwner: 'hr',
  documentReminders: true,
  bgvMode: 'parallel',
  accessTierPolicy: 'standard',
  retentionMonths: 36,
  requireEvidenceForCompletion: false,
  autoGenerateFromTemplates: true,
  waiverRequiresAdmin: true,
  autoAllocateLaptop: false,
  defaultAssetCategory: 'laptop',
  emailPattern: '',
  autoAssignBasicTrainings: true,
  buddyDurationDays: 30,
  followUpDays: [1, 7, 15, 30, 60, 90],
  taskReminders: true,
  escalationReminders: true,
};

const HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin', 'hrhead'];
const FOLLOW_UP_OPTIONS = [1, 7, 15, 30, 60, 90];
const ASSET_CATEGORIES = ['laptop', 'desktop', 'monitor', 'phone', 'other'];
const ESCALATION_OPTIONS = ['hr', 'manager', 'it', 'finance'];
const ACCESS_TIER_OPTIONS = ['strict', 'standard', 'relaxed'];

const inputCls =
  'w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm text-thb-text-primary bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-400 disabled:opacity-60 disabled:cursor-not-allowed';

/* ---------- small building blocks ---------- */

function Toggle({ value, onChange, disabled, label }: { value: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={value}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!value)}
      className={`p-2 -m-2 rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 disabled:cursor-not-allowed ${disabled ? 'opacity-60' : ''}`}
    >
      <span className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors ${value ? 'bg-emerald-500' : 'bg-slate-300'}`}>
        <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${value ? 'translate-x-[22px]' : 'translate-x-0.5'}`} />
      </span>
    </button>
  );
}

function Row({ title, desc, children }: { title: string; desc?: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0">
        <p className="text-sm font-medium text-thb-text-primary">{title}</p>
        {desc && <p className="text-xs text-thb-text-muted mt-0.5">{desc}</p>}
      </div>
      <div className="flex-shrink-0">{children}</div>
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label className="text-sm font-medium text-thb-text-secondary">{label}</label>
      {children}
      {hint && <p className="text-xs text-thb-text-muted">{hint}</p>}
    </div>
  );
}

function Note({ children, tone = 'slate' }: { children: ReactNode; tone?: 'slate' | 'amber' | 'emerald' | 'teal' }) {
  const map = {
    slate: 'bg-slate-50 text-slate-600',
    amber: 'bg-amber-50 text-amber-800',
    emerald: 'bg-emerald-50 text-emerald-800',
    teal: 'bg-teal-50 text-teal-800',
  } as const;
  return (
    <div className={`flex items-start gap-2 rounded-lg p-3 text-xs leading-relaxed ${map[tone]}`}>
      <FiInfo className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
      <span>{children}</span>
    </div>
  );
}

/* ================================ PAGE ================================ */

export default function OnboardingSettingsPage() {
  const { user } = useAuthStore();
  const canManage = HR_ROLES.includes(user?.role || '');

  const [activeTab, setActiveTab] = useState<TabKey>('general');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [s, setS] = useState<OnboardingSettings>(DEFAULTS);
  const [pkgCount, setPkgCount] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/onboarding/settings', { headers: getAuthHeaders() });
      const json = await res.json();
      if (res.ok && json?.settings) {
        // server may return a subset — apply client defaults for missing keys
        setS({ ...DEFAULTS, ...json.settings });
      } else {
        toast.error(json?.error || 'Failed to load settings');
      }
    } catch {
      toast.error('Failed to load settings');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => load());
  }, [load]);

  // Template package count for the "Onboarding Templates" info card
  useEffect(() => {
    let cancelled = false;
    fetch('/api/onboarding/template-packages', { headers: getAuthHeaders() })
      .then((r) => (r.ok ? r.json() : { packages: [] }))
      .then((j) => {
        if (!cancelled) setPkgCount(Array.isArray(j?.packages) ? j.packages.length : 0);
      })
      .catch(() => {
        if (!cancelled) setPkgCount(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  /** Single write path: PUT the full merged object. */
  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await fetch('/api/onboarding/settings', {
        method: 'PUT',
        headers: getAuthHeaders(),
        body: JSON.stringify(s),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Failed to save settings');
      // merge the saved server keys back (unknown client keys stay local)
      if (json?.settings) setS((prev) => ({ ...prev, ...json.settings }));
      toast.success('Onboarding settings saved successfully');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    load();
    toast.success('Settings reset to saved values');
  };

  const activeTabDef = TABS.find((t) => t.key === activeTab) || TABS[0];

  /* ---------- per-tab bodies (ALL writes go through `setS` → single PUT) ---------- */

  const renderBody = () => {
    switch (activeTab) {
      case 'general':
        return (
          <>
            <Note tone="teal">
              Onboarding activates automatically when a preboarding candidate is marked <strong>Joined</strong> —
              their checklist is generated from the matching template package and progress tracking begins on the start date.
            </Note>
            <Field label="Default Deadline (days)" hint="Number of days from start date to complete onboarding tasks (1–90)">
              <input
                type="number"
                min="1"
                max="90"
                disabled={!canManage}
                value={s.defaultDeadlineDays}
                onChange={(e) => setS({ ...s, defaultDeadlineDays: Math.max(1, Math.min(90, parseInt(e.target.value) || 7)) })}
                className={inputCls}
              />
            </Field>
            <Field label="Escalation Owner on Delay" hint="Overdue onboarding tasks escalate to this owner">
              <select disabled={!canManage} value={s.escalationOwner} onChange={(e) => setS({ ...s, escalationOwner: e.target.value })} className={inputCls}>
                {ESCALATION_OPTIONS.map((o) => (
                  <option key={o} value={o}>{o === 'hr' ? 'HR' : o === 'it' ? 'IT' : o === 'manager' ? 'Manager' : o === 'finance' ? 'Finance' : o}</option>
                ))}
                {!ESCALATION_OPTIONS.includes(s.escalationOwner) && s.escalationOwner && (
                  <option value={s.escalationOwner}>{s.escalationOwner} (current)</option>
                )}
              </select>
            </Field>
          </>
        );

      case 'templates':
        return (
          <>
            <Note tone="emerald">
              Onboarding Templates are named multi-task packages (BRD §10.3). Each package bundles tasks, policies,
              trainings and follow-up checkpoints, and can be applied to employees in one click.
            </Note>
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-xl border border-teal-200 bg-teal-50/60 p-4">
              <div>
                <p className="text-sm font-semibold text-thb-text-primary">Template Packages</p>
                <p className="text-xs text-thb-text-muted mt-0.5">
                  {pkgCount === null ? 'Loading count…' : `${pkgCount} package(s) configured`}
                </p>
              </div>
              <Link
                href="/onboarding/templates"
                className="inline-flex items-center gap-1.5 min-h-[44px] px-4 rounded-lg bg-teal-600 text-white text-sm font-medium hover:bg-teal-700 transition-colors"
              >
                Manage template packages <FiExternalLink className="w-3.5 h-3.5" />
              </Link>
            </div>
          </>
        );

      case 'tasks':
        return (
          <>
            <Field label="Default Deadline (days)" hint="1–90 days from start date">
              <input
                type="number"
                min="1"
                max="90"
                disabled={!canManage}
                value={s.defaultDeadlineDays}
                onChange={(e) => setS({ ...s, defaultDeadlineDays: Math.max(1, Math.min(90, parseInt(e.target.value) || 7)) })}
                className={inputCls}
              />
            </Field>
            <Field label="Escalation Owner" hint="Owner notified when tasks slip past their due day">
              <select disabled={!canManage} value={s.escalationOwner} onChange={(e) => setS({ ...s, escalationOwner: e.target.value })} className={inputCls}>
                {ESCALATION_OPTIONS.map((o) => (
                  <option key={o} value={o}>{o}</option>
                ))}
                {!ESCALATION_OPTIONS.includes(s.escalationOwner) && s.escalationOwner && (
                  <option value={s.escalationOwner}>{s.escalationOwner} (current)</option>
                )}
              </select>
            </Field>
            <Row title="Auto-generate tasks from active templates" desc="Seed the new-hire checklist from active Task Library templates when no package matches">
              <Toggle value={s.autoGenerateFromTemplates} onChange={(v) => setS({ ...s, autoGenerateFromTemplates: v })} disabled={!canManage} label="Auto-generate tasks from active templates" />
            </Row>
          </>
        );

      case 'approval':
        return (
          <>
            <Row title="Require evidence for completion" desc="Tasks need an evidence note before HR can mark them complete">
              <Toggle value={s.requireEvidenceForCompletion} onChange={(v) => setS({ ...s, requireEvidenceForCompletion: v })} disabled={!canManage} label="Require evidence for completion" />
            </Row>
            <Row title="Waiver requires HR Admin approval" desc="Skipping a mandatory onboarding task must be approved by an HR Admin">
              <Toggle value={s.waiverRequiresAdmin} onChange={(v) => setS({ ...s, waiverRequiresAdmin: v })} disabled={!canManage} label="Waiver requires HR Admin approval" />
            </Row>
            <Note tone="slate">
              Evidence and waivers are recorded in the audit trail with the approver identity and timestamp.
            </Note>
          </>
        );

      case 'assets':
        return (
          <>
            <Row title="Auto-allocate laptop" desc="Reserve a laptop from the asset inventory as soon as onboarding starts">
              <Toggle value={s.autoAllocateLaptop} onChange={(v) => setS({ ...s, autoAllocateLaptop: v })} disabled={!canManage} label="Auto-allocate laptop" />
            </Row>
            <Field label="Default Asset Category" hint="Category used when auto-allocating onboarding assets">
              <select disabled={!canManage} value={s.defaultAssetCategory} onChange={(e) => setS({ ...s, defaultAssetCategory: e.target.value })} className={inputCls}>
                {ASSET_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </Field>
          </>
        );

      case 'it':
        return (
          <>
            <Row title="IT Provisioning" desc="Auto-create accounts and assign devices on the employee start date">
              <Toggle value={s.itProvisioning} onChange={(v) => setS({ ...s, itProvisioning: v })} disabled={!canManage} label="IT provisioning" />
            </Row>
            <Field label="Corporate Email Pattern" hint="Applied when provisioning company email accounts">
              <input
                disabled={!canManage}
                value={s.emailPattern}
                onChange={(e) => setS({ ...s, emailPattern: e.target.value })}
                className={inputCls}
                placeholder="firstname.lastname@company.com"
              />
            </Field>
          </>
        );

      case 'training':
        return (
          <>
            <Row title="Auto-assign basic induction trainings" desc="Attach the starter training curriculum to every new hire">
              <Toggle value={s.autoAssignBasicTrainings} onChange={(v) => setS({ ...s, autoAssignBasicTrainings: v })} disabled={!canManage} label="Auto-assign basic induction trainings" />
            </Row>
            <Note tone="emerald">
              8 basic induction trainings are seeded automatically (workplace safety, information security, code of
              conduct, POSH, data privacy, first-aid, fire safety, business ethics) and appear in the new hire&apos;s
              Training tab.
            </Note>
          </>
        );

      case 'policy':
        return (
          <>
            <Note tone="slate">
              Mandatory policies from the applied template package are auto-assigned for acknowledgement. Compliance
              policies require versioned sign-off before onboarding can be marked complete.
            </Note>
            <Row title="Document collection reminders" desc="Send periodic reminders to new hires for pending document submissions">
              <Toggle value={s.documentReminders} onChange={(v) => setS({ ...s, documentReminders: v })} disabled={!canManage} label="Document collection reminders" />
            </Row>
          </>
        );

      case 'buddy':
        return (
          <>
            <Row title="Auto-assign buddy" desc="Automatically pair new hires with an onboarding buddy from their team">
              <Toggle value={s.autoAssignBuddy} onChange={(v) => setS({ ...s, autoAssignBuddy: v })} disabled={!canManage} label="Auto-assign buddy" />
            </Row>
            <Field label="Buddy Duration (days)" hint="How long the buddy pairing stays active after joining">
              <input
                type="number"
                min="1"
                disabled={!canManage}
                value={s.buddyDurationDays}
                onChange={(e) => setS({ ...s, buddyDurationDays: Math.max(1, parseInt(e.target.value) || 30) })}
                className={inputCls}
              />
            </Field>
          </>
        );

      case 'followup': {
        const active = (day: number) => Array.isArray(s.followUpDays) && s.followUpDays.includes(day);
        return (
          <>
            <Field label="Follow-up Check-in Days" hint="Days after joining when HR check-ins are scheduled">
              <div className="flex flex-wrap gap-2">
                {FOLLOW_UP_OPTIONS.map((d) => {
                  const on = active(d);
                  return (
                    <button
                      key={d}
                      type="button"
                      disabled={!canManage}
                      aria-pressed={on}
                      onClick={() =>
                        setS({
                          ...s,
                          followUpDays: on
                            ? s.followUpDays.filter((x) => x !== d).sort((a, b) => a - b)
                            : [...s.followUpDays, d].sort((a, b) => a - b),
                        })
                      }
                      className={`min-h-[44px] px-4 rounded-full text-sm font-medium border transition-colors ${
                        on
                          ? 'bg-emerald-500 text-white border-emerald-500 shadow-sm shadow-emerald-500/25'
                          : 'bg-white text-slate-500 border-slate-200 hover:border-emerald-300 hover:text-emerald-600'
                      } disabled:opacity-60 disabled:cursor-not-allowed`}
                    >
                      Day {d}
                    </button>
                  );
                })}
              </div>
            </Field>
            <Note tone="amber">
              Probation note: follow-ups continue at 30/60/90-day checkpoints; probation confirmation is reviewed
              separately by the reporting manager at the end of the probation period.
            </Note>
          </>
        );
      }

      case 'email':
        return (
          <>
            <Row title="Welcome email" desc="Send a personalized welcome email with the onboarding checklist on day one">
              <Toggle value={s.welcomeEmail} onChange={(v) => setS({ ...s, welcomeEmail: v })} disabled={!canManage} label="Welcome email" />
            </Row>
            <div className="rounded-xl border border-slate-200 overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-thb-text-secondary uppercase tracking-wide">
                Welcome email preview (mock)
              </div>
              <div className="p-4 space-y-2">
                <p className="text-sm">
                  <span className="text-xs text-thb-text-muted">Subject: </span>
                  <span className="font-medium text-thb-text-primary">Welcome to [Company] — your onboarding starts now</span>
                </p>
                <div className="rounded-lg bg-slate-50 p-3 text-xs text-thb-text-secondary space-y-1.5">
                  <p>Hi [First Name],</p>
                  <p>Welcome aboard! Your onboarding checklist, policies and induction trainings are ready in your portal.</p>
                  <p>Your reporting manager and buddy will be introduced on day one — your first check-in is scheduled automatically.</p>
                  <p>See you soon!</p>
                  <p>— People Team, [Company]</p>
                </div>
              </div>
            </div>
          </>
        );

      case 'notifications':
        return (
          <>
            <Row title="Task reminders" desc="Nudge owners about open onboarding tasks approaching their due day">
              <Toggle value={s.taskReminders} onChange={(v) => setS({ ...s, taskReminders: v })} disabled={!canManage} label="Task reminders" />
            </Row>
            <Row title="Escalation reminders" desc="Notify the escalation owner when tasks remain overdue">
              <Toggle value={s.escalationReminders} onChange={(v) => setS({ ...s, escalationReminders: v })} disabled={!canManage} label="Escalation reminders" />
            </Row>
          </>
        );

      case 'completion':
        return (
          <>
            <Note tone="slate">
              <strong>Require evidence for completion:</strong> currently {s.requireEvidenceForCompletion ? 'Enabled' : 'Disabled'} —
              change it in the Approval Workflow tab.
            </Note>
            <Note tone="amber">
              Closure is immutable: once an onboarding is marked Complete, the closure record is locked for audit
              compliance and cannot be reopened or edited.
            </Note>
            <Field label="Candidate Data Retention (months)" hint="How long candidate personal data is retained before cleanup">
              <input
                type="number"
                min="1"
                disabled={!canManage}
                value={s.retentionMonths}
                onChange={(e) => setS({ ...s, retentionMonths: Math.max(1, parseInt(e.target.value) || 36) })}
                className={inputCls}
              />
            </Field>
          </>
        );

      case 'ids':
        return (
          <>
            <Note tone="slate">
              Identifier formats are fixed by the platform and cannot be changed.
            </Note>
            <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-4 space-y-3">
              <p className="flex items-center gap-2 text-sm text-thb-text-primary">
                <FiHash className="w-4 h-4 text-teal-500 flex-shrink-0" />
                Onboarding ID format: <span className="font-mono font-semibold">ONB-YYYY-NNNN</span>
              </p>
              <p className="flex items-center gap-2 text-sm text-thb-text-primary">
                <FiHash className="w-4 h-4 text-emerald-500 flex-shrink-0" />
                Employee ID: <span className="font-semibold">auto-generated Marq0xx</span>
              </p>
            </div>
          </>
        );

      case 'security':
        return (
          <>
            <Field label="BGV Mode" hint="When must background verification finish relative to joining">
              <select disabled={!canManage} value={s.bgvMode} onChange={(e) => setS({ ...s, bgvMode: e.target.value })} className={inputCls}>
                <option value="parallel">Parallel — hiring proceeds with BGV in progress</option>
                <option value="strict">Strict — full access only after BGV clears</option>
              </select>
            </Field>
            <Field label="Access Tier Policy" hint="Controls provisional vs full system access levels">
              <select disabled={!canManage} value={s.accessTierPolicy} onChange={(e) => setS({ ...s, accessTierPolicy: e.target.value })} className={inputCls}>
                {ACCESS_TIER_OPTIONS.map((o) => (
                  <option key={o} value={o}>{o === 'strict' ? 'Strict' : o === 'standard' ? 'Standard' : 'Relaxed'}</option>
                ))}
                {!ACCESS_TIER_OPTIONS.includes(s.accessTierPolicy) && s.accessTierPolicy && (
                  <option value={s.accessTierPolicy}>{s.accessTierPolicy} (current)</option>
                )}
              </select>
            </Field>
            <Note tone="slate">
              Candidate data retention is configured under Completion Rules.
            </Note>
          </>
        );

      default:
        return null;
    }
  };

  /* ================================ render ================================ */

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-emerald-50 text-emerald-600">
            <FiSettings className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-thb-text-primary">Onboarding Settings</h1>
            <p className="text-sm text-thb-text-secondary mt-0.5">
              Configure workflow, tasks, assets, IT provisioning, training &amp; compliance rules
            </p>
          </div>
        </div>
        {!canManage && (
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-amber-50 text-amber-700 text-xs font-medium self-start sm:self-center">
            <FiLock className="w-3.5 h-3.5" /> Read-only
          </span>
        )}
      </div>

      {!canManage && (
        <div className="flex items-start gap-2 rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-800">
          <FiLock className="w-4 h-4 mt-0.5 flex-shrink-0" />
          <span>Only HR/Admin can modify settings.</span>
        </div>
      )}

      {loading ? (
        <div className="bg-white rounded-xl border border-slate-200 p-10 flex items-center justify-center">
          <FiRefreshCw className="w-6 h-6 animate-spin text-emerald-500" />
        </div>
      ) : (
        <>
          {/* Mobile: horizontal scroll chips */}
          <div className="md:hidden flex gap-2 overflow-x-auto pb-1 -mx-1 px-1">
            {TABS.map((t) => {
              const Icon = t.icon;
              const on = activeTab === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setActiveTab(t.key)}
                  aria-current={on}
                  className={`inline-flex flex-shrink-0 items-center gap-1.5 min-h-[44px] px-3.5 rounded-full text-sm font-medium border transition-colors whitespace-nowrap ${
                    on ? 'bg-emerald-500 text-white border-emerald-500 shadow-sm shadow-emerald-500/25' : 'bg-white text-thb-text-secondary border-slate-200'
                  }`}
                >
                  <Icon className={`w-3.5 h-3.5 ${on ? 'text-white' : 'text-slate-400'}`} />
                  {t.label}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-[230px,minmax(0,1fr)] gap-4 md:gap-6 items-start">
            {/* Desktop: vertical tab list */}
            <nav className="hidden md:block rounded-xl border border-slate-200 bg-white p-2 shadow-sm md:max-h-[70vh] md:overflow-y-auto" aria-label="Settings sections">
              <p className="text-[11px] font-semibold text-thb-text-muted uppercase tracking-wide px-3 py-2">Settings sections</p>
              <div className="space-y-0.5">
                {TABS.map((t) => {
                  const Icon = t.icon;
                  const on = activeTab === t.key;
                  return (
                    <button
                      key={t.key}
                      type="button"
                      onClick={() => setActiveTab(t.key)}
                      aria-current={on}
                      className={`flex w-full items-center gap-2.5 min-h-[44px] rounded-lg px-3 text-sm font-medium transition-colors ${
                        on ? 'bg-emerald-50 text-emerald-700' : 'text-thb-text-secondary hover:bg-slate-50'
                      }`}
                    >
                      <Icon className={`w-4 h-4 flex-shrink-0 ${on ? 'text-emerald-500' : 'text-slate-400'}`} />
                      <span className="truncate">{t.label}</span>
                    </button>
                  );
                })}
              </div>
            </nav>

            {/* Active section */}
            <Panel title={activeTabDef.label} icon={<activeTabDef.icon className="w-4 h-4" />} accent="text-emerald-500">
              <div className="space-y-5">{renderBody()}</div>
            </Panel>
          </div>
        </>
      )}

      {/* Bottom sticky save bar */}
      <div className="sticky bottom-0 z-20 -mx-1 mt-2 border-t border-slate-200 bg-white/95 px-1 pt-3 pb-2 backdrop-blur">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <p className="text-xs text-thb-text-muted">
            Settings apply to all new onboarding workflows in your organisation.
          </p>
          <div className="flex items-center gap-2 sm:ml-auto">
            <button
              onClick={handleReset}
              disabled={loading}
              className="inline-flex items-center gap-1.5 min-h-[44px] px-4 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50 transition-colors disabled:opacity-50"
            >
              <FiRefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Reset
            </button>
            {canManage && (
              <button
                onClick={handleSave}
                disabled={saving || loading}
                className="inline-flex items-center gap-1.5 min-h-[44px] px-5 rounded-lg bg-emerald-500 text-white text-sm font-medium hover:bg-emerald-600 shadow-sm shadow-emerald-500/25 transition-colors disabled:opacity-50"
              >
                <FiSave className="w-4 h-4" /> {saving ? 'Saving…' : 'Save Settings'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
