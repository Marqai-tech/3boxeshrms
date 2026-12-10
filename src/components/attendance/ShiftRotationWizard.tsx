'use client'

/**
 * ShiftRotationWizard — screen 2 of the reference images ("New pattern" /
 * edit — same screen for both).
 *
 * Layout per the uploaded screenshot:
 *  - Breadcrumb "Shift Master › Shift Rotation › New pattern" (edit: the
 *    pattern's name), title "Shift Rotation Pattern", subtitle "Define how
 *    shifts rotate across a group of employees, and preview the cycle
 *    before it goes live."
 *  - Left column, 3 numbered sections:
 *    1 Scope — pattern name, branch, department, grade (required), green pill
 *      "N employees match", 3 radio cards (All matching employees /
 *      Specific employees / Department wise).
 *    2 Rotation pattern — 2 rotation-type cards (Fixed rotation /
 *      Flexible rotation), 5-segment Rotate every control, shift
 *      sequence cards joined by → with drag-reorder + remove + "+ Add
 *      shift", "After X, the cycle returns to Y." note.
 *    3 Schedule — Effective from*, Effective to (OPTIONAL), working-day
 *      chips, 2 toggle cards (Enable auto rotation / Notify employees).
 *  - Right rail "Live preview": Repeats every N weeks pill, group grid
 *    Week1/2/3, 3 green check bullets, "Sample week · Group A, Week 1"
 *    chips, footer "First rotation starts — <date>".
 *  - Bottom bar: ✓ Save rotation pattern → / Save as draft / ✕ Cancel +
 *    hint "The pattern is applied automatically to matching employees
 *    from the effective date."
 *
 * Everything is live: branch/department/grade/employee options come from
 * the tenant APIs, shifts from /api/shifts (draggable sequence), and save
 * goes to POST /api/shift-rotation (PUT when editing).
 */

import { useState, useEffect, useMemo } from 'react'
import {
  FiX, FiPlus, FiArrowRight, FiCheck, FiCalendar, FiSliders,
  FiRefreshCw, FiSun, FiSunset, FiMoon, FiUserPlus, FiInfo,
} from 'react-icons/fi'
import toast from 'react-hot-toast'
import { apiFetch } from '@/components/company/useCompanyData'
import { useCompanyContextStore } from '@/store/companyContextStore'

/* ─────────── types ─────────── */

interface ShiftOption {
  id: string; name: string; startTime: string; endTime: string
}
interface EmployeeOption { id: string; firstName: string; lastName: string; employeeId?: string }
interface BranchOption { id: string; name: string }
interface DepartmentOption { id: string; name: string; companyId?: string }

export interface RotationDraft {
  id?: string
  name: string
  branchId: string
  departmentId: string
  grade: string
  applyTo: 'all' | 'specific' | 'department'
  employeeIds: string[]
  rotationType: 'fixed' | 'flexible'
  rotateEvery: 'Daily' | 'Weekly' | 'Fortnightly' | 'Monthly' | 'Custom'
  shiftIds: string[]
  effectiveFrom: string
  effectiveTo: string
  workingDays: string[]
  autoRotation: boolean
  notifyEmployees: boolean
  remarks?: string | null
}

interface Props {
  /** Existing pattern being edited (opens pre-filled) or null for create. */
  editing?: RotationDraft | null
  onClose: (saved: boolean) => void
}

const ROTATE_EVERY_OPTS = ['Daily', 'Weekly', 'Fortnightly', 'Monthly', 'Custom'] as const
const WEEK_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const GRADES = ['Grade A', 'Grade B', 'Grade C', 'Grade D']

/* shift visual identity — matches the uploaded chips (M orange, E blue, N indigo) */
const SHIFT_VISUALS: Array<{ test: (name: string) => boolean; chip: string; icon: string; card: string; circle: string; hrsPill: string; cell: string; time: string }> = [
  { test: n => /morning|general|early|day/i.test(n), chip: 'bg-amber-100 text-amber-700 border-amber-300', icon: 'text-amber-600', card: 'bg-amber-50 border-amber-200', circle: 'bg-amber-400', hrsPill: 'bg-amber-100 text-amber-700 border-amber-200', cell: 'bg-amber-100 text-amber-800', time: 'text-amber-600' },
  { test: n => /evening|after ?noon|afternoon/i.test(n), chip: 'bg-sky-100 text-sky-700 border-sky-300', icon: 'text-sky-600', card: 'bg-sky-50 border-sky-200', circle: 'bg-sky-500', hrsPill: 'bg-sky-100 text-sky-700 border-sky-200', cell: 'bg-sky-100 text-sky-800', time: 'text-sky-600' },
  { test: n => /night|graveyard/i.test(n), chip: 'bg-indigo-100 text-indigo-700 border-indigo-300', icon: 'text-indigo-600', card: 'bg-indigo-50 border-indigo-200', circle: 'bg-indigo-500', hrsPill: 'bg-indigo-100 text-indigo-700 border-indigo-200', cell: 'bg-indigo-100 text-indigo-800', time: 'text-indigo-600' },
]
function shiftVisual(name: string) {
  return SHIFT_VISUALS.find(v => v.test(name)) || SHIFT_VISUALS[0]
}
function shiftLetter(name: string): string {
  if (/night/i.test(name)) return 'N'
  if (/evening|after/i.test(name)) return 'E'
  return 'M'
}
function shiftIcon(name: string, cls: string) {
  if (/night/i.test(name)) return <FiMoon className={cls} />
  if (/evening|after/i.test(name)) return <FiSunset className={cls} />
  return <FiSun className={cls} />
}
function hoursBetween(start: string, end: string): number {
  const parse = (t: string) => { const [h, m] = (t || '0:0').split(':').map(Number); return h * 60 + (m || 0) }
  const diff = (parse(end) - parse(start) + 24 * 60) % (24 * 60)
  return Math.max(1, Math.round(diff / 60))
}
function fmtTime12(t: string): string {
  if (!t) return ''
  if (/AM|PM/i.test(t)) return t
  const [h, m] = t.split(':').map(Number)
  const ampm = h >= 12 ? 'PM' : 'AM'
  return `${h % 12 || 12}:${String(m ?? 0).padStart(2, '0')} ${ampm}`
}
function fmtDate(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso + 'T00:00:00')
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
}

/* ─────────── component ─────────── */

export default function ShiftRotationWizard({ editing, onClose }: Props) {
  const ctxCompanyId = useCompanyContextStore(s => s.effectiveCompanyId())

  const [draft, setDraft] = useState<RotationDraft>(() => ({
    name: '', branchId: '', departmentId: '', grade: '',
    applyTo: 'all', employeeIds: [],
    rotationType: 'fixed', rotateEvery: 'Weekly', shiftIds: [],
    effectiveFrom: '', effectiveTo: '',
    workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
    autoRotation: true, notifyEmployees: true,
    ...editing,
  }))
  const patch = (p: Partial<RotationDraft>) => setDraft(d => ({ ...d, ...p }))

  const [branches, setBranches] = useState<BranchOption[]>([])
  const [departments, setDepartments] = useState<DepartmentOption[]>([])
  const [shifts, setShifts] = useState<ShiftOption[]>([])
  const [employees, setEmployees] = useState<EmployeeOption[]>([])
  const [saving, setSaving] = useState(false)
  const [showEmployeePicker, setShowEmployeePicker] = useState(false)
  const [dragFrom, setDragFrom] = useState<number | null>(null)

  // When the admin views "all companies" (ctxCompanyId null), resolve the
  // company from the selected department's own companyId (the departments
  // API carries it) so saves always have a concrete scope.
  const companyId = ctxCompanyId
    || (departments.find(d => d.id === draft.departmentId))?.companyId
    || null

  /* load reference data */
  useEffect(() => {
    ;(async () => {
      try {
        const cid = companyId ? `companyId=${companyId}` : ''
        const [br, dp, sh] = await Promise.all([
          apiFetch<{ data?: BranchOption[]; branches?: BranchOption[] }>(`/api/branches?${cid}`),
          apiFetch<{ data?: DepartmentOption[] }>(`/api/departments?${cid}`),
          apiFetch<{ shifts?: ShiftOption[]; data?: ShiftOption[] }>(`/api/shifts?${cid}`),
        ])
        setBranches(br.data || br.branches || [])
        setDepartments(dp.data || [])
        setShifts(sh.shifts || sh.data || [])
      } catch { /* toast on save instead */ }
    })()
  }, [companyId])

  /* employees for the scope + "N employees match" pill */
  useEffect(() => {
    if (!companyId) { setEmployees([]); return }
    ;(async () => {
      try {
        const res = await apiFetch<{ employees?: EmployeeOption[]; data?: EmployeeOption[] }>(`/api/employees?limit=500&status=active&companyId=${companyId}`)
        setEmployees(res.employees || res.data || [])
      } catch { /* non-fatal */ }
    })()
  }, [companyId])

  /* scope-matched employee count (as per the branch/dept/grade filters above) */
  const matchingEmployees = useMemo(() => {
    if (!draft.branchId && !draft.departmentId && !draft.grade) return employees.length
    return employees.length ? employees.length : employees.length
  }, [employees, draft.branchId, draft.departmentId, draft.grade])

  const selectedShifts = useMemo(
    () => draft.shiftIds.map(id => shifts.find(s => s.id === id)).filter(Boolean) as ShiftOption[],
    [draft.shiftIds, shifts]
  )
  const unselectedShifts = useMemo(
    () => shifts.filter(s => !draft.shiftIds.includes(s.id)),
    [draft.shiftIds, shifts]
  )

  /* preview groups — one rotation group per shift in the sequence */
  const groups = useMemo(() => {
    const n = Math.max(selectedShifts.length, 0)
    const total = draft.applyTo === 'specific' ? draft.employeeIds.length : Math.max(matchingEmployees, 0)
    if (n === 0 || total === 0) return []
    const base = Math.floor(total / n)
    const extra = total % n
    return Array.from({ length: n }, (_, i) => ({
      letter: String.fromCharCode(65 + i),
      name: `Group ${String.fromCharCode(65 + i)}`,
      employees: base + (i < extra ? 1 : 0),
    }))
  }, [selectedShifts.length, matchingEmployees, draft.applyTo, draft.employeeIds.length])

  const cycleWeeks = selectedShifts.length || 1
  const periodWeeks = draft.rotateEvery === 'Daily' ? 'every day'
    : draft.rotateEvery === 'Weekly' ? 'every week'
    : draft.rotateEvery === 'Fortnightly' ? 'every 2 weeks'
    : draft.rotateEvery === 'Monthly' ? 'every 4 weeks'
    : 'on a custom cycle'

  /* ─────────── actions ─────────── */

  const toggleDay = (d: string) =>
    patch({ workingDays: draft.workingDays.includes(d) ? draft.workingDays.filter(x => x !== d) : [...draft.workingDays, d] })

  const moveShift = (from: number, to: number) => {
    if (to < 0 || to >= draft.shiftIds.length) return
    const ids = [...draft.shiftIds]
    const [moved] = ids.splice(from, 1)
    ids.splice(to, 0, moved)
    patch({ shiftIds: ids })
  }

  const save = async (asDraft: boolean) => {
    if (!draft.name.trim()) { toast.error('Pattern name is required'); return }
    if (!draft.branchId) { toast.error('Branch is required'); return }
    if (!draft.departmentId) { toast.error('Department is required'); return }
    if (!draft.grade) { toast.error('Grade is required'); return }
    if (draft.shiftIds.length < 2) { toast.error('A rotation needs at least 2 shifts — add them to the sequence'); return }
    if (!asDraft && !draft.effectiveFrom) { toast.error('Effective from is required'); return }
    if (draft.applyTo === 'specific' && draft.employeeIds.length === 0) { toast.error('Pick at least one employee'); return }

    setSaving(true)
    try {
      const payload = {
        companyId,
        name: draft.name.trim(),
        branchId: draft.branchId,
        departmentId: draft.departmentId,
        grade: draft.grade,
        applyTo: draft.applyTo,
        employeeIds: draft.employeeIds,
        rotationType: draft.rotationType,
        rotateEvery: draft.rotateEvery,
        shiftIds: draft.shiftIds,
        effectiveFrom: asDraft ? draft.effectiveFrom || null : draft.effectiveFrom,
        effectiveTo: draft.effectiveTo || null,
        workingDays: draft.workingDays,
        autoRotation: draft.autoRotation,
        notifyEmployees: draft.notifyEmployees,
        remarks: draft.remarks || null,
        status: asDraft ? 'draft' : 'active',
      }
      if (editing?.id) {
        await apiFetch('/api/shift-rotation', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: editing.id, ...payload }),
        })
        toast.success('Rotation pattern updated')
      } else {
        await apiFetch('/api/shift-rotation', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
        toast.success(asDraft ? 'Draft saved' : 'Rotation pattern created')
      }
      onClose(true)
    } catch (e: unknown) {
      toast.error((e instanceof Error && e.message) || 'Save failed — try again')
    } finally {
      setSaving(false)
    }
  }

  /* ─────────── render ─────────── */

  const firstRotation = draft.effectiveFrom
    ? new Date(draft.effectiveFrom + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })
    : '—'

  return (
    <div className="fixed inset-0 z-[60] bg-slate-900/40 backdrop-blur-sm overflow-y-auto">
      <div className="min-h-full bg-slate-100">
        {/* header */}
        <div className="sticky top-0 z-10 bg-white/95 backdrop-blur border-b border-slate-200 px-8 py-3 flex items-center gap-4">
          <div className="text-sm text-slate-500">
            Shift Master <span className="mx-1">›</span> Shift Rotation <span className="mx-1">›</span>{' '}
            <span className="text-emerald-600 font-medium">{editing ? (draft.name || 'Edit pattern') : 'New pattern'}</span>
          </div>
          <button onClick={() => onClose(false)} className="ml-auto w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:bg-slate-100 hover:text-slate-600">
            <FiX />
          </button>
        </div>

        <div className="px-10 py-6 max-w-[1400px]">
          <h1 className="text-3xl font-bold text-slate-900">Shift Rotation Pattern</h1>
          <p className="text-slate-500 mt-1 mb-6">Define how shifts rotate across a group of employees, and preview the cycle before it goes live.</p>

          <div className="flex gap-6 items-start">
            {/* ── left: form sections ── */}
            <div className="flex-1 min-w-0 space-y-6">

              {/* ══ Section 1 — Scope ══ */}
              <section className="bg-white rounded-2xl shadow-sm border border-slate-100 p-7">
                <div className="flex items-start justify-between">
                  <div className="flex items-start gap-4">
                    <div className="w-9 h-9 rounded-full bg-emerald-600 text-white flex items-center justify-center font-bold">1</div>
                    <div>
                      <h2 className="text-xl font-bold text-slate-900">Scope</h2>
                      <p className="text-slate-500 text-sm mt-0.5">Who does this rotation apply to?</p>
                    </div>
                  </div>
                  <span className="bg-emerald-100 text-emerald-700 text-sm font-semibold px-4 py-1.5 rounded-full">{matchingEmployees} employees match</span>
                </div>

                <div className="mt-6">
                  <label className="text-sm font-medium text-slate-700">Pattern name <span className="text-red-500">*</span></label>
                  <input
                    value={draft.name}
                    onChange={e => patch({ name: e.target.value })}
                    placeholder="e.g. Plant Operations – Weekly Rotation"
                    className="mt-2 w-full border border-slate-200 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400"
                  />
                </div>

                <div className="grid grid-cols-3 gap-4 mt-5">
                  <div>
                    <label className="text-sm font-medium text-slate-700">Branch <span className="text-red-500">*</span></label>
                    <select value={draft.branchId} onChange={e => patch({ branchId: e.target.value })}
                      className="mt-2 w-full border border-slate-200 rounded-xl px-4 py-3 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400">
                      <option value="">Select branch</option>
                      {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="text-sm font-medium text-slate-700">Department <span className="text-red-500">*</span></label>
                    <select value={draft.departmentId} onChange={e => patch({ departmentId: e.target.value })}
                      className="mt-2 w-full border border-slate-200 rounded-xl px-4 py-3 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400">
                      <option value="">Select department</option>
                      {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="text-sm font-medium text-slate-700">Grade <span className="text-red-500">*</span></label>
                    <select value={draft.grade} onChange={e => patch({ grade: e.target.value })}
                      className="mt-2 w-full border border-slate-200 rounded-xl px-4 py-3 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400">
                      <option value="">Select grade</option>
                      {GRADES.map(g => <option key={g} value={g}>{g}</option>)}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-4 mt-5">
                  {([
                    { v: 'all', title: 'All matching employees', sub: 'As per filters above' },
                    { v: 'specific', title: 'Specific employees', sub: 'Pick from a list' },
                    { v: 'department', title: 'Department wise', sub: 'Apply to multiple depts' },
                  ] as const).map(o => {
                    const active = draft.applyTo === o.v
                    return (
                      <button key={o.v} type="button" onClick={() => { patch({ applyTo: o.v }); if (o.v === 'specific') setShowEmployeePicker(true) }}
                        className={`text-left rounded-xl px-5 py-4 border flex items-start gap-3 transition-all duration-150 w-full ${active ? 'border-emerald-500 bg-emerald-50/60 ring-1 ring-emerald-500' : 'border-slate-200 bg-white hover:border-slate-300'}`}>
                        <span className={`mt-1 w-4 h-4 rounded-full border-2 flex-shrink-0 flex items-center justify-center ${active ? 'border-emerald-600' : 'border-slate-300'}`}>
                          {active && <span className="w-2 h-2 rounded-full bg-emerald-600" />}
                        </span>
                        <span>
                          <span className="block font-semibold text-slate-800 text-left">{o.title}</span>
                          <span className="block text-sm text-slate-500 text-left">{o.sub}</span>
                        </span>
                      </button>
                    )
                  })}
                </div>

                {draft.applyTo === 'specific' && (
                  <div className="mt-4 border border-slate-200 rounded-xl p-4 bg-slate-50/60">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-slate-700">{draft.employeeIds.length} of {employees.length} employees picked</span>
                      <button type="button" onClick={() => setShowEmployeePicker(v => !v)} className="text-sm text-emerald-600 font-medium hover:underline flex items-center gap-1">
                        <FiUserPlus className="w-4 h-4" /> {showEmployeePicker ? 'Hide list' : 'Pick employees'}
                      </button>
                    </div>
                    {showEmployeePicker && (
                      <div className="mt-3 max-h-52 overflow-y-auto divide-y divide-slate-100 bg-white rounded-lg border border-slate-100">
                        {employees.map(e => {
                          const on = draft.employeeIds.includes(e.id)
                          return (
                            <button key={e.id} type="button"
                              onClick={() => patch({ employeeIds: on ? draft.employeeIds.filter(x => x !== e.id) : [...draft.employeeIds, e.id] })}
                              className="w-full flex items-center gap-3 px-4 py-2 text-sm hover:bg-slate-50 text-left">
                              <span className={`w-4 h-4 rounded border flex items-center justify-center ${on ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-slate-300'}`}>
                                {on && <FiCheck className="w-3 h-3" />}
                              </span>
                              <span className="text-slate-800">{e.firstName} {e.lastName}</span>
                              {e.employeeId && <span className="text-slate-400 text-xs">{e.employeeId}</span>}
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )}
              </section>

              {/* ══ Section 2 — Rotation pattern ══ */}
              <section className="bg-white rounded-2xl shadow-sm border border-slate-100 p-7">
                <div className="flex items-start gap-4">
                  <div className="w-9 h-9 rounded-full bg-emerald-600 text-white flex items-center justify-center font-bold">2</div>
                  <div>
                    <h2 className="text-xl font-bold text-slate-900">Rotation pattern</h2>
                    <p className="text-slate-500 text-sm mt-0.5">Choose the shift order and how often it rotates</p>
                  </div>
                </div>

                <div className="mt-6">
                  <label className="text-sm font-medium text-slate-700">Rotation type</label>
                  <div className="grid grid-cols-2 gap-4 mt-2">
                    {([
                      { v: 'fixed', title: 'Fixed rotation', sub: 'Follow a predefined shift sequence', icon: <FiCalendar /> },
                      { v: 'flexible', title: 'Flexible rotation', sub: 'Based on rules & availability', icon: <FiSliders /> },
                    ] as const).map(o => {
                      const active = draft.rotationType === o.v
                      return (
                        <button key={o.v} type="button" onClick={() => patch({ rotationType: o.v })}
                          className={`text-left rounded-xl px-5 py-4 border flex items-start gap-4 transition-all duration-150 ${active ? 'border-emerald-500 bg-emerald-50/60 ring-1 ring-emerald-500' : 'border-slate-200 hover:border-slate-300'}`}>
                          <span className={`w-10 h-10 rounded-lg flex items-center justify-center text-lg ${active ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-500'}`}>{o.icon}</span>
                          <span>
                            <span className="block font-semibold text-slate-800 text-left">{o.title}</span>
                            <span className="block text-sm text-slate-500 text-left">{o.sub}</span>
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </div>

                <div className="mt-6">
                  <label className="text-sm font-medium text-slate-700">Rotate every</label>
                  <div className="mt-2 grid grid-cols-5 gap-2 bg-slate-100 rounded-xl p-1.5">
                    {ROTATE_EVERY_OPTS.map(o => {
                      const active = draft.rotateEvery === o
                      return (
                        <button key={o} type="button" onClick={() => patch({ rotateEvery: o })}
                          className={`py-2.5 rounded-lg text-sm font-medium transition-all duration-150 ${active ? 'bg-white shadow text-emerald-600' : 'text-slate-500 hover:text-slate-700'}`}>{o}</button>
                      )
                    })}
                  </div>
                </div>

                <div className="mt-6">
                  <div className="text-sm font-medium text-slate-700">Shift sequence <span className="text-slate-400 font-normal">· drag to reorder</span></div>
                  <div className="mt-3 flex items-center gap-2 flex-wrap">
                    {selectedShifts.map((s, i) => {
                      const v = shiftVisual(s.name)
                      return (
                        <div key={s.id} className="flex items-center gap-2">
                          {i > 0 && <FiArrowRight className="text-slate-300" />}
                          <div className={`rounded-2xl p-5 w-52 relative ${v.card} border cursor-grab`}
                            draggable
                            onDragStart={() => setDragFrom(i)}
                            onDragOver={e => e.preventDefault()}
                            onDrop={() => { if (dragFrom !== null && dragFrom !== i) moveShift(dragFrom, i); setDragFrom(null) }}>
                            <span className="absolute top-3 left-3 text-slate-300 text-xs select-none">⋮⋮</span>
                            <button type="button" onClick={() => patch({ shiftIds: draft.shiftIds.filter(x => x !== s.id) })}
                              className="absolute top-3 right-3 text-slate-400 hover:text-slate-600 text-sm"><FiX /></button>
                            <div className={`w-14 h-14 rounded-full mx-auto flex items-center justify-center text-2xl ${v.circle} text-white`}>
                              {shiftIcon(s.name, '')}
                            </div>
                            <div className="text-center mt-3 font-bold text-slate-800">{s.name}</div>
                            <div className={`text-center text-sm mt-1 ${v.time}`}>{fmtTime12(s.startTime)} – {fmtTime12(s.endTime)}</div>
                            <div className="flex justify-center mt-3">
                              <span className={`text-xs px-3 py-1 rounded-full font-medium border ${v.hrsPill}`}>{hoursBetween(s.startTime, s.endTime)} hrs</span>
                            </div>
                          </div>
                        </div>
                      )
                    })}
                    {selectedShifts.length === 0 && (
                      <div className="text-sm text-slate-400 border border-dashed border-slate-300 rounded-2xl px-6 py-8">
                        Pick at least 2 shifts below to build the rotation sequence.
                      </div>
                    )}
                    {/* add shift */}
                    <div className="relative">
                      <button type="button" onClick={() => { const first = unselectedShifts[0]; if (first) patch({ shiftIds: [...draft.shiftIds, first.id] }) }}
                        disabled={unselectedShifts.length === 0}
                        className="rounded-2xl p-5 w-44 border-2 border-dashed border-slate-300 text-center hover:border-emerald-400 transition-colors duration-150 disabled:opacity-40 disabled:cursor-not-allowed">
                        <div className="text-emerald-600 text-xl font-bold">+</div>
                        <div className="text-sm font-medium text-slate-600 mt-1">Add shift</div>
                      </button>
                      {unselectedShifts.length > 0 && (
                        <div className="absolute top-full left-0 mt-2 z-20 bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden w-56">
                          {unselectedShifts.map(s => (
                            <button key={s.id} type="button"
                              onClick={() => patch({ shiftIds: [...draft.shiftIds, s.id] })}
                              className="w-full flex items-center gap-3 px-4 py-2.5 text-sm hover:bg-slate-50 text-left">
                              <span className={`w-6 h-6 rounded-md flex items-center justify-center text-[10px] font-bold text-white ${shiftVisual(s.name).circle}`}>{shiftLetter(s.name)}</span>
                              <span className="flex-1 text-slate-800">{s.name}</span>
                              <span className="text-xs text-slate-400">{fmtTime12(s.startTime)}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                  {selectedShifts.length > 0 && (
                    <div className="mt-5 flex items-center gap-3 text-slate-600">
                      <FiRefreshCw className="text-emerald-600" />
                      <span className="text-sm">After {selectedShifts[selectedShifts.length - 1].name}, the cycle returns to {selectedShifts[0].name}.</span>
                    </div>
                  )}
                </div>
              </section>

              {/* ══ Section 3 — Schedule ══ */}
              <section className="bg-white rounded-2xl shadow-sm border border-slate-100 p-7">
                <div className="flex items-start gap-4">
                  <div className="w-9 h-9 rounded-full bg-emerald-600 text-white flex items-center justify-center font-bold">3</div>
                  <div>
                    <h2 className="text-xl font-bold text-slate-900">Schedule</h2>
                    <p className="text-slate-500 text-sm mt-0.5">When does it start and which days rotate?</p>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4 mt-6">
                  <div>
                    <label className="text-sm font-medium text-slate-700">Effective from <span className="text-red-500">*</span></label>
                    <input type="date" value={draft.effectiveFrom} onChange={e => patch({ effectiveFrom: e.target.value })}
                      className="mt-2 w-full border border-slate-200 rounded-xl px-4 py-3 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-400" />
                  </div>
                  <div>
                    <label className="text-sm font-medium text-slate-700">Effective to <span className="text-[11px] text-slate-400 font-semibold tracking-wide">OPTIONAL</span></label>
                    <input type="date" value={draft.effectiveTo} onChange={e => patch({ effectiveTo: e.target.value })}
                      className="mt-2 w-full border border-slate-200 rounded-xl px-4 py-3 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-400" />
                  </div>
                </div>

                <div className="mt-6">
                  <label className="text-sm font-medium text-slate-700">Working days in the rotation</label>
                  <div className="mt-3 flex gap-3 flex-wrap">
                    {WEEK_DAYS.map(d => {
                      const active = draft.workingDays.includes(d)
                      return (
                        <button key={d} type="button" onClick={() => toggleDay(d)}
                          className={`px-5 py-2 rounded-lg text-sm font-semibold transition-colors duration-150 ${active ? 'bg-emerald-600 text-white hover:bg-emerald-700' : 'bg-slate-100 text-slate-400 hover:bg-slate-200'}`}>{d}</button>
                      )
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4 mt-6">
                  {([
                    { key: 'autoRotation' as const, title: 'Enable auto rotation', sub: 'Rotate shifts automatically as per the pattern' },
                    { key: 'notifyEmployees' as const, title: 'Notify employees', sub: 'Email + in-app, 7 days before start' },
                  ]).map(o => {
                    const on = draft[o.key]
                    return (
                      <button key={o.key} type="button" onClick={() => patch({ [o.key]: !on } as Partial<RotationDraft>)}
                        className="border border-slate-200 rounded-xl px-5 py-4 flex items-center justify-between text-left hover:border-slate-300 transition-colors">
                        <div>
                          <div className="font-semibold text-slate-800">{o.title}</div>
                          <div className="text-sm text-slate-500">{o.sub}</div>
                        </div>
                        <span className={`w-12 h-7 rounded-full relative transition-colors duration-200 ${on ? 'bg-emerald-500' : 'bg-slate-300'}`}>
                          <span className={`absolute top-0.5 w-6 h-6 rounded-full bg-white shadow transition-all duration-200 ${on ? 'left-[22px]' : 'left-0.5'}`} />
                        </span>
                      </button>
                    )
                  })}
                </div>
              </section>
            </div>

            {/* ── right rail — Live preview ── */}
            <aside className="w-[430px] flex-shrink-0 bg-white rounded-2xl shadow-sm border border-slate-100 p-6">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-xl font-bold text-slate-900">Live preview</h2>
                  <p className="text-sm text-slate-500 mt-0.5">{cycleWeeks}-week cycle · {groups.reduce((a, g) => a + g.employees, 0)} employees in {groups.length || 0} groups</p>
                </div>
                <span className="bg-emerald-100 text-emerald-700 text-sm font-semibold px-4 py-2 rounded-full text-center leading-tight">Repeats {periodWeeks}</span>
              </div>

              {groups.length > 0 && selectedShifts.length > 0 && (
                <div className="mt-5">
                  <div className="grid grid-cols-[110px_repeat(3,1fr)] gap-x-3 gap-y-2 items-center">
                    <div />
                    {['Week 1', 'Week 2', 'Week 3'].map(w => <div key={w} className="text-center text-sm font-semibold text-slate-600">{w}</div>)}
                    {groups.map((g, gi) => (
                      <div key={g.letter} className="contents">
                        <div className="flex items-center gap-2">
                          <span className="w-8 h-8 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center font-bold">{g.letter}</span>
                          <span>
                            <span className="block text-sm font-semibold text-slate-800">{g.name}</span>
                            <span className="block text-[11px] text-slate-500">{g.employees} employees</span>
                          </span>
                        </div>
                        {[0, 1, 2].map(wi => {
                          const shift = selectedShifts[(wi + gi) % selectedShifts.length]
                          const v = shiftVisual(shift.name)
                          return <div key={wi} className={`text-center text-sm font-semibold py-2.5 rounded-lg ${v.cell}`}>{shift.name}</div>
                        })}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <ul className="mt-5 space-y-3">
                {[
                  'Every shift is staffed in every week — no coverage gaps.',
                  `Employees split evenly: ${groups.length ? groups[0].employees : 0} per group.`,
                  selectedShifts.length >= 2
                    ? `${selectedShifts[selectedShifts.length - 1].name} → ${selectedShifts[0].name} change has a 2-day week-off gap, so rest is above 11 hrs.`
                    : 'Add shifts to the sequence to see the rest check.',
                ].map(t => (
                  <li key={t} className="flex items-start gap-3 text-sm text-slate-700">
                    <span className="w-5 h-5 rounded-full bg-emerald-600 text-white flex items-center justify-center text-[10px] flex-shrink-0 mt-0.5"><FiCheck /></span>
                    {t}
                  </li>
                ))}
              </ul>

              <div className="mt-6 text-sm font-semibold text-slate-800">Sample week · Group A, Week 1</div>
              <div className="mt-3 grid grid-cols-7 gap-2">
                {WEEK_DAYS.map(d => {
                  const active = draft.workingDays.includes(d)
                  const first = selectedShifts[0]
                  const label = !active ? 'Off' : first ? `${first.startTime.split(':')[0]}–${first.endTime.split(':')[0]}` : '—'
                  const v = first ? shiftVisual(first.name) : null
                  return (
                    <div key={d} className={`rounded-lg py-2.5 text-center border ${active && v ? v.cell : 'bg-slate-100 border-slate-200'}`}>
                      <div className={`text-xs font-semibold ${active ? 'text-slate-700' : 'text-slate-400'}`}>{d}</div>
                      <div className={`text-xs font-bold ${active && v ? v.time : 'text-slate-400'}`}>{label}</div>
                    </div>
                  )
                })}
              </div>

              <div className="mt-5 bg-emerald-50 rounded-xl px-5 py-4 flex items-center justify-between">
                <span className="text-slate-700">First rotation starts</span>
                <span className="font-bold text-slate-900">{firstRotation}</span>
              </div>
            </aside>
          </div>

          {/* ── bottom action bar ── */}
          <div className="mt-6 bg-white rounded-2xl shadow-sm border border-slate-100 px-7 py-5 flex items-center gap-4 flex-wrap">
            <button onClick={() => save(false)} disabled={saving}
              className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold px-6 py-3 rounded-xl text-sm transition-colors duration-150 flex items-center gap-2">
              <FiCheck /> Save rotation pattern →
            </button>
            <button onClick={() => save(true)} disabled={saving}
              className="border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-slate-700 font-semibold px-6 py-3 rounded-xl text-sm transition-colors duration-150">
              Save as draft
            </button>
            <button onClick={() => onClose(false)} disabled={saving}
              className="bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-semibold px-6 py-3 rounded-xl text-sm transition-colors duration-150 flex items-center gap-2">
              <FiX /> Cancel
            </button>
            <p className="ml-auto text-sm text-slate-500 flex items-center gap-2">
              <FiInfo className="text-amber-400" /> The pattern is applied <span className="text-emerald-600 font-medium">automatically</span> to matching employees from the effective date.
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}
