'use client'

/**
 * Shift Assignment wizard — the full 3-screen flow on dedicated pages
 * (/attendance/shift-assignments/new and /edit), never embedded below the
 * listing.
 *
 * Screens per the reference design:
 *  1. Policy Info — shift, effective dates, priority, week-off, remarks.
 *  2. Selection Details — Branch → Department → Grade → Employee cascade
 *     (employees multi-select, bulk like "EMP-103/104/105").
 *  3. Preview and Finish — the exact expansion that will be saved, then
 *     POST (create) / PUT (edit) to /api/shift-assignments.
 *
 * All field names, example hints and the payload come from
 * src/lib/shift-assignment/model.ts (tested there).
 */

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  FiUserCheck, FiX, FiCheck, FiChevronLeft, FiChevronRight, FiAlertTriangle,
  FiClock, FiInfo, FiSearch, FiUsers,
} from 'react-icons/fi'
import toast from 'react-hot-toast'
import { useCompanyData, apiFetch } from '@/components/company/useCompanyData'
import { useCompanyContextStore } from '@/store/companyContextStore'
import {
  createDefaultDraft, draftFromRecord, validateDraft, buildSubmitPayload, deriveScopeType,
  fmtTime, cascadeEmployees, employeeLabel, employeeSublabel,
  GRADE_OPTIONS, WEEK_OFF_OPTIONS, PRIORITY_OPTIONS,
  type AssignmentDraft, type AssignmentRecord, type EmployeeOption,
} from '@/lib/shift-assignment/model'

const inputClass = 'w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400'

const WIZARD_STEPS = [
  { n: 1, label: 'Policy Info' },
  { n: 2, label: 'Selection Details' },
  { n: 3, label: 'Preview and Finish' },
] as const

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

/** Right-column helper card per the reference's "Shift Timing" card. */
function HelperCard({ activeField }: { activeField: string }) {
  const cards: Record<string, { title: string; body: string }> = {
    shift: { title: 'Shift / Rotation Pattern', body: 'Example: NGT-A — a fixed shift from Shift Master or a rotation pattern. The timing preview updates as you pick.' },
    dates: { title: 'Effective Dates', body: 'Example: 2026-12-09 — the day the assignment becomes active. Effective To may stay empty for an open-ended assignment.' },
    priority: { title: 'Assignment Priority', body: 'Example: Normal — when several assignments overlap, the higher priority wins (Critical > High > Normal).' },
    weekOff: { title: 'Week-Off Pattern', body: 'Example: From Week Off Master — weekly off days sourced from the Week Off Master.' },
    remarks: { title: 'Remarks', body: 'e.g. line coverage for December — free text shown on the assignment record.' },
    branch: { title: 'Shift Timing', body: 'Example: Plant — Shapar … start and end time, breaks and working hours.' },
    department: { title: 'Department Scope', body: 'Example: Operations for this shift — employees of the selected department inherit this shift.' },
    grade: { title: 'Grade Scope', body: 'Example: Grade 3 — Executive — applies the shift to the whole grade.' },
    employee: { title: 'Employee Selection', body: 'Example: bulk selection — EMP-103/104/105 — pick one or many employees. Each selected employee gets its own assignment row.' },
  }
  const c = cards[activeField] || cards.shift
  return (
    <div className="thb-card p-5 lg:sticky lg:top-4">
      <div className="flex items-center gap-2 mb-2">
        <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-teal-50 text-teal-600"><FiClock className="w-3.5 h-3.5" /></span>
        <h3 className="text-sm font-semibold text-thb-text-primary">{c.title}</h3>
      </div>
      <p className="text-xs text-thb-text-secondary leading-relaxed">{c.body}</p>
      <div className="mt-4 pt-4 border-t border-thb-border space-y-2 text-[11px] text-thb-text-muted">
        <p className="flex items-center gap-1.5"><FiInfo className="w-3 h-3" /> Required fields are marked with a red asterisk.</p>
        <p className="flex items-center gap-1.5"><FiInfo className="w-3 h-3" /> Screen 3 previews the full assignment before saving.</p>
      </div>
    </div>
  )
}

export default function ShiftAssignmentWizard({
  mode, editing, onDone,
}: {
  mode: 'create' | 'edit'
  /** Edit mode: the record being edited (same screens). */
  editing?: AssignmentRecord | null
  /** Optional override for the post-save redirect (defaults to the listing). */
  onDone?: () => void
}) {
  const router = useRouter()
  const companyId = useCompanyContextStore(s => s.effectiveCompanyId())
  const { branches, departments, shifts, fetchBranches, fetchDepartments, fetchShifts } =
    useCompanyData({ modules: ['branches', 'departments', 'shifts'] })

  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [d, setD] = useState<AssignmentDraft>(() => (mode === 'edit' && editing ? draftFromRecord(editing) : createDefaultDraft()))
  const [submitting, setSubmitting] = useState(false)
  const [employees, setEmployees] = useState<EmployeeOption[]>([])
  const [empSearch, setEmpSearch] = useState('')
  const [helper, setHelper] = useState('shift')

  const set = <K extends keyof AssignmentDraft>(k: K, v: AssignmentDraft[K]) =>
    setD(prev => ({ ...prev, [k]: v }))

  useEffect(() => { fetchBranches(); fetchDepartments(); fetchShifts() }, [fetchBranches, fetchDepartments, fetchShifts])

  const loadEmployees = async (deptId: string) => {
    try {
      const cid = companyId ? `&companyId=${companyId}` : ''
      const dept = deptId ? `&departmentId=${deptId}` : ''
      const res = await apiFetch<{ employees?: EmployeeOption[]; data?: EmployeeOption[] }>(
        `/api/employees?limit=500&status=active${cid}${dept}`)
      setEmployees(res.employees || res.data || [])
    } catch { setEmployees([]) }
  }

  useEffect(() => {
    if (mode === 'edit' && editing?.employeeId) {
      setEmployees([{
        id: editing.employeeId,
        firstName: editing.firstName || '', lastName: editing.lastName || '',
        employeeId: editing.empCode || null,
      }])
    } else {
      loadEmployees('')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, editing?.id])

  const scopeType = deriveScopeType(d)
  const validation = validateDraft(d, step === 1 ? 1 : 2)

  /* dept branch link: the typed record exposes branch{}, some API rows also
     carry branchId — accept either (same fallback the listing page used). */
  const deptBranchId = (x: { branch?: { id: string } | null } & Record<string, unknown>): string | undefined =>
    x.branch?.id || (x.branchId as string | undefined)

  /* the employee list cascades with Branch → Department (→ Grade) */
  const cascadeOpts = { branchId: d.branchId || undefined, departmentId: d.departmentId || undefined, grade: d.grade || undefined }
  const visibleEmployees = useMemo(
    () => cascadeEmployees(employees, cascadeOpts)
      .filter(e => !empSearch || employeeLabel(e).toLowerCase().includes(empSearch.toLowerCase()) || String(e.employeeId || '').toLowerCase().includes(empSearch.toLowerCase())),
    [employees, d.branchId, d.departmentId, d.grade, empSearch],
  )
  const selectedEmployees = useMemo(
    () => employees.filter(e => d.employeeIds.includes(e.id)),
    [employees, d.employeeIds],
  )
  const visibleDepartments = useMemo(
    () => (d.branchId ? departments.filter(x => !deptBranchId(x) || deptBranchId(x) === d.branchId) : departments),
    [departments, d.branchId],
  )

  const shiftMeta = shifts.find(s => s.id === d.shiftId)
  const shiftCode = shiftMeta ? (shiftMeta as { code?: string }).code : undefined
  const branchName = branches.find(b => b.id === d.branchId)?.name || '—'
  const deptName = departments.find(x => x.id === d.departmentId)?.name || '—'

  const goNext = () => {
    if (!validation.ok) { toast.error(validation.errors[0]); return }
    setStep(s => (s === 3 ? 3 : ((s + 1) as 1 | 2 | 3)))
  }

  const handleSubmit = async () => {
    const all = validateDraft(d, 2)
    if (!all.ok) { toast.error(all.errors[0]); setStep(2); return }
    setSubmitting(true)
    try {
      const isEdit = mode === 'edit' && !!editing
      const body = buildSubmitPayload(d, companyId, isEdit ? editing!.id : undefined)
      const cid = companyId ? `?companyId=${companyId}` : ''
      await apiFetch(`/api/shift-assignments${cid}`, { method: isEdit ? 'PUT' : 'POST', body: JSON.stringify(body) })
      toast.success(isEdit ? 'Shift assignment updated' : `Shift assignment created${scopeType === 'employee' ? ` for ${d.employeeIds.length} employee${d.employeeIds.length > 1 ? 's' : ''}` : ''}`)
      if (onDone) onDone()
      else router.push('/attendance/shift-assignments')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Operation failed')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="space-y-5">
      {/* header */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-teal-500 to-emerald-600 flex items-center justify-center shadow-md">
            <FiUserCheck className="w-5 h-5 text-white" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-thb-text-primary">
              {mode === 'edit' ? 'Edit Shift Assignment' : 'New Shift Assignment'}
            </h1>
            <p className="text-sm text-thb-text-secondary">Assign shifts to employees by branch, department and grade, with effective dates, priority and week-off patterns.</p>
          </div>
        </div>
        <button
          onClick={() => (onDone ? onDone() : router.push('/attendance/shift-assignments'))}
          className="p-2 rounded-lg text-thb-text-muted hover:text-thb-text-primary hover:bg-slate-100 transition-colors"
          aria-label="Back to Shift Assignments"
        >
          <FiX className="w-5 h-5" />
        </button>
      </div>

      <div className="thb-card border-l-4 border-l-teal-500">
        <div className="p-6">
          {/* stepper: 1 Policy Info · 2 Selection Details · 3 Preview and Finish */}
          <div className="flex items-center gap-2 mb-6 flex-wrap">
            {WIZARD_STEPS.map(({ n, label }, i) => {
              const active = step === n
              return (
                <div key={n} className="flex items-center gap-2">
                  <span className={`inline-flex items-center justify-center w-7 h-7 rounded-full text-xs font-semibold transition-colors ${active ? 'bg-teal-500 text-white' : step > n ? 'bg-teal-100 text-teal-600' : 'bg-slate-100 text-slate-400'}`}>
                    {step > n ? <FiCheck className="w-3.5 h-3.5" /> : n}
                  </span>
                  <span className={`text-sm ${active ? 'font-semibold text-thb-text-primary' : 'text-thb-text-muted'}`}>{label}</span>
                  {i < WIZARD_STEPS.length - 1 && <FiChevronRight className="w-4 h-4 text-thb-text-muted mx-1" />}
                </div>
              )
            })}
          </div>

          {step === 1 && (
            <div className="grid grid-cols-1 lg:grid-cols-[1fr_280px] gap-6">
              <div>
                <h3 className="text-sm font-semibold text-thb-text-primary mb-4">Policy Info</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div onFocus={() => setHelper('shift')} className="sm:col-span-2">
                    <Field label="Shift / Rotation Pattern" required hint="Example: NGT-A">
                      <select value={d.shiftId} onChange={e => set('shiftId', e.target.value)} className={inputClass}>
                        <option value="">Select…</option>
                        {shifts.map(s => {
                          const code = (s as { code?: string }).code
                          return (
                            <option key={s.id} value={s.id}>
                              {code ? `${code} — ${s.name}` : s.name}{s.startTime ? ` (${s.startTime}-${s.endTime})` : ''}
                            </option>
                          )
                        })}
                      </select>
                    </Field>
                    {shiftMeta && (
                      <div className="mt-2 rounded-lg bg-teal-50/60 border border-teal-100 px-3 py-2 text-xs text-teal-700 flex items-center gap-2">
                        <FiClock className="w-3.5 h-3.5" />
                        {fmtTime(shiftMeta.startTime)} - {fmtTime(shiftMeta.endTime)} · {shiftMeta.name}
                      </div>
                    )}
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
                        {PRIORITY_OPTIONS.map(p => <option key={p} value={p}>{p}</option>)}
                      </select>
                    </Field>
                  </div>
                  <div onFocus={() => setHelper('weekOff')}>
                    <Field label="Week-Off Pattern" optional hint="Example: From Week Off Master">
                      <select value={d.weekOffPattern} onChange={e => set('weekOffPattern', e.target.value)} className={inputClass}>
                        <option value="">Select…</option>
                        {WEEK_OFF_OPTIONS.map(w => <option key={w} value={w}>{w}</option>)}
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
              </div>
              <div><HelperCard activeField={helper} /></div>
            </div>
          )}

          {step === 2 && (
            <div className="grid grid-cols-1 lg:grid-cols-[1fr_280px] gap-6">
              <div>
                <h3 className="text-sm font-semibold text-thb-text-primary mb-4">Selection Details</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div onFocus={() => setHelper('branch')}>
                    <Field label="Branch" required hint="Example: Plant — Shapar">
                      <select value={d.branchId} onChange={e => { set('branchId', e.target.value); set('departmentId', ''); set('employeeIds', []) }} className={inputClass}>
                        <option value="">Select…</option>
                        {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                      </select>
                    </Field>
                  </div>
                  <div onFocus={() => setHelper('department')}>
                    <Field label="Department" optional hint="Example: Operations for this shift.">
                      <select value={d.departmentId} onChange={e => { set('departmentId', e.target.value); set('employeeIds', []); loadEmployees(e.target.value) }} className={inputClass}>
                        <option value="">Select…</option>
                        {visibleDepartments.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
                      </select>
                    </Field>
                  </div>
                  <div onFocus={() => setHelper('grade')}>
                    <Field label="Grade" optional hint="Example: Grade 3 — Executive">
                      <select value={d.grade} onChange={e => set('grade', e.target.value)} className={inputClass}>
                        <option value="">Select…</option>
                        {GRADE_OPTIONS.map(g => <option key={g} value={g}>{g}</option>)}
                      </select>
                    </Field>
                  </div>
                  <div onFocus={() => setHelper('employee')} className="sm:col-span-2">
                    <Field label="Employee(s)" required hint="Example: bulk selection — EMP-103/104/105">
                      <div className="flex items-center gap-2 mb-2">
                        <div className="relative flex-1">
                          <FiSearch className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-thb-text-muted" />
                          <input
                            value={empSearch} onChange={e => setEmpSearch(e.target.value)}
                            className={`${inputClass} pl-9 py-2`} placeholder="Search employees (name or code)…"
                          />
                        </div>
                        <span className="text-xs text-thb-text-muted whitespace-nowrap">{selectedEmployees.length} selected</span>
                      </div>
                      <div className="space-y-1 max-h-56 overflow-y-auto rounded-lg border border-thb-border p-2 bg-white">
                        {visibleEmployees.length === 0 && (
                          <div className="text-xs text-thb-text-muted px-1 py-2">
                            No employees match.{' '}
                            {!d.departmentId && (
                              <button type="button" onClick={() => loadEmployees('')} className="text-teal-600 hover:underline">Load all employees</button>
                            )}
                          </div>
                        )}
                        {visibleEmployees.map(o => (
                          <label key={o.id} className="flex items-center gap-2 px-1 py-1 text-sm text-thb-text-secondary hover:bg-slate-50 rounded cursor-pointer">
                            <input type="checkbox" checked={d.employeeIds.includes(o.id)} onChange={e => {
                              set('employeeIds', e.target.checked ? [...d.employeeIds, o.id] : d.employeeIds.filter(x => x !== o.id))
                            }} className="w-4 h-4 accent-teal-500" />
                            <span className="flex-1">{employeeLabel(o)}</span>
                            <span className="text-[11px] text-thb-text-muted">{employeeSublabel(o)}</span>
                          </label>
                        ))}
                      </div>
                    </Field>
                  </div>
                </div>

                {!validation.ok && (
                  <div className="mt-4 rounded-lg bg-amber-50 border border-amber-100 px-3 py-2 flex items-start gap-2">
                    <FiAlertTriangle className="w-4 h-4 text-amber-500 mt-0.5" />
                    <p className="text-xs text-amber-700">{validation.errors.join(' · ')}</p>
                  </div>
                )}
              </div>
              <div><HelperCard activeField={helper} /></div>
            </div>
          )}

          {step === 3 && (
            <div className="grid grid-cols-1 lg:grid-cols-[1fr_280px] gap-6">
              <div>
                <h3 className="text-sm font-semibold text-thb-text-primary mb-4">Preview and Finish</h3>
                <div className="rounded-xl border border-thb-border overflow-hidden">
                  <div className="px-4 py-2.5 bg-slate-50/60 border-b border-thb-border text-xs font-semibold text-thb-text-secondary uppercase tracking-wider">
                    {mode === 'edit' ? 'Editing assignment' : 'New assignment'} — {shiftMeta ? `${shiftMeta.name} (${fmtTime(shiftMeta.startTime)} - ${fmtTime(shiftMeta.endTime)})` : '—'}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 p-4 text-sm">
                    {([
                      ['Branch', branchName],
                      ['Department', deptName],
                      ['Grade', d.grade || '—'],
                      ['Shift / Rotation Pattern', shiftMeta ? `${shiftCode ? shiftCode + ' — ' : ''}${shiftMeta.name} (${fmtTime(shiftMeta.startTime)} - ${fmtTime(shiftMeta.endTime)})` : '—'],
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
                  {scopeType === 'employee' && (
                    <div className="px-4 py-3 border-t border-thb-border bg-teal-50/40">
                      <p className="text-xs font-semibold text-teal-700 mb-2 flex items-center gap-1.5">
                        <FiUsers className="w-3.5 h-3.5" />
                        {d.employeeIds.length} assignment{d.employeeIds.length > 1 ? 's' : ''} will be created — one per employee
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {selectedEmployees.map(e => (
                          <span key={e.id} className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-white border border-teal-100 text-teal-700">
                            {employeeLabel(e)}{e.employeeId ? ` (${e.employeeId})` : ''}
                          </span>
                        ))}
                        {selectedEmployees.length === 0 && <span className="text-xs text-red-500">No employees selected</span>}
                      </div>
                    </div>
                  )}
                </div>
              </div>
              <div><HelperCard activeField="shift" /></div>
            </div>
          )}

          {/* footer nav */}
          <div className="flex items-center justify-between gap-3 pt-4 mt-4 border-t border-thb-border">
            <div>
              {step > 1 && (
                <button onClick={() => setStep(s => ((s - 1) as 1 | 2 | 3))} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50 transition-colors">
                  <FiChevronLeft className="w-4 h-4" /> Back
                </button>
              )}
            </div>
            <div className="flex items-center gap-3">
              <button
                onClick={() => (onDone ? onDone() : router.push('/attendance/shift-assignments'))}
                className="px-4 py-2.5 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50 transition-colors"
              >
                Cancel
              </button>
              {step < 3 ? (
                <button onClick={goNext} className="inline-flex items-center gap-2 px-6 py-2.5 rounded-lg bg-teal-500 text-white text-sm font-medium hover:bg-teal-600 shadow-sm shadow-teal-500/25 transition-colors">
                  Next {step === 1 ? 'Selection Details' : 'Preview'} <FiChevronRight className="w-4 h-4" />
                </button>
              ) : (
                <button onClick={handleSubmit} disabled={submitting} className="inline-flex items-center gap-2 px-6 py-2.5 rounded-lg bg-teal-500 text-white text-sm font-medium hover:bg-teal-600 disabled:opacity-50 shadow-sm shadow-teal-500/25 transition-colors">
                  <FiCheck className="w-4 h-4" /> {submitting ? 'Saving…' : mode === 'edit' ? 'Update Assignment' : 'Finish & Create'}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
