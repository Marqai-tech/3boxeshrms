/* TDD — tests for the Shift Assignment module model (see model.ts).
 * Run: node --test src/lib/shift-assignment/model.test.ts
 *
 * Covers the user-reviewed behaviour:
 *  - Date Filter windows from REAL calendar dates (Day/Week/Month/Year)
 *  - window stepping, labels, mini-calendar grid
 *  - effective-window + priority resolution (employee > department > grade >
 *    branch), week-off days
 *  - the five listing filters + Branch→Dept→Grade→Employee cascade
 *  - dynamic Work Calendar rows/columns
 *  - the 3-screen wizard validation + exact POST/PUT payload
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  toISODate, fromISODate, startOfWeek, addDays, addMonths,
  weekLabel, monthLabel, yearLabel, dateWindow, dateWindowLabel, stepWindow, monthGrid,
  weekOffDayIndices,
  assignmentActiveOn, pickHighestPriority, resolveAssignment,
  createDefaultFilters, filterAssignments, cascadeDepartments, cascadeEmployees,
  buildCalendarRows, employeeLabel, employeeSublabel,
  todayISO, createDefaultDraft, draftFromRecord, deriveScopeType, validateDraft, buildSubmitPayload,
  fmtTime, assignmentTargetLabel, weekOffBadge,
  PRIORITY_OPTIONS, WEEK_OFF_OPTIONS, GRADE_OPTIONS,
  type AssignmentRecord, type AssignmentDraft, type EmployeeOption,
} from "./model.ts";

/* ───────────── fixtures ───────────── */

const D = (s: string) => fromISODate(s)

function rec(over: Partial<AssignmentRecord>): AssignmentRecord {
  return {
    id: 'a1', companyId: 'c1', shiftId: 's1', scopeType: 'employee',
    branchId: null, departmentId: null, grade: null, employeeId: null,
    effectiveFrom: '2026-12-01', effectiveTo: null, priority: 'Normal',
    weekOffPattern: null, remarks: null, status: 'active',
    createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
    shiftName: 'Morning', startTime: '09:00', endTime: '18:00', shiftCode: 'GEN',
    ...over,
  } as AssignmentRecord
}

const emp = (over: Partial<EmployeeOption>): EmployeeOption => ({
  id: 'e1', firstName: 'Asha', lastName: 'Verma', employeeId: 'EMP-101',
  departmentId: 'd1', branchId: 'b1', ...over,
} as EmployeeOption)

/* ───────────── date helpers ───────────── */

test('toISODate/fromISODate round-trip in local time', () => {
  const d = new Date(2026, 11, 9, 15, 30) // Dec 9 2026 local
  assert.equal(toISODate(d), '2026-12-09')
  const back = fromISODate('2026-12-09')
  assert.equal(back.getFullYear(), 2026)
  assert.equal(back.getMonth(), 11)
  assert.equal(back.getDate(), 9)
})

test('startOfWeek is Monday-start for any day', () => {
  // 2026-12-12 is a Saturday → Monday is 2026-12-07
  assert.equal(toISODate(startOfWeek(D('2026-12-12'))), '2026-12-07')
  // Sunday 2026-12-13 belongs to the SAME Monday
  assert.equal(toISODate(startOfWeek(D('2026-12-13'))), '2026-12-07')
  assert.equal(toISODate(startOfWeek(D('2026-12-07'))), '2026-12-07')
})

test('addDays / addMonths step correctly across month ends', () => {
  assert.equal(toISODate(addDays(D('2026-12-31'), 1)), '2027-01-01')
  assert.equal(toISODate(addDays(D('2027-01-01'), -1)), '2026-12-31')
  assert.equal(toISODate(addMonths(new Date(2026, 11, 15), 1)), '2027-01-15')
})

test('weekLabel renders the reference range formats', () => {
  assert.equal(weekLabel(D('2026-12-07')), '07-13 December, 2026')
  assert.equal(weekLabel(D('2026-11-30')), '30 November - 06 December, 2026')
  assert.equal(monthLabel(D('2026-12-07')), 'December 2026')
  assert.equal(yearLabel(D('2026-12-07')), '2026')
  assert.equal(toISODate(addMonths(new Date(2027, 0, 31), 1)), '2027-02-28')
})

/* ───────────── Date Filter windows (real calendar dates) ───────────── */

test('Day window is exactly the picked date', () => {
  const w = dateWindow('Day', D('2026-12-09'))
  assert.equal(w.length, 1)
  assert.equal(toISODate(w[0]), '2026-12-09')
})

test('Week window is the Mon–Sun of the anchor (7 real days)', () => {
  const w = dateWindow('Week', D('2026-12-12')) // Saturday
  assert.equal(w.length, 7)
  assert.equal(toISODate(w[0]), '2026-12-07')
  assert.equal(toISODate(w[6]), '2026-12-13')
  // every consecutive day
  for (let i = 1; i < 7; i++) assert.equal(toISODate(w[i]), toISODate(addDays(w[0], i)))
})

test('Month window has every real day of the month', () => {
  const w = dateWindow('Month', D('2026-12-09'))
  assert.equal(w.length, 31) // December 2026
  assert.equal(toISODate(w[0]), '2026-12-01')
  assert.equal(toISODate(w[30]), '2026-12-31')
  const feb = dateWindow('Month', D('2028-02-10')) // leap year
  assert.equal(feb.length, 29)
})

test('Year window is the 12 month-starts', () => {
  const w = dateWindow('Year', D('2026-04-18'))
  assert.equal(w.length, 12)
  assert.equal(toISODate(w[0]), '2026-01-01')
  assert.equal(toISODate(w[11]), '2026-12-01')
})

test('dateWindowLabel matches the mode', () => {
  assert.match(dateWindowLabel('Day', D('2026-12-09')), /Wednesday, 9 December 2026/)
  assert.equal(dateWindowLabel('Week', D('2026-12-09')), '07-13 December, 2026')
  assert.equal(dateWindowLabel('Month', D('2026-12-09')), 'December 2026')
  assert.equal(dateWindowLabel('Year', D('2026-12-09')), '2026')
})

test('stepWindow moves Day ±1, Week ±7, Month ±1, Year ±1', () => {
  assert.equal(toISODate(stepWindow('Day', D('2026-12-09'), 1)), '2026-12-10')
  assert.equal(toISODate(stepWindow('Day', D('2026-12-09'), -1)), '2026-12-08')
  assert.equal(toISODate(stepWindow('Week', D('2026-12-09'), -1)), '2026-12-02')
  assert.equal(toISODate(stepWindow('Month', D('2026-12-09'), 1)), '2027-01-09')
  assert.equal(toISODate(stepWindow('Month', D('2027-01-09'), -1)), '2026-12-09')
  assert.equal(toISODate(stepWindow('Year', D('2026-12-09'), 1)), '2027-01-01') // year steps land on Jan 1
})

test('monthGrid is Monday-start padded full weeks', () => {
  const g = monthGrid(D('2026-12-09'))
  assert.equal(g.length % 7, 0)
  // 2026-12-01 is a Tuesday → 1 leading null (Mon Nov 30 slot)
  assert.equal(g[0], null)
  assert.equal(g[1]!.getDate(), 1)
  assert.equal(g.filter(Boolean).length, 31)
})

/* ───────────── week-off patterns ───────────── */

test('weekOffDayIndices maps patterns to JS day indices', () => {
  assert.deepEqual(weekOffDayIndices(null), [0])
  assert.deepEqual(weekOffDayIndices('Sunday only'), [0])
  assert.deepEqual(weekOffDayIndices('Saturday - Sunday'), [6, 0])
  assert.deepEqual(weekOffDayIndices('Rotational'), [])
})

/* ───────────── effective window + priority resolution ───────────── */

test('assignmentActiveOn respects status and the effective window', () => {
  const a = rec({ effectiveFrom: '2026-12-05', effectiveTo: '2026-12-10' })
  assert.equal(assignmentActiveOn(a, '2026-12-05'), true)
  assert.equal(assignmentActiveOn(a, '2026-12-10'), true)
  assert.equal(assignmentActiveOn(a, '2026-12-04'), false)
  assert.equal(assignmentActiveOn(a, '2026-12-11'), false)
  assert.equal(assignmentActiveOn(rec({ status: 'inactive' }), '2026-12-06'), false)
  assert.equal(assignmentActiveOn(rec({ effectiveFrom: '2026-12-05', effectiveTo: null }), '2027-01-01'), true)
})

test('pickHighestPriority: Critical > High > Normal, newer effectiveFrom breaks ties', () => {
  const list = [
    rec({ id: 'n', priority: 'Normal' }),
    rec({ id: 'h', priority: 'High' }),
    rec({ id: 'c', priority: 'Critical' }),
  ]
  assert.equal(pickHighestPriority(list)!.id, 'c')
  assert.equal(pickHighestPriority([list[0]])!.id, 'n')
  assert.equal(pickHighestPriority([]), null)
  const tie = [rec({ id: 'old', priority: 'High', effectiveFrom: '2026-12-01' }), rec({ id: 'new', priority: 'High', effectiveFrom: '2026-12-08' })]
  assert.equal(pickHighestPriority(tie)!.id, 'new')
})

test('resolveAssignment: employee beats department beats grade beats branch', () => {
  const asg = [
    rec({ id: 'br', scopeType: 'branch', branchId: 'b1' }),
    rec({ id: 'gr', scopeType: 'grade', grade: 'Grade 3 — Executive', branchId: 'b1' }),
    rec({ id: 'de', scopeType: 'department', departmentId: 'd1', branchId: 'b1' }),
    rec({ id: 'em', scopeType: 'employee', employeeId: 'e1', departmentId: 'd1' }),
  ]
  const t = { employeeId: 'e1', departmentId: 'd1', branchId: 'b1', grade: 'Grade 3 — Executive' }
  assert.equal(resolveAssignment(asg, t, '2026-12-09')!.id, 'em')
  assert.equal(resolveAssignment(asg, { departmentId: 'd1', branchId: 'b1' }, '2026-12-09')!.id, 'de')
  // grade-scope rows apply company-wide → they beat branch rows
  assert.equal(resolveAssignment(asg, { branchId: 'b1' }, '2026-12-09')!.id, 'gr')
  assert.equal(resolveAssignment(asg, { branchId: 'b2' }, '2026-12-09')!.id, 'gr')
  // with no grade row in sight, the branch-wide row applies
  const noGrade = asg.filter(a => a.id !== 'gr')
  assert.equal(resolveAssignment(noGrade, { branchId: 'b1' }, '2026-12-09')!.id, 'br')
  assert.equal(resolveAssignment(noGrade, { branchId: 'b2' }, '2026-12-09')!.id, 'br') // branch rows fall back company-wide (old page behaviour)
  assert.equal(resolveAssignment(noGrade, { branchId: 'b1', employeeId: 'e2' }, '2026-12-09')!.id, 'br')
  assert.equal(resolveAssignment([], t, '2026-12-09'), null)
})

test('resolveAssignment honors the effective window per date', () => {
  const a = rec({ scopeType: 'department', departmentId: 'd1', effectiveFrom: '2026-12-10' })
  assert.equal(resolveAssignment([a], { departmentId: 'd1' }, '2026-12-09'), null)
  assert.equal(resolveAssignment([a], { departmentId: 'd1' }, '2026-12-10')!.id, 'a1')
})

/* ───────────── listing filters + cascade ───────────── */

test('filterAssignments applies all five dropdowns (All = no filter)', () => {
  const asg = [
    rec({ id: '1', shiftId: 's1', branchId: 'b1', departmentId: 'd1', grade: null, employeeId: 'e1' }),
    rec({ id: '2', shiftId: 's2', branchId: 'b2', departmentId: 'd2', grade: 'Grade 2 — Associate', employeeId: null, scopeType: 'grade' }),
  ]
  assert.equal(filterAssignments(asg, createDefaultFilters()).length, 2)
  assert.equal(filterAssignments(asg, { ...createDefaultFilters(), shiftId: 's1' }).length, 1)
  assert.equal(filterAssignments(asg, { ...createDefaultFilters(), branchId: 'b1' }).length, 1)
  assert.equal(filterAssignments(asg, { ...createDefaultFilters(), grade: 'Grade 2 — Associate' }).length, 1)
  assert.equal(filterAssignments(asg, { ...createDefaultFilters(), employeeId: 'e1' }).length, 1)
  assert.equal(filterAssignments(asg, { ...createDefaultFilters(), departmentId: 'd9' }).length, 0)
})

test('cascadeDepartments narrows to the branch when one is picked', () => {
  const depts = [
    { id: 'd1', name: 'Operations', branchId: 'b1' },
    { id: 'd2', name: 'Security', branchId: 'b2' },
    { id: 'd3', name: 'Head Office', branchId: null },
  ]
  assert.equal(cascadeDepartments(depts, '').length, 3)
  const b1 = cascadeDepartments(depts, 'b1')
  assert.deepEqual(b1.map(d => d.id), ['d1', 'd3']) // shared (branchless) stays
})

test('cascadeEmployees narrows by branch and department', () => {
  const emps = [
    emp({ id: 'e1', branchId: 'b1', departmentId: 'd1' }),
    emp({ id: 'e2', branchId: 'b2', departmentId: 'd2' }),
    emp({ id: 'e3', branchId: null, departmentId: null }),
  ]
  assert.equal(cascadeEmployees(emps, { branchId: 'b1' }).map(e => e.id).join(), 'e1,e3')
  assert.equal(cascadeEmployees(emps, { departmentId: 'd2' }).map(e => e.id).join(), 'e2')
  assert.equal(cascadeEmployees(emps, { branchId: 'b1', departmentId: 'd2' }).length, 0)
  assert.equal(cascadeEmployees(emps, {}).length, 3)
})

/* ───────────── Work Calendar rows (dynamic rows × columns) ───────────── */

test('buildCalendarRows: one row per roster employee, cells follow the window', () => {
  const window = dateWindow('Week', D('2026-12-07'))
  const rows = buildCalendarRows([rec({ employeeId: 'e1' })], [emp({ id: 'e1' })], window)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].label, 'Asha Verma')
  assert.equal(rows[0].sublabel, 'EMP-101')
  assert.equal(rows[0].cells.length, 7)
  // employee assignment covers Mon 07
  assert.equal(rows[0].cells[0].assignment!.id, 'a1')
  // Sunday 13 is a default week-off → off
  assert.equal(rows[0].cells[6].isOff, true)
  assert.equal(rows[0].cells[6].assignment, null)
})

test('buildCalendarRows: employee filter narrows to that employee', () => {
  const emps = [emp({ id: 'e1' }), emp({ id: 'e2', firstName: 'Ravi', lastName: 'Kumar', employeeId: 'EMP-102' })]
  const rows = buildCalendarRows([], emps, dateWindow('Day', D('2026-12-09')), { ...createDefaultFilters(), employeeId: 'e2' })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].label, 'Ravi Kumar')
})

test('buildCalendarRows: empty roster falls back to assignment targets', () => {
  const rows = buildCalendarRows([
    rec({ scopeType: 'department', departmentId: 'd1', departmentName: 'Operations' }),
    rec({ id: 'a2', scopeType: 'employee', employeeId: 'e9', firstName: 'Meena', lastName: 'Rao', empCode: 'EMP-109' }),
  ], [], dateWindow('Day', D('2026-12-09')))
  assert.equal(rows.length, 2)
  assert.equal(rows[0].label, 'Operations')
  assert.equal(rows[1].label, 'Meena Rao')
})

test('buildCalendarRows: week-off pattern from the assignment marks its days off', () => {
  const window = [D('2026-12-12'), D('2026-12-13')] // Sat, Sun
  const a = rec({ employeeId: 'e1', weekOffPattern: 'Saturday - Sunday' })
  const rows = buildCalendarRows([a], [emp({ id: 'e1' })], window)
  assert.equal(rows[0].cells[0].isOff, true)
  assert.equal(rows[0].cells[1].isOff, true)
  const a2 = rec({ employeeId: 'e1', weekOffPattern: 'Sunday only' })
  const rows2 = buildCalendarRows([a2], [emp({ id: 'e1' })], window)
  assert.equal(rows2[0].cells[0].isOff, false) // Saturday works
  assert.equal(rows2[0].cells[1].isOff, true)  // Sunday off
})

test('buildCalendarRows: shift filter keeps only that shift in cells', () => {
  const asg = [
    rec({ employeeId: 'e1', shiftId: 's1', shiftName: 'Morning' }),
    rec({ id: 'a2', employeeId: 'e1', shiftId: 's2', shiftName: 'Night', startTime: '22:00', endTime: '06:00' }),
  ]
  // s2 is more recent? both Normal → newer effectiveFrom wins: make s2 older
  const rows = buildCalendarRows([asg[0], { ...asg[1], effectiveFrom: '2026-11-01' }], [emp({ id: 'e1' })], dateWindow('Day', D('2026-12-09')), { ...createDefaultFilters(), shiftId: 's2' })
  assert.equal(rows[0].cells[0].assignment!.id, 'a2')
})

/* ───────────── wizard draft ───────────── */

test('createDefaultDraft: today, Normal priority, empty selection', () => {
  const d = createDefaultDraft()
  assert.equal(d.effectiveFrom, todayISO())
  assert.equal(d.priority, 'Normal')
  assert.equal(d.shiftId, '')
  assert.deepEqual(d.employeeIds, [])
})

test('draftFromRecord prefills every field incl. the single employee', () => {
  const a = rec({
    shiftId: 's2', branchId: 'b1', departmentId: 'd1', grade: 'Grade 3 — Executive',
    employeeId: 'e5', effectiveFrom: '2026-12-05', effectiveTo: '2026-12-31',
    priority: 'High', weekOffPattern: 'Sunday only', remarks: 'line coverage',
  })
  const d = draftFromRecord(a)
  assert.equal(d.shiftId, 's2')
  assert.equal(d.branchId, 'b1')
  assert.deepEqual(d.employeeIds, ['e5'])
  assert.equal(d.priority, 'High')
  assert.equal(d.remarks, 'line coverage')
})

test('deriveScopeType: employees first, then grade/department/branch', () => {
  const base = createDefaultDraft()
  assert.equal(deriveScopeType({ ...base, employeeIds: ['e1'] }), 'employee')
  assert.equal(deriveScopeType({ ...base, grade: 'Grade 2 — Associate' }), 'grade')
  assert.equal(deriveScopeType({ ...base, departmentId: 'd1' }), 'department')
  assert.equal(deriveScopeType(base), 'branch')
})

test('validateDraft screen 1 requires shift + dates with sane order', () => {
  const d = createDefaultDraft()
  const v = validateDraft(d, 1)
  assert.equal(v.ok, false)
  assert.ok(v.errors.includes('Shift / Rotation Pattern is required'))
  assert.equal(validateDraft({ ...d, shiftId: 's1' }, 1).ok, true)
  assert.equal(validateDraft({ ...d, shiftId: 's1', effectiveTo: '2026-11-01' }, 1).ok, false)
})

test('validateDraft screen 2 requires branch + employees (reference marks)', () => {
  const d = { ...createDefaultDraft(), shiftId: 's1' }
  const v = validateDraft(d, 2)
  assert.ok(v.errors.includes('Branch is required'))
  assert.ok(v.errors.includes('Employee(s) are required'))
  const full: AssignmentDraft = { ...d, branchId: 'b1', employeeIds: ['e1', 'e2'] }
  assert.equal(validateDraft(full, 2).ok, true)
})

test('buildSubmitPayload is the exact body the API validates', () => {
  const d: AssignmentDraft = {
    ...createDefaultDraft(),
    shiftId: 's1', effectiveFrom: '2026-12-09', effectiveTo: '',
    priority: 'High', weekOffPattern: '', remarks: 'cover',
    branchId: 'b1', departmentId: 'd1', grade: 'Grade 3 — Executive',
    employeeIds: ['e1', 'e2'],
  }
  const body = buildSubmitPayload(d, 'c1')
  assert.deepEqual(body, {
    companyId: 'c1', shiftId: 's1', scopeType: 'employee',
    branchId: 'b1', departmentId: 'd1', grade: 'Grade 3 — Executive',
    employeeIds: ['e1', 'e2'], effectiveFrom: '2026-12-09', effectiveTo: null,
    priority: 'High', weekOffPattern: null, remarks: 'cover',
  })
  assert.equal('id' in body, false)
  const edited = buildSubmitPayload(d, 'c1', 'a9')
  assert.equal(edited.id, 'a9')
})

/* ───────────── display helpers ───────────── */

test('fmtTime renders 24h HH:mm as h:mm AM/PM', () => {
  assert.equal(fmtTime('09:00'), '9:00 AM')
  assert.equal(fmtTime('14:30'), '2:30 PM')
  assert.equal(fmtTime('00:15'), '12:15 AM')
  assert.equal(fmtTime('12:00'), '12:00 PM')
  assert.equal(fmtTime('2:30 PM'), '2:30 PM')
  assert.equal(fmtTime(''), '')
})

test('assignmentTargetLabel per scope', () => {
  assert.equal(assignmentTargetLabel(rec({ scopeType: 'employee', employeeId: 'e1', firstName: 'Asha', lastName: 'Verma', empCode: 'EMP-101' })), 'Asha Verma (EMP-101)')
  assert.equal(assignmentTargetLabel(rec({ scopeType: 'grade', grade: 'Grade 3 — Executive' })), 'Grade 3 — Executive')
  assert.equal(assignmentTargetLabel(rec({ scopeType: 'branch', branchName: 'Plant — Shapar' })), 'Plant — Shapar')
  assert.equal(assignmentTargetLabel(rec({ scopeType: 'department', departmentName: 'Operations' })), 'Operations')
})

test('weekOffBadge shortens patterns for calendar cells', () => {
  assert.equal(weekOffBadge(null), 'W/O')
  assert.equal(weekOffBadge('Sunday only'), 'Sun')
  assert.equal(weekOffBadge('Saturday - Sunday'), 'Sat+Sun')
  assert.equal(weekOffBadge('Rotational'), 'Rot')
})

test('option sets are stable', () => {
  assert.deepEqual([...PRIORITY_OPTIONS], ['Normal', 'High', 'Critical'])
  assert.ok(WEEK_OFF_OPTIONS.includes('From Week Off Master'))
  assert.ok(GRADE_OPTIONS.includes('Grade 3 — Executive'))
  assert.equal(GRADE_OPTIONS.length, 5)
})

test('employeeLabel/sublabel handle missing pieces', () => {
  assert.equal(employeeLabel(emp({ firstName: '', lastName: '' })), '—')
  assert.equal(employeeSublabel(emp({ employeeId: null })), '—')
})
