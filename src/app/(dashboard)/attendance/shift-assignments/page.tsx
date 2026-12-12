'use client'

/**
 * Shift Assignments — the listing screen (screen 1 of the reference images).
 *
 *  1. Breadcrumb + title + "Add Assignment" → the DEDICATED
 *     /attendance/shift-assignments/new page (the wizard is never embedded
 *     below this listing).
 *  2. Date Filter — Day / Week / Month / Year tabs stepping REAL calendar
 *     dates (Day = the picked date, Week = its Mon–Sun, Month = every day of
 *     the month, Year = 12 months) with < > arrows and a live range label.
 *  3. Left rail: mini month calendar (click a date to anchor the window) +
 *     the filter selects — Shift / Branch / Department / Grade / Employee,
 *     all DB-driven with "All" options and a Branch → Department → Grade →
 *     Employee cascade.
 *  4. Work Calendar — DYNAMIC rows (the employees in scope; assignment
 *     targets when the roster is empty) × DYNAMIC columns (the window): one
 *     cell per (employee, date) resolving the most specific active
 *     assignment, week-off days marked.
 *  5. Created Assignments table with View (modal), Edit (→ /edit page) and
 *     Delete (confirm) actions.
 *
 * All logic lives in src/lib/shift-assignment/model.ts (tested).
 */

import { useState, useEffect, useMemo, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import {
  FiUserCheck, FiPlus, FiChevronLeft, FiChevronRight, FiChevronDown,
  FiEdit2, FiTrash2, FiAlertTriangle, FiX, FiEye, FiRefreshCw, FiCalendar,
  FiSettings, FiUsers,
} from 'react-icons/fi'
import toast from 'react-hot-toast'
import { useCompanyData, apiFetch } from '@/components/company/useCompanyData'
import { useCompanyContextStore } from '@/store/companyContextStore'
import {
  toISODate, dateWindow, dateWindowLabel, stepWindow, monthGrid,
  buildCalendarRows, createDefaultFilters, filterAssignments, cascadeEmployees,
  cascadeDepartments, employeeLabel, fmtTime, assignmentTargetLabel, weekOffBadge,
  type ViewMode, type AssignmentRecord, type EmployeeOption, type AssignmentFilters,
} from '@/lib/shift-assignment/model'

const DOW_MINI = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const VIEW_MODES: ViewMode[] = ['Day', 'Week', 'Month', 'Year']

const selectClass = 'appearance-none w-full pl-3 pr-8 py-2 rounded-lg border border-thb-border text-sm bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20'

function SelectWithChevron({ value, onChange, children, title }: {
  value: string; onChange: (v: string) => void; children: React.ReactNode; title: string
}) {
  return (
    <div className="relative" title={title}>
      <select value={value} onChange={e => onChange(e.target.value)} className={selectClass}>
        {children}
      </select>
      <FiChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-thb-text-muted pointer-events-none" />
    </div>
  )
}

export default function ShiftAssignmentsPage() {
  const router = useRouter()
  const { departments, branches, shifts, loading, isAdmin, fetchDepartments, fetchBranches, fetchShifts } =
    useCompanyData({ modules: ['departments', 'branches', 'shifts'] })
  const companyId = useCompanyContextStore(s => s.effectiveCompanyId())

  const [assignments, setAssignments] = useState<AssignmentRecord[]>([])
  const [loadingAssignments, setLoadingAssignments] = useState(false)
  const [employees, setEmployees] = useState<EmployeeOption[]>([])

  // Date Filter — anchor + mode drive REAL calendar windows
  const [anchor, setAnchor] = useState(() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d })
  const [viewMode, setViewMode] = useState<ViewMode>('Week')
  const [miniAnchor, setMiniAnchor] = useState(() => new Date())

  const [filters, setFilters] = useState<AssignmentFilters>(createDefaultFilters())

  // row actions
  const [viewing, setViewing] = useState<AssignmentRecord | null>(null)
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)

  const todayISO = toISODate(new Date())
  const setFilter = <K extends keyof AssignmentFilters>(k: K, v: AssignmentFilters[K]) =>
    setFilters(prev => ({ ...prev, [k]: v }))

  const fetchAssignments = useCallback(async () => {
    setLoadingAssignments(true)
    try {
      const cid = companyId ? `?companyId=${companyId}` : ''
      const res = await apiFetch<{ assignments: AssignmentRecord[] }>(`/api/shift-assignments${cid}`)
      setAssignments(res.assignments || [])
    } catch {
      setAssignments([])
    } finally {
      setLoadingAssignments(false)
    }
  }, [companyId])

  useEffect(() => {
    fetchAssignments()
    fetchDepartments()
    fetchBranches()
    fetchShifts()
  }, [fetchAssignments, fetchDepartments, fetchBranches, fetchShifts])

  // live roster for the calendar rows + Employee filter
  useEffect(() => {
    if (!companyId) return
    ;(async () => {
      try {
        const res = await apiFetch<{ employees?: EmployeeOption[]; data?: EmployeeOption[] }>(
          `/api/employees?limit=500&status=active&companyId=${companyId}`)
        setEmployees(res.employees || res.data || [])
      } catch { /* non-fatal — calendar falls back to assignment targets */ }
    })()
  }, [companyId])

  const windowDates = useMemo(() => dateWindow(viewMode, anchor), [viewMode, anchor])
  const calendarRows = useMemo(
    () => buildCalendarRows(assignments, employees, windowDates, filters),
    [assignments, employees, windowDates, filters],
  )
  const tableRows = useMemo(() => filterAssignments(assignments, filters), [assignments, filters])

  // cascade options for the filter rail
  const deptBranchId = (x: { branch?: { id: string } | null } & Record<string, unknown>): string | undefined =>
    x.branch?.id || (x.branchId as string | undefined)
  const cascadeDeptOptions = useMemo(
    () => cascadeDepartments(departments, filters.branchId),
    [departments, filters.branchId],
  )
  const cascadeEmployeeOptions = useMemo(
    () => cascadeEmployees(employees, {
      branchId: filters.branchId || undefined,
      departmentId: filters.departmentId || undefined,
      grade: filters.grade || undefined,
    }),
    [employees, filters.branchId, filters.departmentId, filters.grade],
  )

  const handleDelete = async () => {
    setDeleting(true)
    try {
      await apiFetch(`/api/shift-assignments?id=${deleteConfirmId}${companyId ? `&companyId=${companyId}` : ''}`, { method: 'DELETE' })
      toast.success('Shift assignment deleted')
      setDeleteConfirmId(null)
      fetchAssignments()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to delete')
    } finally {
      setDeleting(false)
    }
  }

  const step = (dir: 1 | -1) => setAnchor(a => stepWindow(viewMode, a, dir))

  return (
    <div className="space-y-5">
      {/* Breadcrumb + title + Add Assignment (dedicated page) */}
      <div className="flex items-center gap-2 text-xs text-thb-text-muted">
        <span>Shift Master</span>
        <FiChevronRight className="w-3 h-3" />
        <span className="font-medium text-thb-text-secondary">Shift Assignments</span>
      </div>
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-teal-500 to-emerald-600 flex items-center justify-center shadow-md">
            <FiUserCheck className="w-5 h-5 text-white" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-thb-text-primary">Shift Assignments</h1>
            <p className="text-sm text-thb-text-secondary">Assign shifts to branches, departments, grades or employees and review the work calendar.</p>
          </div>
        </div>
        {isAdmin && companyId && (
          <button
            onClick={() => router.push('/attendance/shift-assignments/new')}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-teal-500 text-white rounded-lg hover:bg-teal-600 font-medium text-sm shadow-sm shadow-teal-500/25 transition-colors"
          >
            <FiPlus className="w-4 h-4" /> Add Assignment
          </button>
        )}
      </div>

      {/* Date Filter bar — REAL calendar windows */}
      <div className="thb-card px-4 py-3 flex flex-col lg:flex-row lg:items-center gap-3 lg:justify-between">
        <div className="flex items-center gap-2">
          <button onClick={() => step(-1)} className="p-2 rounded-lg border border-thb-border hover:bg-slate-50 transition-colors" aria-label="Previous">
            <FiChevronLeft className="w-4 h-4" />
          </button>
          <span className="text-sm font-semibold text-thb-text-primary min-w-[150px]">{dateWindowLabel(viewMode, anchor)}</span>
          <button onClick={() => step(1)} className="p-2 rounded-lg border border-thb-border hover:bg-slate-50 transition-colors" aria-label="Next">
            <FiChevronRight className="w-4 h-4" />
          </button>
          {viewMode === 'Day' && (
            <input
              type="date" value={toISODate(anchor)}
              onChange={e => { if (e.target.value) setAnchor(new Date(e.target.value + 'T00:00:00')) }}
              className="px-3 py-2 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20"
              aria-label="Pick a day"
            />
          )}
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex rounded-lg border border-thb-border overflow-hidden">
            {VIEW_MODES.map(m => (
              <button key={m} onClick={() => setViewMode(m)}
                className={`px-3.5 py-2 text-xs font-medium transition-colors ${viewMode === m ? 'bg-teal-500 text-white' : 'text-thb-text-secondary hover:bg-slate-50'}`}>
                {m}
              </button>
            ))}
          </div>
          <button onClick={() => { fetchAssignments() }} className="p-2 rounded-lg border border-thb-border hover:bg-slate-50 transition-colors" title="Refresh"><FiRefreshCw className="w-4 h-4 text-thb-text-muted" /></button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[260px_1fr] gap-5 items-start">
        {/* Left rail: mini calendar + filter selects */}
        <div className="space-y-4">
          <div className="thb-card p-4">
            <div className="flex items-center justify-between mb-3">
              <button onClick={() => setMiniAnchor(new Date(miniAnchor.getFullYear(), miniAnchor.getMonth() - 1, 1))} className="p-1.5 rounded-lg hover:bg-slate-50 text-thb-text-muted" aria-label="Previous month"><FiChevronLeft className="w-4 h-4" /></button>
              <h3 className="text-sm font-semibold text-thb-text-primary uppercase tracking-wide">
                {miniAnchor.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}
              </h3>
              <button onClick={() => setMiniAnchor(new Date(miniAnchor.getFullYear(), miniAnchor.getMonth() + 1, 1))} className="p-1.5 rounded-lg hover:bg-slate-50 text-thb-text-muted" aria-label="Next month"><FiChevronRight className="w-4 h-4" /></button>
            </div>
            <div className="grid grid-cols-7 gap-y-1 mb-1">
              {DOW_MINI.map(d => <span key={d} className="text-[10px] font-medium text-thb-text-muted text-center">{d}</span>)}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {monthGrid(miniAnchor).map((cell, i) => {
                if (!cell) return <span key={`e-${i}`} />
                const iso = toISODate(cell)
                const inWindow = windowDates.some(d => toISODate(d) === iso)
                return (
                  <button key={iso} onClick={() => { setAnchor(cell); setMiniAnchor(cell) }}
                    className={`h-7 text-xs rounded-md transition-colors ${inWindow ? 'bg-teal-500 text-white font-semibold' : iso === todayISO ? 'border border-teal-400 text-teal-600 font-semibold' : 'text-thb-text-secondary hover:bg-slate-100'}`}>
                    {cell.getDate()}
                  </button>
                )
              })}
            </div>
          </div>

          {/* Filter calendar — DB-driven, cascade, All options */}
          <div className="thb-card p-4">
            <h3 className="text-sm font-semibold text-thb-text-primary mb-3">Filter calendar</h3>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-thb-text-secondary mb-1">Shift</label>
                <SelectWithChevron title="Shift" value={filters.shiftId} onChange={v => setFilter('shiftId', v)}>
                  <option value="">All shifts</option>
                  {shifts.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </SelectWithChevron>
              </div>
              <div>
                <label className="block text-xs font-medium text-thb-text-secondary mb-1">Branch</label>
                <SelectWithChevron title="Branch" value={filters.branchId} onChange={v => { setFilter('branchId', v); setFilter('departmentId', ''); setFilter('employeeId', '') }}>
                  <option value="">All branches</option>
                  {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                </SelectWithChevron>
              </div>
              <div>
                <label className="block text-xs font-medium text-thb-text-secondary mb-1">Department</label>
                <SelectWithChevron title="Department" value={filters.departmentId} onChange={v => { setFilter('departmentId', v); setFilter('employeeId', '') }}>
                  <option value="">All departments</option>
                  {cascadeDeptOptions.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
                </SelectWithChevron>
              </div>
              <div>
                <label className="block text-xs font-medium text-thb-text-secondary mb-1">Grade</label>
                <SelectWithChevron title="Grade" value={filters.grade} onChange={v => setFilter('grade', v)}>
                  <option value="">All grades</option>
                  {(Array.from(new Set(assignments.map(a => a.grade).filter(Boolean))) as string[]).map(g => (
                    <option key={g} value={g}>{g}</option>
                  ))}
                </SelectWithChevron>
              </div>
              <div>
                <label className="block text-xs font-medium text-thb-text-secondary mb-1">Employee</label>
                <SelectWithChevron title="Employee" value={filters.employeeId} onChange={v => setFilter('employeeId', v)}>
                  <option value="">All employees</option>
                  {cascadeEmployeeOptions.map(e => (
                    <option key={e.id} value={e.id}>{employeeLabel(e)}{e.employeeId ? ` (${e.employeeId})` : ''}</option>
                  ))}
                </SelectWithChevron>
              </div>
            </div>
          </div>
        </div>

        {/* Work Calendar — dynamic rows × dynamic columns */}
        <div className="thb-card overflow-hidden">
          <div className="px-4 py-3 border-b border-thb-border bg-slate-50/50 flex items-center gap-2">
            <FiCalendar className="w-4 h-4 text-teal-500" />
            <h3 className="text-sm font-semibold text-thb-text-primary">Work calendar</h3>
            <span className="text-xs text-thb-text-muted">({calendarRows.length} rows × {windowDates.length} {viewMode === 'Year' ? 'months' : 'days'})</span>
            <span className="ml-auto text-xs text-thb-text-muted">{viewMode} view</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px]">
              <thead>
                <tr>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider border-b border-thb-border bg-slate-50/50 w-48">
                    {viewMode === 'Year' ? 'Target' : 'Employee'}
                  </th>
                  {windowDates.map(d => (
                    <th key={toISODate(d)} className="text-center px-2 py-3 text-xs font-semibold text-thb-text-secondary border-b border-thb-border bg-slate-50/50">
                      {viewMode === 'Year'
                        ? d.toLocaleDateString('en-GB', { month: 'short' })
                        : <>{d.toLocaleDateString('en-GB', { weekday: 'short' })} <span className="block text-thb-text-muted font-medium normal-case">{String(d.getDate()).padStart(2, '0')} {d.toLocaleDateString('en-GB', { month: 'short' })}</span></>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {loadingAssignments || loading.departments ? (
                  <tr><td colSpan={windowDates.length + 1} className="py-12 text-center"><FiSettings className="w-8 h-8 animate-spin text-teal-400 mx-auto" /></td></tr>
                ) : calendarRows.length === 0 ? (
                  <tr><td colSpan={windowDates.length + 1} className="py-12 text-center text-thb-text-secondary text-sm">Nothing matches the current filters — create an assignment or widen the filters.</td></tr>
                ) : calendarRows.map(row => (
                  <tr key={row.key} className="border-b border-thb-border/50 hover:bg-slate-50/40">
                    <td className="px-4 py-3 align-top">
                      <p className="text-sm font-medium text-thb-text-primary leading-tight">{row.label}</p>
                      {row.sublabel && <p className="text-[11px] text-thb-text-muted mt-0.5">{row.sublabel}</p>}
                    </td>
                    {row.cells.map(cell => {
                      const a = cell.assignment
                      return (
                        <td key={cell.iso} className="px-2 py-3 align-top text-center">
                          {cell.isOff || !a ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-400 bg-slate-50 border border-slate-100 rounded-full px-2 py-0.5">
                              {cell.isOff ? <>{weekOffBadge(a?.weekOffPattern)} off</> : '—'}
                            </span>
                          ) : (
                            <div className="rounded-lg px-2 py-2 bg-emerald-50/60 border border-emerald-50">
                              <p className="text-[11px] font-semibold text-thb-text-primary">{fmtTime(a.startTime || '09:00')} - {fmtTime(a.endTime || '18:00')}</p>
                              <p className="text-[10px] text-emerald-600 mt-0.5">{a.shiftCode || a.shiftName || 'Shift'}</p>
                              {a.priority === 'Critical' && <p className="text-[9px] text-red-500 font-medium mt-0.5">{a.priority}</p>}
                            </div>
                          )}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="px-4 py-3 border-t border-thb-border bg-slate-50/50 flex flex-wrap items-center gap-4 text-[11px] text-thb-text-secondary">
            <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-emerald-200" /> Assigned</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-slate-200" /> Week-off / Off</span>
            <span className="inline-flex items-center gap-1.5"><FiUsers className="w-3 h-3" /> Rows follow the filters and roster</span>
          </div>
        </div>
      </div>

      {/* Created assignments table — View / Edit / Delete */}
      <div className="thb-card overflow-hidden">
        <div className="px-4 py-3 border-b border-thb-border bg-slate-50/50 flex items-center gap-2">
          <FiUserCheck className="w-4 h-4 text-teal-500" />
          <h3 className="text-sm font-semibold text-thb-text-primary">Created Assignments</h3>
          <span className="text-xs text-thb-text-muted">({tableRows.length})</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr>
                {['Shift', 'Scope', 'Target', 'Effective From', 'Effective To', 'Priority', 'Week-Off', 'Status', 'Actions'].map(h => (
                  <th key={h} className={`px-4 py-3 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider border-b border-thb-border bg-slate-50/50 ${h === 'Actions' ? 'text-right' : 'text-left'}`}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {tableRows.length === 0 ? (
                <tr><td colSpan={9} className="py-12 text-center"><FiUserCheck className="w-10 h-10 text-thb-text-muted mx-auto mb-3" /><p className="text-thb-text-secondary text-sm font-medium">No assignments yet</p><p className="text-xs text-thb-text-muted mt-1">Use Add Assignment to create the first shift assignment</p></td></tr>
              ) : tableRows.map(a => (
                <tr key={a.id} className={`border-b border-thb-border/50 hover:bg-slate-50/40 ${deleteConfirmId === a.id ? 'bg-red-50' : ''}`}>
                  {deleteConfirmId === a.id ? (
                    <td colSpan={9} className="px-4 py-3">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2"><FiAlertTriangle className="w-4 h-4 text-red-500" /><span className="text-sm text-red-600">Delete assignment <b>{a.shiftName || '—'}</b>?</span></div>
                        <div className="flex items-center gap-2">
                          <button onClick={() => setDeleteConfirmId(null)} className="px-3 py-1 text-xs font-medium rounded-lg border border-thb-border hover:bg-slate-50">Cancel</button>
                          <button onClick={handleDelete} disabled={deleting} className="px-3 py-1 text-xs font-medium rounded-lg bg-red-500 text-white hover:bg-red-600 disabled:opacity-50">{deleting ? 'Deleting…' : 'Delete'}</button>
                        </div>
                      </div>
                    </td>
                  ) : (
                    <>
                      <td className="px-4 py-3 text-sm font-medium text-thb-text-primary">{a.shiftName || '—'}<span className="block text-[11px] text-thb-text-muted">{a.startTime ? `${fmtTime(a.startTime)} - ${fmtTime(a.endTime)}` : ''}</span></td>
                      <td className="px-4 py-3"><span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-600 capitalize">{a.scopeType}</span></td>
                      <td className="px-4 py-3 text-sm text-thb-text-secondary">{assignmentTargetLabel(a)}</td>
                      <td className="px-4 py-3 text-sm text-thb-text-secondary">{a.effectiveFrom}</td>
                      <td className="px-4 py-3 text-sm text-thb-text-secondary">{a.effectiveTo || '—'}</td>
                      <td className="px-4 py-3 text-sm text-thb-text-secondary capitalize">{a.priority || 'Normal'}</td>
                      <td className="px-4 py-3 text-sm text-thb-text-secondary">{a.weekOffPattern || '—'}</td>
                      <td className="px-4 py-3"><span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-600 border border-emerald-100 capitalize">{a.status}</span></td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-1">
                          <button onClick={() => setViewing(a)} className="p-1.5 rounded-lg text-thb-text-muted hover:text-teal-500 hover:bg-teal-50 transition-colors" title="View"><FiEye className="w-3.5 h-3.5" /></button>
                          {isAdmin && <>
                            <button onClick={() => router.push(`/attendance/shift-assignments/edit?id=${a.id}`)} className="p-1.5 rounded-lg text-thb-text-muted hover:text-green-500 hover:bg-green-50 transition-colors" title="Edit"><FiEdit2 className="w-3.5 h-3.5" /></button>
                            <button onClick={() => setDeleteConfirmId(a.id)} className="p-1.5 rounded-lg text-thb-text-muted hover:text-red-500 hover:bg-red-50 transition-colors" title="Delete"><FiTrash2 className="w-3.5 h-3.5" /></button>
                          </>}
                        </div>
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* View assignment detail (read-only) */}
      {viewing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40" onClick={() => setViewing(null)}>
          <div className="thb-card border-l-4 border-l-teal-500 w-full max-w-2xl max-h-[85vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <div className="p-6">
              <div className="flex items-center justify-between mb-6">
                <h2 className="text-lg font-semibold text-thb-text-primary flex items-center gap-2"><FiEye className="w-5 h-5 text-teal-500" /> Assignment Details</h2>
                <button onClick={() => setViewing(null)} className="p-2 rounded-lg text-thb-text-muted hover:text-thb-text-primary hover:bg-slate-100 transition-colors"><FiX className="w-5 h-5" /></button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {([
                  ['Shift', `${viewing.shiftName || '—'} (${fmtTime(viewing.startTime || '')} - ${fmtTime(viewing.endTime || '')})`],
                  ['Scope', viewing.scopeType],
                  ['Target', assignmentTargetLabel(viewing)],
                  ['Effective From', viewing.effectiveFrom],
                  ['Effective To', viewing.effectiveTo || '—'],
                  ['Priority', viewing.priority || 'Normal'],
                  ['Week-Off Pattern', viewing.weekOffPattern || '—'],
                  ['Remarks', viewing.remarks || '—'],
                  ['Status', viewing.status],
                ] as Array<[string, string]>).map(([label, value]) => (
                  <div key={label}>
                    <p className="text-xs font-medium text-thb-text-muted mb-1">{label}</p>
                    <p className="text-sm font-medium text-thb-text-primary capitalize">{value}</p>
                  </div>
                ))}
              </div>
              {isAdmin && (
                <div className="flex justify-end gap-3 pt-4 mt-4 border-t border-thb-border">
                  <button
                    onClick={() => { const id = viewing.id; setViewing(null); router.push(`/attendance/shift-assignments/edit?id=${id}`) }}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-teal-500 text-white text-sm font-medium hover:bg-teal-600"
                  >
                    <FiEdit2 className="w-4 h-4" /> Edit this assignment
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
