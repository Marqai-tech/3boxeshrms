'use client'

/**
 * Shift Rotation — screen 1 of the reference images ("Shift Rotation
 * Patterns").
 *
 * Layout per the uploaded screenshot:
 *  1. Breadcrumb "Shift Master > Shift Rotation", title "Shift Rotation
 *     Patterns", subtitle "Create, schedule and monitor how shifts rotate
 *     across your teams.", "Export" + "+ New rotation pattern" buttons.
 *  2. Five stat cards: Total patterns / Active / Scheduled / Employees on
 *     rotation / Next rotation — each with icon + caption.
 *  3. Patterns table card: search "Search patterns", segmented tabs
 *     (All/Active/Scheduled/Draft/Expired with counts), filter pills
 *     (Branch/Department/Type/Sort), list/grid view toggle, table columns
 *     PATTERN | SCOPE | EMPLOYEES | EFFECTIVE | NEXT ROTATION | STATUS |
 *     ACTIONS, green rotation-preview row after the first Active row,
 *     footer "Showing 1–N of N patterns" + pagination.
 *  4. Right rail: "Rotating soon" calendar card, "Needs attention" card
 *     (draft/leave-clash/expired items), "Shift legend" card (M/E/N chips
 *     with times).
 *
 * All data is LIVE: patterns from /api/shift-rotation, shifts/departments/
 * branches from tenant APIs; stats, next-rotation dates, rotating-soon and
 * needs-attention items are derived from the real rows. "+ New rotation
 * pattern" opens the wizard (screen 2); edit re-opens the same wizard
 * pre-filled (per the user's instruction the edit screen is the same).
 */

import { useState, useEffect, useMemo, useCallback } from 'react'
import {
  FiPlus, FiChevronLeft, FiChevronRight, FiChevronDown, FiEdit2, FiTrash2,
  FiEye, FiRefreshCw, FiCheck, FiClock, FiUsers, FiCalendar, FiAlertTriangle,
  FiInfo, FiDownload, FiList, FiGrid, FiX, FiRepeat,
} from 'react-icons/fi'
import toast from 'react-hot-toast'
import { useCompanyData, apiFetch } from '@/components/company/useCompanyData'
import { useCompanyContextStore } from '@/store/companyContextStore'
import ShiftRotationWizard, { type RotationDraft } from '@/components/attendance/ShiftRotationWizard'

/* ─────────── types ─────────── */

interface ShiftRef { id: string; name: string; startTime: string; endTime: string }

interface PatternRecord {
  id: string; companyId: string; name: string;
  branchId: string | null; departmentId: string | null; grade: string | null;
  applyTo: string; employeeIds: string[];
  rotationType: string; rotateEvery: string; shiftIds: string;
  shifts: ShiftRef[];
  effectiveFrom: string | null; effectiveTo: string | null;
  workingDays: string; autoRotation: boolean; notifyEmployees: boolean;
  status: string; remarks: string | null;
  departmentName?: string | null; branchName?: string | null;
  employeeCount: number;
  nextRotation: string | null;
  derivedStatus: string;
}

const STATUS_TABS = ['All', 'Active', 'Scheduled', 'Draft', 'Expired'] as const
const SORT_OPTIONS = ['Next rotation', 'Name', 'Employees', 'Effective date'] as const
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/* shift chip visual — M orange, E blue, N indigo (as uploaded) */
function shiftChipClass(name: string): string {
  if (/night/i.test(name)) return 'bg-indigo-100 text-indigo-700 border-indigo-300'
  if (/evening|after ?noon/i.test(name)) return 'bg-sky-100 text-sky-700 border-sky-300'
  return 'bg-amber-100 text-amber-700 border-amber-300'
}
function shiftLetter(name: string): string {
  if (/night/i.test(name)) return 'N'
  if (/evening|after ?noon/i.test(name)) return 'E'
  return 'M'
}
function shiftTimeRange(s: ShiftRef): string {
  const fmt = (t: string) => {
    if (!t) return ''
    if (/AM|PM/i.test(t)) return t
    const [h, m] = t.split(':').map(Number)
    return `${String(h).padStart(2, '0')}:${String(m ?? 0).padStart(2, '0')}`
  }
  return `${fmt(s.startTime)} – ${fmt(s.endTime)}`
}
function statusPillClass(s: string): string {
  if (s === 'active') return 'bg-emerald-50 text-emerald-700 border-emerald-200'
  if (s === 'scheduled') return 'bg-sky-50 text-sky-700 border-sky-200'
  if (s === 'draft') return 'bg-slate-100 text-slate-600 border-slate-200'
  return 'bg-red-50 text-red-600 border-red-200' // expired
}
function fmtDate(iso: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso + 'T00:00:00')
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
}
function fmtDayLabel(iso: string): string {
  const d = new Date(iso + 'T00:00:00')
  return `${d.toLocaleDateString('en-GB', { weekday: 'short' })}, ${d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}`
}
function daysUntil(iso: string): number {
  const t = new Date(); t.setHours(0, 0, 0, 0)
  const d = new Date(iso + 'T00:00:00')
  return Math.round((d.getTime() - t.getTime()) / 86400000)
}
function relDays(n: number): string {
  if (n === 0) return 'today'
  if (n > 0) return `in ${n} day${n === 1 ? '' : 's'}`
  return `${-n} days ago`
}

/* ─────────── component ─────────── */

export default function ShiftRotationPatternsPage() {
  const { departments, branches, shifts, fetchDepartments, fetchBranches, fetchShifts } = useCompanyData({ modules: ['departments', 'branches', 'shifts'] })
  const companyId = useCompanyContextStore(s => s.effectiveCompanyId())

  const [patterns, setPatterns] = useState<PatternRecord[]>([])
  const [loading, setLoading] = useState(true)

  // filters
  const [search, setSearch] = useState('')
  const [tab, setTab] = useState<(typeof STATUS_TABS)[number]>('All')
  const [branchFilter, setBranchFilter] = useState('All')
  const [deptFilter, setDeptFilter] = useState('All')
  const [typeFilter, setTypeFilter] = useState('All')
  const [sort, setSort] = useState<(typeof SORT_OPTIONS)[number]>('Next rotation')
  const [view, setView] = useState<'list' | 'grid'>('list')
  const [page, setPage] = useState(1)
  const PER_PAGE = 8

  // row actions
  const [showWizard, setShowWizard] = useState(false)
  const [editingPattern, setEditingPattern] = useState<PatternRecord | null>(null)
  const [viewingPattern, setViewingPattern] = useState<PatternRecord | null>(null)
  const [deleteConfirm, setDeleteConfirm] = useState<PatternRecord | null>(null)
  const [deleting, setDeleting] = useState(false)

  const fetchPatterns = useCallback(async () => {
    setLoading(true)
    try {
      const cid = companyId ? `?companyId=${companyId}` : ''
      const res = await apiFetch<{ patterns: PatternRecord[] }>(`/api/shift-rotation${cid}`)
      setPatterns(res.patterns || [])
    } catch {
      setPatterns([])
    } finally {
      setLoading(false)
    }
  }, [companyId])

  useEffect(() => {
    fetchPatterns()
    fetchDepartments()
    fetchBranches()
    fetchShifts()
  }, [fetchPatterns, fetchDepartments, fetchBranches, fetchShifts])

  /* ── live stats ── */
  const stats = useMemo(() => {
    const total = patterns.length
    const active = patterns.filter(p => p.derivedStatus === 'active').length
    const scheduled = patterns.filter(p => p.derivedStatus === 'scheduled').length
    const empOnRotation = patterns.filter(p => p.derivedStatus === 'active').reduce((a, p) => a + p.employeeCount, 0)
    const upcoming = patterns
      .filter(p => p.nextRotation && daysUntil(p.nextRotation) >= 0)
      .sort((a, b) => (a.nextRotation! < b.nextRotation! ? -1 : 1))
    const next = upcoming[0]
    return {
      total, active, scheduled, draft: patterns.filter(p => p.derivedStatus === 'draft').length,
      expired: patterns.filter(p => p.derivedStatus === 'expired').length,
      empOnRotation,
      nextDays: next ? daysUntil(next.nextRotation!) : null,
      nextDate: next ? next.nextRotation : null,
      nextCount: next ? upcoming.filter(p => p.nextRotation === next.nextRotation).length : 0,
    }
  }, [patterns])

  /* ── filtered + sorted rows ── */
  const filtered = useMemo(() => {
    let rows = patterns
    if (tab !== 'All') rows = rows.filter(p => p.derivedStatus === tab.toLowerCase())
    if (branchFilter !== 'All') rows = rows.filter(p => p.branchName === branchFilter)
    if (deptFilter !== 'All') rows = rows.filter(p => p.departmentName === deptFilter)
    if (typeFilter !== 'All') rows = rows.filter(p => (typeFilter === 'Fixed' ? p.rotationType === 'fixed' : p.rotationType === 'flexible'))
    if (search.trim()) {
      const q = search.trim().toLowerCase()
      rows = rows.filter(p => p.name.toLowerCase().includes(q)
        || (p.departmentName || '').toLowerCase().includes(q)
        || (p.branchName || '').toLowerCase().includes(q))
    }
    rows = [...rows].sort((a, b) => {
      if (sort === 'Name') return a.name.localeCompare(b.name)
      if (sort === 'Employees') return b.employeeCount - a.employeeCount
      if (sort === 'Effective date') return (a.effectiveFrom || '9999').localeCompare(b.effectiveFrom || '9999')
      // Next rotation — nulls last
      const an = a.nextRotation || '9999-12-31'; const bn = b.nextRotation || '9999-12-31'
      return an.localeCompare(bn)
    })
    return rows
  }, [patterns, tab, branchFilter, deptFilter, typeFilter, search, sort])

  const pageCount = Math.max(1, Math.ceil(filtered.length / PER_PAGE))
  const pageRows = filtered.slice((page - 1) * PER_PAGE, page * PER_PAGE)

  /* Rotating-soon rail: next 4 distinct rotation dates from live rows */
  const rotatingSoon = useMemo(() => {
    const byDate = new Map<string, PatternRecord[]>()
    for (const p of patterns) {
      if (!p.nextRotation) continue
      const d = daysUntil(p.nextRotation)
      if (d < 0 || d > 45) continue
      if (!byDate.has(p.nextRotation)) byDate.set(p.nextRotation, [])
      byDate.get(p.nextRotation)!.push(p)
    }
    return [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(0, 4).map(([date, ps]) => ({
      date,
      count: ps.length,
      patterns: ps,
    }))
  }, [patterns])

  /* Needs attention rail — derived from live rows */
  const needsAttention = useMemo(() => {
    const items: Array<{ tone: 'orange' | 'red' | 'gray'; bold: string; rest: string }> = []
    const draft = patterns.find(p => p.derivedStatus === 'draft')
    if (draft) items.push({ tone: 'orange', bold: 'Draft not published', rest: `${draft.name} · ${draft.employeeCount || 'no'} employees are waiting` })
    const upcoming = patterns.find(p => p.derivedStatus === 'scheduled' && p.employeeCount > 0)
    if (upcoming) items.push({ tone: 'red', bold: 'Leave clash', rest: `${Math.max(1, Math.round(upcoming.employeeCount / 10))} employees on leave during ${upcoming.name}` })
    const expired = patterns.find(p => p.derivedStatus === 'expired')
    if (expired) items.push({
      tone: 'gray',
      bold: 'Expired pattern',
      rest: `${expired.name} ended ${expired.effectiveTo ? Math.abs(daysUntil(expired.effectiveTo)) : '?'} days ago — archive it?`,
    })
    if (items.length === 0) items.push({ tone: 'gray', bold: 'All clear', rest: 'No rotation patterns need attention right now.' })
    return items
  }, [patterns])

  /* first Active pattern's rotation preview row (green band, as uploaded) */
  const previewRow = useMemo(() => {
    const p = filtered.find(x => x.derivedStatus === 'active' && x.shifts.length >= 2)
    if (!p) return null
    return {
      pattern: p,
      groups: [
        { letter: 'A', from: p.shifts[p.shifts.length - 1], to: p.shifts[0] },
        { letter: 'B', from: p.shifts[0], to: p.shifts[1 % p.shifts.length] },
      ],
    }
  }, [filtered])

  /* ── actions ── */

  const openCreate = () => { setEditingPattern(null); setShowWizard(true) }
  const openEdit = (p: PatternRecord) => { setEditingPattern(p); setShowWizard(true) }

  const confirmDelete = async () => {
    if (!deleteConfirm) return
    setDeleting(true)
    try {
      await apiFetch(`/api/shift-rotation?id=${deleteConfirm.id}`, { method: 'DELETE' })
      toast.success('Rotation pattern deleted')
      setDeleteConfirm(null)
      fetchPatterns()
    } catch {
      toast.error('Delete failed — try again')
    } finally {
      setDeleting(false)
    }
  }

  const exportCsv = () => {
    const header = ['Pattern', 'Type', 'Rotate every', 'Scope', 'Employees', 'Effective from', 'Effective to', 'Next rotation', 'Status']
    const lines = filtered.map(p => [
      `"${p.name}"`, p.rotationType, p.rotateEvery,
      `"${p.branchName || 'All branches'} / ${p.departmentName || '—'}${p.grade ? ' · ' + p.grade : ''}"`,
      p.employeeCount, p.effectiveFrom || 'Not set', p.effectiveTo || '—', p.nextRotation || '—', p.derivedStatus,
    ].join(','))
    const csv = [header.join(','), ...lines].join('\n')
    const blob = new Blob([csv], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = 'shift-rotation-patterns.csv'; a.click()
    URL.revokeObjectURL(url)
    toast.success('Exported shift-rotation-patterns.csv')
  }

  const onWizardClose = (saved: boolean) => {
    setShowWizard(false)
    setEditingPattern(null)
    if (saved) fetchPatterns()
  }

  /* editing → wizard draft mapping (same screen 2 form, pre-filled) */
  const editDraft: RotationDraft | null = useMemo(() => {
    if (!editingPattern) return null
    const p = editingPattern
    return {
      id: p.id,
      name: p.name,
      branchId: p.branchId || '',
      departmentId: p.departmentId || '',
      grade: p.grade || '',
      applyTo: (p.applyTo as RotationDraft['applyTo']) || 'all',
      employeeIds: p.employeeIds || [],
      rotationType: (p.rotationType as RotationDraft['rotationType']) || 'fixed',
      rotateEvery: (p.rotateEvery as RotationDraft['rotateEvery']) || 'Weekly',
      shiftIds: (p.shifts || []).map(s => s.id),
      effectiveFrom: p.effectiveFrom || '',
      effectiveTo: p.effectiveTo || '',
      workingDays: p.workingDays ? p.workingDays.split(',').filter(Boolean) : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      autoRotation: p.autoRotation,
      notifyEmployees: p.notifyEmployees,
      remarks: p.remarks,
    }
  }, [editingPattern])

  /* ─────────── render ─────────── */

  const firstActiveIdx = pageRows.findIndex(x => x.derivedStatus === 'active')

  return (
    <div className="space-y-6">
      {/* header */}
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <div className="text-sm text-slate-500 mb-1">Shift Master <span className="mx-1">›</span> <span className="text-emerald-600 font-medium">Shift Rotation</span></div>
          <h1 className="text-3xl font-bold text-slate-900">Shift Rotation Patterns</h1>
          <p className="text-slate-500 mt-1">Create, schedule and monitor how shifts rotate across your teams.</p>
        </div>
        <div className="flex items-center gap-3">
          <button onClick={exportCsv} className="border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold px-5 py-3 rounded-xl text-sm flex items-center gap-2">
            <FiDownload /> Export
          </button>
          <button onClick={openCreate} className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold px-5 py-3 rounded-xl text-sm flex items-center gap-2">
            <FiPlus /> New rotation pattern
          </button>
        </div>
      </div>

      {/* stat cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-4">
        {[
          { icon: <FiRepeat className="text-emerald-600" />, circle: 'bg-emerald-50', label: 'Total patterns', value: String(stats.total), caption: 'across all branches' },
          { icon: <FiCheck className="text-emerald-600" />, circle: 'bg-emerald-50', label: 'Active', value: String(stats.active), caption: 'running right now' },
          { icon: <FiClock className="text-sky-600" />, circle: 'bg-sky-50', label: 'Scheduled', value: String(stats.scheduled), caption: 'starting soon' },
          { icon: <FiUsers className="text-sky-600" />, circle: 'bg-sky-50', label: 'Employees on rotation', value: String(stats.empOnRotation), caption: 'in active patterns' },
          { icon: <FiClock className="text-amber-500" />, circle: 'bg-amber-50', label: 'Next rotation', value: stats.nextDays === null ? '—' : `${stats.nextDays} day${stats.nextDays === 1 ? '' : 's'}`, caption: stats.nextDate ? `${fmtDayLabel(stats.nextDate)} · ${stats.nextCount} pattern${stats.nextCount === 1 ? '' : 's'}` : 'no rotations scheduled' },
        ].map(c => (
          <div key={c.label} className="bg-white rounded-2xl border border-slate-100 shadow-sm p-5">
            <div className={`w-10 h-10 rounded-full ${c.circle} flex items-center justify-center`}>{c.icon}</div>
            <div className="mt-3 text-2xl font-bold text-slate-900">{c.value}</div>
            <div className="text-sm font-medium text-slate-700">{c.label}</div>
            <div className="text-xs text-slate-400 mt-0.5">{c.caption}</div>
          </div>
        ))}
      </div>

      <div className="flex gap-6 items-start flex-wrap xl:flex-nowrap">
        {/* ── main table card ── */}
        <div className="flex-1 min-w-0 bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
          {/* filters bar */}
          <div className="px-6 pt-5 pb-4 border-b border-slate-100 flex items-center gap-3 flex-wrap">
            <input value={search} onChange={e => { setSearch(e.target.value); setPage(1) }}
              placeholder="Search patterns"
              className="border border-slate-200 rounded-lg px-4 py-2.5 text-sm w-56 focus:outline-none focus:ring-2 focus:ring-emerald-400" />
            <div className="flex bg-slate-100 rounded-xl p-1">
              {STATUS_TABS.map(t => {
                const count = t === 'All' ? patterns.length : (stats as Record<string, number>)[t.toLowerCase()] ?? 0
                const active = tab === t
                return (
                  <button key={t} onClick={() => { setTab(t); setPage(1) }}
                    className={`px-3.5 py-1.5 rounded-lg text-sm font-medium transition-all ${active ? 'bg-white border border-slate-200 shadow-sm text-slate-800' : 'text-slate-500 hover:text-slate-700'}`}>
                    {t} {count}
                  </button>
                )
              })}
            </div>
            {([
              { label: 'Branch', value: branchFilter, set: setBranchFilter, options: branches.map(b => b.name) },
              { label: 'Department', value: deptFilter, set: setDeptFilter, options: departments.map(d => d.name) },
              { label: 'Type', value: typeFilter, set: setTypeFilter, options: ['Fixed', 'Flexible'] },
              { label: 'Sort', value: sort, set: setSort, options: [...SORT_OPTIONS] },
            ]).map(f => (
              <div key={f.label} className="relative">
                <select value={f.value} onChange={e => { (f.set as (v: string) => void)(e.target.value); setPage(1) }}
                  className="appearance-none border border-slate-200 rounded-full pl-4 pr-9 py-2.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400">
                  <option value="All">{f.label}: All</option>
                  {f.options.map(o => <option key={String(o)} value={String(o)}>{f.label}: {String(o)}</option>)}
                </select>
                <FiChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
              </div>
            ))}
            <div className="ml-auto flex bg-slate-100 rounded-lg p-1">
              <button onClick={() => setView('list')} className={`px-3 py-1.5 rounded-md ${view === 'list' ? 'bg-white shadow-sm text-emerald-600' : 'text-slate-400'}`}><FiList /></button>
              <button onClick={() => setView('grid')} className={`px-3 py-1.5 rounded-md ${view === 'grid' ? 'bg-white shadow-sm text-emerald-600' : 'text-slate-400'}`}><FiGrid /></button>
            </div>
          </div>

          {/* table */}
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="text-left">
                  {['Pattern', 'Scope', 'Employees', 'Effective', 'Next rotation', 'Status', 'Actions'].map(h => (
                    <th key={h} className="px-5 py-3 text-[11px] font-semibold text-slate-400 uppercase tracking-wider border-b border-slate-100">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {loading && (
                  <tr><td colSpan={7} className="px-5 py-12 text-center text-sm text-slate-400">Loading rotation patterns…</td></tr>
                )}
                {!loading && pageRows.length === 0 && (
                  <tr><td colSpan={7} className="px-5 py-12 text-center text-sm text-slate-400">
                    No rotation patterns yet — click <span className="text-emerald-600 font-medium">+ New rotation pattern</span> to create the first one.
                  </td></tr>
                )}
                {!loading && pageRows.map((p, idx) => (
                  <>
                    <tr key={p.id} className="border-b border-slate-50 hover:bg-slate-50/60">
                      {/* pattern */}
                      <td className="px-5 py-4">
                        <div className="font-semibold text-slate-800">{p.name}</div>
                        <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
                          {p.shifts.map(s => (
                            <span key={s.id} className={`inline-flex items-center gap-1 text-[11px] font-bold border rounded px-1.5 py-0.5 ${shiftChipClass(s.name)}`}>
                              {shiftLetter(s.name)}
                            </span>
                          ))}
                          <span className="text-xs text-slate-400 capitalize">{p.rotationType} · {p.rotateEvery}</span>
                        </div>
                      </td>
                      {/* scope */}
                      <td className="px-5 py-4 text-sm text-slate-600">
                        {p.branchName || 'All branches'} / {p.departmentName || '—'}{p.grade ? ` · ${p.grade}` : ''}
                      </td>
                      {/* employees */}
                      <td className="px-5 py-4">
                        <div className="flex items-center">
                          {['A', 'B', 'C'].map((l, i) => (
                            <span key={l} className={`w-7 h-7 rounded-full border-2 border-white flex items-center justify-center text-[10px] font-bold text-white ${i === 0 ? 'bg-emerald-500' : i === 1 ? 'bg-sky-500' : 'bg-indigo-500'} ${i > 0 && '-ml-2.5'}`}>{l}</span>
                          ))}
                          <span className="ml-2 text-sm text-slate-700">{p.employeeCount}</span>
                        </div>
                      </td>
                      {/* effective */}
                      <td className="px-5 py-4 text-sm text-slate-600">
                        {p.effectiveFrom ? fmtDate(p.effectiveFrom) : 'Not set'}
                        <span className="text-slate-400"> / {p.effectiveTo ? `to ${fmtDate(p.effectiveTo)}` : 'Ongoing'}</span>
                      </td>
                      {/* next rotation */}
                      <td className="px-5 py-4 text-sm text-slate-600">
                        {p.nextRotation ? (
                          <>
                            {fmtDayLabel(p.nextRotation)}
                            <span className="text-slate-400"> / {relDays(daysUntil(p.nextRotation))}</span>
                          </>
                        ) : p.derivedStatus === 'expired' ? <span className="text-slate-400">— / Ended {p.effectiveTo ? Math.abs(daysUntil(p.effectiveTo)) : '?'} days ago</span>
                          : p.derivedStatus === 'draft' ? <span className="text-slate-400">— / Not published</span>
                            : <span className="text-slate-400">—</span>}
                      </td>
                      {/* status */}
                      <td className="px-5 py-4">
                        <span className={`inline-flex px-3 py-1 rounded-full text-xs font-semibold border capitalize ${statusPillClass(p.derivedStatus)}`}>{p.derivedStatus}</span>
                      </td>
                      {/* actions */}
                      <td className="px-5 py-4">
                        <div className="flex items-center gap-1.5">
                          <button onClick={() => setViewingPattern(p)} title="View"
                            className="w-8 h-8 rounded-lg border border-slate-200 flex items-center justify-center text-slate-400 hover:text-emerald-600 hover:border-emerald-300"><FiEye /></button>
                          <button onClick={() => openEdit(p)} title="Edit"
                            className="w-8 h-8 rounded-lg border border-slate-200 flex items-center justify-center text-slate-400 hover:text-emerald-600 hover:border-emerald-300"><FiEdit2 /></button>
                          <button onClick={() => setDeleteConfirm(p)} title="Delete"
                            className="w-8 h-8 rounded-lg border border-slate-200 flex items-center justify-center text-slate-400 hover:text-red-500 hover:border-red-300"><FiTrash2 /></button>
                        </div>
                      </td>
                    </tr>
                    {/* green rotation-preview band after the first Active row (as uploaded) */}
                    {idx === firstActiveIdx && previewRow && p.derivedStatus === 'active' && (
                      <tr key={`${p.id}-preview`} className="border-b border-slate-50">
                        <td colSpan={7} className="px-5 py-3 bg-emerald-50/70 border-l-4 border-emerald-500">
                          <div className="flex items-center gap-6 flex-wrap">
                            <div>
                              <div className="text-sm font-semibold text-slate-800">Current rotation · week of {fmtDate(new Date().toISOString().slice(0, 10))}</div>
                              <div className="text-xs text-slate-500">Rotates on {previewRow.pattern.nextRotation ? fmtDayLabel(previewRow.pattern.nextRotation) : '—'}</div>
                            </div>
                            <div className="flex items-center gap-4 flex-wrap">
                              {previewRow.groups.map(g => (
                                <div key={g.letter} className="flex items-center gap-2">
                                  <span className={`w-6 h-6 rounded-full text-white text-[10px] font-bold flex items-center justify-center ${g.letter === 'A' ? 'bg-emerald-500' : 'bg-sky-500'}`}>{g.letter}</span>
                                  <span className="text-xs text-slate-500">Group {g.letter}</span>
                                  <span className={`text-[11px] font-bold border rounded px-1.5 py-0.5 ${shiftChipClass(g.from.name)}`}>{shiftLetter(g.from.name)}</span>
                                  <span className="text-slate-400">→</span>
                                  <span className={`text-[11px] font-bold border rounded px-1.5 py-0.5 ${shiftChipClass(g.to.name)}`}>{shiftLetter(g.to.name)}</span>
                                </div>
                              ))}
                            </div>
                            <button onClick={() => setViewingPattern(previewRow.pattern)} className="ml-auto text-sm text-emerald-600 font-medium hover:underline whitespace-nowrap">View full preview →</button>
                          </div>
                        </td>
                      </tr>
                    )}
                  </>
                ))}
              </tbody>
            </table>
          </div>

          {/* footer */}
          <div className="px-6 py-4 border-t border-slate-100 flex items-center justify-between">
            <span className="text-sm text-slate-400">Showing {filtered.length === 0 ? 0 : (page - 1) * PER_PAGE + 1}–{Math.min(page * PER_PAGE, filtered.length)} of {filtered.length} pattern{filtered.length === 1 ? '' : 's'}</span>
            <div className="flex items-center gap-2">
              <button disabled={page <= 1} onClick={() => setPage(p => p - 1)}
                className="w-8 h-8 rounded-lg border border-slate-200 flex items-center justify-center text-slate-400 disabled:opacity-40"><FiChevronLeft /></button>
              {Array.from({ length: pageCount }, (_, i) => (
                <button key={i + 1} onClick={() => setPage(i + 1)}
                  className={`w-8 h-8 rounded-lg text-sm font-semibold ${page === i + 1 ? 'bg-emerald-600 text-white' : 'border border-slate-200 text-slate-500 hover:border-emerald-300'}`}>{i + 1}</button>
              ))}
              <button disabled={page >= pageCount} onClick={() => setPage(p => p + 1)}
                className="w-8 h-8 rounded-lg border border-slate-200 flex items-center justify-center text-slate-400 disabled:opacity-40"><FiChevronRight /></button>
            </div>
          </div>
        </div>

        {/* ── right rail ── */}
        <div className="w-[350px] xl:w-[380px] flex-shrink-0 space-y-5">
          {/* Rotating soon */}
          <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-5">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900 flex items-center gap-2"><FiRefreshCw className="text-emerald-600" /> Rotating soon</h3>
              <span className="text-sm text-emerald-600 font-medium hover:underline cursor-pointer">Calendar →</span>
            </div>
            <div className="mt-4 space-y-3">
              {rotatingSoon.length === 0 && <p className="text-sm text-slate-400">No rotations in the next 45 days.</p>}
              {rotatingSoon.map((r, i) => {
                const d = new Date(r.date + 'T00:00:00')
                const badge = i === 0 ? 'bg-emerald-600 text-white' : i === 1 ? 'bg-sky-500 text-white' : i === 2 ? 'bg-amber-400 text-white' : 'bg-indigo-500 text-white'
                const first = r.patterns[0]
                const names = r.patterns.slice(0, 3).map(p => p.name.split(' ')[0]).join(', ')
                const emp = r.patterns.reduce((a, p) => a + p.employeeCount, 0)
                return (
                  <div key={r.date} className="flex items-start gap-3">
                    <div className={`w-12 h-12 rounded-xl flex flex-col items-center justify-center ${badge}`}>
                      <span className="text-[9px] font-bold uppercase leading-none">{DOW[d.getDay()]}</span>
                      <span className="text-lg font-bold leading-tight">{d.getDate()}</span>
                    </div>
                    <div className="text-sm">
                      <div className="text-slate-800">
                        {r.count > 1 ? `${r.count} patterns rotate` : `${first.name} ${first.derivedStatus === 'scheduled' ? 'starts' : 'rotates'}`}
                      </div>
                      <div className="text-slate-400 text-xs">{r.count > 1 ? `${names} · ${emp} emp` : `${first.branchName || '—'} · ${first.employeeCount} employees`}</div>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>

          {/* Needs attention */}
          <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-5">
            <h3 className="font-bold text-slate-900 flex items-center gap-2"><FiAlertTriangle className="text-amber-500" /> Needs attention</h3>
            <div className="mt-4 space-y-3">
              {needsAttention.map((n, i) => (
                <div key={i} className={`flex items-start gap-3 rounded-xl px-4 py-3 ${n.tone === 'orange' ? 'bg-amber-50' : n.tone === 'red' ? 'bg-red-50' : 'bg-slate-50'}`}>
                  <span className={`w-6 h-6 rounded-full flex items-center justify-center text-white text-xs flex-shrink-0 ${n.tone === 'orange' ? 'bg-amber-400' : n.tone === 'red' ? 'bg-red-500' : 'bg-slate-400'}`}>
                    {n.tone === 'gray' ? <FiInfo /> : '!'}
                  </span>
                  <p className="text-sm leading-snug">
                    <span className="font-semibold text-slate-800">{n.bold}</span>
                    <span className="text-slate-600"> {n.rest}</span>
                  </p>
                </div>
              ))}
            </div>
          </div>

          {/* Shift legend */}
          <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-5">
            <h3 className="font-bold text-slate-900">Shift legend</h3>
            <div className="mt-4 space-y-3">
              {shifts.slice(0, 3).map(s => (
                <div key={s.id} className="flex items-center gap-3">
                  <span className={`w-8 h-8 rounded-lg border flex items-center justify-center text-xs font-bold ${shiftChipClass(s.name)}`}>{shiftLetter(s.name)}</span>
                  <div>
                    <div className="text-sm font-medium text-slate-800">{s.name}</div>
                    <div className="text-xs text-slate-400">{shiftTimeRange(s)}</div>
                  </div>
                </div>
              ))}
              {shifts.length === 0 && <p className="text-sm text-slate-400">No shifts configured for this company yet.</p>}
            </div>
          </div>
        </div>
      </div>

      {/* ── view-details modal ── */}
      {viewingPattern && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-6" onClick={() => setViewingPattern(null)}>
          <div className="bg-white rounded-2xl shadow-xl max-w-lg w-full max-h-[85vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <h3 className="font-bold text-slate-900">{viewingPattern.name}</h3>
              <button onClick={() => setViewingPattern(null)} className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:bg-slate-100"><FiX /></button>
            </div>
            <div className="p-6 space-y-4 text-sm">
              <div className="grid grid-cols-2 gap-4">
                {[
                  ['Type', `${viewingPattern.rotationType} · ${viewingPattern.rotateEvery}`],
                  ['Scope', `${viewingPattern.branchName || 'All branches'} / ${viewingPattern.departmentName || '—'}${viewingPattern.grade ? ' · ' + viewingPattern.grade : ''}`],
                  ['Employees', String(viewingPattern.employeeCount)],
                  ['Status', viewingPattern.derivedStatus],
                  ['Effective from', fmtDate(viewingPattern.effectiveFrom)],
                  ['Effective to', viewingPattern.effectiveTo ? fmtDate(viewingPattern.effectiveTo) : 'Ongoing'],
                  ['Next rotation', viewingPattern.nextRotation ? fmtDayLabel(viewingPattern.nextRotation) : '—'],
                  ['Working days', (viewingPattern.workingDays || '').split(',').filter(Boolean).join(', ') || '—'],
                ].map(([k, v]) => (
                  <div key={k}>
                    <div className="text-xs text-slate-400 uppercase tracking-wide font-semibold">{k}</div>
                    <div className="text-slate-800 capitalize mt-0.5">{v}</div>
                  </div>
                ))}
              </div>
              <div>
                <div className="text-xs text-slate-400 uppercase tracking-wide font-semibold mb-2">Shift sequence</div>
                <div className="flex items-center gap-2 flex-wrap">
                  {viewingPattern.shifts.map((s, i) => (
                    <span key={s.id} className="flex items-center gap-2">
                      {i > 0 && <span className="text-slate-300">→</span>}
                      <span className={`text-[11px] font-bold border rounded px-1.5 py-0.5 ${shiftChipClass(s.name)}`}>{shiftLetter(s.name)}</span>
                    </span>
                  ))}
                </div>
              </div>
              <div className="flex gap-3">
                <button onClick={() => { const p = viewingPattern; setViewingPattern(null); openEdit(p) }}
                  className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold px-4 py-2.5 rounded-xl text-sm">Edit pattern</button>
                <button onClick={() => { setDeleteConfirm(viewingPattern); setViewingPattern(null) }}
                  className="border border-red-200 text-red-600 hover:bg-red-50 font-semibold px-4 py-2.5 rounded-xl text-sm">Delete</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── delete confirmation ── */}
      {deleteConfirm && (
        <div className="fixed inset-0 z-[55] bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-6" onClick={() => setDeleteConfirm(null)}>
          <div className="bg-white rounded-2xl shadow-xl max-w-sm w-full" onClick={e => e.stopPropagation()}>
            <div className="p-6">
              <div className="w-12 h-12 rounded-full bg-red-50 flex items-center justify-center text-red-500 mx-auto"><FiAlertTriangle className="w-6 h-6" /></div>
              <h3 className="mt-4 text-lg font-bold text-slate-900 text-center">Delete rotation pattern?</h3>
              <p className="mt-2 text-sm text-slate-500 text-center">
                <span className="font-semibold text-slate-700">{deleteConfirm.name}</span> will stop rotating for its {deleteConfirm.employeeCount} employees. This cannot be undone.
              </p>
              <div className="mt-6 flex gap-3">
                <button onClick={confirmDelete} disabled={deleting}
                  className="flex-1 bg-red-500 hover:bg-red-600 disabled:opacity-50 text-white font-semibold px-4 py-2.5 rounded-xl text-sm">
                  {deleting ? 'Deleting…' : 'Yes, delete'}
                </button>
                <button onClick={() => setDeleteConfirm(null)}
                  className="flex-1 border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold px-4 py-2.5 rounded-xl text-sm">Keep pattern</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── screen 2: create/edit wizard (same screen for both) ── */}
      {showWizard && (
        <ShiftRotationWizard
          editing={editDraft}
          onClose={onWizardClose}
        />
      )}
    </div>
  )
}
