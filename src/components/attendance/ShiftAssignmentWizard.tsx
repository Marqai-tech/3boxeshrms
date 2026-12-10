'use client'

/**
 * Shift Assignment wizard — screen 2 of the reference images.
 *
 * Opened by NEW (create) and by row Edit (edit — the SAME screen per the
 * requirement). Layout per the uploaded screenshot:
 *  - header: "Shift Assignment" + subtitle "Assign shifts to employees by
 *    branch, department and grade, with effective dates, priority and
 *    week-off patterns."
 *  - 2-step stepper: "1 Assignment" · "2 Preview and Finish"
 *  - "Assignment form" with the exact 11 fields and example hints:
 *      Branch          required   Select… / "Example: Plant — Shapar"
 *      Department      optional   Select… / "Example: Operations for this shift."
 *      Grade           optional   Select… / "Example: Grade 3 — Executive"
 *      Employee(s)     required   Select… (multi) / "Example: bulk selection — EMP-103/104/105"
 *      Shift / Rotation Pattern required Select… / "Example: NGT-A"
 *      Effective From required   dd-mm-yyyy / "Example: 2026-12-09"
 *      Effective To    optional  dd-mm-yyyy / "Example: empty"
 *      Assignment Priority optional Select… / "Example: Normal"
 *      Week-Off Pattern optional  Select… / "Example: From Week Off Master"
 *      Remarks         optional  text / "e.g. line coverage for December"
 *  - right column: helper card per field ("Shift Timing — Example: Plant —
 *    Shapar … start and end time, breaks and working hours" style).
 *  - step 2: Preview and Finish — summary of the mapped record + Finish
 *    (POST create / PUT edit) with validation.
 */

import { useEffect, useState } from 'react'
import { FiX, FiCheck, FiChevronLeft, FiChevronRight, FiAlertTriangle, FiUserCheck, FiClock, FiInfo } from 'react-icons/fi'
import toast from 'react-hot-toast'
import { useCompanyData, apiFetch, fmtTime } from '@/components/company/useCompanyData'
import { useCompanyContextStore } from '@/store/companyContextStore'

const inputClass = 'w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400'

/* The wizard form draft — mirrors the 11 fields on screen 2. */
export interface AssignmentDraft {
  branchId: string
  departmentId: string
  grade: string
  employeeIds: string[]
  shiftId: string
  effectiveFrom: string
  effectiveTo: string
  priority: string
  weekOffPattern: string
  remarks: string
}

function todayISO(): string {
  return new Date().toISOString().slice(0, 10)
}

function createDefaultDraft(): AssignmentDraft {
  return {
    branchId: '',
    departmentId: '',
    grade: '',
    employeeIds: [],
    shiftId: '',
    effectiveFrom: todayISO(),
    effectiveTo: '',
    priority: 'Normal',
    weekOffPattern: '',
    remarks: '',
  }
}

/** Step-1 validation (required = red asterisk on the screen). */
export function validateDraft(d: AssignmentDraft): { ok: boolean; errors: string[] } {
  const errors: string[] = []
  if (!d.branchId) errors.push('Branch is required')
  if (!d.employeeIds.length) errors.push('Employee(s) are required')
  if (!d.shiftId) errors.push('Shift / Rotation Pattern is required')
  if (!d.effectiveFrom) errors.push('Effective From is required')
  if (d.effectiveFrom && d.effectiveTo && d.effectiveTo < d.effectiveFrom) errors.push('Effective To cannot be before Effective From')
  return { ok: errors.length === 0, errors }
}

function Field({ label, required, optional, children, hint }: {
  label: string; required?: boolean; optional?: boolean; children: React.ReactNode; hint?: string
}) {
  return (
    <div>
      <label className="block text-xs font-medium text-thb-text-secondary mb-1">
        {label}
        {required && <span className="text-red-500 font-bold"> *</span>}
        {optional && <span className="text-[10px] text-thb-text-muted ml-1">optional</span>}
      </label>
      {children}
      {hint && <p className="text-[11px] text-thb-text-muted mt-1">{hint}</p>}
    </div>
  )
}

/** Right-column helper card, mirroring the screenshot's "Shift Timing" card. */
function HelperCard({ activeField }: { activeField: string }) {
  const cards: Record<string, { title: string; body: string }> = {
    branch: { title: 'Shift Timing', body: 'Example: Plant — Shapar … start and end time, breaks and working hours.' },
    department: { title: 'Department Scope', body: 'Example: Operations for this shift — employees of the selected department inherit this shift.' },
    grade: { title: 'Grade Scope', body: 'Example: Grade 3 — Executive — applies the shift to the whole grade.' },
    employee: { title: 'Employee Selection', body: 'Example: bulk selection — EMP-103/104/105 — pick one or many employees.' },
    shift: { title: 'Shift / Rotation Pattern', body: 'Example: NGT-A — a fixed shift from Shift Master or a rotation pattern.' },
    dates: { title: 'Effective Dates', body: 'Example: 2026-12-09 — the day the assignment becomes active. Effective To may stay empty for an open-ended assignment.' },
    priority: { title: 'Assignment Priority', body: 'Example: Normal — when several assignments overlap, the higher priority wins.' },
    weekOff: { title: 'Week-Off Pattern', body: 'Example: From Week Off Master — weekly off days sourced from the Week Off Master.' },
    remarks: { title: 'Remarks', body: 'e.g. line coverage for December — free text shown on the assignment record.' },
  }
  const c = cards[activeField] || cards.shift
  return (
    <div className="thb-card p-5">
      <div className="flex items-center gap-2 mb-2">
        <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-teal-50 text-teal-600"><FiClock className="w-3.5 h-3.5" /></span>
        <h3 className="text-sm font-semibold text-thb-text-primary">{c.title}</h3>
      </div>
      <p className="text-xs text-thb-text-secondary leading-relaxed">{c.body}</p>
      <div className="mt-4 pt-4 border-t border-thb-border space-y-2 text-[11px] text-thb-text-muted">
        <p className="flex items-center gap-1.5"><FiInfo className="w-3 h-3" /> Required fields are marked with a red asterisk.</p>
        <p className="flex items-center gap-1.5"><FiInfo className="w-3 h-3" /> Step 2 previews the full assignment before saving.</p>
      </div>
    </div>
  )
}

interface WizardAssignmentRecord {
  id: string; companyId: string; shiftId: string; scopeType: string;
  branchId: string | null; departmentId: string | null; grade: string | null;
  employeeId: string | null; effectiveFrom: string; effectiveTo: string | null;
  priority: string | null; weekOffPattern: string | null; remarks: string | null;
  status: string;
  shiftName?: string; startTime?: string; endTime?: string;
  empCode?: string | null; firstName?: string | null; lastName?: string | null;
}

export default function ShiftAssignmentWizard({
  editing,
  onClose,
  onSaved,
}: {
  /** When set, the wizard runs in EDIT mode against this assignment (same screen). */
  editing?: WizardAssignmentRecord | null
  onClose: () => void
  onSaved: () => void
}) {
  const companyId = useCompanyContextStore(s => s.effectiveCompanyId())
  const { branches, departments, shifts, fetchBranches, fetchDepartments, fetchShifts } = useCompanyData({ modules: ['branches', 'departments', 'shifts'] })

  const [step, setStep] = useState<1 | 2>(1)
  const [d, setD] = useState<AssignmentDraft>(() => createDefaultDraft())
  const [submitting, setSubmitting] = useState(false)
  const [employeeOptions, setEmployeeOptions] = useState<Array<{ id: string; label: string }>>([])
  const [grades, setGrades] = useState<string[]>(['Grade 1 — Junior', 'Grade 2 — Associate', 'Grade 3 — Executive', 'Grade 4 — Manager', 'Grade 5 — Senior Manager'])
  const [helper, setHelper] = useState('shift')

  const set = <K extends keyof AssignmentDraft>(k: K, v: AssignmentDraft[K]) =>
    setD(prev => ({ ...prev, [k]: v }))

  // load reference data on mount
  useEffect(() => { fetchBranches(); fetchDepartments(); fetchShifts() }, [])

  const loadEmployees = async (deptId: string) => {
    try {
      const cid = companyId ? `&companyId=${companyId}` : ''
      const dept = deptId ? `&departmentId=${deptId}` : ''
      const res = await apiFetch<{ employees?: Array<{ id: string; firstName: string; lastName: string; employeeId: string }>; data?: Array<{ id: string; firstName: string; lastName: string; employeeId: string }> }>(`/api/employees?limit=500&status=active${cid}${dept}`)
      const list = res.employees || res.data || []
      setEmployeeOptions(list.map(e => ({ id: e.id, label: `${e.firstName} ${e.lastName} (${e.employeeId})` })))
    } catch { setEmployeeOptions([]) }
  }

  // prefill in edit mode; load employees on create
  useEffect(() => {
    if (editing) {
      setD({
        branchId: editing.branchId || '',
        departmentId: editing.departmentId || '',
        grade: editing.grade || '',
        employeeIds: editing.employeeId ? [editing.employeeId] : [],
        shiftId: editing.shiftId,
        effectiveFrom: editing.effectiveFrom || todayISO(),
        effectiveTo: editing.effectiveTo || '',
        priority: editing.priority || 'Normal',
        weekOffPattern: editing.weekOffPattern || '',
        remarks: editing.remarks || '',
      })
      if (editing.employeeId) setEmployeeOptions([{ id: editing.employeeId, label: `${editing.firstName || ''} ${editing.lastName || ''} (${editing.empCode || ''})` }])
    }
    if (!editing) loadEmployees('')
  }, [editing])

  const validation = validateDraft(d)

  const goNext = () => {
    if (!validation.ok) {
      toast.error(validation.errors[0] || 'Please fix the errors on this step')
      return
    }
    setStep(2)
  }

  const handleSubmit = async () => {
    if (!validation.ok) {
      toast.error(validation.errors[0])
      setStep(1)
      return
    }
    setSubmitting(true)
    try {
      const isEdit = !!editing
      const body: Record<string, unknown> = {
        companyId,
        shiftId: d.shiftId,
        scopeType: d.employeeIds.length > 1 ? 'employee' : (d.grade ? 'grade' : d.departmentId ? 'department' : d.branchId ? 'branch' : 'employee'),
        branchId: d.branchId || null,
        departmentId: d.departmentId || null,
        grade: d.grade || null,
        employeeIds: d.employeeIds,
        effectiveFrom: d.effectiveFrom,
        effectiveTo: d.effectiveTo || null,
        priority: d.priority || 'Normal',
        weekOffPattern: d.weekOffPattern || null,
        remarks: d.remarks || null,
      }
      if (isEdit) body.id = editing!.id
      const cid = companyId ? `?companyId=${companyId}` : ''
      await apiFetch(`/api/shift-assignments${cid}`, { method: isEdit ? 'PUT' : 'POST', body: JSON.stringify(body) })
      toast.success(isEdit ? 'Shift assignment updated' : 'Shift assignment created')
      onSaved()
      onClose()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Operation failed')
    } finally {
      setSubmitting(false)
    }
  }

  const shiftMeta = shifts.find(s => s.id === d.shiftId)
  const branchName = branches.find(b => b.id === d.branchId)?.name || '—'
  const deptName = departments.find(x => x.id === d.departmentId)?.name || '—'
  const empLabels = employeeOptions.filter(o => d.employeeIds.includes(o.id)).map(o => o.label)

  return (
    <div className="thb-card border-l-4 border-l-teal-500">
      <div className="p-6">
        {/* header */}
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-teal-500 to-emerald-600 flex items-center justify-center shadow-md">
              <FiUserCheck className="w-5 h-5 text-white" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-thb-text-primary">Shift Assignment</h2>
              <p className="text-xs text-thb-text-secondary">Assign shifts to employees by branch, department and grade, with effective dates, priority and week-off patterns.</p>
            </div>
          </div>
          <button onClick={onClose} className="p-2 rounded-lg text-thb-text-muted hover:text-thb-text-primary hover:bg-slate-100 transition-colors"><FiX className="w-5 h-5" /></button>
        </div>

        {/* stepper: 1 Assignment · 2 Preview and Finish */}
        <div className="flex items-center gap-2 mb-6">
          {([1, 2] as const).map(n => {
            const labels = { 1: 'Assignment', 2: 'Preview and Finish' } as const
            const active = step === n
            return (
              <div key={n} className="flex items-center gap-2">
                <span className={`inline-flex items-center justify-center w-7 h-7 rounded-full text-xs font-semibold transition-colors ${active ? 'bg-teal-500 text-white' : step > n ? 'bg-teal-100 text-teal-600' : 'bg-slate-100 text-slate-400'}`}>
                  {step > n ? <FiCheck className="w-3.5 h-3.5" /> : n}
                </span>
                <span className={`text-sm ${active ? 'font-semibold text-thb-text-primary' : 'text-thb-text-muted'}`}>{labels[n]}</span>
                {n === 1 && <FiChevronRight className="w-4 h-4 text-thb-text-muted mx-1" />}
              </div>
            )
          })}
        </div>

        {step === 1 ? (
          <div className="grid grid-cols-1 lg:grid-cols-[1fr_280px] gap-6">
            {/* Assignment form — the 11 fields with example hints */}
            <div>
              <h3 className="text-sm font-semibold text-thb-text-primary mb-4">Assignment form</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div onFocus={() => setHelper('branch')}>
                  <Field label="Branch" required hint="Example: Plant — Shapar">
                    <select value={d.branchId} onChange={e => set('branchId', e.target.value)} className={inputClass}>
                      <option value="">Select…</option>
                      {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                    </select>
                  </Field>
                </div>
                <div onFocus={() => setHelper('department')}>
                  <Field label="Department" optional hint="Example: Operations for this shift.">
                    <select value={d.departmentId} onChange={e => { set('departmentId', e.target.value); loadEmployees(e.target.value); set('employeeIds', []) }} className={inputClass}>
                      <option value="">Select…</option>
                      {departments.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
                    </select>
                  </Field>
                </div>
                <div onFocus={() => setHelper('grade')}>
                  <Field label="Grade" optional hint="Example: Grade 3 — Executive">
                    <select value={d.grade} onChange={e => set('grade', e.target.value)} className={inputClass}>
                      <option value="">Select…</option>
                      {grades.map(g => <option key={g} value={g}>{g}</option>)}
                    </select>
                  </Field>
                </div>
                <div onFocus={() => setHelper('employee')}>
                  <Field label="Employee(s)" required hint="Example: bulk selection — EMP-103/104/105">
                    <div className="space-y-1 max-h-40 overflow-y-auto rounded-lg border border-thb-border p-2 bg-white">
                      {employeeOptions.length === 0 && <p className="text-xs text-thb-text-muted px-1 py-2">No employees — choose a department or load all.</p>}
                      {employeeOptions.map(o => (
                        <label key={o.id} className="flex items-center gap-2 px-1 py-1 text-sm text-thb-text-secondary hover:bg-slate-50 rounded cursor-pointer">
                          <input type="checkbox" checked={d.employeeIds.includes(o.id)} onChange={e => {
                            set('employeeIds', e.target.checked ? [...d.employeeIds, o.id] : d.employeeIds.filter(x => x !== o.id))
                          }} className="w-4 h-4 accent-teal-500" />
                          {o.label}
                        </label>
                      ))}
                      {employeeOptions.length === 0 && (
                        <button type="button" onClick={() => loadEmployees('')} className="text-xs text-teal-600 hover:underline px-1 py-1">Load all employees</button>
                      )}
                    </div>
                  </Field>
                </div>
                <div onFocus={() => setHelper('shift')}>
                  <Field label="Shift / Rotation Pattern" required hint="Example: NGT-A">
                    <select value={d.shiftId} onChange={e => set('shiftId', e.target.value)} className={inputClass}>
                      <option value="">Select…</option>
                      {shifts.map(s => <option key={s.id} value={s.id}>{s.name}{s.startTime ? ` (${s.startTime}-${s.endTime})` : ''}</option>)}
                    </select>
                  </Field>
                </div>
                <div onFocus={() => setHelper('dates')}>
                  <Field label="Effective From" required hint="Example: 2026-12-09">
                    <input type="date" value={d.effectiveFrom} onChange={e => set('effectiveFrom', e.target.value)} className={inputClass} placeholder="dd-mm-yyyy" />
                  </Field>
                </div>
                <div onFocus={() => setHelper('dates')}>
                  <Field label="Effective To" optional hint="Example: empty">
                    <input type="date" value={d.effectiveTo} onChange={e => set('effectiveTo', e.target.value)} className={inputClass} placeholder="dd-mm-yyyy" />
                  </Field>
                </div>
                <div onFocus={() => setHelper('priority')}>
                  <Field label="Assignment Priority" optional hint="Example: Normal">
                    <select value={d.priority} onChange={e => set('priority', e.target.value)} className={inputClass}>
                      <option value="Normal">Normal</option>
                      <option value="High">High</option>
                      <option value="Critical">Critical</option>
                    </select>
                  </Field>
                </div>
                <div onFocus={() => setHelper('weekOff')}>
                  <Field label="Week-Off Pattern" optional hint="Example: From Week Off Master">
                    <select value={d.weekOffPattern} onChange={e => set('weekOffPattern', e.target.value)} className={inputClass}>
                      <option value="">Select…</option>
                      <option value="From Week Off Master">From Week Off Master</option>
                      <option value="Saturday - Sunday">Saturday - Sunday</option>
                      <option value="Sunday only">Sunday only</option>
                      <option value="Alternate Saturday">Alternate Saturday</option>
                      <option value="Rotational">Rotational</option>
                    </select>
                  </Field>
                </div>
                <div onFocus={() => setHelper('remarks')} className="sm:col-span-2">
                  <Field label="Remarks" optional hint="e.g. line coverage for December">
                    <textarea value={d.remarks} onChange={e => set('remarks', e.target.value)} rows={2} className={inputClass} placeholder="e.g. line coverage for December" />
                  </Field>
                </div>
              </div>

              {!validation.ok && (
                <div className="mt-4 rounded-lg bg-amber-50 border border-amber-100 px-3 py-2 flex items-start gap-2">
                  <FiAlertTriangle className="w-4 h-4 text-amber-500 mt-0.5" />
                  <p className="text-xs text-amber-700">{validation.errors.join(' · ')}</p>
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-4 mt-4 border-t border-thb-border">
                <button onClick={onClose} className="px-4 py-2.5 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50 transition-colors">Cancel</button>
                <button onClick={goNext} className="inline-flex items-center gap-2 px-6 py-2.5 rounded-lg bg-teal-500 text-white text-sm font-medium hover:bg-teal-600 shadow-sm shadow-teal-500/25 transition-colors">
                  Next: Preview and Finish <FiChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* right helper card */}
            <div><HelperCard activeField={helper} /></div>
          </div>
        ) : (
          /* ── step 2: Preview and Finish ── */
          <div className="grid grid-cols-1 lg:grid-cols-[1fr_280px] gap-6">
            <div>
              <h3 className="text-sm font-semibold text-thb-text-primary mb-4">Preview and Finish</h3>
              <div className="rounded-xl border border-thb-border overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50/60 border-b border-thb-border text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">
                  {editing ? 'Editing assignment' : 'New assignment'} — {shiftMeta ? `${shiftMeta.name} (${shiftMeta.startTime}-${shiftMeta.endTime})` : '—'}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 p-4 text-sm">
                  {([
                    ['Branch', branchName],
                    ['Department', deptName],
                    ['Grade', d.grade || '—'],
                    ['Employee(s)', empLabels.length ? empLabels.join(', ') : '—'],
                    ['Shift / Rotation Pattern', shiftMeta ? `${shiftMeta.name} (${fmtTime(shiftMeta.startTime)} - ${fmtTime(shiftMeta.endTime)})` : '—'],
                    ['Effective From', d.effectiveFrom || '—'],
                    ['Effective To', d.effectiveTo || '— (open-ended)'],
                    ['Assignment Priority', d.priority || 'Normal'],
                    ['Week-Off Pattern', d.weekOffPattern || '—'],
                    ['Remarks', d.remarks || '—'],
                  ] as Array<[string, string]>).map(([k, v]) => (
                    <div key={k} className="flex items-baseline justify-between gap-3 border-b border-thb-border/40 pb-1.5">
                      <span className="text-xs text-thb-text-muted">{k}</span>
                      <span className="text-sm font-medium text-thb-text-primary text-right">{v}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-between gap-3 pt-4 mt-4 border-t border-thb-border">
                <button onClick={() => setStep(1)} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50 transition-colors">
                  <FiChevronLeft className="w-4 h-4" /> Back to Assignment
                </button>
                <div className="flex items-center gap-3">
                  <button onClick={onClose} className="px-4 py-2.5 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50 transition-colors">Cancel</button>
                  <button onClick={handleSubmit} disabled={submitting} className="inline-flex items-center gap-2 px-6 py-2.5 rounded-lg bg-teal-500 text-white text-sm font-medium hover:bg-teal-600 disabled:opacity-50 shadow-sm shadow-teal-500/25 transition-colors">
                    <FiCheck className="w-4 h-4" /> {submitting ? 'Saving…' : editing ? 'Update Assignment' : 'Finish & Create'}
                  </button>
                </div>
              </div>
            </div>
            <div><HelperCard activeField="shift" /></div>
          </div>
        )}
      </div>
    </div>
  )
}
