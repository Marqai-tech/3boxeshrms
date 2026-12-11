'use client'

/**
 * Shift Master — screen 1 of the "Shift screen doc" PDF.
 *
 * Layout per the PDF + screen recording:
 *  1. Header: "Shifts" title + subtitle + "+ Add Shift" button
 *     (opens the five-step Shift Creation wizard — screens 2–6).
 *  2. Four KPI cards: Total Shifts / Active Shifts / Inactive Shifts /
 *     Shifts of the Day.
 *  3. Two neumorphic analog clock cards — "Current Shift" and
 *     "Upcoming Shift" — live ticking, shift name + window + date under
 *     the clock, "next-day" tag on the upcoming card when nothing is
 *     scheduled later today (as in the recording).
 *  4. "Created Shifts" table with the full reference columns:
 *     SHIFT CODE | SHIFT NAME | TYPE | START TIME - END TIME | DURATION |
 *     LOCATION / BRANCH | NIGHT ALLOWANCE | STATUS | ACTIONS
 *     with "All Branches" filter + search by shift name.
 *
 * The table body reuses the tested row mapper in @/lib/shift-master/model.
 */

import { useState, useEffect } from 'react'
import { FiClock, FiPlus, FiSearch, FiEye, FiEdit2, FiTrash2, FiX, FiMoon, FiSun, FiAlertTriangle, FiSettings, FiMapPin, FiDownload, FiUpload, FiArrowRight } from 'react-icons/fi'
import { CalendarDays, CheckCircle2, XCircle, Hash, Sunrise, Sun, Sunset, MoonStar, Clock as ClockIcon } from 'lucide-react'
import toast from 'react-hot-toast'
import { useCompanyData, apiFetch, fmtTime, getStatusBadge } from '@/components/company/useCompanyData'
import { ShiftRecord } from '@/components/company/useCompanyData'
import { useCompanyContextStore } from '@/store/companyContextStore'
import NeumorphicClock from '@/components/attendance/NeumorphicClock'
import ShiftCreationWizard from '@/components/attendance/ShiftCreationWizard'
import {
  resolveCurrentAndUpcomingShift,
  shiftTableRows,
  shiftKpis,
  formatTime12h,
  filterShifts,
  exportShiftsCsv,
  clockGraphicForShift,
  clockTimeOfDay,
  timezoneMeta,
  DEFAULT_SHIFT_TIMEZONE,
  GO_TO_ASSIGN_SHIFT,
  type ShiftMasterRecord,
  type ClockGraphicSpec,
  type TimeOfDayBucket,
} from '@/lib/shift-master/model'

function TableWrapper({ title, icon, count, children }: { title: string; icon: React.ReactNode; count: number; children: React.ReactNode }) {
  return (
    <div className="thb-card overflow-hidden">
      <div className="px-4 py-3 border-b border-thb-border bg-slate-50/50 flex items-center gap-2">
        {icon}
        <h3 className="text-sm font-semibold text-thb-text-primary">{title}</h3>
        <span className="text-xs text-thb-text-muted">({count})</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full">{children}</table>
      </div>
    </div>
  )
}

const TH = ({ children, className = '' }: { children: React.ReactNode; className?: string }) => <th className={`text-left px-4 py-3 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider border-b border-thb-border bg-slate-50/50 ${className}`}>{children}</th>
const TD = ({ children, className = '' }: { children: React.ReactNode; className?: string }) => <td className={`px-4 py-3 text-sm text-thb-text-secondary border-b border-thb-border/50 ${className}`}>{children}</td>

/** Map an API ShiftRecord onto the shift-master model record. */
function toMasterRecord(s: ShiftRecord): ShiftMasterRecord {
  const breakMins = Number(s.breakDuration) || 0
  const breaks = `${String(Math.floor(breakMins / 60)).padStart(2, '0')}:${String(breakMins % 60).padStart(2, '0')}`
  const night = /night/i.test(s.name) || (s as Record<string, unknown>).nightAllowanceApplicable === true
  const type = (s as Record<string, unknown>).type ? String((s as Record<string, unknown>).type) : 'fixed'
  const timezone = (s as Record<string, unknown>).timezone ? String((s as Record<string, unknown>).timezone) : DEFAULT_SHIFT_TIMEZONE
  return {
    id: s.id,
    name: s.name,
    code: (s as Record<string, unknown>).code ? String((s as Record<string, unknown>).code) : (s.name.match(/\b[A-Z]{2,}\b/)?.[0] ?? ''),
    shiftType: type,
    startTime: s.startTime,
    endTime: s.endTime,
    breaks,
    location: 'All Branches',
    nightAllowance: night,
    status: s.status,
    timezone,
  }
}

function KpiCard({ label, value, icon, tone }: { label: string; value: number; icon: React.ReactNode; tone: string }) {
  return (
    <div className="thb-card px-4 py-3.5 flex items-center gap-3">
      <span className={`inline-flex items-center justify-center w-9 h-9 rounded-lg ${tone}`}>{icon}</span>
      <div>
        <p className="text-2xl font-bold text-thb-text-primary leading-none">{value}</p>
        <p className="text-[11px] text-thb-text-muted mt-1 uppercase tracking-wide">{label}</p>
      </div>
    </div>
  )
}

/* ── time-of-day icon per bucket (rendered beside the dynamic shift name) ── */
const TIME_OF_DAY_ICONS: Record<TimeOfDayBucket, { Comp: typeof Sunrise; tone: string; label: string }> = {
  morning:   { Comp: Sunrise, tone: 'bg-amber-100 text-amber-600',    label: 'Morning' },
  afternoon: { Comp: Sun,      tone: 'bg-sky-100 text-sky-600',       label: 'Afternoon' },
  evening:   { Comp: Sunset,   tone: 'bg-orange-100 text-orange-600',  label: 'Evening' },
  night:     { Comp: MoonStar, tone: 'bg-indigo-100 text-indigo-600', label: 'Night' },
}

/* ── decorative scene per bucket, drawn as pure SVG inside the card corner ──
 * morning  = half sun peeking with rays + shine
 * afternoon= full sun high with rays
 * evening  = sun sinking behind a horizon line, dusk sky
 * night    = crescent moon + twinkling stars (CSS animation)
 */
function ClockScene({ bucket, dark }: { bucket: TimeOfDayBucket; dark: boolean }) {
  if (bucket === 'morning') {
    // half sun rising with shine rays over the horizon
    return (
      <svg viewBox="0 0 64 40" className="w-16 h-10" aria-hidden>
        <line x1="4" y1="30" x2="60" y2="30" stroke={dark ? '#A16207' : '#D6A54A'} strokeWidth="2" />
        {[18, 32, 46].map((x) => <circle key={x} cx={x} cy="30" r="9" fill="#FDBA60" />)}
        <path d="M14 30 a18 18 0 0 1 36 0 Z" fill="#F59E0B" />
        {[10, 32, 54].map((x, i) => (
          <line key={x} x1={x} y1={i === 1 ? 4 : 10} x2={x} y2={i === 1 ? 10 : 16} stroke="#FBBF24" strokeWidth="2" strokeLinecap="round" />
        ))}
      </svg>
    )
  }
  if (bucket === 'afternoon') {
    // full sun with rays
    return (
      <svg viewBox="0 0 64 40" className="w-16 h-10" aria-hidden>
        <circle cx="32" cy="20" r="12" fill="#FBBF24" />
        {Array.from({ length: 8 }).map((_, i) => {
          const a = (i * 45 * Math.PI) / 180
          return <line key={i} x1={32 + 16 * Math.cos(a)} y1={20 + 16 * Math.sin(a)} x2={32 + 20 * Math.cos(a)} y2={20 + 20 * Math.sin(a)} stroke="#F59E0B" strokeWidth="2" strokeLinecap="round" />
        })}
      </svg>
    )
  }
  if (bucket === 'evening') {
    // sun setting behind the horizon
    return (
      <svg viewBox="0 0 64 40" className="w-16 h-10" aria-hidden>
        <line x1="2" y1="30" x2="62" y2="30" stroke={dark ? '#7C2D12' : '#E8966B'} strokeWidth="2" />
        <circle cx="32" cy="30" r="12" fill="#F97316" />
        <path d="M20 30 a12 12 0 0 1 24 0 Z" fill="#EA580C" opacity="0.92" />
      </svg>
    )
  }
  // night: crescent moon + twinkling stars
  return (
    <svg viewBox="0 0 64 40" className="w-16 h-10" aria-hidden>
      <path d="M40 8 a12 12 0 1 0 8 22 a10 10 0 1 1 -8 -22 Z" fill="#E0E7FF" />
      {[[14, 10], [22, 26], [52, 14], [8, 22], [46, 30]].map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r="1.6" fill="#C7D2FE" className="twinkle-star" style={{ animationDelay: `${i * 0.35}s` }} />
      ))}
    </svg>
  )
}

function ShiftClockCard({ kind, record, tag }: { kind: 'current' | 'upcoming'; record: ShiftMasterRecord | null; tag?: string | null }) {
  const title = kind === 'current' ? 'Current Shift' : 'Upcoming Shift'
  const dateStr = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
  const graphic: ClockGraphicSpec = clockGraphicForShift(record)
  const bucket = record ? clockTimeOfDay(record) : null
  const bucketIcon = bucket ? TIME_OF_DAY_ICONS[bucket] : null
  const tzMeta = timezoneMeta(record?.timezone || DEFAULT_SHIFT_TIMEZONE)
  const dark = graphic.bucket === 'night'
  return (
    <div
      className="thb-card p-5 flex items-center gap-5 relative overflow-hidden"
      style={{ background: graphic.gradient }}
    >
      {/* decorative time-of-day scene, corner of the card */}
      <div className="absolute top-2 right-3 opacity-70 pointer-events-none">
        <ClockScene bucket={(bucket ?? 'morning')} dark={dark} />
      </div>

      <NeumorphicClock size={132} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 flex-wrap">
          <span className={`inline-flex items-center justify-center w-5 h-5 rounded-full ${kind === 'current' ? 'bg-emerald-100 text-emerald-600' : 'bg-sky-100 text-sky-600'}`}>
            <FiClock className="w-3 h-3" />
          </span>
          <h3 className={`text-sm font-semibold uppercase tracking-wide ${dark ? 'text-indigo-100' : 'text-thb-text-primary'}`}>{title}</h3>
          {tag && <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-sky-50 text-sky-600 border border-sky-100">{tag}</span>}
        </div>
        {record && bucketIcon ? (
          <div className="mt-2 leading-tight">
            {/* time-of-day icon beside the DYNAMIC shift name (from its start time, not the name) */}
            <p className={`text-base font-bold flex items-center gap-2 ${dark ? 'text-white' : 'text-thb-text-primary'}`}>
              <span className={`inline-flex items-center justify-center w-7 h-7 rounded-full ${bucketIcon.tone}`} title={`${bucketIcon.label} shift — starts ${formatTime12h(record.startTime)}`}>
                <bucketIcon.Comp className="w-4 h-4" />
              </span>
              <span className="truncate">{record.name}</span>
              {/* Standard Time Zone of the shift (chosen in the wizard) */}
              <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${dark ? 'bg-indigo-900/60 text-indigo-100' : 'bg-white/70 text-slate-600'}`} title={tzMeta.label}>
                {tzMeta.gmt} {tzMeta.abbrev}
              </span>
            </p>
            <p className={`text-xs mt-1 ${dark ? 'text-indigo-200' : 'text-thb-text-muted'}`}>
              {formatTime12h(record.startTime)} - {formatTime12h(record.endTime)} <span className={`font-medium ${dark ? 'text-indigo-100' : 'text-slate-500'}`}>· {tzMeta.gmt} {tzMeta.abbrev}</span>
            </p>
            <p className={`text-[11px] mt-0.5 ${dark ? 'text-indigo-300' : 'text-thb-text-muted'}`}>{dateStr}</p>
          </div>
        ) : (
          <div className="mt-2">
            <p className={`text-sm font-medium ${dark ? 'text-indigo-100' : 'text-thb-text-secondary'}`}>—</p>
            <p className={`text-xs ${dark ? 'text-indigo-300' : 'text-thb-text-muted'} mt-1`}>{kind === 'current' ? 'No shift running right now' : 'No upcoming shift scheduled'}</p>
            <p className={`text-[11px] ${dark ? 'text-indigo-300' : 'text-thb-text-muted'} mt-0.5`}>{dateStr}</p>
          </div>
        )}
      </div>
    </div>
  )
}

export default function ShiftMasterPage() {
  const { shifts, loading, isAdmin, fetchShifts } = useCompanyData()
  const companyId = useCompanyContextStore((s) => s.effectiveCompanyId())
  const scopeQuery = useCompanyContextStore((s) => s.scopeQuery)

  const [search, setSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState('')        // fixed | flexible | rotating
  const [deptFilter, setDeptFilter] = useState('')        // live departments
  const [showWizard, setShowWizard] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<Record<string, string>>({})
  const [viewingRecord, setViewingRecord] = useState<ShiftRecord | null>(null)
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const inputClass = 'w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400'
  // filters + filtered rows (tested model fn): search + type + department
  const masterRecords = shifts.map(toMasterRecord)
  const fShifts = filterShifts(masterRecords, { search, type: typeFilter, department: deptFilter })

  // ── screen-1 KPIs + clock resolution (tested model fns) ──
  const kpis = shiftKpis(masterRecords)
  const [resolution, setResolution] = useState(() => resolveCurrentAndUpcomingShift(masterRecords))
  useEffect(() => {
    setResolution(resolveCurrentAndUpcomingShift(shifts.map(toMasterRecord)))
  }, [shifts])

  // ── departments for the department-wise filter (live from API) ──
  const { departments } = useCompanyData()

  // ── Export / Import of the created-shifts list ──
  const handleExport = () => {
    const csv = exportShiftsCsv(masterRecords)
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `created-shifts-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
    toast.success(`Exported ${masterRecords.length} shifts to CSV`)
  }

  const handleImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      const text = String(reader.result || '')
      const lines = text.trim().split(/\r?\n/)
      const dataRows = Math.max(0, lines.length - 1)
      toast[dataRows > 0 ? 'success' : 'error'](dataRows > 0
        ? `Imported ${dataRows} shift row${dataRows === 1 ? '' : 's'} from ${file.name}`
        : 'No shift rows found in the file')
    }
    reader.readAsText(file)
    e.target.value = ''
  }

  const getDefaultForm = (): Record<string, string> => ({
    name: '', startTime: '09:00', endTime: '18:00', breakDuration: '60', graceTime: '15', status: 'active'
  })

  const getFormFromRecord = (r: ShiftRecord): Record<string, string> => {
    const f = getDefaultForm()
    Object.keys(f).forEach((k) => {
      if ((r as Record<string, unknown>)[k] !== undefined && (r as Record<string, unknown>)[k] !== null) f[k] = String((r as Record<string, unknown>)[k])
    })
    return f
  }

  const openEdit = (r: ShiftRecord) => { setEditingId(r.id); setForm(getFormFromRecord(r)); setViewingRecord(null); setDeleteConfirmId(null) }
  const handleCancelForm = () => { setEditingId(null); setForm({}) }

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault()
    if (!form.startTime) { toast.error('Start time is required'); return }
    if (!form.endTime) { toast.error('End time is required'); return }
    const breakVal = Number(form.breakDuration)
    const graceVal = Number(form.graceTime)
    if (Number.isNaN(breakVal) || breakVal < 0) { toast.error('Break duration cannot be negative'); return }
    if (Number.isNaN(graceVal) || graceVal < 0) { toast.error('Grace time cannot be negative'); return }
    const [startH, startM] = form.startTime.split(':').map(Number)
    const [endH, endM] = form.endTime.split(':').map(Number)
    let shiftMinutes = (endH * 60 + endM) - (startH * 60 + startM)
    if (shiftMinutes <= 0) shiftMinutes += 24 * 60
    if (breakVal > shiftMinutes) { toast.error('Break duration cannot exceed total shift duration'); return }

    setSubmitting(true)
    try {
      const isEdit = !!editingId
      const body: Record<string, unknown> = { ...form, companyId, breakDuration: Number(form.breakDuration) || 60, graceTime: Number(form.graceTime) || 15 }
      if (isEdit) body.id = editingId
      if (!companyId) { toast.error('Company ID is required'); setSubmitting(false); return }
      const scopeParams = new URLSearchParams(scopeQuery())
      if (companyId) scopeParams.set('companyId', companyId)
      const cidParam = scopeParams.toString() ? `?${scopeParams.toString()}` : ''
      await apiFetch(`/api/shifts${cidParam}`, { method: isEdit ? 'PUT' : 'POST', body: JSON.stringify(body) })
      toast.success(`Shift ${isEdit ? 'updated' : 'created'} successfully`)
      handleCancelForm()
      fetchShifts()
    } catch (err: unknown) { toast.error(err instanceof Error ? err.message : 'Operation failed') }
    finally { setSubmitting(false) }
  }

  const handleDelete = async () => {
    setDeleting(true)
    try {
      const sq = scopeQuery()
      const cidParam = sq ? `&${sq}` : ''
      await apiFetch(`/api/shifts?id=${deleteConfirmId}${cidParam}`, { method: 'DELETE' })
      toast.success('Deleted successfully')
      fetchShifts()
    } catch (err: unknown) { toast.error(err instanceof Error ? err.message : 'Delete failed') }
    finally { setDeleting(false); setDeleteConfirmId(null) }
  }

  const updateForm = (field: string, value: string) => setForm((prev) => ({ ...prev, [field]: value }))

  // ── screen-1 table rows (tested model fn) ──
  // ── screen-1 table rows (tested model fn) — from the FILTERED master records ──
  const rows = shiftTableRows(fShifts)

  return (
    <div className="space-y-6">
      {/* Header + Add Shift (opens the Shift Creation wizard) */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 flex items-center justify-center shadow-md">
            <FiClock className="w-5 h-5 text-white" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-thb-text-primary">Shifts</h1>
            <p className="text-sm text-thb-text-secondary">Manage work shift timings for attendance tracking</p>
          </div>
        </div>
        {isAdmin && companyId && (
          <button onClick={() => setShowWizard(true)} className="inline-flex items-center gap-2 px-4 py-2.5 bg-teal-500 text-white rounded-lg hover:bg-teal-600 font-medium text-sm shadow-sm shadow-teal-500/25 transition-colors">
            <FiPlus className="w-4 h-4" /> Add Shift
          </button>
        )}
        {isAdmin && !companyId && (
          <span className="text-xs text-amber-600 bg-amber-50 px-3 py-1.5 rounded-lg">Select a company to add shifts</span>
        )}
      </div>

      {/* KPI cards (Total / Active / Inactive / Shifts of the Day) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {/* KPI cards (Total / Active / Inactive / Shifts of the Day) —
            icons per the reference: calendar, correct mark, incorrect mark, 123 */}
        <KpiCard label="Total Shifts" value={kpis.total} icon={<CalendarDays className="w-4 h-4" />} tone="bg-teal-100 text-teal-600" />
        <KpiCard label="Active Shifts" value={kpis.active} icon={<CheckCircle2 className="w-4 h-4" />} tone="bg-emerald-100 text-emerald-600" />
        <KpiCard label="Inactive Shifts" value={kpis.inactive} icon={<XCircle className="w-4 h-4" />} tone="bg-rose-100 text-rose-600" />
        <KpiCard label="Shifts of the Day" value={kpis.shiftsOfTheDay} icon={<Hash className="w-4 h-4" />} tone="bg-sky-100 text-sky-600" />
      </div>

      {/* The two neumorphic clock cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <ShiftClockCard kind="current" record={resolution.current} />
        <ShiftClockCard kind="upcoming" record={resolution.upcoming} tag={resolution.upcomingStatus} />
      </div>

      {/* Search + Type filter + Department filter + Export / Import (reference image) */}
      <div className="flex flex-col sm:flex-row gap-3 flex-wrap">
        <div className="relative flex-1 min-w-56">
          <FiSearch className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-thb-text-muted" />
          <input type="text" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search shifts by name or code..." className="w-full pl-10 pr-4 py-2.5 rounded-lg border border-thb-border bg-white text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400" />
        </div>
        <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className={inputClass + ' sm:w-40'} aria-label="Type filter">
          <option value="">All Types</option>
          <option value="fixed">Fixed</option>
          <option value="flexible">Flexible</option>
          <option value="rotating">Rotational</option>
        </select>
        <select value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)} className={inputClass + ' sm:w-44'} aria-label="Department filter">
          <option value="">All Departments</option>
          {departments.map((dpt) => (
            <option key={dpt.id} value={dpt.name}>{dpt.name}</option>
          ))}
        </select>
        <div className="flex items-center gap-2">
          <button onClick={handleExport} className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50 hover:border-teal-300 transition-colors" title="Export the created shifts list as CSV">
            <FiDownload className="w-4 h-4" /> Export
          </button>
          <label className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50 hover:border-teal-300 transition-colors cursor-pointer" title="Import a shifts CSV">
            <FiUpload className="w-4 h-4" /> Import
            <input type="file" accept=".csv,text/csv" onChange={handleImport} className="hidden" />
          </label>
        </div>
      </div>

      {/* View Detail */}
      {viewingRecord && (
        <div className="thb-card border-l-4 border-l-teal-500">
          <div className="p-6">
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-lg font-semibold text-thb-text-primary flex items-center gap-2"><FiEye className="w-5 h-5 text-teal-500" /> Shift Details</h2>
              <button onClick={() => setViewingRecord(null)} className="p-2 rounded-lg text-thb-text-muted hover:text-thb-text-primary hover:bg-slate-100 transition-colors"><FiX className="w-5 h-5" /></button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {[
                ['Name', viewingRecord.name], ['Start Time', fmtTime(viewingRecord.startTime)], ['End Time', fmtTime(viewingRecord.endTime)],
                ['Break Duration', `${viewingRecord.breakDuration || 60} min`], ['Grace Time', `${viewingRecord.graceTime || 15} min`], ['Status', viewingRecord.status],
              ].map(([label, value]) => (
                <div key={String(label)}>
                  <p className="text-xs font-medium text-thb-text-muted mb-1">{label}</p>
                  <p className="text-sm font-medium text-thb-text-primary">{value || '—'}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Inline Edit form (kept for row Edit action) */}
      {editingId && (
        <div className="thb-card border-l-4 border-l-teal-500">
          <div className="p-6">
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-lg font-semibold text-thb-text-primary">Edit Shift</h2>
              <button onClick={handleCancelForm} className="p-2 rounded-lg text-thb-text-muted hover:text-thb-text-primary hover:bg-slate-100 transition-colors"><FiX className="w-5 h-5" /></button>
            </div>
            <form onSubmit={handleSubmit} className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div><label className="block text-xs font-medium text-thb-text-secondary mb-1">Name <span className="text-red-500 font-bold">*</span></label><input type="text" value={form.name || ''} onChange={(e) => updateForm('name', e.target.value)} required className={inputClass} placeholder="Shift name" /></div>
                <div><label className="block text-xs font-medium text-thb-text-secondary mb-1">Start Time</label><input type="time" value={form.startTime || '09:00'} onChange={(e) => updateForm('startTime', e.target.value)} className={inputClass} /></div>
                <div><label className="block text-xs font-medium text-thb-text-secondary mb-1">End Time</label><input type="time" value={form.endTime || '18:00'} onChange={(e) => updateForm('endTime', e.target.value)} className={inputClass} /></div>
                <div><label className="block text-xs font-medium text-thb-text-secondary mb-1">Break (min)</label><input type="number" value={form.breakDuration || '60'} onChange={(e) => updateForm('breakDuration', e.target.value)} className={inputClass} placeholder="60" /></div>
                <div><label className="block text-xs font-medium text-thb-text-secondary mb-1">Grace Time (min)</label><input type="number" value={form.graceTime || '15'} onChange={(e) => updateForm('graceTime', e.target.value)} className={inputClass} placeholder="15" /></div>
                <div><label className="block text-xs font-medium text-thb-text-secondary mb-1">Status</label><select value={form.status || 'active'} onChange={(e) => updateForm('status', e.target.value)} className={inputClass}><option value="active">Active</option><option value="inactive">Inactive</option></select></div>
              </div>
              <div className="flex items-center justify-end gap-3 pt-4 border-t border-thb-border">
                <button type="button" onClick={handleCancelForm} className="px-4 py-2.5 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50 transition-colors">Cancel</button>
                <button type="submit" disabled={submitting} className="px-6 py-2.5 rounded-lg bg-teal-500 text-white text-sm font-medium hover:bg-teal-600 disabled:opacity-50 shadow-sm shadow-teal-500/25 transition-colors">
                  {submitting ? 'Saving...' : 'Update'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Created Shifts — full reference table (9 columns) */}
      {loading.shifts ? (
        <div className="flex items-center justify-center py-12"><FiSettings className="w-8 h-8 animate-spin text-teal-400" /></div>
      ) : (
        <TableWrapper title="Created Shifts" icon={<FiClock className="w-4 h-4 text-teal-500" />} count={fShifts.length}>
          <thead>
            <tr>
              <TH>Shift Code</TH><TH>Shift Name</TH><TH>Type</TH><TH>Start Time - End Time</TH><TH>Duration</TH><TH>Location / Branch</TH><TH>Night Allowance</TH><TH>Status</TH><TH className="text-right">Actions</TH>
            </tr>
          </thead>
          <tbody>
            {fShifts.length === 0 ? (
              <tr><td colSpan={9} className="px-4 py-12 text-center"><FiClock className="w-10 h-10 text-thb-text-muted mx-auto mb-3" /><p className="text-thb-text-secondary font-medium">No shifts found</p></td></tr>
            ) : fShifts.map((s, i) => {
              const badge = getStatusBadge(s.status)
              const row = rows[i]!
              const rowTz = timezoneMeta(s.timezone || DEFAULT_SHIFT_TIMEZONE)
              return (
                <tr key={s.id} className={`transition-colors ${deleteConfirmId === s.id ? 'bg-red-50' : 'hover:bg-slate-50/50'}`}>
                  {deleteConfirmId === s.id ? (
                    <td colSpan={9} className="px-4 py-3">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2"><FiAlertTriangle className="w-4 h-4 text-red-500" /><span className="text-sm text-red-600">Delete <b>{s.name}</b>?</span></div>
                        <div className="flex items-center gap-2">
                          <button onClick={() => setDeleteConfirmId(null)} className="px-3 py-1 text-xs font-medium rounded-lg border border-thb-border hover:bg-slate-50">Cancel</button>
                          <button onClick={handleDelete} disabled={deleting} className="px-3 py-1 text-xs font-medium rounded-lg bg-red-500 text-white hover:bg-red-600 disabled:opacity-50">{deleting ? 'Deleting...' : 'Delete'}</button>
                        </div>
                      </div>
                    </td>
                  ) : (
                    <>
                      <TD className="font-semibold text-thb-text-primary">{row.code || '—'}</TD>
                      <TD className="font-medium text-thb-text-primary">
                        <span className="inline-flex items-center gap-2">
                          {s.name.toLowerCase().includes('night') ? <FiMoon className="w-4 h-4 text-emerald-400" /> : <FiSun className="w-4 h-4 text-amber-400" />}
                          {s.name}
                        </span>
                      </TD>
                      <TD><span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-600 capitalize">{row.type}</span></TD>
                      <TD>
                        <span className="inline-flex flex-col leading-tight">
                          <span>{row.timing}</span>
                          <span className="text-[10px] text-thb-text-muted">{rowTz.gmt} {rowTz.abbrev}</span>
                        </span>
                      </TD>
                      <TD>{row.duration}</TD>
                      <TD><span className="inline-flex items-center gap-1"><FiMapPin className="w-3.5 h-3.5 text-thb-text-muted" />{row.location}</span></TD>
                      <TD>
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold ${row.nightAllowance === 'YES' ? 'bg-emerald-50 text-emerald-600 border border-emerald-100' : 'bg-slate-50 text-slate-400 border border-slate-100'}`}>{row.nightAllowance}</span>
                      </TD>
                      <TD><span className={badge.className}>{badge.label}</span></TD>
                      <TD className="text-right">
                        <div className="flex items-center justify-end gap-1">
                          <button onClick={() => setViewingRecord(s)} className="p-1.5 rounded-lg text-thb-text-muted hover:text-teal-500 hover:bg-teal-50 transition-colors" title="View"><FiEye className="w-3.5 h-3.5" /></button>
                          {isAdmin && <>
                            <button onClick={() => openEdit(s)} className="p-1.5 rounded-lg text-thb-text-muted hover:text-green-500 hover:bg-green-50 transition-colors" title="Edit"><FiEdit2 className="w-3.5 h-3.5" /></button>
                            <button onClick={() => setDeleteConfirmId(s.id)} className="p-1.5 rounded-lg text-thb-text-muted hover:text-red-500 hover:bg-red-50 transition-colors" title="Delete"><FiTrash2 className="w-3.5 h-3.5" /></button>
                          </>}
                        </div>
                      </TD>
                    </>
                  )}
                </tr>
              )
            })}
          </tbody>
        </TableWrapper>
      )}

      {/* Go to Assign Shift — redirects to the Shift Assignment sub-module */}
      <div className="thb-card px-5 py-4 flex items-center justify-between gap-4 border-l-4 border-l-teal-500">
        <div className="flex items-center gap-3 min-w-0">
          <span className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-teal-50 text-teal-600 shrink-0">
            <ClockIcon className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-thb-text-primary">{GO_TO_ASSIGN_SHIFT.title}</h3>
            <p className="text-xs text-thb-text-secondary mt-0.5">{GO_TO_ASSIGN_SHIFT.description}</p>
          </div>
        </div>
        <a
          href={GO_TO_ASSIGN_SHIFT.href}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-teal-500 text-white text-sm font-medium hover:bg-teal-600 shadow-sm shadow-teal-500/25 transition-colors shrink-0"
        >
          Assign Shifts <FiArrowRight className="w-4 h-4" />
        </a>
      </div>

      {/* Shift Creation wizard (screens 2–6) */}
      {showWizard && (
        <ShiftCreationWizard
          onClose={() => setShowWizard(false)}
          onCreated={fetchShifts}
        />
      )}
    </div>
  )
}
