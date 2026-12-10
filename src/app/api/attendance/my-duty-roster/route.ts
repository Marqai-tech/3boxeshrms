/**
 * My Duty Roster API — employee self-service screen data + CRUD.
 *
 * GET    ?week=YYYY-MM-DD        → everything the uploaded "Duty Roster"
 *                                  screen needs, scoped to the CALLER's own
 *                                  employee record only:
 *                                  • hero: today's resolved shift, check-in
 *                                    status (Attendance row), break window,
 *                                    left-today duration, grace/late info
 *                                  • week strip: 7 day-cards (Mon..Sun of the
 *                                    week containing ?week / today) resolved
 *                                    through the SAME rotation math as the
 *                                    punch engine (latest assignment wins →
 *                                    roster anchor → pattern index), overlaid
 *                                    with approved leave + week-off + worked
 *                                    hours from Attendance
 *                                  • week stats (hrs scheduled / working days
 *                                    / leave / week-off) computed from the
 *                                    same rows
 *                                  • shift-details card + week-off pattern
 *                                  • pending shift-change requests (mine)
 *                                  • important info: latest active
 *                                    Announcements for the company
 *                                  • catalogue: shifts + branches (for the
 *                                    request forms)
 *
 * POST   { type: 'shift-change', toShiftId, date, reason }
 * PUT    { id, status }   → employee can cancel their OWN pending request;
 *                           admin/approver can approve/reject it
 * DELETE ?id=             → withdraw own pending request (employee) or remove
 *                           any (admin)
 *
 * Storage: a dedicated DutyRosterRequest table created on first use
 * (CREATE TABLE IF NOT EXISTS — same additive pattern as /api/shift-rotation)
 * so tenant DBs keep working without a Prisma migration. Announcements are
 * the existing shared model (companyId-scoped when present).
 *
 * The per-date shift resolution replicates loadEmployeeShiftWindows
 * (src/lib/attendance-shift.ts): latest-startDate-wins EmployeeRosterAssignment
 * → RotationalRoster anchor → (currentOffset + elapsed-days) % pattern.
 * Next.js route files cannot export shared helpers, so the math is kept in
 * sync manually with /api/attendance/duty-roster and /api/attendance/my-roster.
 */
import { requireUser, isAdminRole, parseBody, ok, fail, OPTIONS } from '@/lib/attendance-leave-api';
import { getDb } from '@/lib/tenant-db';

export { OPTIONS };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const INACTIVE_STATUSES = ['inactive', 'terminated', 'resigned'];

/* ── date helpers (UTC-midnight convention used across the attendance module) ── */

function dateKeyOf(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  const s = String(value);
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

function diffDays(fromKey: string, toKey: string): number {
  const a = new Date(`${fromKey}T00:00:00.000Z`).getTime();
  const b = new Date(`${toKey}T00:00:00.000Z`).getTime();
  return Math.round((b - a) / 86400000);
}

/** 0 = Monday … 6 = Sunday (UTC calendar day of the YYYY-MM-DD key). */
function weekdayIdx(key: string): number {
  return (new Date(`${key}T00:00:00.000Z`).getUTCDay() + 6) % 7;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/* ── roster table self-heal (kept in sync with duty-roster/my-roster APIs) ── */

let rosterTablesReady = false;

async function ensureRosterTables(db: { $executeRawUnsafe: (sql: string) => Promise<unknown> }) {
  if (rosterTablesReady) return;
  const statements = [
    `CREATE TABLE IF NOT EXISTS "RotationalRoster" (
       "id" TEXT PRIMARY KEY,
       "name" TEXT NOT NULL,
       "description" TEXT,
       "pattern" JSONB NOT NULL,
       "rotationUnit" TEXT NOT NULL DEFAULT 'week',
       "startDate" TIMESTAMP(3) NOT NULL,
       "isActive" BOOLEAN NOT NULL DEFAULT true,
       "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
       "updatedAt" TIMESTAMP(3) NOT NULL
     )`,
    `CREATE TABLE IF NOT EXISTS "EmployeeRosterAssignment" (
       "id" TEXT PRIMARY KEY,
       "employeeId" TEXT NOT NULL,
       "rosterId" TEXT NOT NULL,
       "currentOffset" INTEGER NOT NULL DEFAULT 0,
       "startDate" TIMESTAMP(3) NOT NULL,
       "endDate" TIMESTAMP(3),
       "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
       "updatedAt" TIMESTAMP(3) NOT NULL
     )`,
    `CREATE INDEX IF NOT EXISTS "EmployeeRosterAssignment_employeeId_idx" ON "EmployeeRosterAssignment"("employeeId")`,
  ];
  for (const sql of statements) await db.$executeRawUnsafe(sql);
  rosterTablesReady = true;
}

/* ── DutyRosterRequest table self-heal (new, additive) ── */

let requestTableReady = false;

async function ensureRequestTable(db: { $executeRawUnsafe: (sql: string) => Promise<unknown> }) {
  if (requestTableReady) return;
  await db.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "DutyRosterRequest" (
      "id" TEXT PRIMARY KEY,
      "employeeId" TEXT NOT NULL,
      "type" TEXT NOT NULL DEFAULT 'shift-change',
      "fromShiftId" TEXT,
      "toShiftId" TEXT,
      "date" TEXT,
      "reason" TEXT,
      "status" TEXT NOT NULL DEFAULT 'pending',
      "decisionBy" TEXT,
      "decisionNote" TEXT,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`);
  await db.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "DutyRosterRequest_employeeId_idx" ON "DutyRosterRequest"("employeeId")`
  ).catch(() => {});
  requestTableReady = true;
}

/* ── helpers ── */

function sqlLiteral(v: unknown): string {
  if (v === null || v === undefined) return 'NULL';
  return "'" + String(v).replace(/'/g, "''") + "'";
}

function cuidish(): string {
  const c = 'clx' + Math.random().toString(36).slice(2, 12).padEnd(10, '0');
  return c + Date.now().toString(36).slice(-8);
}

/** minutes since midnight for "HH:mm" */
function hmToMinutes(hm: string | null | undefined): number | null {
  if (!hm || !/^\d{1,2}:\d{2}/.test(hm)) return null;
  const [h, m] = hm.split(':').map(Number);
  return h * 60 + m;
}

/** "8h 05m" style duration label from minutes */
function fmtDur(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = Math.round(mins % 60);
  return m ? `${h}h ${pad2(m)}m` : `${h}h`;
}

/* ── the shift resolver (replica of loadEmployeeShiftWindows math) ── */

interface ShiftLite {
  id: string; name: string; code: string | null; type: string;
  startTime: string; endTime: string; crossMidnight: boolean;
  breakDuration: number; graceTime: number; location: string | null; status: string;
}

interface ResolvedShift {
  shift: ShiftLite;
  /** 'roster' when a roster assignment resolved it, 'policy-default' when the company default shift was used */
  source: 'roster' | 'policy-default';
}

async function resolveShiftForDate(
  db: Record<string, unknown>,
  employeeId: string,
  dateKey: string,
  shifts: ShiftLite[],
): Promise<ResolvedShift | null> {
  // latest-startDate-wins assignment active on dateKey
  const assignments = (await (db as { employeeRosterAssignment: { findMany: (a: unknown) => Promise<unknown[]> } }).employeeRosterAssignment.findMany({
    where: { employeeId },
  })) as Array<{ id: string; rosterId: string; currentOffset: number; startDate: Date; endDate: Date | null }>;
  const active = assignments
    .filter(a => {
      const s = dateKeyOf(a.startDate);
      const e = dateKeyOf(a.endDate);
      return s !== null && s <= dateKey && (e === null || e >= dateKey);
    })
    .sort((a, b) => diffDays(dateKeyOf(b.startDate)!, dateKeyOf(a.startDate)!));
  const chosen = active[0];
  if (!chosen) return null;

  const roster = (await (db as { rotationalRoster: { findUnique: (a: unknown) => Promise<unknown> } }).rotationalRoster.findUnique({
    where: { id: chosen.rosterId },
  })) as { pattern: unknown; rotationUnit: string; startDate: Date; isActive: boolean } | null;
  if (!roster || !roster.isActive) return null;

  const pattern = Array.isArray(roster.pattern) ? (roster.pattern as unknown[]) : [];
  if (!pattern.length) return null;

  const anchor = dateKeyOf(roster.startDate)!;
  const elapsed = Math.max(0, diffDays(anchor, dateKey));
  const idx = ((chosen.currentOffset + elapsed) % pattern.length + pattern.length) % pattern.length;
  const shiftId = pattern[idx];
  const shift = shifts.find(s => s.id === shiftId);
  if (!shift) return null;
  return { shift, source: 'roster' };
}

/* ═══════════════ GET — the whole screen payload ═══════════════ */

export async function GET(request: Request) {
  const db = await getDb(request);
  const { user, response } = await requireUser(request);
  if (!user) return response;

  try {
    await ensureRosterTables(db);
    await ensureRequestTable(db);

    const url = new URL(request.url);
    const todayKey = new Date().toISOString().slice(0, 10);
    const anchor = url.searchParams.get('week') || todayKey;
    if (!DATE_RE.test(anchor)) return fail('week must be YYYY-MM-DD', 422);

    // Monday..Sunday of the week containing the anchor
    const monday = (() => {
      const d = new Date(`${anchor}T00:00:00.000Z`);
      d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
      return d.toISOString().slice(0, 10);
    })();
    const weekDays: string[] = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(`${monday}T00:00:00.000Z`);
      d.setUTCDate(d.getUTCDate() + i);
      weekDays.push(d.toISOString().slice(0, 10));
    }

    // ── the caller's own employee record (JWT userId → Employee.userId) ──
    const jwtUserId = (user as Record<string, unknown>).userId || (user as Record<string, unknown>).id;
    const me = jwtUserId
      ? ((await (db as { employee: { findFirst: (a: unknown) => Promise<unknown> } }).employee.findFirst({
          where: { userId: jwtUserId as string },
        })) as {
          id: string; employeeId: string; firstName: string; lastName: string;
          branchId: string | null; departmentId: string; companyId: string | null; status: string;
        } | null)
      : null;

    if (!me) {
      return ok({
        viewer: { employeeId: null, employeeName: user.email || 'User', role: user.role },
        hasEmployeeRecord: false, days: weekDays, today: todayKey,
        hero: null, weekCards: [], stats: { scheduledHours: 0, workingDays: 0, leaveDays: 0, weekOffDays: 0 },
        shiftDetails: null, pendingRequests: [], announcements: [], shifts: [], branches: [],
      });
    }

    const companyFilter = me.companyId ? { companyId: me.companyId } : {};

    // ── catalogue: shifts + branches ──
    const shifts = ((await (db as { shift: { findMany: (a: unknown) => Promise<unknown[]> } }).shift.findMany({
      where: companyFilter,
      orderBy: { startTime: 'asc' },
    })) as ShiftLite[]) || [];
    const branches = me.companyId
      ? ((await (db as { branch: { findMany: (a: unknown) => Promise<unknown[]> } }).branch.findMany({
          where: { companyId: me.companyId },
          select: { id: true, name: true },
        })) as Array<{ id: string; name: string }>)
      : [];

    // ── resolve shift for every day of the week ──
    const perDay: Array<{ date: string; resolved: ResolvedShift | null }> = [];
    for (const day of weekDays) {
      perDay.push({ date: day, resolved: await resolveShiftForDate(db, me.id, day, shifts) });
    }

    // ── attendance rows for the week (check-in / worked hours) ──
    const attRows = ((await (db as { attendance: { findMany: (a: unknown) => Promise<unknown[]> } }).attendance.findMany({
      where: {
        employeeId: me.id,
        date: { gte: new Date(`${monday}T00:00:00.000Z`), lte: new Date(`${weekDays[6]}T23:59:59.999Z`) },
      },
    })) as Array<{ date: Date; checkIn: Date | null; checkOut: Date | null; status: string; workHours: number | null; breakIn: Date | null; breakOut: Date | null; breakMinutes: number | null }>) || [];
    const attByDay = new Map<string, typeof attRows[number]>();
    for (const row of attRows) {
      const k = dateKeyOf(row.date);
      if (k) attByDay.set(k, row);
    }

    // ── approved leave overlapping the week ──
    const leaveRows = ((await (db as { leaveRequest: { findMany: (a: unknown) => Promise<unknown[]> } }).leaveRequest.findMany({
      where: {
        employeeId: me.id,
        status: 'approved',
        OR: [
          { startDate: { lte: new Date(`${weekDays[6]}T23:59:59.999Z`) }, endDate: { gte: new Date(`${monday}T00:00:00.000Z`) } },
        ],
      },
      include: { leaveType: true },
    })) as Array<{ startDate: Date; endDate: Date; status: string; leaveType: { name: string } | null }>) || [];
    const isOnLeave = (day: string) => {
      return leaveRows.find(l => {
        const s = dateKeyOf(l.startDate)!; const e = dateKeyOf(l.endDate)!;
        return s <= day && e >= day;
      });
    };

    // ── week-off pattern: 0=Mon..6=Sun from the resolved shifts of the week
    //    (fallback: Sunday). Derived from the days WITHOUT any shift pattern.
    const weekOffIdx = (() => {
      const offs = perDay.filter(d => !d.resolved).map(d => weekdayIdx(d.date));
      return offs.length ? offs : [6];
    })();

    // ── build the 7 day-cards ──
    const weekCards = perDay.map(({ date, resolved }) => {
      const att = attByDay.get(date);
      const leave = isOnLeave(date);
      const dow = weekdayIdx(date);
      const dayLabel = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][dow];
      const shift = resolved?.shift || null;

      let kind: 'shift' | 'leave' | 'week-off' = 'shift';
      let leaveName: string | null = null;
      if (leave) { kind = 'leave'; leaveName = leave.leaveType?.name || 'Leave'; }
      else if (!shift || weekOffIdx.includes(dow)) { kind = 'week-off'; }

      const shiftStart = hmToMinutes(shift?.startTime);
      const shiftEnd = hmToMinutes(shift?.endTime);
      const durationMin = shiftStart !== null && shiftEnd !== null
        ? (shiftEnd > shiftStart ? shiftEnd - shiftStart : 1440 - shiftStart + shiftEnd)
        : 0;

      // worked minutes from the Attendance row
      let workedMin: number | null = null;
      if (att?.workHours) workedMin = Math.round(att.workHours * 60);
      else if (att?.checkIn && att?.checkOut) {
        workedMin = Math.round((att.checkOut.getTime() - att.checkIn.getTime()) / 60000);
      }

      const inProgress = date === todayKey && !!att?.checkIn && !att?.checkOut;

      return {
        date, dayLabel, dow,
        kind, leaveName,
        isToday: date === todayKey,
        shift: shift ? { id: shift.id, name: shift.name, startTime: shift.startTime, endTime: shift.endTime } : null,
        durationMin,
        workedMin, inProgress,
        checkIn: att?.checkIn ? att.checkIn.toISOString() : null,
        checkOut: att?.checkOut ? att.checkOut.toISOString() : null,
        attendanceStatus: att?.status || null,
      };
    });

    // ── hero (today) ──
    const todayCard = weekCards.find(c => c.date === todayKey) || weekCards[0];
    const todayAtt = attByDay.get(todayKey);
    const todayShift = todayCard?.shift || null;
    const todayShiftFull = todayShift ? shifts.find(s => s.id === todayShift.id) : null;

    // left today: shift end − now (when in progress), else full duration
    const now = new Date();
    const nowKey = now.toISOString().slice(0, 10);
    const nowMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();
    let leftTodayMin = 0;
    if (todayShiftFull) {
      const s = hmToMinutes(todayShiftFull.startTime) ?? 0;
      const e = hmToMinutes(todayShiftFull.endTime) ?? 0;
      const end = e > s ? e : e + 1440;
      if (nowKey === todayKey) {
        leftTodayMin = Math.max(0, end - nowMinutes);
      } else {
        leftTodayMin = end - s;
      }
    }
    // grace / late marks: from the shift's graceTime + this month's late count
    const lateCount = ((await (db as { attendance: { count: (a: unknown) => Promise<number> } }).attendance.count({
      where: {
        employeeId: me.id,
        status: 'late',
        date: { gte: new Date(`${todayKey.slice(0, 7)}-01T00:00:00.000Z`) },
      },
    })) as number) || 0;

    // break window from the shift's breakIntervals (first interval) or breakDuration
    const breakWindow = (() => {
      if (!todayShiftFull) return null;
      const bi = (todayShiftFull as unknown as { breakIntervals?: unknown }).breakIntervals;
      if (Array.isArray(bi) && bi.length) {
        const first = bi[0] as { start?: string; end?: string; name?: string };
        if (first?.start && first?.end) return { start: first.start, end: first.end, name: first.name || 'Break' };
      }
      const bm = hmToMinutes(todayShiftFull.startTime) ?? 570;
      return { start: `${pad2(Math.floor((bm + 240) / 60))}:${pad2((bm + 240) % 60)}`, end: `${pad2(Math.floor((bm + 240 + todayShiftFull.breakDuration) / 60))}:${pad2((bm + 240 + todayShiftFull.breakDuration) % 60)}`, name: 'Break' };
    })();

    // location: employee's branch name (fallback "Office")
    const myBranch = me.branchId ? branches.find(b => b.id === me.branchId) : null;
    const location = myBranch?.name || 'Office';

    const hero = todayCard ? {
      date: todayKey,
      shift: todayShift ? { ...todayShift, breakDuration: todayShiftFull?.breakDuration ?? 60, graceTime: todayShiftFull?.graceTime ?? 15 } : null,
      source: perDay.find(p => p.date === todayKey)?.resolved?.source || null,
      checkIn: todayAtt?.checkIn ? todayAtt.checkIn.toISOString() : null,
      checkOut: todayAtt?.checkOut ? todayAtt.checkOut.toISOString() : null,
      onTime: todayAtt?.status !== 'late',
      leftTodayMin,
      breakWindow,
      location,
      lateCount, lateCountCap: 4,
      graceMinutes: todayShiftFull?.graceTime ?? 15,
    } : null;

    // ── stats ──
    const scheduled = weekCards.filter(c => c.kind === 'shift');
    const scheduledHours = Math.round(scheduled.reduce((a, c) => a + c.durationMin, 0) / 60);
    const stats = {
      scheduledHours,
      workingDays: scheduled.length,
      leaveDays: weekCards.filter(c => c.kind === 'leave').length,
      weekOffDays: weekCards.filter(c => c.kind === 'week-off').length,
    };

    // ── shift details card ──
    const shiftDetails = todayShiftFull ? {
      shiftType: todayShiftFull.name,
      startEnd: `${todayShiftFull.startTime} – ${todayShiftFull.endTime}`,
      breakDuration: todayShiftFull.breakDuration,
      location,
      weekOffPattern: weekOffIdx.map(i => ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][i]).join(', '),
      graceMinutes: todayShiftFull.graceTime,
    } : null;

    // ── my pending requests (mine only — any status, latest first) ──
    const myRequests = (await (db as { $queryRawUnsafe: (sql: string) => Promise<unknown[]> }).$queryRawUnsafe(
      `SELECT r.*, fs."name" AS "fromShiftName", ts."name" AS "toShiftName" FROM "DutyRosterRequest" r
       LEFT JOIN "Shift" fs ON fs."id" = r."fromShiftId"
       LEFT JOIN "Shift" ts ON ts."id" = r."toShiftId"
       WHERE r."employeeId" = ${sqlLiteral(me.id)}
       ORDER BY r."createdAt" DESC LIMIT 20`
    )) as Array<Record<string, unknown>>;
    // ── announcements (latest active; the Prisma model has no companyId
    //    column — the seed adds them globally, so filter is active-only) ──
    const announcements = ((await (db as { announcement: { findMany: (a: unknown) => Promise<unknown[]> } }).announcement.findMany({
      where: { isActive: true },
      orderBy: { publishedAt: 'desc' },
      take: 6,
    })) as Array<{ id: string; title: string; content: string; priority: string; publishedAt: Date }>) || [];

    return ok({
      viewer: { employeeId: me.id, employeeName: `${me.firstName} ${me.lastName}`.trim(), employeeCode: me.employeeId, role: user.role },
      hasEmployeeRecord: true,
      today: todayKey, days: weekDays, monday,
      hero, weekCards, stats, shiftDetails,
      pendingRequests: myRequests.map(r => ({
        id: String(r.id), type: String(r.type || 'shift-change'),
        date: r.date ? String(r.date).slice(0, 10) : null,
        status: String(r.status || 'pending'),
        fromShiftName: r.fromShiftName || null, toShiftName: r.toShiftName || null,
        reason: r.reason ? String(r.reason) : null,
        createdAt: r.createdAt ? String(r.createdAt) : null,
      })),
      announcements: announcements.map(a => ({
        id: a.id, title: a.title, content: a.content, priority: a.priority,
        publishedAt: a.publishedAt ? new Date(a.publishedAt).toISOString() : null,
      })),
      shifts: shifts.map(s => ({ id: s.id, name: s.name, startTime: s.startTime, endTime: s.endTime })),
      branches,
      weekOffIdx,
    });
  } catch (err) {
    console.error('my-duty-roster GET failed', err);
    return fail('Failed to load duty roster', 500);
  }
}

/* ═══════════════ POST — create a shift-change request ═══════════════ */

export async function POST(request: Request) {
  const db = await getDb(request);
  const { user, response } = await requireUser(request);
  if (!user) return response;

  try {
    await ensureRequestTable(db);

    const body = await parseBody(request);
    const type = String(body.type || 'shift-change');
    if (type !== 'shift-change') return fail('Only shift-change requests are supported here', 422);

    const toShiftId = String(body.toShiftId || '').trim();
    const date = String(body.date || '').trim();
    const reason = body.reason ? String(body.reason).trim() : null;
    if (!toShiftId) return fail('toShiftId is required', 422);
    if (!DATE_RE.test(date)) return fail('date must be YYYY-MM-DD', 422);

    // own employee record
    const jwtUserId = (user as Record<string, unknown>).userId || (user as Record<string, unknown>).id;
    const me = jwtUserId
      ? ((await (db as { employee: { findFirst: (a: unknown) => Promise<unknown> } }).employee.findFirst({
          where: { userId: jwtUserId as string },
        })) as { id: string } | null)
      : null;
    if (!me) return fail('No employee record linked to this login', 404);

    // resolve the from-shift for that date (roster resolution)
    await ensureRosterTables(db);
    const shifts = ((await (db as { shift: { findMany: (a: unknown) => Promise<unknown[]> } }).shift.findMany({
      where: me ? {} : {},
    })) as ShiftLite[]) || [];
    const resolved = await resolveShiftForDate(db, me.id, date, shifts);

    const id = cuidish();
    await db.$executeRawUnsafe(`
      INSERT INTO "DutyRosterRequest" ("id","employeeId","type","fromShiftId","toShiftId","date","reason","status","createdAt","updatedAt")
      VALUES (${sqlLiteral(id)},${sqlLiteral(me.id)},${sqlLiteral(type)},${sqlLiteral(resolved?.shift.id || null)},${sqlLiteral(toShiftId)},${sqlLiteral(date)},${sqlLiteral(reason)},'pending',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`);

    return ok({ id, status: 'pending' }, 201);
  } catch (err) {
    console.error('my-duty-roster POST failed', err);
    return fail('Failed to create request', 500);
  }
}

/* ═══════════════ PUT — decide (approver) / cancel (own) ═══════════════ */

export async function PUT(request: Request) {
  const db = await getDb(request);
  const { user, response } = await requireUser(request);
  if (!user) return response;

  try {
    await ensureRequestTable(db);
    const body = await parseBody(request);
    const id = String(body.id || '').trim();
    const status = String(body.status || '').trim();
    if (!id) return fail('id is required', 422);
    if (!['approved', 'rejected', 'cancelled'].includes(status)) return fail('status must be approved | rejected | cancelled', 422);

    const jwtUserId = (user as Record<string, unknown>).userId || (user as Record<string, unknown>).id;
    const me = jwtUserId
      ? ((await (db as { employee: { findFirst: (a: unknown) => Promise<unknown> } }).employee.findFirst({
          where: { userId: jwtUserId as string },
        })) as { id: string } | null)
      : null;

    const rows = (await (db as { $queryRawUnsafe: (sql: string) => Promise<unknown[]> }).$queryRawUnsafe(
      `SELECT * FROM "DutyRosterRequest" WHERE "id" = ${sqlLiteral(id)} LIMIT 1`
    )) as Array<Record<string, unknown>>;
    const row = rows[0];
    if (!row) return fail('Request not found', 404);

    const isAdmin = isAdminRole(user.role);
    const isOwn = me && row.employeeId === me.id;
    if (!isAdmin && !isOwn) return fail('Not allowed', 403);
    if (!isAdmin && status !== 'cancelled') return fail('Employees can only cancel their own request', 403);
    if (isAdmin && status === 'cancelled' && !isOwn) { /* admins may cancel too */ }

    await db.$executeRawUnsafe(`
      UPDATE "DutyRosterRequest"
      SET "status" = ${sqlLiteral(status)}, "decisionBy" = ${sqlLiteral(user.email || null)},
          "decisionNote" = ${sqlLiteral(body.note ? String(body.note).trim() : null)}, "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = ${sqlLiteral(id)}`);
    return ok({ id, status });
  } catch (err) {
    console.error('my-duty-roster PUT failed', err);
    return fail('Failed to update request', 500);
  }
}

/* ═══════════════ DELETE — withdraw own request ═══════════════ */

export async function DELETE(request: Request) {
  const db = await getDb(request);
  const { user, response } = await requireUser(request);
  if (!user) return response;

  try {
    await ensureRequestTable(db);
    const url = new URL(request.url);
    const id = (url.searchParams.get('id') || '').trim();
    if (!id) return fail('id is required', 422);

    const jwtUserId = (user as Record<string, unknown>).userId || (user as Record<string, unknown>).id;
    const me = jwtUserId
      ? ((await (db as { employee: { findFirst: (a: unknown) => Promise<unknown> } }).employee.findFirst({
          where: { userId: jwtUserId as string },
        })) as { id: string } | null)
      : null;

    const rows = (await (db as { $queryRawUnsafe: (sql: string) => Promise<unknown[]> }).$queryRawUnsafe(
      `SELECT * FROM "DutyRosterRequest" WHERE "id" = ${sqlLiteral(id)} LIMIT 1`
    )) as Array<Record<string, unknown>>;
    const row = rows[0];
    if (!row) return fail('Request not found', 404);

    const isAdmin = isAdminRole(user.role);
    const isOwn = me && row.employeeId === me.id;
    if (!isAdmin && !isOwn) return fail('Not allowed', 403);

    await db.$executeRawUnsafe(`DELETE FROM "DutyRosterRequest" WHERE "id" = ${sqlLiteral(id)}`);
    return ok({ id, deleted: true });
  } catch (err) {
    console.error('my-duty-roster DELETE failed', err);
    return fail('Failed to delete request', 500);
  }
}
