'use client'

/**
 * Shift Creation wizard — screens 2–6 of the "Shift screen doc" PDF.
 *
 * Opened by "+ Add Shift" on the Shift Master page. Layout per the PDF:
 *  - page header: "Shift Creation" + "Create and configure shift details,
 *    timing, attendance rules and allowances for your workforce."
 *  - 5-step stepper (numbered chips with labels, active step highlighted):
 *    1 Identity & Scope · 2 Shift Timing and Calculation ·
 *    3 Grace, Late and Early Rules · 4 Night Shift Allowances and OT Rules ·
 *    5 Preview and Finish
 *  - left column: the active step's form fields
 *  - right column: per-step helper card (title + description) — the PDF shows
 *    a help card on every screen (e.g. "Shift Timing — Set the start and end
 *    time, breaks and working hours for this shift.")
 *
 * State/validation live in the tested pure model (src/lib/shift-master/model.ts);
 * this component only renders + dispatches. On Finish it POSTs to /api/shifts
 * with the mapped fields (same API the simple form uses).
 */

import { useMemo, useState } from 'react'
import { FiX, FiPlus, FiTrash2, FiCheck, FiAlertTriangle, FiChevronLeft, FiChevronRight } from 'react-icons/fi'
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
  shiftWindowMinutes,
  formatTime12h,
  STANDARD_TIMEZONES,
  DEFAULT_SHIFT_TIMEZONE,
  timezoneMeta,
  timeOfDayBucket,
  CLOCK_GRAPHICS,
  type ShiftWizardDraft,
  type WizardBreak,
} from '@/lib/shift-master/model'
import { apiFetch } from '@/components/company/useCompanyData'
import { useCompanyContextStore } from '@/store/companyContextStore'

const inputClass = 'w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400'

function Field({ label, required, children, hint }: { label: string; required?: boolean; children: React.ReactNode; hint?: string }) {
  return (
    <div>
      <label className="block text-xs font-medium text-thb-text-secondary mb-1">
        {label} {required && <span className="text-red-500 font-bold">*</span>}
      </label>
      {children}
      {hint && <p className="text-[11px] text-thb-text-muted mt-1">{hint}</p>}
    </div>
  )
}

function Toggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`relative w-11 h-6 rounded-full transition-colors ${checked ? 'bg-teal-500' : 'bg-slate-300'}`}
    >
      <span className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${checked ? 'translate-x-5' : ''}`} />
    </button>
  )
}

function HelperCard({ title, body }: { title: string; body: string }) {
  return (
    <div className="thb-card p-5">
      <h3 className="text-sm font-semibold text-thb-text-primary mb-1">{title}</h3>
      <p className="text-xs text-thb-text-secondary leading-relaxed">{body}</p>
    </div>
  )
}

export default function ShiftCreationWizard({
  onClose,
  onCreated,
}: {
  onClose: () => void
  onCreated: () => void
}) {
  const companyId = useCompanyContextStore((s) => s.effectiveCompanyId())
  const scopeQuery = useCompanyContextStore((s) => s.scopeQuery)

  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(1)
  const [d, setD] = useState<ShiftWizardDraft>(() => createDefaultWizardDraft())
  const [submitting, setSubmitting] = useState(false)
  const set = <K extends keyof ShiftWizardDraft>(k: K, v: ShiftWizardDraft[K]) =>
    setD((prev) => ({ ...prev, [k]: v }))

  const stepValidation = useMemo(() => {
    switch (step) {
      case 1: return validateStep1(d)
      case 2: return validateStep2(d)
      case 3: return validateStep3(d)
      case 4: return validateStep4(d)
      default: return { step: 5 as const, ok: true, errors: [] as string[] }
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
    // Preview & Finish validates everything once more
    const all = [validateStep1(d), validateStep2(d), validateStep3(d), validateStep4(d)]
    const bad = all.find((v) => !v.ok)
    if (bad) {
      toast.error(`${bad.errors[0]} (step ${bad.step})`)
      setStep(bad.step as 1 | 2 | 3 | 4)
      return
    }
    setSubmitting(true)
    try {
      const body: Record<string, unknown> = {
        name: d.shiftName,
        code: d.shiftCode,
        type: d.shiftType === 'Night' ? 'night' : d.shiftType === 'Flexible' ? 'flexible' : d.shiftType === 'Rotational' ? 'rotating' : 'fixed',
        startTime: d.startTime,
        endTime: d.endTime,
        crossMidnight: d.overnight || shiftWindowMinutes(d) > 24 * 60,
        timezone: d.timezone || DEFAULT_SHIFT_TIMEZONE,
        breakDuration: breakMinutes(d.breaks),
        breakIntervals: d.breaks,
        minimumDailyHours: d.minimumDailyHours,
        graceTime: d.gracePeriod,
        lateMarkWindow: d.lateMarkWindow,
        allowedLateCount: d.allowedLateCount,
        deductionAction: d.deductionAction,
        halfDayIfLateBeyond: d.halfDayIfLateBeyond,
        earlyLoginBuffer: d.earlyLoginBuffer,
        earlyLoginAction: d.earlyLoginAction,
        earlyLogoutBuffer: d.earlyLogoutBuffer,
        earlyLogoutAction: d.earlyLogoutAction,
        nightAllowanceApplicable: d.nightAllowanceApplicable,
        otEnabled: d.otEnabled,
        otBufferAfterShiftEnd: d.otBufferAfterShiftEnd,
        otPolicy: d.otPolicy,
        overtimeCalculationMethod: d.overtimeCalculationMethod,
        dailyOtThreshold: d.dailyOtThreshold,
        weeklyOtThreshold: d.weeklyOtThreshold,
        status: d.status,
        companyId,
      }
      const scopeParams = new URLSearchParams(scopeQuery())
      if (companyId) scopeParams.set('companyId', companyId)
      const qs = scopeParams.toString() ? `?${scopeParams.toString()}` : ''
      await apiFetch(`/api/shifts${qs}`, { method: 'POST', body: JSON.stringify(body) })
      toast.success('Shift created successfully')
      onCreated()
      onClose()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Shift creation failed')
    } finally {
      setSubmitting(false)
    }
  }

  const helpers: Record<number, { title: string; body: string }> = {
    1: { title: 'Identity & Scope', body: 'Define the shift identity, category, work location and activation status.' },
    2: { title: 'Shift Timing', body: 'Set the start and end time, breaks and working hours for this shift.' },
    3: { title: 'Work Timing', body: 'Grace period, late marks, half-day and early login/logout rules for attendance discipline.' },
    4: { title: 'Night Allowance & OT', body: 'Night shift allowance applicability and overtime calculation rules and thresholds.' },
    5: { title: 'Preview & Finish', body: 'Review the full shift configuration before saving it to the master list.' },
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/50 p-4 sm:p-8">
      <div className="w-full max-w-5xl thb-card my-4">
        {/* ── wizard header (PDF: "Shift Creation" + description + close) ── */}
        <div className="px-6 pt-5 pb-4 border-b border-thb-border flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-thb-text-primary">Shift Creation</h2>
            <p className="text-xs text-thb-text-secondary mt-0.5">Create and configure shift details, timing, attendance rules and allowances for your workforce.</p>
          </div>
          <button onClick={onClose} className="p-2 rounded-lg text-thb-text-muted hover:text-thb-text-primary hover:bg-slate-100 transition-colors" aria-label="Close"><FiX className="w-5 h-5" /></button>
        </div>

        {/* ── 5-step stepper ── */}
        <div className="px-6 py-4 border-b border-thb-border overflow-x-auto">
          <div className="flex items-center gap-2 min-w-max">
            {WIZARD_STEPS.map((label, i) => {
              const n = (i + 1) as 1 | 2 | 3 | 4 | 5
              const active = n === step
              const done = n < step
              return (
                <div key={label} className="flex items-center gap-2">
                  {i > 0 && <span className={`w-8 h-px ${done ? 'bg-teal-400' : 'bg-thb-border'}`} />}
                  <button
                    type="button"
                    onClick={() => n < step && setStep(n)} // allow going back to a completed step
                    className={`flex items-center gap-2 px-3 py-2 rounded-lg text-left transition-colors ${active ? 'bg-teal-50 border border-teal-200' : done ? 'hover:bg-slate-50' : 'opacity-60'}`}
                  >
                    <span className={`inline-flex items-center justify-center w-6 h-6 rounded-full text-xs font-semibold ${active ? 'bg-teal-500 text-white' : done ? 'bg-teal-100 text-teal-700' : 'bg-slate-100 text-slate-500'}`}>
                      {done ? <FiCheck className="w-3.5 h-3.5" /> : n}
                    </span>
                    <span className="text-[11px] leading-tight font-medium text-thb-text-secondary max-w-[120px]">{label}</span>
                  </button>
                </div>
              )
            })}
          </div>
        </div>

        {/* ── step body: left form + right helper card ── */}
        <div className="px-6 py-6 grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-5">

            {/* ════ STEP 1 — Identity & Scope (PDF screen 2) ════ */}
            {step === 1 && (
              <div className="space-y-5">
                <h3 className="text-sm font-semibold text-thb-text-primary flex items-center gap-2">
                  <span className="w-6 h-6 rounded-full bg-teal-500 text-white inline-flex items-center justify-center text-xs font-bold">1</span>
                  Identity &amp; Scope
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Field label="Shift Name" required>
                    <input type="text" value={d.shiftName} onChange={(e) => set('shiftName', e.target.value)} className={inputClass} placeholder="General Day (Office)" />
                  </Field>
                  <Field label="Shift Code" required>
                    <input type="text" value={d.shiftCode} onChange={(e) => set('shiftCode', e.target.value.toUpperCase())} className={inputClass} placeholder="GEN-D" />
                  </Field>
                  <Field label="Shift Type" required>
                    <select value={d.shiftType} onChange={(e) => set('shiftType', e.target.value)} className={inputClass}>
                      <option>General</option>
                      <option>Night</option>
                      <option>Flexible</option>
                      <option>Rotational</option>
                    </select>
                  </Field>
                  <Field label="Company / Branch / Plant / Location" required>
                    <select value={d.companyBranch} onChange={(e) => set('companyBranch', e.target.value)} className={inputClass}>
                      <option>Office — Ahmedabad HO</option>
                      <option>All Branches</option>
                      <option>Plant — Mumbai</option>
                      <option>Warehouse — Delhi NCR</option>
                    </select>
                  </Field>
                </div>
                <Field label="Status" required>
                  <div className="flex items-center gap-4">
                    <label className="inline-flex items-center gap-2 text-sm text-thb-text-secondary">
                      <input type="radio" name="wizard-status" checked={d.status === 'active'} onChange={() => set('status', 'active')} className="accent-teal-500" /> Active
                    </label>
                    <label className="inline-flex items-center gap-2 text-sm text-thb-text-secondary">
                      <input type="radio" name="wizard-status" checked={d.status === 'inactive'} onChange={() => set('status', 'inactive')} className="accent-teal-500" /> Inactive
                    </label>
                  </div>
                </Field>
              </div>
            )}

            {/* ════ STEP 2 — Shift Timing & Calculation (PDF screen 3) ════ */}
            {step === 2 && (
              <div className="space-y-5">
                <h3 className="text-sm font-semibold text-thb-text-primary flex items-center gap-2">
                  <span className="w-6 h-6 rounded-full bg-teal-500 text-white inline-flex items-center justify-center text-xs font-bold">2</span>
                  Shift Timing &amp; Calculation
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Field label="Shift Start Time" required>
                    <input type="time" value={d.startTime} onChange={(e) => set('startTime', e.target.value)} className={inputClass} />
                  </Field>
                  <Field label="End Time" required>
                    <input type="time" value={d.endTime} onChange={(e) => set('endTime', e.target.value)} className={inputClass} />
                  </Field>
                </div>

                {/* Standard Time Zone — worldwide IANA list (India first). The
                    chosen zone is what the clock cards display beside the shift
                    name, and what buckets morning/afternoon/evening/night. */}
                <Field
                  label="Standard Time Zone"
                  required
                  hint={`Times are set in the shift's Standard Time Zone — ${timezoneMeta(d.timezone).gmt} ${timezoneMeta(d.timezone).abbrev}`}
                >
                  <select value={d.timezone} onChange={(e) => set('timezone', e.target.value)} className={inputClass}>
                    {STANDARD_TIMEZONES.map((z) => (
                      <option key={z.value} value={z.value}>{z.label}</option>
                    ))}
                  </select>
                </Field>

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
                  <Toggle checked={d.overnight} onChange={(v) => set('overnight', v)} />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-2">
                    <h4 className="text-xs font-semibold text-thb-text-secondary uppercase tracking-wide">Shift Breaks</h4>
                    <button type="button" onClick={addBreak} className="inline-flex items-center gap-1 text-xs font-medium text-teal-600 hover:text-teal-700">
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
                        <button type="button" onClick={() => removeBreak(i)} className="p-2 rounded-lg text-thb-text-muted hover:text-red-500 hover:bg-red-50 transition-colors" aria-label="Remove break"><FiTrash2 className="w-4 h-4" /></button>
                      </div>
                    ))}
                    {d.breaks.length === 0 && <p className="text-xs text-thb-text-muted py-2">No breaks configured.</p>}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Field label="Minimum Daily Hours" required>
                    <input type="time" value={d.minimumDailyHours} onChange={(e) => set('minimumDailyHours', e.target.value)} className={inputClass} />
                  </Field>
                  <div className="thb-card p-4 flex items-center justify-between">
                    <div>
                      <p className="text-xs font-medium text-thb-text-muted mb-1">Calculated Shift Duration</p>
                      <p className="text-lg font-bold text-thb-text-primary">{calculatedShiftDuration(d)}</p>
                      <p className="text-[11px] text-thb-text-muted mt-0.5">window {formatTime12h(d.startTime)} - {formatTime12h(d.endTime)} · minus {breakMinutes(d.breaks)}m breaks</p>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* ════ STEP 3 — Grace, Late and Early Rules (PDF screen 4) ════ */}
            {step === 3 && (
              <div className="space-y-5">
                <h3 className="text-sm font-semibold text-thb-text-primary flex items-center gap-2">
                  <span className="w-6 h-6 rounded-full bg-teal-500 text-white inline-flex items-center justify-center text-xs font-bold">3</span>
                  Grace, late and early rules
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Field label="Grace period (minutes)" required>
                    <input type="number" value={d.gracePeriod} onChange={(e) => set('gracePeriod', Number(e.target.value))} className={inputClass} min={0} />
                  </Field>
                  <Field label="Late mark window after start (minutes)" required>
                    <input type="number" value={d.lateMarkWindow} onChange={(e) => set('lateMarkWindow', Number(e.target.value))} className={inputClass} min={0} />
                  </Field>
                  <Field label="Allowed late count" required>
                    <input type="number" value={d.allowedLateCount} onChange={(e) => set('allowedLateCount', Number(e.target.value))} className={inputClass} min={0} />
                  </Field>
                  <Field label="Deduction action on violation" required>
                    <select value={d.deductionAction} onChange={(e) => set('deductionAction', e.target.value)} className={inputClass}>
                      <option>Half-day</option>
                      <option>Full-day</option>
                      <option>None</option>
                    </select>
                  </Field>
                  <Field label="Half-day if late beyond (minutes)" required>
                    <input type="number" value={d.halfDayIfLateBeyond} onChange={(e) => set('halfDayIfLateBeyond', Number(e.target.value))} className={inputClass} min={0} />
                  </Field>
                  <Field label="Notify employee with affected dates">
                    <label className="inline-flex items-center gap-2 text-sm text-thb-text-secondary">
                      <input type="checkbox" className="accent-teal-500" /> Yes — email + push
                    </label>
                  </Field>
                  <Field label="Early login buffer (minutes)" required>
                    <input type="number" value={d.earlyLoginBuffer} onChange={(e) => set('earlyLoginBuffer', Number(e.target.value))} className={inputClass} min={0} />
                  </Field>
                  <Field label="Early login action" required>
                    <select value={d.earlyLoginAction} onChange={(e) => set('earlyLoginAction', e.target.value)} className={inputClass}>
                      <option>None — count from the start</option>
                      <option>Count from actual login</option>
                      <option>Block before buffer</option>
                    </select>
                  </Field>
                  <Field label="Early logout buffer (minutes)" required>
                    <input type="number" value={d.earlyLogoutBuffer} onChange={(e) => set('earlyLogoutBuffer', Number(e.target.value))} className={inputClass} min={0} />
                  </Field>
                  <Field label="Early logout action" required>
                    <select value={d.earlyLogoutAction} onChange={(e) => set('earlyLogoutAction', e.target.value)} className={inputClass}>
                      <option>Half-day</option>
                      <option>Full-day</option>
                      <option>None</option>
                    </select>
                  </Field>
                </div>
              </div>
            )}

            {/* ════ STEP 4 — Night Shift Allowances and OT Rules (PDF screen 5) ════ */}
            {step === 4 && (
              <div className="space-y-5">
                <h3 className="text-sm font-semibold text-thb-text-primary flex items-center gap-2">
                  <span className="w-6 h-6 rounded-full bg-teal-500 text-white inline-flex items-center justify-center text-xs font-bold">4</span>
                  Night shift allowance &amp; rules
                </h3>
                <div className="thb-card p-4 flex items-center justify-between">
                  <p className="text-sm font-medium text-thb-text-primary">Night Allowance Applicable</p>
                  <Toggle checked={d.nightAllowanceApplicable} onChange={(v) => set('nightAllowanceApplicable', v)} />
                </div>
                <div className="thb-card p-4 flex items-center justify-between">
                  <p className="text-sm font-medium text-thb-text-primary">OT Enabled</p>
                  <Toggle checked={d.otEnabled} onChange={(v) => set('otEnabled', v)} />
                </div>
                <Field label="OT Policy" hint="Select a policy from Policy rules">
                  <select value={d.otPolicy} onChange={(e) => set('otPolicy', e.target.value)} className={inputClass}>
                    <option>Select a Policy from Policy rules</option>
                    <option>Standard — 1.5x after threshold</option>
                    <option>Double — 2x after threshold</option>
                  </select>
                </Field>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Field label="OT buffer after shift end (hours)" required>
                    <input type="number" value={d.otBufferAfterShiftEnd} onChange={(e) => set('otBufferAfterShiftEnd', Number(e.target.value))} className={inputClass} min={0} step="0.5" />
                  </Field>
                  <Field label="Overtime calculation method" required>
                    <select value={d.overtimeCalculationMethod} onChange={(e) => set('overtimeCalculationMethod', e.target.value)} className={inputClass}>
                      <option>Standard</option>
                      <option>Fixed hours per week</option>
                      <option>Dynamic roster based</option>
                    </select>
                  </Field>
                  <Field label="OT applies to">
                    <select className={inputClass} defaultValue="Workers only (factory) + staff (IT)">
                      <option>Workers only (factory)</option>
                      <option>Workers only (factory) + staff (IT)</option>
                      <option>All employees</option>
                    </select>
                  </Field>
                  <Field label="Daily OT threshold (hours)" required>
                    <input type="number" value={d.dailyOtThreshold} onChange={(e) => set('dailyOtThreshold', Number(e.target.value))} className={inputClass} min={0} step="0.5" />
                  </Field>
                  <Field label="Weekly OT threshold (hours)" required>
                    <input type="number" value={d.weeklyOtThreshold} onChange={(e) => set('weeklyOtThreshold', Number(e.target.value))} className={inputClass} min={0} step="1" />
                  </Field>
                  <Field label="Comp-off instead of OT">
                    <label className="inline-flex items-center gap-2 text-sm text-thb-text-secondary">
                      <input type="checkbox" className="accent-teal-500" /> Grant comp-off records instead of OT
                    </label>
                  </Field>
                </div>
              </div>
            )}

            {/* ════ STEP 5 — Preview and Finish (PDF screen 6) ════ */}
            {step === 5 && (
              <div className="space-y-5">
                <h3 className="text-sm font-semibold text-thb-text-primary flex items-center gap-2">
                  <span className="w-6 h-6 rounded-full bg-teal-500 text-white inline-flex items-center justify-center text-xs font-bold">5</span>
                  Preview and Finish
                </h3>
                <p className="text-xs text-thb-text-secondary">Review the full shift configuration before saving it to the master list.</p>
                <div className="rounded-lg border border-thb-border overflow-hidden">
                  <table className="w-full text-sm">
                    <tbody>
                      {([
                        ['Shift Name', d.shiftName || '—'],
                        ['Shift Code', d.shiftCode || '—'],
                        ['Shift Type', d.shiftType],
                        ['Company / Branch / Plant / Location', d.companyBranch],
                        ['Status', d.status],
                        ['Shift Start Time', formatTime12h(d.startTime)],
                        ['End Time', formatTime12h(d.endTime)],
                        ['Standard Time Zone', `${timezoneMeta(d.timezone).gmt} ${timezoneMeta(d.timezone).abbrev} — ${d.timezone}`],
                        ['Overnight / Cross-Midnight', d.overnight ? 'Yes' : 'No'],
                        ['Breaks', `${d.breaks.map((b) => `${b.name} ${b.start}-${b.end} (${b.maxMinutes}m)`).join(', ') || '—'} · total ${breakMinutes(d.breaks)}m`],
                        ['Minimum Daily Hours', d.minimumDailyHours],
                        ['Calculated Shift Duration', calculatedShiftDuration(d)],
                        ['Grace period', `${d.gracePeriod} min`],
                        ['Late mark window after start', `${d.lateMarkWindow} min`],
                        ['Allowed late count', String(d.allowedLateCount)],
                        ['Deduction action on violation', d.deductionAction],
                        ['Half-day if late beyond', `${d.halfDayIfLateBeyond} min`],
                        ['Early login buffer / action', `${d.earlyLoginBuffer} min · ${d.earlyLoginAction}`],
                        ['Early logout buffer / action', `${d.earlyLogoutBuffer} min · ${d.earlyLogoutAction}`],
                        ['Night Allowance Applicable', d.nightAllowanceApplicable ? 'Yes' : 'No'],
                        ['OT Enabled', d.otEnabled ? 'Yes' : 'No'],
                        ['OT Policy', d.otPolicy],
                        ['OT buffer after shift end', `${d.otBufferAfterShiftEnd} h`],
                        ['Overtime calculation method', d.overtimeCalculationMethod],
                        ['Daily OT threshold', `${d.dailyOtThreshold} h`],
                        ['Weekly OT threshold', `${d.weeklyOtThreshold} h`],
                      ] as [string, string][]).map(([k, v]) => (
                        <tr key={k} className="border-b border-thb-border/50 last:border-0">
                          <td className="px-4 py-2.5 text-xs font-medium text-thb-text-muted w-1/2">{k}</td>
                          <td className="px-4 py-2.5 text-sm font-medium text-thb-text-primary">{v}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          {/* right helper card (every PDF screen has one) */}
          <div className="space-y-4">
            <HelperCard title={helpers[step]!.title} body={helpers[step]!.body} />
            {stepValidation.errors.length > 0 && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-4">
                <p className="text-xs font-semibold text-amber-700 flex items-center gap-1.5 mb-1.5"><FiAlertTriangle className="w-3.5 h-3.5" /> Fix before continuing</p>
                <ul className="space-y-1">
                  {stepValidation.errors.map((e, i) => <li key={i} className="text-[11px] text-amber-700">• {e}</li>)}
                </ul>
              </div>
            )}
          </div>
        </div>

        {/* ── footer nav ── */}
        <div className="px-6 py-4 border-t border-thb-border flex items-center justify-between gap-3">
          <button type="button" onClick={onClose} className="px-4 py-2.5 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50 transition-colors">Cancel</button>
          <div className="flex items-center gap-3">
            {step > 1 && (
              <button type="button" onClick={() => setStep((s) => ((s - 1) as typeof s))} className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50 transition-colors">
                <FiChevronLeft className="w-4 h-4" /> Back
              </button>
            )}
            {step < 5 ? (
              <button type="button" onClick={goNext} className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-lg bg-teal-500 text-white text-sm font-medium hover:bg-teal-600 shadow-sm shadow-teal-500/25 transition-colors">
                Next <FiChevronRight className="w-4 h-4" />
              </button>
            ) : (
              <button type="button" onClick={finish} disabled={submitting} className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-lg bg-teal-500 text-white text-sm font-medium hover:bg-teal-600 disabled:opacity-50 shadow-sm shadow-teal-500/25 transition-colors">
                <FiCheck className="w-4 h-4" /> {submitting ? 'Saving…' : 'Finish & Save Shift'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
