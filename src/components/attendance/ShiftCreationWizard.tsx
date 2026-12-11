'use client'

/**
 * Shift Creation wizard — FULL-PAGE workflow (screens 1–5).
 *
 * Rendered by the dedicated routes /attendance/shifts/new (create) and
 * /attendance/shifts/edit?id=… (edit) so the form occupies the main content
 * area like a normal screen — never a modal, drawer or floating overlay.
 *
 * Reference layout (uploaded image — Night Shift Allowances & OT Rules):
 *  - page header: "Shift Creation" + description, no close-X (navigate back)
 *  - horizontal 5-step stepper with green check circles for completed steps,
 *    highlighted active step, labels under each node
 *  - left column: the active step's form fields
 *  - right column: green gradient explanation card — shows the explanation
 *    of the field the user is focused on (dynamic), else the step's intro
 *  - footer: Previous / Cancel (dark) / Next (green) right-aligned
 *
 * State/validation live in the tested pure model (@/lib/shift-master/model).
 * Attendance-policy integration: "Select a Policy from Policy Rules" buttons
 * on steps 2/3/4 fetch real AttendancePolicyVersion rows and map their
 * sections (Working Hours & Evaluation / Grace, Late and Early Logs /
 * Overtime) onto the wizard fields — optional; manual config always works.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { FiPlus, FiTrash2, FiCheck, FiAlertTriangle, FiChevronLeft, FiChevronRight, FiLink2, FiInfo } from 'react-icons/fi'
import { Clock as ClockIcon } from 'lucide-react'
import toast from 'react-hot-toast'
import {
  WIZARD_STEPS,
  createDefaultWizardDraft,
  validateStep1,
  validateStep2,
  validateStep3,
  validateStep4,
  calculatedShiftDuration,
  breakMinutes,
  formatTime12h,
  DEFAULT_SHIFT_TIMEZONE,
  timezoneMeta,
  timeOfDayBucket,
  CLOCK_GRAPHICS,
  TIMEZONE_CONTINENTS,
  countriesForContinent,
  timezoneOptionsForCountry,
  continentForTimezone,
  policyLabel,
  applyPolicyToTimingFields,
  applyPolicyToGraceFields,
  applyPolicyToOvertimeFields,
  clockInKpiTimezone,
  previewSections,
  FIELD_EXPLANATIONS,
  buildShiftApiPayload,
  draftFromShiftRecord,
  shiftRecordFromApi,
  type ShiftWizardDraft,
  type WizardBreak,
  type FieldExplanation,
} from '@/lib/shift-master/model'
import { apiFetch } from '@/components/company/useCompanyData'
import { useCompanyContextStore } from '@/store/companyContextStore'

const inputClass =
  'w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400'

/** Field with optional REQUIRED/OPTIONAL pill (reference shows REQUIRED red / OPTIONAL gray). */
function Field({
  label,
  required,
  optional,
  children,
  hint,
  onFocusField,
  fieldKey,
}: {
  label: string
  required?: boolean
  optional?: boolean
  children: React.ReactNode
  hint?: string
  onFocusField?: (key: string) => void
  fieldKey?: string
}) {
  return (
    <div onFocus={() => fieldKey && onFocusField?.(fieldKey)} onClick={() => fieldKey && onFocusField?.(fieldKey)}>
      <label className="flex items-center gap-1.5 text-xs font-semibold text-thb-text-secondary mb-1">
        {label}
        {required && <span className="text-red-500 font-bold">*</span>}
        {optional && <span className="text-[9px] uppercase tracking-wide text-thb-text-muted bg-slate-100 px-1.5 py-0.5 rounded">optional</span>}
      </label>
      {children}
      {hint && <p className="text-[11px] text-thb-text-muted mt-1">{hint}</p>}
    </div>
  )
}

function Toggle({ checked, onChange, ariaLabel }: { checked: boolean; onChange: (v: boolean) => void; ariaLabel?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={() => onChange(!checked)}
      className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${checked ? 'bg-emerald-500' : 'bg-slate-300'}`}
    >
      <span className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${checked ? 'translate-x-5' : ''}`} />
    </button>
  )
}

/**
 * Right-side explanation card (reference): green gradient, title + short body
 * for the field the user is interacting with, falls back to the step intro.
 */
function ExplanationCard({ explanation }: { explanation: FieldExplanation }) {
  return (
    <div className="relative rounded-2xl p-6 overflow-hidden bg-gradient-to-br from-emerald-500 via-emerald-600 to-teal-700 min-h-64">
      {/* decorative organic shapes like the reference */}
      <div className="absolute -left-10 -top-10 w-40 h-40 rounded-full bg-white/10" aria-hidden />
      <div className="absolute -bottom-14 -right-8 w-48 h-48 rounded-full bg-white/10" aria-hidden />
      <div className="relative">
        <div className="flex items-center gap-2 mb-2">
          <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-white/15 backdrop-blur">
            <FiInfo className="w-4 h-4 text-white" />
          </span>
          <p className="text-[10px] font-semibold uppercase tracking-widest text-emerald-100">Field guide</p>
        </div>
        <h3 className="text-xl font-bold text-white leading-snug">{explanation.title}</h3>
        <p className="text-sm text-emerald-50 leading-relaxed mt-2">{explanation.body}</p>
        {/* clock illustration footer like the reference card */}
        <div className="mt-6 flex items-end gap-3 opacity-90" aria-hidden>
          <span className="w-12 h-12 rounded-xl bg-white/15 backdrop-blur flex items-center justify-center">
            <ClockIcon className="w-6 h-6 text-white" />
          </span>
          <span className="flex gap-1 pb-1">
            {[0, 1, 2].map((i) => (
              <span key={i} className="w-2 h-2 rounded-full bg-white/70" style={{ opacity: 1 - i * 0.25 }} />
            ))}
          </span>
        </div>
      </div>
    </div>
  )
}

/** Policy picker row: button → reveals a "Select Policy" dropdown (reference). */
function PolicyPicker({
  policies,
  onPick,
  stepTitle,
}: {
  policies: { id: string; label: string }[]
  onPick: (id: string) => void
  stepTitle: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="text-xs text-emerald-800 max-w-md">
          Pull this screen&apos;s values from an Attendance Policy Rules version — optional; you can also keep configuring manually.
        </p>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white border border-emerald-300 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 transition-colors"
        >
          <FiLink2 className="w-3.5 h-3.5" /> Select a Policy from Policy Rules
        </button>
      </div>
      {open && (
        <div className="mt-3 max-w-sm">
          <Field label="Select Policy" fieldKey={stepTitle === 'Shift Timing & Calculation' ? 'timezone' : 'otPolicy'}>
            <select
              className={inputClass}
              defaultValue=""
              onChange={(e) => {
                if (e.target.value) onPick(e.target.value)
              }}
              aria-label="Select Policy"
            >
              <option value="">— choose a policy version —</option>
              {policies.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </Field>
          {policies.length === 0 && (
            <p className="text-[11px] text-amber-600 mt-1.5">
              No active policy versions yet — create them in Attendance → Attendance Policy Rules.
            </p>
          )}
        </div>
      )}
    </div>
  )
}

export interface SavedShiftRecord {
  id?: string
  [k: string]: unknown
}

export default function ShiftCreationWizard({
  /** existing shift row to edit (loads into all five screens); undefined = create */
  editingRecord,
  onDone,
}: {
  editingRecord?: SavedShiftRecord | null
  onDone: (action: 'created' | 'updated') => void
}) {
  const companyId = useCompanyContextStore((s) => s.effectiveCompanyId())
  const scopeQuery = useCompanyContextStore((s) => s.scopeQuery())

  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(1)
  const [d, setD] = useState<ShiftWizardDraft>(() =>
    editingRecord ? draftFromShiftRecord(shiftRecordFromApi(editingRecord)) : createDefaultWizardDraft(),
  )
  const [submitting, setSubmitting] = useState(false)
  const set = <K extends keyof ShiftWizardDraft>(k: K, v: ShiftWizardDraft[K]) =>
    setD((prev) => ({ ...prev, [k]: v }))

  /* ── right-side dynamic explanation state ── */
  const [focusedField, setFocusedField] = useState<string | null>(null)
  const focusField = useCallback((key: string) => setFocusedField(key), [])

  /* ── timezone continent/country selection state (dependent dropdowns) ── */
  const [tzSel, setTzSel] = useState(() => {
    const back = continentForTimezone(d.timezone || DEFAULT_SHIFT_TIMEZONE)
    return {
      continent: back?.continent ?? 'Asia',
      country: back?.country ?? 'India',
    }
  })

  /* ── attendance policy versions (real rows from the Policy Rules tab) ── */
  const [policies, setPolicies] = useState<{ id: string; label: string; row: Record<string, unknown> }[]>([])
  const [appliedPolicyName, setAppliedPolicyName] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const params = new URLSearchParams(scopeQuery())
        if (companyId) params.set('companyId', companyId)
        const qs = params.toString() ? `?${params.toString()}` : ''
        const res = await apiFetch(`/api/attendance-policy-versions${qs}`)
        const data = (res as { data?: Record<string, unknown>[] }).data || []
        if (!alive) return
        setPolicies(
          data.map((row) => ({ id: String(row.id), label: policyLabel(row), row })),
        )
      } catch {
        /* listing policies is optional — manual config unaffected */
      }
    })()
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId])

  const applyPolicy = (policyId: string) => {
    const hit = policies.find((p) => p.id === policyId)
    if (!hit) return
    let next = d
    if (step === 2) next = applyPolicyToTimingFields(next, hit.row)
    if (step === 3) next = applyPolicyToGraceFields(next, hit.row)
    if (step === 4) next = applyPolicyToOvertimeFields(next, hit.row)
    setD(next)
    setAppliedPolicyName(hit.label)
    toast.success(`Applied ${hit.label} — fields updated; you can still adjust them manually`)
  }

  const stepValidation = useMemo(() => {
    switch (step) {
      case 1:
        return validateStep1(d)
      case 2:
        return validateStep2(d)
      case 3:
        return validateStep3(d)
      case 4:
        return validateStep4(d)
      default:
        return { step: 5 as const, ok: true, errors: [] as string[] }
    }
  }, [step, d])

  const goNext = () => {
    if (step < 5 && !stepValidation.ok) {
      toast.error(stepValidation.errors[0] || 'Please fix the errors on this step')
      return
    }
    setStep((s) => (s < 5 ? ((s + 1) as typeof s) : s))
  }

  const updateBreak = (idx: number, patch: Partial<WizardBreak>) =>
    setD((prev) => ({
      ...prev,
      breaks: prev.breaks.map((b, i) => (i === idx ? { ...b, ...patch } : b)),
    }))
  const addBreak = () =>
    setD((prev) => ({
      ...prev,
      breaks: [...prev.breaks, { name: 'Tea Break', start: '16:00', end: '16:15', maxMinutes: 15 }],
    }))
  const removeBreak = (idx: number) =>
    setD((prev) => ({ ...prev, breaks: prev.breaks.filter((_, i) => i !== idx) }))

  const finish = async () => {
    const all = [validateStep1(d), validateStep2(d), validateStep3(d), validateStep4(d)]
    const bad = all.find((v) => !v.ok)
    if (bad) {
      toast.error(`${bad.errors[0]} (step ${bad.step})`)
      setStep(bad.step as 1 | 2 | 3 | 4)
      return
    }
    setSubmitting(true)
    try {
      // Company scope: the switcher selection, else the tenant's company
      // from /api/me/context (admins without a picked company).
      let cid = companyId
      if (!cid) {
        try {
          const ctx = (await apiFetch('/api/me/context')) as {
            ownCompanyId?: string | null
            availableCompanies?: { id: string }[]
          }
          cid = ctx?.ownCompanyId || ctx?.availableCompanies?.[0]?.id || null
        } catch {
          /* fall through to the explicit error below */
        }
      }
      if (!cid) {
        toast.error('Company ID is required — select a company first')
        setSubmitting(false)
        return
      }
      const isEdit = !!editingRecord?.id
      const payload = buildShiftApiPayload(d, cid, isEdit ? String(editingRecord!.id) : undefined)
      const params = new URLSearchParams(scopeQuery())
      if (cid) params.set('companyId', cid)
      const qs = params.toString() ? `?${params.toString()}` : ''
      await apiFetch(`/api/shifts${qs}`, {
        method: isEdit ? 'PUT' : 'POST',
        body: JSON.stringify(payload),
      })
      toast.success(isEdit ? 'Shift updated successfully' : 'Shift created successfully')
      onDone(isEdit ? 'updated' : 'created')
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Shift save failed')
    } finally {
      setSubmitting(false)
    }
  }

  /* ── the explanation shown on the right: focused field → step default ── */
  const explanation = useMemo(() => {
    const exps = FIELD_EXPLANATIONS[step] || {}
    if (focusedField && exps[focusedField]) return exps[focusedField]!
    return {
      title: WIZARD_STEPS[step - 1]!,
      body: [
        'Define the shift identity, category, work location and activation status.',
        'Set the start and end time, breaks and working hours for this shift.',
        'Grace period, late marks, half-day and early login/logout rules for attendance discipline.',
        'Night shift allowance applicability and overtime calculation rules and thresholds.',
        'Review the full shift configuration before saving it to the master list.',
      ][step - 1]!,
    }
  }, [step, focusedField])

  /* ── Clock In Time Zone KPI — always the selected zone (dynamic) ── */
  const kpiTz = clockInKpiTimezone({ timezone: d.timezone || DEFAULT_SHIFT_TIMEZONE })
  const tzMeta = timezoneMeta(d.timezone || DEFAULT_SHIFT_TIMEZONE)

  const isEdit = !!editingRecord?.id

  return (
    <div className="space-y-5">
      {/* ── page header (no close X — this IS the screen now) ── */}
      <div>
        <h1 className="text-xl font-bold text-thb-text-primary">Shift Creation</h1>
        <p className="text-sm text-thb-text-secondary mt-0.5">
          {isEdit
            ? 'Edit the shift — its saved values are loaded across all five screens; change what you need and save.'
            : 'Create and configure shift details, timing, attendance rules and allowances for your workforce.'}
        </p>
      </div>

      {/* ── 5-step stepper (reference: green check circles + labels under nodes) ── */}
      <div className="thb-card px-5 py-4 overflow-x-auto">
        <div className="flex items-center gap-3 min-w-max">
          {WIZARD_STEPS.map((label, i) => {
            const n = (i + 1) as 1 | 2 | 3 | 4 | 5
            const active = n === step
            const done = n < step
            return (
              <div key={label} className="flex items-center gap-3">
                {i > 0 && <span className={`w-10 h-0.5 rounded ${done || active ? 'bg-emerald-400' : 'bg-thb-border'}`} />}
                <button
                  type="button"
                  onClick={() => n < step && setStep(n)}
                  className={`flex flex-col items-center gap-1 px-3 py-1.5 rounded-xl transition-colors ${active ? 'bg-emerald-50 border border-emerald-200' : done ? 'hover:bg-slate-50' : 'opacity-60'}`}
                >
                  <span
                    className={`inline-flex items-center justify-center w-8 h-8 rounded-full text-sm font-bold ${
                      active || done ? 'bg-emerald-500 text-white ring-4 ring-emerald-100' : 'bg-slate-100 text-slate-400'
                    }`}
                  >
                    {done ? <FiCheck className="w-4 h-4" /> : n}
                  </span>
                  <span
                    className={`text-[11px] leading-tight font-medium text-center max-w-32 ${
                      active ? 'text-emerald-700 font-semibold' : 'text-thb-text-secondary'
                    }`}
                  >
                    {n}. {label}
                  </span>
                </button>
              </div>
            )
          })}
        </div>
      </div>

      {/* ── step body: left form + right dynamic explanation card ── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
        <div className="lg:col-span-2 thb-card p-5 sm:p-6 space-y-5">
          {/* policy-applied note */}
          {appliedPolicyName && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 flex items-center gap-2">
              <FiCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              <p className="text-xs text-emerald-800">
                Values applied from <b>{appliedPolicyName}</b> — adjust any field manually as needed.
              </p>
            </div>
          )}

          {/* ════ STEP 1 — Identity & Scope ════ */}
          {step === 1 && (
            <div className="space-y-5">
              <h2 className="text-base font-bold text-thb-text-primary">Identity &amp; Scope</h2>
              <p className="text-xs text-thb-text-secondary -mt-3">Name and classify the shift, and choose where it applies.</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label="Shift Name" required fieldKey="shiftName" onFocusField={focusField}>
                  <input
                    type="text"
                    value={d.shiftName}
                    onChange={(e) => set('shiftName', e.target.value)}
                    className={inputClass}
                    placeholder="General Day (Office)"
                  />
                </Field>
                <Field label="Shift Code" required fieldKey="shiftCode" onFocusField={focusField}>
                  <input
                    type="text"
                    value={d.shiftCode}
                    onChange={(e) => set('shiftCode', e.target.value.toUpperCase())}
                    className={inputClass}
                    placeholder="GEN-D"
                  />
                </Field>
                <Field label="Shift Type" required fieldKey="shiftType" onFocusField={focusField}>
                  <select value={d.shiftType} onChange={(e) => set('shiftType', e.target.value)} className={inputClass}>
                    <option>General</option>
                    <option>Night</option>
                    <option>Flexible</option>
                    <option>Rotational</option>
                  </select>
                </Field>
                <Field label="Company / Branch / Plant / Location" required fieldKey="companyBranch" onFocusField={focusField}>
                  <select value={d.companyBranch} onChange={(e) => set('companyBranch', e.target.value)} className={inputClass}>
                    <option>Office — Ahmedabad HO</option>
                    <option>All Branches</option>
                    <option>Plant — Mumbai</option>
                    <option>Warehouse — Delhi NCR</option>
                  </select>
                </Field>
              </div>
              <Field label="Status" required fieldKey="status" onFocusField={focusField} hint="Active shifts are assignable immediately; inactive ones stay saved for later.">
                <div className="flex items-center gap-4">
                  <label className="inline-flex items-center gap-2 text-sm text-thb-text-secondary">
                    <input type="radio" name="wizard-status" checked={d.status === 'active'} onChange={() => set('status', 'active')} className="accent-emerald-500" /> Active
                  </label>
                  <label className="inline-flex items-center gap-2 text-sm text-thb-text-secondary">
                    <input type="radio" name="wizard-status" checked={d.status === 'inactive'} onChange={() => set('status', 'inactive')} className="accent-emerald-500" /> Inactive
                  </label>
                </div>
              </Field>
            </div>
          )}

          {/* ════ STEP 2 — Shift Timing & Calculation ════ */}
          {step === 2 && (
            <div className="space-y-5">
              <h2 className="text-base font-bold text-thb-text-primary">Shift Timing &amp; Calculation</h2>
              <p className="text-xs text-thb-text-secondary -mt-3">Times below are set in the shift&apos;s Standard Time Zone.</p>

              {/* policy picker (Working Hours & Evaluation) */}
              <PolicyPicker policies={policies} onPick={applyPolicy} stepTitle="Shift Timing & Calculation" />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label="Shift Start Time" required fieldKey="startTime" onFocusField={focusField}>
                  <input type="time" value={d.startTime} onChange={(e) => set('startTime', e.target.value)} className={inputClass} />
                </Field>
                <Field label="End Time" required fieldKey="endTime" onFocusField={focusField}>
                  <input type="time" value={d.endTime} onChange={(e) => set('endTime', e.target.value)} className={inputClass} />
                </Field>
              </div>

              {/* Standard Time Zone — Continental + Country (new) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field
                  label="Standard Time Zone Continental"
                  required
                  fieldKey="timezoneContinent"
                  onFocusField={focusField}
                  hint="Choose the continent of the work location."
                >
                  <select
                    value={tzSel.continent}
                    className={inputClass}
                    onChange={(e) => {
                      const continent = e.target.value
                      const first = countriesForContinent(continent)[0]?.country ?? ''
                      setTzSel({ continent, country: first })
                      // auto-select the country's first zone so a valid zone is always held
                      const zone = timezoneOptionsForCountry(continent, first)[0]?.value
                      if (zone) set('timezone', zone)
                    }}
                  >
                    {TIMEZONE_CONTINENTS.map((c) => (
                      <option key={c.continent} value={c.continent}>
                        {c.continent}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field
                  label="Standard Time Zone Country"
                  required
                  fieldKey="timezoneCountry"
                  onFocusField={focusField}
                  hint="Country options depend on the selected continent."
                >
                  <select
                    value={tzSel.country}
                    className={inputClass}
                    onChange={(e) => {
                      const country = e.target.value
                      setTzSel((prev) => ({ ...prev, country }))
                      const zone = timezoneOptionsForCountry(tzSel.continent, country)[0]?.value
                      if (zone) set('timezone', zone)
                    }}
                  >
                    {countriesForContinent(tzSel.continent).map((c) => (
                      <option key={c.country} value={c.country}>
                        {c.country}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>

              {/* final zone (kept as an explicit select so multi-zone countries are settable) */}
              <Field
                label="Standard Time Zone"
                required
                fieldKey="timezone"
                onFocusField={focusField}
                hint={`Times are set in the shift's zone — currently ${tzMeta.gmt} ${tzMeta.abbrev} (${tzMeta.label}).`}
              >
                <select value={d.timezone} onChange={(e) => set('timezone', e.target.value)} className={inputClass}>
                  {timezoneOptionsForCountry(tzSel.continent, tzSel.country).map((z) => (
                    <option key={z.value} value={z.value}>
                      {z.label}
                    </option>
                  ))}
                </select>
              </Field>

              {/* Clock In Time Zone KPI — dynamic, always the selected zone */}
              <div className="thb-card p-4 flex items-center justify-between">
                <div>
                  <p className="text-[11px] text-thb-text-muted uppercase tracking-wide">Clock In Time Zone</p>
                  <p className="text-sm font-bold text-thb-text-primary mt-0.5">{kpiTz.label}</p>
                  <p className="text-[11px] text-thb-text-muted mt-0.5">KPI follows the selected Standard Time Zone.</p>
                </div>
                <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-semibold">
                  <ClockIcon className="w-3.5 h-3.5" /> {tzMeta.gmt} {tzMeta.abbrev}
                </span>
              </div>

              {/* live time-of-day preview of the chosen start time + zone */}
              <div className="thb-card p-4 flex items-center justify-between">
                <div>
                  <p className="text-xs font-medium text-thb-text-muted mb-1">Time-of-day preview</p>
                  <p className="text-sm font-semibold text-thb-text-primary">
                    A shift starting {formatTime12h(d.startTime)} is a <span className="capitalize">{timeOfDayBucket(d.startTime)}</span> shift
                  </p>
                </div>
                <span
                  aria-hidden
                  className="w-10 h-10 rounded-lg shrink-0"
                  style={{ background: CLOCK_GRAPHICS[timeOfDayBucket(d.startTime)].gradient }}
                />
              </div>

              <div className="flex items-center justify-between thb-card p-4">
                <div>
                  <p className="text-sm font-medium text-thb-text-primary">Overnight / Cross-Midnight</p>
                  <p className="text-xs text-thb-text-muted mt-0.5">Shift crosses 12:00 AM (end is next day)</p>
                </div>
                <Toggle checked={d.overnight} onChange={(v) => set('overnight', v)} ariaLabel="Overnight shift" />
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <h4 className="text-xs font-semibold text-thb-text-secondary uppercase tracking-wide">Shift Breaks</h4>
                  <button type="button" onClick={addBreak} className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 hover:text-emerald-700">
                    <FiPlus className="w-3.5 h-3.5" /> Add Break
                  </button>
                </div>
                <div className="space-y-2">
                  {d.breaks.map((b, i) => (
                    <div key={i} className="flex flex-wrap items-center gap-2 p-3 rounded-lg border border-thb-border">
                      <input type="text" value={b.name} onChange={(e) => updateBreak(i, { name: e.target.value })} className={inputClass + ' flex-1 min-w-24'} placeholder="Lunch" aria-label="Break name" />
                      <input type="time" value={b.start} onChange={(e) => updateBreak(i, { start: e.target.value })} className={inputClass + ' w-28'} aria-label="Break start" />
                      <input type="time" value={b.end} onChange={(e) => updateBreak(i, { end: e.target.value })} className={inputClass + ' w-28'} aria-label="Break end" />
                      <input type="number" value={b.maxMinutes} onChange={(e) => updateBreak(i, { maxMinutes: Number(e.target.value) })} className={inputClass + ' w-20'} aria-label="Break max minutes" />
                      <button type="button" onClick={() => removeBreak(i)} className="p-2 rounded-lg text-thb-text-muted hover:text-red-500 hover:bg-red-50 transition-colors" aria-label="Remove break">
                        <FiTrash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                  {d.breaks.length === 0 && <p className="text-xs text-thb-text-muted py-2">No breaks configured.</p>}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label="Minimum Daily Hours" required fieldKey="minimumDailyHours" onFocusField={focusField}>
                  <input type="time" value={d.minimumDailyHours} onChange={(e) => set('minimumDailyHours', e.target.value)} className={inputClass} />
                </Field>
                <div className="thb-card p-4 flex items-center justify-between">
                  <div>
                    <p className="text-xs font-medium text-thb-text-muted mb-1">Calculated Shift Duration</p>
                    <p className="text-lg font-bold text-thb-text-primary">{calculatedShiftDuration(d)}</p>
                    <p className="text-[11px] text-thb-text-muted mt-0.5">
                      window {formatTime12h(d.startTime)} - {formatTime12h(d.endTime)} · minus {breakMinutes(d.breaks)}m breaks
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ════ STEP 3 — Grace, Late and Early Rules ════ */}
          {step === 3 && (
            <div className="space-y-5">
              <h2 className="text-base font-bold text-thb-text-primary">Grace, Late and Early Rules</h2>
              <p className="text-xs text-thb-text-secondary -mt-3">Attendance discipline rules — grace, late marks and early login/logout handling.</p>

              {/* policy picker (Grace, Late and Early Logs) */}
              <PolicyPicker policies={policies} onPick={applyPolicy} stepTitle="Grace, Late and Early Rules" />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label="Grace period (minutes)" required fieldKey="gracePeriod" onFocusField={focusField}>
                  <input type="number" value={d.gracePeriod} onChange={(e) => set('gracePeriod', Number(e.target.value))} className={inputClass} min={0} />
                </Field>
                <Field label="Late mark window after start (minutes)" required fieldKey="lateMarkWindow" onFocusField={focusField}>
                  <input type="number" value={d.lateMarkWindow} onChange={(e) => set('lateMarkWindow', Number(e.target.value))} className={inputClass} min={0} />
                </Field>
                <Field label="Allowed late count" required fieldKey="allowedLateCount" onFocusField={focusField}>
                  <input type="number" value={d.allowedLateCount} onChange={(e) => set('allowedLateCount', Number(e.target.value))} className={inputClass} min={0} />
                </Field>
                <Field label="Deduction action on violation" required fieldKey="deductionAction" onFocusField={focusField}>
                  <select value={d.deductionAction} onChange={(e) => set('deductionAction', e.target.value)} className={inputClass}>
                    <option>Half-day</option>
                    <option>Full-day</option>
                    <option>None</option>
                  </select>
                </Field>
                <Field label="Half-day if late beyond (minutes)" required fieldKey="halfDayIfLateBeyond" onFocusField={focusField}>
                  <input type="number" value={d.halfDayIfLateBeyond} onChange={(e) => set('halfDayIfLateBeyond', Number(e.target.value))} className={inputClass} min={0} />
                </Field>
                <Field label="Early login buffer (minutes)" required fieldKey="earlyLoginBuffer" onFocusField={focusField}>
                  <input type="number" value={d.earlyLoginBuffer} onChange={(e) => set('earlyLoginBuffer', Number(e.target.value))} className={inputClass} min={0} />
                </Field>
                <Field label="Early login action" required fieldKey="earlyLoginAction" onFocusField={focusField}>
                  <select value={d.earlyLoginAction} onChange={(e) => set('earlyLoginAction', e.target.value)} className={inputClass}>
                    <option>None — count from the start</option>
                    <option>Count from actual login</option>
                    <option>Block before buffer</option>
                  </select>
                </Field>
                <Field label="Early logout buffer (minutes)" required fieldKey="earlyLogoutBuffer" onFocusField={focusField}>
                  <input type="number" value={d.earlyLogoutBuffer} onChange={(e) => set('earlyLogoutBuffer', Number(e.target.value))} className={inputClass} min={0} />
                </Field>
                <Field label="Early logout action" required fieldKey="earlyLogoutAction" onFocusField={focusField}>
                  <select value={d.earlyLogoutAction} onChange={(e) => set('earlyLogoutAction', e.target.value)} className={inputClass}>
                    <option>Half-day</option>
                    <option>Full-day</option>
                    <option>None</option>
                  </select>
                </Field>
              </div>
            </div>
          )}

          {/* ════ STEP 4 — Night Shift Allowances and OT Rules ════ */}
          {step === 4 && (
            <div className="space-y-5">
              <h2 className="text-base font-bold text-thb-text-primary">Night shift allowance &amp; rules</h2>
              <p className="text-xs text-thb-text-secondary -mt-3">Night allowance applicability and overtime calculation rules.</p>

              {/* toggles first (reference order) */}
              <div className="thb-card p-4 flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium text-thb-text-primary">
                    Night Allowance Applicable <span className="text-[9px] uppercase tracking-wide text-thb-text-muted bg-slate-100 px-1.5 py-0.5 rounded ml-1">optional</span>
                  </p>
                  <p className="text-[11px] text-thb-text-muted mt-0.5">Marks the shift as a night-allowance shift for payroll.</p>
                </div>
                <Toggle checked={d.nightAllowanceApplicable} onChange={(v) => set('nightAllowanceApplicable', v)} ariaLabel="Night allowance applicable" />
              </div>

              {/* OT Enabled + the policy picker BESIDE its heading (replaces the old field) */}
              <div className="thb-card p-4 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-thb-text-primary flex items-center gap-2">
                      OT Enabled
                      <span className="text-[9px] uppercase tracking-wide text-thb-text-muted bg-slate-100 px-1.5 py-0.5 rounded">optional</span>
                    </p>
                    <p className="text-[11px] text-thb-text-muted mt-0.5">Turns overtime calculation on for this shift.</p>
                  </div>
                  <Toggle checked={d.otEnabled} onChange={(v) => set('otEnabled', v)} ariaLabel="OT enabled" />
                </div>
                {/* Select a Policy from Policy Rules — beside the OT Enabled toggle */}
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <p className="text-xs text-emerald-800 max-w-md">
                      Apply the Overtime rules of an Attendance Policy Rules version — optional; manual config stays in charge.
                    </p>
                    <PolicyPickerInline policies={policies} onPick={applyPolicy} />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label="OT buffer after shift end (hours)" required fieldKey="otBufferAfterShiftEnd" onFocusField={focusField}>
                  <input type="number" value={d.otBufferAfterShiftEnd} onChange={(e) => set('otBufferAfterShiftEnd', Number(e.target.value))} className={inputClass} min={0} step="0.5" />
                </Field>
                <Field label="Overtime calculation method" required fieldKey="overtimeCalculationMethod" onFocusField={focusField}>
                  <select value={d.overtimeCalculationMethod} onChange={(e) => set('overtimeCalculationMethod', e.target.value)} className={inputClass}>
                    <option>Standard</option>
                    <option>Fixed hours per week</option>
                    <option>Dynamic roster based</option>
                  </select>
                </Field>
                <Field label="OT applies to" fieldKey="otAppliesTo" onFocusField={focusField}>
                  <select className={inputClass} defaultValue="Workers only (factory) + staff (IT)">
                    <option>Workers only (factory)</option>
                    <option>Workers only (factory) + staff (IT)</option>
                    <option>All employees</option>
                  </select>
                </Field>
                <Field label="Daily OT threshold (hours)" required fieldKey="dailyOtThreshold" onFocusField={focusField}>
                  <input type="number" value={d.dailyOtThreshold} onChange={(e) => set('dailyOtThreshold', Number(e.target.value))} className={inputClass} min={0} step="0.5" />
                </Field>
                <Field label="Weekly OT threshold (hours)" required fieldKey="weeklyOtThreshold" onFocusField={focusField}>
                  <input type="number" value={d.weeklyOtThreshold} onChange={(e) => set('weeklyOtThreshold', Number(e.target.value))} className={inputClass} min={0} step="1" />
                </Field>
                <Field label="Comp-off instead of OT" optional fieldKey="compOff" onFocusField={focusField}>
                  <label className="inline-flex items-center gap-2 text-sm text-thb-text-secondary">
                    <input type="checkbox" className="accent-emerald-500" /> Grant comp-off records instead of OT
                  </label>
                </Field>
              </div>
            </div>
          )}

          {/* ════ STEP 5 — Preview and Finish ════ */}
          {step === 5 && (
            <div className="space-y-5">
              <h2 className="text-base font-bold text-thb-text-primary">Preview and Finish</h2>
              <p className="text-xs text-thb-text-secondary -mt-3">Review everything configured across the previous four screens — these are your actual values.</p>

              {/* hero summary of the shift */}
              <div className="rounded-2xl p-5 bg-gradient-to-br from-emerald-500 via-emerald-600 to-teal-700 text-white flex items-center justify-between gap-4 flex-wrap">
                <div>
                  <p className="text-[10px] uppercase tracking-widest text-emerald-100">{isEdit ? 'Updating shift' : 'New shift'} · {d.shiftType} · {d.status}</p>
                  <h3 className="text-2xl font-bold mt-1">{d.shiftName || 'Untitled shift'}</h3>
                  <p className="text-sm text-emerald-50 mt-1">
                    {formatTime12h(d.startTime)} – {formatTime12h(d.endTime)} · {calculatedShiftDuration(d)} · {tzMeta.gmt} {tzMeta.abbrev}
                  </p>
                </div>
                <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/15 backdrop-blur text-xs font-semibold">
                  <ClockIcon className="w-3.5 h-3.5" /> {d.shiftCode || '—'}
                </span>
              </div>

              {/* the actual configured values, sectioned by step */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {previewSections(d).map((sec) => (
                  <div key={sec.title} className="rounded-xl border border-thb-border overflow-hidden">
                    <div className="px-4 py-2.5 bg-slate-50/70 border-b border-thb-border flex items-center gap-2">
                      <FiCheck className="w-3.5 h-3.5 text-emerald-500" />
                      <h4 className="text-xs font-semibold text-thb-text-primary">{sec.title}</h4>
                    </div>
                    <dl className="divide-y divide-thb-border/50">
                      {sec.rows.map((row) => (
                        <div key={row.label} className="px-4 py-2 flex items-baseline justify-between gap-3">
                          <dt className="text-[11px] text-thb-text-muted">{row.label}</dt>
                          <dd className="text-xs font-medium text-thb-text-primary text-right">{row.value}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                ))}
              </div>

              {stepValidation.errors.length === 0 && (
                <p className="text-xs text-emerald-600 flex items-center gap-1.5">
                  <FiCheck className="w-3.5 h-3.5" /> All validations passed — Finish &amp; Save persists the full configuration.
                </p>
              )}
            </div>
          )}

          {/* ── footer nav (reference: Previous · Cancel dark · Next green) ── */}
          <div className="pt-4 border-t border-thb-border flex items-center justify-between gap-3 flex-wrap">
            <button
              type="button"
              onClick={() => window.history.back()}
              className="px-4 py-2.5 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50 transition-colors"
            >
              Cancel
            </button>
            <div className="flex items-center gap-3">
              {step > 1 && (
                <button
                  type="button"
                  onClick={() => setStep((s) => ((s - 1) as typeof s))}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50 transition-colors"
                >
                  <FiChevronLeft className="w-4 h-4" /> Previous
                </button>
              )}
              {step < 5 ? (
                <button
                  type="button"
                  onClick={goNext}
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-lg bg-emerald-500 text-white text-sm font-medium hover:bg-emerald-600 shadow-sm shadow-emerald-500/25 transition-colors"
                >
                  Next <FiChevronRight className="w-4 h-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={finish}
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-lg bg-emerald-500 text-white text-sm font-medium hover:bg-emerald-600 disabled:opacity-50 shadow-sm shadow-emerald-500/25 transition-colors"
                >
                  <FiCheck className="w-4 h-4" /> {submitting ? 'Saving…' : isEdit ? 'Finish & Update Shift' : 'Finish & Save Shift'}
                </button>
              )}
            </div>
          </div>
        </div>

        {/* right column: dynamic field explanation + validation errors */}
        <div className="space-y-4 lg:sticky lg:top-4">
          <ExplanationCard explanation={explanation} />
          {stepValidation.errors.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-4">
              <p className="text-xs font-semibold text-amber-700 flex items-center gap-1.5 mb-1.5">
                <FiAlertTriangle className="w-3.5 h-3.5" /> Fix before continuing
              </p>
              <ul className="space-y-1">
                {stepValidation.errors.map((e, i) => (
                  <li key={i} className="text-[11px] text-amber-700">
                    • {e}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

/** compact variant used inline beside the OT Enabled toggle on step 4 */
function PolicyPickerInline({
  policies,
  onPick,
}: {
  policies: { id: string; label: string }[]
  onPick: (id: string) => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white border border-emerald-300 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 transition-colors"
      >
        <FiLink2 className="w-3.5 h-3.5" /> Select a Policy from Policy Rules
      </button>
      {open && (
        <div className="mt-3">
          <Field label="Select Policy">
            <select className={inputClass} defaultValue="" onChange={(e) => e.target.value && onPick(e.target.value)} aria-label="Select Policy">
              <option value="">— choose a policy version —</option>
              {policies.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </Field>
          {policies.length === 0 && (
            <p className="text-[11px] text-amber-600 mt-1.5">No active policy versions yet — create them in Attendance → Attendance Policy Rules.</p>
          )}
        </div>
      )}
    </div>
  )
}
