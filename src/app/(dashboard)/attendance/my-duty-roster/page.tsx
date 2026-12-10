'use client'

/**
 * Duty Roster — employee self-service screen (Attendance module).
 *
 * Built exactly per the uploaded reference screens:
 *   • header: title "Duty Roster" + subtitle, Week/Month segmented toggle,
 *     "Add to calendar" outlined button
 *   • dark-green hero: TODAY · weekday, date / shift name / time range · hrs
 *     pills (location, break window), checked-in pill, 6AM..10PM timeline
 *     with completed + break + remaining segments, Now marker, legend,
 *     circular "left today" gauge
 *   • "This week" card: ‹ › week nav, 7 day-cards (shift chips, worked hrs,
 *     TODAY / Swap-pending / Approved badges, leave & week-off cards),
 *     right rail stats (hrs scheduled / working days / leave / week-off)
 *   • bottom 3 panels: Shift details (+ grace & late-marks meter),
 *     Quick actions (6 tiles + pending request banner), Important info
 *     (announcements + View all →)
 *
 * Data: GET /api/attendance/my-duty-roster?week=YYYY-MM-DD
 * CRUD: POST / PUT / DELETE on the same route for shift-change requests
 * (Request shift change tile → modal → submit; pending banner → cancel).
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import toast from 'react-hot-toast'
import {
  FiAlertCircle, FiBell, FiCalendar, FiCheck, FiCheckCircle, FiChevronLeft, FiChevronRight,
  FiClock, FiDownload, FiFileText, FiInfo, FiMapPin, FiMoon, FiRefreshCw, FiSend,
  FiSun, FiTrendingUp, FiUserCheck, FiX, FiZap, FiRepeat,
} from 'react-icons/fi'
import { apiFetch } from '@/components/company/useCompanyData'

/* ── types (mirror the API payload) ── */

interface ShiftMini { id: string; name: string; startTime: string; endTime: string }
interface DayCard {
  date: string; dayLabel: string; dow: number;
  kind: 'shift' | 'leave' | 'week-off'; leaveName: string | null;
  isToday: boolean;
  shift: { id: string; name: string; startTime: string; endTime: string } | null;
  durationMin: number; workedMin: number | null; inProgress: boolean;
  checkIn: string | null; checkOut: string | null; attendanceStatus: string | null;
}
interface PendingRequest {
  id: string; type: string; date: string | null; status: string;
  fromShiftName: string | null; toShiftName: string | null;
  reason: string | null; createdAt: string | null;
}
interface Announcement {
  id: string; title: string; content: string; priority: string; publishedAt: string | null;
}
interface Hero {
  date: string;
  shift: { id: string; name: string; startTime: string; endTime: string; breakDuration: number; graceTime: number } | null;
  source: 'roster' | 'policy-default' | null;
  checkIn: string | null; checkOut: string | null; onTime: boolean;
  leftTodayMin: number;
  breakWindow: { start: string; end: string; name: string } | null;
  location: string;
  lateCount: number; lateCountCap: number; graceMinutes: number;
}
interface RosterData {
  viewer: { employeeId: string | null; employeeName: string; employeeCode?: string; role: string }
  hasEmployeeRecord: boolean;
  today: string; days: string[]; monday: string;
  hero: Hero | null;
  weekCards: DayCard[];
  stats: { scheduledHours: number; workingDays: number; leaveDays: number; weekOffDays: number }
  shiftDetails: { shiftType: string; startEnd: string; breakDuration: number; location: string; weekOffPattern: string; graceMinutes: number } | null
  pendingRequests: PendingRequest[]
  announcements: Announcement[]
  shifts: ShiftMini[]
  branches: { id: string; name: string }[]
}

/* ── helpers ── */

const pad2 = (n: number) => String(n).padStart(2, '0')

const hmToMinutes = (hm: string) => {
  const [h, m] = hm.split(':').map(Number); return h * 60 + m
}

const fmt12 = (hm: string) => {
  const [h, m] = hm.split(':').map(Number)
  const ampm = h >= 12 ? 'PM' : 'AM'
  return `${h % 12 || 12}:${pad2(m)} ${ampm}`
}

const fmtDur = (mins: number) => {
  const h = Math.floor(mins / 60); const m = Math.round(mins % 60)
  return m ? `${h}h ${pad2(m)}m` : `${h}h`
}

const fmtRange = (start: string, end: string) => {
  // "09:30 – 18:30" (24h card form) — hero shows 12h form
  return `${start} – ${end}`
}

const dayNum = (date: string) => Number(date.slice(8, 10))
const monthShort = (date: string) => new Date(`${date}T00:00:00.000Z`).toLocaleDateString('en-IN', { month: 'short', timeZone: 'UTC' })
const monthFull = (date: string) => new Date(`${date}T00:00:00.000Z`).toLocaleDateString('en-IN', { month: 'long', timeZone: 'UTC' })
const yearOf = (date: string) => date.slice(0, 4)

const shiftWeekDay = (date: string) => {
  const wd = new Date(`${date}T00:00:00.000Z`).toLocaleDateString('en-IN', { weekday: 'long', timeZone: 'UTC' })
  return wd
}

const addDays = (key: string, delta: number) => {
  const d = new Date(`${key}T00:00:00.000Z`)
  d.setUTCDate(d.getUTCDate() + delta)
  return d.toISOString().slice(0, 10)
}

const fmtCheckIn = (iso: string | null) => {
  if (!iso) return ''
  const d = new Date(iso)
  return `Checked in ${d.getUTCHours() % 12 || 12}:${pad2(d.getUTCMinutes())} ${d.getUTCHours() >= 12 ? 'PM' : 'AM'}`
}

/* ═══════════════ page ═══════════════ */

export default function MyDutyRosterPage() {
  const todayKey = useMemo(() => new Date().toISOString().slice(0, 10), [])
  const [view, setView] = useState<'Week' | 'Month'>('Week')
  const [weekAnchor, setWeekAnchor] = useState<string>(todayKey)
  const [data, setData] = useState<RosterData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async (week: string) => {
    setLoading(true); setError('')
    try {
      const res = await apiFetch<RosterData>(`/api/attendance/my-duty-roster?week=${week}`)
      setData(res)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load duty roster')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load(weekAnchor) }, [weekAnchor, load])

  const weekLabel = data?.days?.length
    ? `${data.days[0].slice(8, 10)} – ${data.days[6].slice(8, 10)} ${monthShort(data.days[6])} ${yearOf(data.days[6])}`
    : ''
  const mondayOf = (anchor: string) => {
    const d = new Date(`${anchor}T00:00:00.000Z`)
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7))
    return d.toISOString().slice(0, 10)
  }
  const prevWeek = () => setWeekAnchor(addDays(mondayOf(weekAnchor), -7))
  const nextWeek = () => setWeekAnchor(addDays(mondayOf(weekAnchor), +7))
  const thisWeek = () => setWeekAnchor(todayKey)

  /* ── shift-change request modal state (CRUD) ── */
  const [showRequestModal, setShowRequestModal] = useState(false)
  const [reqDate, setReqDate] = useState<string>(todayKey)
  const [reqShift, setReqShift] = useState<string>('')
  const [reqReason, setReqReason] = useState<string>('')
  const [submitting, setSubmitting] = useState(false)
  const [cancelId, setCancelId] = useState<string | null>(null)

  const openRequestModal = () => {
    setReqDate(todayKey)
    setReqShift(data?.shifts?.[0]?.id || '')
    setReqReason('')
    setShowRequestModal(true)
  }

  const submitRequest = async () => {
    if (!reqShift) { toast.error('Pick a shift to request'); return }
    setSubmitting(true)
    try {
      await apiFetch('/api/attendance/my-duty-roster', {
        method: 'POST',
        body: JSON.stringify({ type: 'shift-change', date: reqDate, toShiftId: reqShift, reason: reqReason || null }),
      })
      toast.success('Shift change request submitted')
      setShowRequestModal(false)
      await load(weekAnchor)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to submit request')
    } finally { setSubmitting(false) }
  }

  const cancelRequest = async (id: string) => {
    setCancelId(id)
    try {
      await apiFetch(`/api/attendance/my-duty-roster?id=${id}`, { method: 'DELETE' })
      toast.success('Request withdrawn')
      await load(weekAnchor)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to withdraw request')
    } finally { setCancelId(null) }
  }

  /* ── month grid (Month view) ── */
  const monthCells = useMemo(() => {
    if (view !== 'Month' || !data) return [] as Array<{ date: string | null; card: DayCard | null }>
    const ym = weekAnchor.slice(0, 7)
    const [y, m] = ym.split('-').map(Number)
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate()
    const firstDow = weekdayIdx(`${ym}-01`)
    const byDate = new Map(data.weekCards.map(c => [c.date, c]))
    const cells: Array<{ date: string | null; card: DayCard | null }> = []
    for (let i = 0; i < firstDow; i++) cells.push({ date: null, card: null })
    for (let d = 1; d <= lastDay; d++) {
      const key = `${ym}-${pad2(d)}`
      cells.push({ date: key, card: byDate.get(key) || null })
    }
    return cells
  }, [view, data, weekAnchor])

  const pending = data?.pendingRequests?.filter(r => r.status === 'pending') || []
  const hero = data?.hero || null
  const nowMinutes = useMemo(() => {
    const n = new Date(); return n.getUTCHours() * 60 + n.getUTCMinutes()
  }, [])

  return (
    <div className="min-h-screen bg-[#F6F8FA]">
      {/* ══ header ══ */}
      <div className="flex flex-wrap items-start justify-between gap-4 px-6 pt-6 lg:px-8">
        <div>
          <h1 className="text-2xl font-bold text-[#0f172a]">Duty Roster</h1>
          <p className="mt-1 text-sm text-slate-500">Your shifts, leave and week-offs in one place — plan your week at a glance.</p>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex rounded-lg border border-slate-200 bg-white p-1">
            {(['Week', 'Month'] as const).map(v => (
              <button key={v}
                onClick={() => setView(v)}
                className={`rounded-md px-4 py-1.5 text-sm font-medium transition ${view === v ? 'bg-[#16a34a] text-white shadow-sm' : 'text-slate-600 hover:bg-slate-50'}`}>
                {v}
              </button>
            ))}
          </div>
          <button className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
            <FiDownload className="h-4 w-4" /> Add to calendar
          </button>
        </div>
      </div>

      {error && (
        <div className="mx-6 mt-4 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 lg:mx-8">
          <FiAlertCircle className="h-4 w-4 shrink-0" /> {error}
          <button onClick={() => load(weekAnchor)} className="ml-auto underline">Retry</button>
        </div>
      )}

      {loading && !data ? (
        <div className="flex items-center justify-center gap-2 py-24 text-sm text-slate-500">
          <FiRefreshCw className="h-4 w-4 animate-spin" /> Loading your roster…
        </div>
      ) : !data?.hasEmployeeRecord ? (
        <div className="mx-6 mt-6 rounded-xl border border-slate-200 bg-white p-8 text-center lg:mx-8">
          <p className="text-sm text-slate-600">No employee record is linked to this login, so there is no roster to show yet.</p>
        </div>
      ) : data && (
        <div className="space-y-5 px-6 pb-10 pt-5 lg:px-8">

          {/* ══════════ HERO — today's shift ══════════ */}
          {hero && hero.shift ? (
            <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#0b3d2c] via-[#0f4a35] to-[#14532d] p-6 text-white lg:p-7">
              <div className="flex flex-wrap items-start justify-between gap-6">
                <div className="min-w-[260px]">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-emerald-200">
                    Today · {shiftWeekDay(hero.date)}, {dayNum(hero.date)} {monthShort(hero.date)} {yearOf(hero.date)}
                  </p>
                  <h2 className="mt-2 text-3xl font-bold leading-tight">{hero.shift.name}</h2>
                  <p className="mt-1 text-emerald-100">
                    {fmt12(hero.shift.startTime)} – {fmt12(hero.shift.endTime)} ·&nbsp;
                    {Math.round(((() => { const s = hmToMinutes(hero.shift.startTime); const e = hmToMinutes(hero.shift.endTime); return e > s ? e - s : 1440 - s + e })()) / 60)}&nbsp;hrs
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <span className="flex items-center gap-1.5 rounded-full border border-emerald-400/40 bg-emerald-500/10 px-3 py-1 text-xs text-emerald-100">
                      <FiMapPin className="h-3.5 w-3.5" /> {hero.location}
                    </span>
                    {hero.breakWindow && (
                      <span className="flex items-center gap-1.5 rounded-full border border-emerald-400/40 bg-emerald-500/10 px-3 py-1 text-xs text-emerald-100">
                        ☕ Break {fmt12(hero.breakWindow.start)} – {fmt12(hero.breakWindow.end)}
                      </span>
                    )}
                  </div>
                  {hero.checkIn ? (
                    <span className={`mt-3 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${hero.onTime ? 'bg-emerald-500 text-white' : 'bg-amber-400 text-amber-950'}`}>
                      <FiCheckCircle className="h-3.5 w-3.5" /> {fmtCheckIn(hero.checkIn)} · {hero.onTime ? 'On time' : 'Late'}
                    </span>
                  ) : (
                    <span className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-xs font-medium text-emerald-100">
                      <FiClock className="h-3.5 w-3.5" /> Not checked in yet
                    </span>
                  )}
                </div>

                {/* gauge */}
                <div className="flex flex-col items-center">
                  <Gauge minutes={hero.leftTodayMin} />
                  <p className="mt-1 text-[11px] text-emerald-200">left today</p>
                </div>
              </div>

              {/* timeline 6AM → 10PM */}
              <Timeline
                startMin={hmToMinutes(hero.shift.startTime)}
                endMin={hmToMinutes(hero.shift.endTime)}
                breakStart={hero.breakWindow ? hmToMinutes(hero.breakWindow.start) : null}
                breakEnd={hero.breakWindow ? hmToMinutes(hero.breakWindow.end) : null}
                nowMin={nowMinutes}
              />
            </section>
          ) : (
            <section className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-600 lg:p-7">
              No shift is scheduled for today — it may be a week-off or holiday. Your week strip below shows the full picture.
            </section>
          )}

          {/* ══════════ THIS WEEK ══════════ */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 lg:p-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <h3 className="text-base font-semibold text-[#0f172a]">This week</h3>
                <button onClick={prevWeek} className="rounded-md border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50" aria-label="Previous week"><FiChevronLeft className="h-4 w-4" /></button>
                <button onClick={nextWeek} className="rounded-md border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50" aria-label="Next week"><FiChevronRight className="h-4 w-4" /></button>
                {weekAnchor.slice(0, 7) !== todayKey.slice(0, 7) && (
                  <button onClick={thisWeek} className="text-xs font-medium text-[#16a34a] underline">Back to this week</button>
                )}
              </div>
              <p className="text-sm font-medium text-slate-500">{weekLabel}</p>
              <div className="flex flex-wrap items-center gap-5 text-sm">
                <WeekStat value={`${data.stats.scheduledHours} hrs`} label="scheduled" />
                <WeekStat value={data.stats.workingDays} label="working days" />
                <WeekStat value={data.stats.leaveDays} label="leave" />
                <WeekStat value={data.stats.weekOffDays} label="week-off" />
              </div>
            </div>

            {view === 'Week' ? (
              <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
                {data.weekCards.map(c => <DayCardView key={c.date} card={c} onOpen={openRequestModal} />)}
              </div>
            ) : (
              <div className="mt-5">
                <div className="grid grid-cols-7 text-center text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                  {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => <div key={d} className="py-1">{d}</div>)}
                </div>
                <div className="grid grid-cols-7 gap-1.5">
                  {monthCells.map((cell, i) => <MonthCell key={cell.date || `empty-${i}`} cell={cell} todayKey={todayKey} monthAnchor={weekAnchor.slice(0, 7)} />)}
                </div>
              </div>
            )}
          </section>

          {/* ══════════ bottom 3 panels ══════════ */}
          <div className="grid gap-5 lg:grid-cols-3">

            {/* — Shift details — */}
            <section className="rounded-2xl border border-slate-200 bg-white p-5">
              <h3 className="flex items-center gap-2 text-base font-semibold text-[#0f172a]">
                <span className="grid h-8 w-8 place-items-center rounded-lg bg-emerald-50 text-emerald-600"><FiSun className="h-4 w-4" /></span>
                Shift details
              </h3>
              <dl className="mt-4 space-y-3 text-sm">
                {data.shiftDetails && (<>
                  <DetailRow label="Shift type" value={data.shiftDetails.shiftType} />
                  <DetailRow label="Start – End" value={`${fmt12(data.shiftDetails.startEnd.split(' – ')[0])} – ${fmt12(data.shiftDetails.startEnd.split(' – ')[1])}`} />
                  <DetailRow label="Break" value={`${Math.round(data.shiftDetails.breakDuration / 60) === data.shiftDetails.breakDuration / 60 ? data.shiftDetails.breakDuration / 60 : (data.shiftDetails.breakDuration / 60).toFixed(1)} hour${data.shiftDetails.breakDuration === 60 ? '' : 's'}`} />
                  <DetailRow label="Work location" value={data.shiftDetails.location} />
                  <DetailRow label="Week-off pattern" value={data.shiftDetails.weekOffPattern} />
                </>)}
              </dl>
              {data.shiftDetails && (
                <div className="mt-4 rounded-xl bg-emerald-50 p-4 text-xs text-emerald-900">
                  <p className="font-medium">Grace period is {data.shiftDetails.graceMinutes} min — be in by&nbsp;
                    <span className="font-bold">{fmt12(addMinutesToHm(data.shiftDetails.startEnd.split(' – ')[0], data.shiftDetails.graceMinutes))}</span>.
                  </p>
                  <p className="mt-2">Late marks this month: <span className="font-bold">{hero?.lateCount ?? 0} of {hero?.lateCountCap ?? 4}</span></p>
                  <div className="mt-2 flex gap-1.5">
                    {Array.from({ length: hero?.lateCountCap ?? 4 }).map((_, i) => (
                      <span key={i} className={`h-2.5 flex-1 rounded-full border ${i < (hero?.lateCount ?? 0) ? 'border-amber-400 bg-amber-400' : 'border-slate-300 bg-slate-100'}`} />
                    ))}
                  </div>
                </div>
              )}
            </section>

            {/* — Quick actions — */}
            <section className="rounded-2xl border border-slate-200 bg-white p-5">
              <h3 className="flex items-center gap-2 text-base font-semibold text-[#0f172a]">
                <span className="grid h-8 w-8 place-items-center rounded-lg bg-amber-50 text-amber-500"><FiZap className="h-4 w-4" /></span>
                Quick actions
              </h3>
              <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-2">
                <ActionTile icon={<FiRepeat className="h-4 w-4" />} label="Request shift change" bg="bg-emerald-50 text-emerald-600" onClick={openRequestModal} />
                <ActionTile icon={<FiUserCheck className="h-4 w-4" />} label="Swap with colleague" bg="bg-blue-50 text-blue-600" href="/attendance/my-roster" />
                <ActionTile icon={<FiCalendar className="h-4 w-4" />} label="Apply for leave" bg="bg-orange-50 text-orange-600" href="/leave/apply" />
                <ActionTile icon={<FiFileText className="h-4 w-4" />} label="View attendance" bg="bg-purple-50 text-purple-600" href="/attendance" />
                <ActionTile icon={<FiTrendingUp className="h-4 w-4" />} label="Request overtime" bg="bg-rose-50 text-rose-600" href="/attendance/overtime" />
                <ActionTile icon={<FiCalendar className="h-4 w-4" />} label="View full roster" bg="bg-teal-50 text-teal-600" href="/attendance/my-roster" />
              </div>

              {/* pending request banner (data-driven; cancel = DELETE) */}
              {pending.length > 0 && pending.slice(0, 2).map(p => (
                <div key={p.id} className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-amber-900">⏰ Shift change{p.date ? ` · ${shiftWeekDay(p.date).slice(0, 3)} ${dayNum(p.date)} ${monthShort(p.date)}` : ''}</p>
                    <span className="rounded-full bg-amber-200 px-2 py-0.5 text-[10px] font-bold tracking-wide text-amber-800">PENDING</span>
                  </div>
                  <p className="mt-1 text-xs text-amber-800">{p.fromShiftName || 'Current shift'} → {p.toShiftName || 'requested shift'} · with Line Manager</p>
                  <div className="mt-2 flex gap-2">
                    <button disabled={cancelId === p.id} onClick={() => cancelRequest(p.id)}
                      className="rounded-md border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-50">
                      {cancelId === p.id ? 'Withdrawing…' : 'Withdraw'}
                    </button>
                  </div>
                </div>
              ))}
              {pending.length === 0 && (
                <p className="mt-4 rounded-xl bg-slate-50 p-3 text-xs text-slate-500">No pending shift-change requests. Use “Request shift change” to raise one.</p>
              )}
            </section>

            {/* — Important info — */}
            <section className="rounded-2xl border border-slate-200 bg-white p-5">
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-2 text-base font-semibold text-[#0f172a]">
                  <span className="grid h-8 w-8 place-items-center rounded-lg bg-sky-50 text-sky-600"><FiBell className="h-4 w-4" /></span>
                  Important info
                </h3>
                <a href="/policies-handbook" className="text-xs font-semibold text-[#16a34a] hover:underline">View all →</a>
              </div>
              <div className="mt-4 space-y-2.5">
                {data.announcements.length === 0 && (
                  <p className="rounded-xl bg-slate-50 p-3 text-xs text-slate-500">No announcements right now.</p>
                )}
                {data.announcements.slice(0, 3).map(a => {
                  const tone = a.priority === 'urgent' ? 'amber' : a.priority === 'important' ? 'amber' : 'sky'
                  const icon = a.priority === 'urgent' ? <FiAlertCircle className="h-3.5 w-3.5" /> : a.priority === 'important' ? <FiInfo className="h-3.5 w-3.5" /> : <FiCheckCircle className="h-3.5 w-3.5" />
                  return (
                    <div key={a.id} className={`rounded-xl p-3 ${tone === 'amber' ? 'bg-amber-50' : 'bg-sky-50'}`}>
                      <div className="flex items-center gap-2">
                        <span className={`grid h-6 w-6 place-items-center rounded-full ${tone === 'amber' ? 'bg-amber-100 text-amber-600' : 'bg-sky-100 text-sky-600'}`}>{icon}</span>
                        <p className={`text-xs font-semibold ${tone === 'amber' ? 'text-amber-900' : 'text-sky-900'}`}>{a.title}</p>
                        {a.publishedAt && (
                          <span className="ml-auto text-[10px] text-slate-400">
                            {new Date(a.publishedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' })}
                          </span>
                        )}
                      </div>
                      <p className={`mt-1.5 text-xs leading-relaxed ${tone === 'amber' ? 'text-amber-800' : 'text-sky-800'}`}>{a.content}</p>
                    </div>
                  )
                })}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* ══════════ shift-change modal (POST) ══════════ */}
      {showRequestModal && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={() => setShowRequestModal(false)}>
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h4 className="text-base font-semibold text-[#0f172a]">Request shift change</h4>
              <button onClick={() => setShowRequestModal(false)} className="text-slate-400 hover:text-slate-600"><FiX className="h-4 w-4" /></button>
            </div>
            <div className="mt-4 space-y-4 text-sm">
              <label className="block">
                <span className="mb-1.5 block font-medium text-slate-600">Date</span>
                <input type="date" value={reqDate} min={todayKey}
                  onChange={e => setReqDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#16a34a] focus:outline-none" />
              </label>
              <label className="block">
                <span className="mb-1.5 block font-medium text-slate-600">Request shift</span>
                <select value={reqShift} onChange={e => setReqShift(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#16a34a] focus:outline-none">
                  <option value="">Select a shift…</option>
                  {data?.shifts.map(s => (
                    <option key={s.id} value={s.id}>{s.name} ({s.startTime} – {s.endTime})</option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1.5 block font-medium text-slate-600">Reason <span className="text-slate-400">(optional)</span></span>
                <textarea value={reqReason} onChange={e => setReqReason(e.target.value)} rows={3}
                  placeholder="Why do you need this change?"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#16a34a] focus:outline-none" />
              </label>
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <button onClick={() => setShowRequestModal(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
              <button disabled={submitting} onClick={submitRequest}
                className="flex items-center gap-2 rounded-lg bg-[#16a34a] px-4 py-2 text-sm font-semibold text-white hover:bg-[#15803d] disabled:opacity-50">
                <FiSend className="h-4 w-4" /> {submitting ? 'Submitting…' : 'Submit request'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/* ═══════════ subcomponents ═══════════ */

function weekdayIdx(key: string) {
  return (new Date(`${key}T00:00:00.000Z`).getUTCDay() + 6) % 7
}

function addMinutesToHm(hm: string, mins: number) {
  const t = hmToMinutes(hm) + mins
  return `${pad2(Math.floor((t % 1440) / 60))}:${pad2(t % 60)}`
}

function WeekStat({ value, label }: { value: string | number; label: string }) {
  return (
    <span className="flex items-baseline gap-1.5">
      <span className="text-base font-bold text-[#0f172a]">{value}</span>
      <span className="text-xs text-slate-400">{label}</span>
    </span>
  )
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between border-b border-dashed border-slate-100 pb-2 last:border-0">
      <dt className="text-slate-500">{label}</dt>
      <dd className="font-medium text-[#0f172a]">{value}</dd>
    </div>
  )
}

function ActionTile({ icon, label, bg, href, onClick }: { icon: React.ReactNode; label: string; bg: string; href?: string; onClick?: () => void }) {
  const inner = (
    <>
      <span className={`grid h-8 w-8 place-items-center rounded-lg ${bg}`}>{icon}</span>
      <span className="text-[11px] font-medium leading-tight text-slate-700">{label}</span>
    </>
  )
  const cls = 'flex flex-col items-center gap-2 rounded-xl border border-slate-100 bg-white p-3 text-center transition hover:border-slate-200 hover:shadow-sm'
  return href ? <a href={href} className={cls}>{inner}</a> : <button onClick={onClick} className={cls}>{inner}</button>
}

/** circular "left today" gauge */
function Gauge({ minutes }: { minutes: number }) {
  const capped = Math.min(minutes, 12 * 60)
  const pct = Math.max(0, Math.min(1, capped / (12 * 60)))
  const R = 34, C = 2 * Math.PI * R
  return (
    <div className="relative h-24 w-24">
      <svg viewBox="0 0 84 84" className="h-full w-full -rotate-90">
        <circle cx="42" cy="42" r={R} fill="none" stroke="rgba(255,255,255,0.15)" strokeWidth="7" />
        <circle cx="42" cy="42" r={R} fill="none" stroke="#4ade80" strokeWidth="7" strokeLinecap="round"
          strokeDasharray={`${pct * C} ${C}`} />
      </svg>
      <div className="absolute inset-0 grid place-items-center">
        <span className="text-lg font-bold">{fmtDur(minutes)}</span>
      </div>
    </div>
  )
}

/** the 6AM→10PM timeline with completed / break / shift segments + Now marker */
function Timeline({ startMin, endMin, breakStart, breakEnd, nowMin }: {
  startMin: number; endMin: number; breakStart: number | null; breakEnd: number | null; nowMin: number
}) {
  const T0 = 6 * 60   // 6 AM
  const T1 = 22 * 60  // 10 PM
  const span = T1 - T0
  const endAbs = endMin > startMin ? endMin : endMin + 1440
  const pct = (x: number) => `${Math.max(0, Math.min(100, ((x - T0) / span) * 100))}%`
  const breakPct = breakStart !== null && breakEnd !== null
    ? { left: pct(breakStart), width: `${Math.max(0, Math.min(100, ((Math.min(breakEnd, T1) - Math.max(breakStart, T0)) / span) * 100))}%` }
    : null
  const nowPct = pct(nowMin)
  const nowIn = nowMin >= T0 && nowMin <= T1
  return (
    <div className="mt-6">
      <div className="relative h-9 rounded-lg bg-white/10">
        {/* full shift bar */}
        <div className="absolute inset-y-1.5 rounded-md bg-emerald-400/90"
          style={{ left: pct(Math.max(startMin, T0)), width: `${Math.max(0, Math.min(100, ((Math.min(endAbs, T1) - Math.max(startMin, T0)) / span) * 100))}%` }} />
        {/* hatched break segment */}
        {breakPct && (
          <div className="absolute inset-y-1.5 rounded-md bg-[repeating-linear-gradient(45deg,rgba(255,255,255,0.35)_0,rgba(255,255,255,0.35)_4px,transparent_4px,transparent_8px)]"
            style={{ left: breakPct.left, width: breakPct.width }} />
        )}
        {/* completed portion (check-in → now), stops at the actual now-minute */}
        <div className="absolute inset-y-1.5 rounded-l-md bg-[#052e16]/70"
          style={{ left: pct(Math.max(startMin, T0)), width: `${Math.max(0, Math.min(100, ((Math.min(nowMin, Math.min(endAbs, T1)) - Math.max(startMin, T0)) / span) * 100))}%` }} />
        {/* now marker */}
        {nowIn && (
          <div className="absolute -top-1 bottom-[-6px] z-10 w-0.5 bg-white" style={{ left: nowPct }}>
            <span className="absolute -top-5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-white px-1.5 py-0.5 text-[9px] font-bold text-emerald-900">
              Now {String(Math.floor(nowMin / 60) % 12 || 12).padStart(2, '0')}:{pad2(nowMin % 60)} {Math.floor(nowMin / 60) >= 12 ? 'PM' : 'AM'}
            </span>
          </div>
        )}
      </div>
      <div className="mt-1.5 flex justify-between text-[10px] text-emerald-200/80">
        <span>6 AM</span><span>10 AM</span><span>2 PM</span><span>6 PM</span><span>10 PM</span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-4 text-[10px] text-emerald-100">
        <span className="flex items-center gap-1.5"><span className="h-2 w-4 rounded-sm bg-emerald-400" /> Shift</span>
        <span className="flex items-center gap-1.5"><span className="h-2 w-4 rounded-sm bg-white/30" /> Break</span>
        <span className="flex items-center gap-1.5"><span className="h-2 w-4 rounded-sm bg-[#052e16]" /> Completed</span>
      </div>
    </div>
  )
}

/** one day-card of the week strip */
function DayCardView({ card, onOpen }: { card: DayCard; onOpen: () => void }) {
  const date = card.date
  const dayN = dayNum(date)
  const monthN = monthShort(date)
  const isLeave = card.kind === 'leave'
  const isOff = card.kind === 'week-off'
  const hasSwapPending = false // reserved: shift-change approved→roster applies automatically

  const borderCls = card.isToday
    ? 'border-[#16a34a] ring-1 ring-[#16a34a]'
    : hasSwapPending
      ? 'border-amber-300'
      : isOff
        ? 'border-slate-200'
        : 'border-slate-200'

  return (
    <div className={`relative rounded-xl border ${borderCls} p-3 transition hover:shadow-sm
      ${card.isToday ? 'bg-emerald-50/60' : isOff ? 'bg-slate-50' : isLeave ? 'bg-emerald-50/40' : 'bg-white'}`}>
      {card.isToday && (
        <span className="absolute -top-2 left-1/2 -translate-x-1/2 rounded-full bg-[#16a34a] px-2 py-0.5 text-[9px] font-bold tracking-wide text-white">TODAY</span>
      )}
      <div className="flex items-center justify-between text-[11px] text-slate-400">
        <span className="font-medium text-slate-500">{card.dayLabel}</span>
        <span>{pad2(dayN)} {monthN}</span>
      </div>

      {isLeave ? (
        <div className="mt-2 text-center">
          <span className="mx-auto grid h-8 w-8 place-items-center rounded-full bg-emerald-100 text-emerald-600">🏖</span>
          <p className="mt-1.5 text-xs font-semibold text-emerald-700">On Leave</p>
          <p className="text-[10px] text-emerald-600">{card.leaveName}</p>
        </div>
      ) : isOff ? (
        <div className="mt-2 text-center">
          <span className="mx-auto grid h-8 w-8 place-items-center rounded-full bg-slate-200 text-slate-500"><FiMoon className="h-4 w-4" /></span>
          <p className="mt-1.5 text-xs font-semibold text-slate-600">Week Off</p>
          <p className="text-[10px] text-slate-400">Rest day</p>
        </div>
      ) : card.shift ? (
        <button onClick={onOpen} className="mt-2 block w-full text-left" title="Request a shift change for this day">
          <p className="text-xs font-semibold leading-tight text-[#0f172a]">{card.shift.name}</p>
          <p className="mt-0.5 text-[11px] text-slate-500">{fmtRange(card.shift.startTime, card.shift.endTime)}</p>
          <p className={`mt-1.5 text-[10px] ${card.isToday ? 'font-semibold text-emerald-600' : 'text-slate-400'}`}>
            {card.workedMin !== null ? `Worked ${fmtDur(card.workedMin)}` : card.inProgress ? 'In progress' : card.isToday ? 'Scheduled' : `${fmtDur(card.durationMin)}`}
          </p>
          {card.workedMin !== null && !card.isToday && (
            <span className="absolute right-2 top-2 grid h-4 w-4 place-items-center rounded-full bg-emerald-500 text-white"><FiCheck className="h-2.5 w-2.5" /></span>
          )}
        </button>
      ) : (
        <div className="mt-2 text-center text-[11px] text-slate-400">No shift</div>
      )}
    </div>
  )
}

/** one cell of the month view */
function MonthCell({ cell, todayKey, monthAnchor }: { cell: { date: string | null; card: DayCard | null }; todayKey: string; monthAnchor: string }) {
  if (!cell.date) return <div className="rounded-lg bg-slate-50/50" />
  const c = cell.card
  const isToday = cell.date === todayKey
  const inMonth = cell.date.slice(0, 7) === monthAnchor
  const bg = !inMonth ? 'bg-slate-50 text-slate-300'
    : c?.kind === 'week-off' ? 'bg-slate-100 text-slate-500'
    : c?.kind === 'leave' ? 'bg-emerald-50 text-emerald-700'
    : isToday ? 'bg-emerald-50 ring-1 ring-[#16a34a] text-emerald-900'
    : 'bg-white text-slate-600 hover:border-slate-300'
  return (
    <div className={`min-h-[64px] rounded-lg border border-slate-100 p-1.5 ${bg}`}>
      <p className="text-[10px] font-semibold opacity-70">{dayNum(cell.date)}</p>
      {inMonth && c && (
        <p className="mt-0.5 truncate text-[9px] font-medium leading-tight">
          {c.kind === 'leave' ? 'On Leave' : c.kind === 'week-off' ? 'Week Off' : c.shift?.name || ''}
        </p>
      )}
      {inMonth && c && c.kind === 'shift' && c.shift && (
        <p className="truncate text-[8px] text-slate-400">{c.shift.startTime}–{c.shift.endTime}</p>
      )}
    </div>
  )
}
