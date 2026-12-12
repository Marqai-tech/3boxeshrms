/**
 * Shift Assignment module — shared pure logic (no React, no network).
 *
 * Used by:
 *  - src/app/(dashboard)/attendance/shift-assignments/page.tsx (listing +
 *    Work Calendar + filters)
 *  - src/app/(dashboard)/attendance/shift-assignments/new|edit/page.tsx and
 *    src/components/attendance/ShiftAssignmentWizard.tsx (the 3-screen flow)
 *  - src/lib/shift-assignment/model.test.ts (TDD)
 *
 * Everything here is deterministic so the tests can pin the behaviour the
 * reference screens specify:
 *  - Date Filter: Day / Week / Month / Year windows built from REAL calendar
 *    dates (Day = the picked date; Week = its Mon–Sun week; Month = every day
 *    of the shown month; Year = 12 month cells).
 *  - Filters: Shift / Branch / Department / Grade / Employee, each with an
 *    "All" option, cascading Branch → Department → Grade → Employee.
 *  - Work Calendar: dynamic rows × dynamic columns (the window), one cell per
 *    (target, date) resolving the most specific active assignment.
 *  - Wizard: 3 screens (Policy Info → Selection Details → Preview & Finish),
 *    the 11 reference fields with their example hints, and the exact
 *    POST/PUT payload the /api/shift-assignments route validates.
 */

/* ─────────────────────────── types ─────────────────────────── */

export type ViewMode = 'Day' | 'Week' | 'Month' | 'Year'
export type ScopeType = 'branch' | 'department' | 'grade' | 'employee'

/** One row of GET /api/shift-assignments (joined server-side). */
export interface AssignmentRecord {
  id: string; companyId: string; shiftId: string; scopeType: string
  branchId: string | null; departmentId: string | null; grade: string | null
  employeeId: string | null; effectiveFrom: string; effectiveTo: string | null
  priority: string | null; weekOffPattern: string | null; remarks: string | null
  status: string; createdAt: string; updatedAt: string
  shiftName?: string; startTime?: string; endTime?: string; shiftCode?: string
  departmentName?: string | null; branchName?: string | null
  empCode?: string | null; firstName?: string | null; lastName?: string | null
}

/** The wizard form state — the 11 fields of the reference screens. */
export interface AssignmentDraft {
  shiftId: string
  effectiveFrom: string
  effectiveTo: string
  priority: string
  weekOffPattern: string
  remarks: string
  branchId: string
  departmentId: string
  grade: string
  employeeIds: string[]
}

export interface EmployeeOption {
  id: string; firstName: string; lastName: string
  employeeId: string | null
  departmentId?: string | null; branchId?: string | null
}

export interface Option { id: string; name: string }

/* ───────────────────────── option sets ───────────────────────── */

export const PRIORITY_OPTIONS = ['Normal', 'High', 'Critical'] as const
/** Highest priority first — wins when assignments overlap. */
export const PRIORITY_ORDER = ['Critical', 'High', 'Normal'] as const

export const WEEK_OFF_OPTIONS = [
  'From Week Off Master',
  'Saturday - Sunday',
  'Sunday only',
  'Alternate Saturday',
  'Rotational',
] as const

export const GRADE_OPTIONS = [
  'Grade 1 — Junior',
  'Grade 2 — Associate',
  'Grade 3 — Executive',
  'Grade 4 — Manager',
  'Grade 5 — Senior Manager',
] as const

export const SCOPE_LABELS: Record<ScopeType, string> = {
  branch: 'Branch', department: 'Department', grade: 'Grade', employee: 'Employee',
}

/* ───────────────────── date helpers (local) ───────────────────── */

/** ISO yyyy-mm-dd for a Date, in local time. */
export function toISODate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function fromISODate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, (m || 1) - 1, d || 1)
}

/** Monday-start week containing d. */
export function startOfWeek(d: Date): Date {
  const x = new Date(d)
  const day = (x.getDay() + 6) % 7 // Mon=0 … Sun=6
  x.setDate(x.getDate() - day)
  x.setHours(0, 0, 0, 0)
  return x
}

export function addDays(d: Date, n: number): Date {
  const x = new Date(d)
  x.setDate(x.getDate() + n)
  return x
}

export function addMonths(d: Date, n: number): Date {
  // preserve the day-of-month, clamped to the target month's last day
  const t = new Date(d.getFullYear(), d.getMonth() + n, 1)
  const last = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate()
  return new Date(t.getFullYear(), t.getMonth(), Math.min(d.getDate(), last))
}

/** "07 Dec" style day column header. */
export function fmtDayNum(d: Date): string {
  return `${String(d.getDate()).padStart(2, '0')} ${d.toLocaleDateString('en-GB', { month: 'short' })}`
}

/** "07-13 December, 2026" / "29 November - 05 December, 2026" range label. */
export function weekLabel(monday: Date): string {
  const end = addDays(monday, 6)
  const m1 = monday.toLocaleDateString('en-GB', { month: 'long' })
  const m2 = end.toLocaleDateString('en-GB', { month: 'long' })
  return monday.getMonth() === end.getMonth()
    ? `${String(monday.getDate()).padStart(2, '0')}-${String(end.getDate()).padStart(2, '0')} ${m1}, ${end.getFullYear()}`
    : `${String(monday.getDate()).padStart(2, '0')} ${m1} - ${String(end.getDate()).padStart(2, '0')} ${m2}, ${end.getFullYear()}`
}

export function monthLabel(d: Date): string {
  return d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })
}

export function yearLabel(d: Date): string {
  return String(d.getFullYear())
}

/**
 * The columns of the Work Calendar for a view mode — from real calendar dates:
 *  Day   → [anchor]
 *  Week  → anchor's Mon…Sun (7)
 *  Month → every day of anchor's month
 *  Year  → the 1st of each of the 12 months
 */
export function dateWindow(mode: ViewMode, anchor: Date): Date[] {
  const a = new Date(anchor)
  a.setHours(0, 0, 0, 0)
  if (mode === 'Day') return [a]
  if (mode === 'Week') return Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(a), i))
  if (mode === 'Year') return Array.from({ length: 12 }, (_, i) => new Date(a.getFullYear(), i, 1))
  const days = new Date(a.getFullYear(), a.getMonth() + 1, 0).getDate()
  return Array.from({ length: days }, (_, i) => new Date(a.getFullYear(), a.getMonth(), i + 1))
}

/** Human label for the window ("07-13 December, 2026", "December 2026", …). */
export function dateWindowLabel(mode: ViewMode, anchor: Date): string {
  if (mode === 'Day') return anchor.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  if (mode === 'Week') return weekLabel(startOfWeek(anchor))
  if (mode === 'Year') return yearLabel(anchor)
  return monthLabel(anchor)
}

/** Step the anchor for the window arrows: Day ±1, Week ±7, Month ±1, Year ±1. */
export function stepWindow(mode: ViewMode, anchor: Date, dir: 1 | -1): Date {
  if (mode === 'Day') return addDays(anchor, dir)
  if (mode === 'Week') return addDays(anchor, dir * 7)
  if (mode === 'Year') return new Date(anchor.getFullYear() + dir, 0, 1)
  return addMonths(anchor, dir)
}

/** Mini-calendar cells for anchor's month: Mon-start, null-padded to weeks. */
export function monthGrid(anchor: Date): Array<Date | null> {
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1)
  const lead = (first.getDay() + 6) % 7
  const daysInMonth = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0).getDate()
  const cells: Array<Date | null> = []
  for (let i = 0; i < lead; i++) cells.push(null)
  for (let d = 1; d <= daysInMonth; d++) cells.push(new Date(anchor.getFullYear(), anchor.getMonth(), d))
  while (cells.length % 7 !== 0) cells.push(null)
  return cells
}

/** Days that are off for a week-off pattern ("Sunday only", "Saturday - Sunday", …). */
export function weekOffDayIndices(pattern: string | null | undefined): number[] {
  if (!pattern) return [0] // Sun=0 (JS getDay) — the default weekly off
  if (pattern === 'Sunday only') return [0]
  if (pattern === 'Saturday - Sunday') return [6, 0]
  if (pattern === 'Alternate Saturday') return [0]
  if (pattern === 'Rotational') return []
  return [0] // From Week Off Master / anything unknown → Sunday
}

/* ───────────────────── assignment predicates ───────────────────── */

/** Is the assignment active (status + effective window) on an ISO date? */
export function assignmentActiveOn(a: AssignmentRecord, iso: string): boolean {
  if (a.status !== 'active') return false
  if (a.effectiveFrom && a.effectiveFrom > iso) return false
  if (a.effectiveTo && a.effectiveTo < iso) return false
  return true
}

/** Highest-priority entry of a list (PRIORITY_ORDER wins). */
export function pickHighestPriority(list: AssignmentRecord[]): AssignmentRecord | null {
  if (list.length === 0) return null
  const rank = (p: string | null | undefined) => {
    const i = PRIORITY_ORDER.indexOf((p || 'Normal') as typeof PRIORITY_ORDER[number])
    return i === -1 ? PRIORITY_ORDER.length : i
  }
  const sorted = list.slice().sort((a, b) => {
    const byPriority = rank(a.priority) - rank(b.priority) // lower rank = higher priority → first
    if (byPriority !== 0) return byPriority
    return a.effectiveFrom < b.effectiveFrom ? 1 : -1 // newer effectiveFrom first
  })
  return sorted[0] || null
}

export interface AssignmentTarget {
  employeeId?: string | null
  departmentId?: string | null
  branchId?: string | null
  grade?: string | null
}

/**
 * Resolve which assignment applies to a (target, date): the most SPECIFIC
 * active one wins — employee > department > grade > branch (same precedence
 * the previous department-calendar used: a grade-scope row applies company-
 * wide, so it beats branch rows) — and within the same level the higher
 * priority wins.
 */
export function resolveAssignment(
  assignments: AssignmentRecord[], target: AssignmentTarget, iso: string,
): AssignmentRecord | null {
  const active = assignments.filter(a => assignmentActiveOn(a, iso))
  const byType = (t: ScopeType, pred: (a: AssignmentRecord) => boolean) =>
    pickHighestPriority(active.filter(a => a.scopeType === t && pred(a)))
  return (
    (target.employeeId != null && byType('employee', a => a.employeeId === target.employeeId)) ||
    (target.departmentId != null && byType('department', a => a.departmentId === target.departmentId)) ||
    byType('grade', () => true) ||
    (target.branchId != null && byType('branch', a => a.branchId === target.branchId)) ||
    byType('branch', () => true) ||
    null
  )
}

/* ───────────────────── listing filters ───────────────────── */

export interface AssignmentFilters {
  shiftId: string      // '' / 'All shifts'
  branchId: string     // '' = All
  departmentId: string // '' = All
  grade: string        // '' = All
  employeeId: string   // '' = All
}

export const createDefaultFilters = (): AssignmentFilters => ({
  shiftId: '', branchId: '', departmentId: '', grade: '', employeeId: '',
})

/** Filter the management-table rows by the five dropdowns. */
export function filterAssignments(
  assignments: AssignmentRecord[], f: AssignmentFilters,
): AssignmentRecord[] {
  return assignments.filter(a => {
    if (f.shiftId && a.shiftId !== f.shiftId) return false
    if (f.branchId && a.branchId !== f.branchId && a.scopeType !== 'branch') return false
    if (f.departmentId && a.departmentId !== f.departmentId) return false
    if (f.grade && a.grade !== f.grade) return false
    if (f.employeeId && a.employeeId !== f.employeeId) return false
    return true
  })
}

/**
 * Branch → Department → Grade → Employee cascade:
 *  - departments offered under a chosen branch,
 *  - employees offered under a chosen branch/department/grade.
 * Employee rows carry departmentId/branchId; grade lives on the assignment
 * scope (not the Employee table), so the grade cascade only narrows when the
 * grade filter is set (employees with assignments at that grade float up).
 */
export function cascadeDepartments(
  departments: Array<Option & { branchId?: string | null }>, branchId: string,
): Array<Option & { branchId?: string | null }> {
  if (!branchId) return departments
  return departments.filter(d => !d.branchId || d.branchId === branchId)
}

export function cascadeEmployees(
  employees: EmployeeOption[], opts: { branchId?: string; departmentId?: string; grade?: string },
): EmployeeOption[] {
  let list = employees
  if (opts.branchId) list = list.filter(e => !e.branchId || e.branchId === opts.branchId)
  if (opts.departmentId) list = list.filter(e => e.departmentId === opts.departmentId)
  if (opts.grade) {
    // grade is a scope label, not an employee column — employees previously
    // assigned under this grade stay selectable (the API accepts any mix).
    const withGrade = list.filter(e => (e as Record<string, unknown>).grade === opts.grade)
    list = withGrade.length > 0 ? withGrade : list
  }
  return list
}

/* ───────────────────── Work Calendar rows ───────────────────── */

export interface CalendarCell {
  iso: string
  assignment: AssignmentRecord | null
  isOff: boolean
}

export interface CalendarRow {
  key: string
  label: string          // employee name / scope target
  sublabel: string       // code / department / scope badge
  employeeId: string | null
  departmentId: string | null
  branchId: string | null
  grade: string | null
  cells: CalendarCell[]
}

export function employeeLabel(e: EmployeeOption): string {
  return `${e.firstName} ${e.lastName}`.trim() || '—'
}

export function employeeSublabel(e: EmployeeOption): string {
  return e.employeeId ? String(e.employeeId) : '—'
}

/**
 * Build the calendar rows: one row per employee in scope (from the live
 * roster), columns from dateWindow(). Cells resolve the applicable
 * assignment and mark week-off days. When the roster is empty the
 * assignments' own targets become the rows so the calendar is never blank.
 */
export function buildCalendarRows(
  assignments: AssignmentRecord[],
  employees: EmployeeOption[],
  window: Date[],
  filters: AssignmentFilters = createDefaultFilters(),
): CalendarRow[] {
  const scoped = cascadeEmployees(employees, {
    branchId: filters.branchId || undefined,
    departmentId: filters.departmentId || undefined,
    grade: filters.grade || undefined,
  })
  const roster = filters.employeeId ? scoped.filter(e => e.id === filters.employeeId) : scoped

  let sources: Array<{ key: string; label: string; sublabel: string; employeeId: string | null; departmentId: string | null; branchId: string | null; grade: string | null }>
  if (roster.length > 0) {
    sources = roster.map(e => ({
      key: e.id, label: employeeLabel(e), sublabel: employeeSublabel(e),
      employeeId: e.id, departmentId: e.departmentId || null, branchId: e.branchId || null, grade: null,
    }))
  } else {
    // no roster in scope — fall back to the assignment targets themselves
    const seen = new Set<string>()
    sources = []
    for (const a of assignments) {
      const key = a.employeeId || `${a.scopeType}:${a.departmentId || a.branchId || a.grade || 'all'}`
      if (seen.has(key)) continue
      seen.add(key)
      sources.push({
        key,
        label: a.employeeId ? `${a.firstName || ''} ${a.lastName || ''}`.trim() || '—'
          : a.scopeType === 'grade' ? a.grade || 'All grades'
          : a.scopeType === 'department' ? a.departmentName || '—'
          : a.scopeType === 'branch' ? a.branchName || '—'
          : '—',
        sublabel: a.scopeType === 'employee' ? (a.empCode || '') : a.scopeType,
        employeeId: a.employeeId, departmentId: a.departmentId, branchId: a.branchId, grade: a.grade,
      })
    }
  }

  const shiftFiltered = filters.shiftId ? assignments.filter(a => a.shiftId === filters.shiftId) : assignments

  return sources.map(src => ({
    ...src,
    cells: window.map(day => {
      const iso = toISODate(day)
      const assignment = resolveAssignment(shiftFiltered, src, iso)
      const offDays = weekOffDayIndices(assignment?.weekOffPattern)
      const isOff = offDays.includes(day.getDay())
      return { iso, assignment: isOff ? null : assignment, isOff }
    }),
  }))
}

/* ───────────────────── wizard draft logic ───────────────────── */

export function todayISO(): string {
  return toISODate(new Date())
}

export function createDefaultDraft(): AssignmentDraft {
  return {
    shiftId: '',
    effectiveFrom: todayISO(),
    effectiveTo: '',
    priority: 'Normal',
    weekOffPattern: '',
    remarks: '',
    branchId: '',
    departmentId: '',
    grade: '',
    employeeIds: [],
  }
}

/** Prefill a draft from a saved record (Edit screen). */
export function draftFromRecord(a: AssignmentRecord): AssignmentDraft {
  return {
    shiftId: a.shiftId,
    effectiveFrom: a.effectiveFrom || todayISO(),
    effectiveTo: a.effectiveTo || '',
    priority: a.priority || 'Normal',
    weekOffPattern: a.weekOffPattern || '',
    remarks: a.remarks || '',
    branchId: a.branchId || '',
    departmentId: a.departmentId || '',
    grade: a.grade || '',
    employeeIds: a.employeeId ? [a.employeeId] : [],
  }
}

/**
 * Derive the scope: any selected employees → employee (one row each — the
 * Preview screen shows the exact expansion); else the most specific scoping
 * field: grade > department > branch. (Matches the API's per-scopeType
 * validation; Employee(s) is required on the reference screen, so the wizard
 * normally creates employee-scope rows and the other scopes come from the
 * broader API flows.)
 */
export function deriveScopeType(d: AssignmentDraft): ScopeType {
  if (d.employeeIds.length > 0) return 'employee'
  if (d.grade) return 'grade'
  if (d.departmentId) return 'department'
  return 'branch'
}

/** Screen-by-screen validation (screen 1 = Policy Info, 2 = Selection). */
export function validateDraft(d: AssignmentDraft, screen: 1 | 2 = 2): { ok: boolean; errors: string[] } {
  const errors: string[] = []
  if (screen >= 1) {
    if (!d.shiftId) errors.push('Shift / Rotation Pattern is required')
    if (!d.effectiveFrom) errors.push('Effective From is required')
    if (d.effectiveFrom && d.effectiveTo && d.effectiveTo < d.effectiveFrom) {
      errors.push('Effective To cannot be before Effective From')
    }
  }
  if (screen >= 2) {
    if (!d.branchId) errors.push('Branch is required')
    if (d.employeeIds.length === 0) errors.push('Employee(s) are required')
    if (d.employeeIds.length === 1 && d.employeeIds[0] === '') errors.push('Employee selection is invalid')
  }
  return { ok: errors.length === 0, errors }
}

/** The exact POST/PUT body /api/shift-assignments validates. */
export function buildSubmitPayload(
  d: AssignmentDraft, companyId: string | null | undefined, editingId?: string,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    companyId,
    shiftId: d.shiftId,
    scopeType: deriveScopeType(d),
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
  if (editingId) body.id = editingId
  return body
}

/* ───────────────────── display helpers ───────────────────── */

/** fmtTime("14:30") → "2:30 PM" (matches useCompanyData.fmtTime, local copy
 * so the model stays import-free for tests). */
export function fmtTime(t?: string | null): string {
  if (!t) return ''
  if (t.includes('AM') || t.includes('PM')) return t
  const [h, m] = t.split(':').map(Number)
  if (Number.isNaN(h)) return t
  const ampm = h >= 12 ? 'PM' : 'AM'
  return `${h % 12 || 12}:${String(m || 0).padStart(2, '0')} ${ampm}`
}

/** Management-table "Target" cell per scope. */
export function assignmentTargetLabel(a: AssignmentRecord): string {
  switch (a.scopeType) {
    case 'employee': return `${a.firstName || ''} ${a.lastName || ''}`.trim() + (a.empCode ? ` (${a.empCode})` : '') || '—'
    case 'grade': return a.grade || '—'
    case 'branch': return a.branchName || '—'
    case 'department': return a.departmentName || '—'
    default: return '—'
  }
}

/** Week-off pattern short badge for calendar cells. */
export function weekOffBadge(pattern: string | null | undefined): string {
  if (!pattern) return 'W/O'
  if (pattern === 'Sunday only') return 'Sun'
  if (pattern === 'Saturday - Sunday') return 'Sat+Sun'
  if (pattern === 'Alternate Saturday') return 'Alt Sat'
  if (pattern === 'Rotational') return 'Rot'
  return 'W/O'
}
