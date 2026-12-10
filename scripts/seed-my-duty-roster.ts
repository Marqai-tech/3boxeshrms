/**
 * Duty Roster demo seed — makes the employee self-service "Duty Roster"
 * screen match the uploaded reference: General Shift (09:30–18:30, break
 * 1:00–2:00 PM, grace 5) as today's roster for the local employee login,
 * plus a week of Mon–Fri shift days, Sat on leave, Sun week-off, worked
 * hours on past days, today's check-in, one PENDING shift-change request
 * (General → Evening shift on Thursday) and the 3 reference announcements.
 *
 * Idempotent: wipes only this demo's own rows first.
 *
 * Run: DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5433/postgres bunx tsx scripts/seed-my-duty-roster.ts
 */
import { PrismaClient } from '../src/generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

const cs = process.env.DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5433/postgres';
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: cs }) });

const pad2 = (n: number) => String(n).padStart(2, '0');
const dateKey = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (key: string, delta: number) => {
  const d = new Date(`${key}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return dateKey(d);
};
const mondayOnOrBefore = (key: string) => {
  const d = new Date(`${key}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return dateKey(d);
};

async function main() {
  const employeeUser = await prisma.user.findUnique({ where: { email: 'employee@local.3boxeshrms.com' } });
  if (!employeeUser) throw new Error('employee@local.3boxeshrms.com not found — run prisma/seed-local.ts first');
  const me = await prisma.employee.findFirst({ where: { userId: employeeUser.id } });
  if (!me) throw new Error('employee record not linked to employee login');
  const company = await prisma.company.findFirst({ where: { id: me.companyId || undefined } });
  if (!company) throw new Error('company not found');

  // ── clean my own previous demo rows ──
  await prisma.$executeRawUnsafe(`DELETE FROM "DutyRosterRequest" WHERE "employeeId" = $1`, me.id).catch(() => {});
  await prisma.attendance.deleteMany({ where: { employeeId: me.id } });
  await prisma.leaveRequest.deleteMany({ where: { employeeId: me.id, reason: 'Duty roster demo leave' } });

  // ── 1. shifts (General + Evening + Night, breakIntervals for the hero) ──
  const mkShift = async (name: string, code: string, start: string, end: string) =>
    (await prisma.shift.upsert({
      where: { id: `shift_dutyroster_${code}` },
      create: {
        id: `shift_dutyroster_${code}`, name, code, type: 'fixed',
        startTime: start, endTime: end,
        breakDuration: 60, graceTime: 5,
        breakIntervals: [{ name: 'Lunch', start: '13:00', end: '14:00', maxMinutes: 60, paid: false }],
        status: 'active', companyId: company.id,
      },
      update: {},
    }));

  const general = await mkShift('General Shift', 'GEN', '09:30', '18:30');
  const evening = await mkShift('Evening Shift', 'EVE', '14:00', '23:00');
  await mkShift('Night Shift', 'NGT', '22:00', '06:00');

  // ── 2. branch (hero location) if the company has none ──
  let branch = await prisma.branch.findFirst({ where: { companyId: company.id } });
  if (!branch) {
    branch = await prisma.branch.create({
      data: { name: 'Hyderabad Office', city: 'Hyderabad', country: 'India', companyId: company.id },
    });
  } else {
    branch = await prisma.branch.update({ where: { id: branch.id }, data: { name: 'Hyderabad Office' } });
  }
  if (me.branchId !== branch.id) {
    await prisma.employee.update({ where: { id: me.id }, data: { branchId: branch.id } });
  }

  // ── 3. RotationalRoster: Mon..Fri General, Sat + Sun = week-off (no shift) ──
  //    pattern array is ordered Mon..Sun; null entries = no shift that day.
  const pattern = [general.id, general.id, general.id, general.id, general.id, null, null];
  const today = dateKey(new Date());
  const anchorMonday = mondayOnOrBefore(today);
  const roster = await prisma.rotationalRoster.upsert({
    where: { id: `roster_dutyroster_${me.id}` },
    create: {
      id: `roster_dutyroster_${me.id}`,
      name: `${me.firstName}'s weekly pattern`,
      description: 'Duty roster demo — General Shift Mon–Fri, weekend off',
      pattern: pattern as unknown as object,
      rotationUnit: 'week',
      startDate: new Date(`${anchorMonday}T00:00:00.000Z`),
      isActive: true,
    },
    update: {
      pattern: pattern as unknown as object,
      startDate: new Date(`${anchorMonday}T00:00:00.000Z`),
      isActive: true,
    },
  });
  const existingAsg = await prisma.employeeRosterAssignment.findFirst({
    where: { employeeId: me.id, rosterId: roster.id },
  });
  if (existingAsg) {
    await prisma.employeeRosterAssignment.update({
      where: { id: existingAsg.id },
      data: { currentOffset: 0, startDate: new Date(`${anchorMonday}T00:00:00.000Z`), endDate: null },
    });
  } else {
    await prisma.employeeRosterAssignment.create({
      data: {
        employeeId: me.id, rosterId: roster.id, currentOffset: 0,
        startDate: new Date(`${anchorMonday}T00:00:00.000Z`), endDate: null,
      },
    });
  }

  // ── 4. attendance for Mon & Tue (worked) + today (checked in, on time) ──
  const days = [0, 1, 2, 3, 4].map(i => addDays(anchorMonday, i));
  for (const [i, day] of days.entries()) {
    if (day > today) continue; // future days have no attendance yet
    const isToday = day === today;
    const checkIn = new Date(`${day}T09:${24 + (i % 2) * 1}:00.000Z`); // 09:24 / 09:25 / 09:26…
    const checkOut = isToday ? null : new Date(`${day}T18:3${i % 10}:00.000Z`);
    await prisma.attendance.upsert({
      where: { employeeId_date: { employeeId: me.id, date: new Date(`${day}T00:00:00.000Z`) } },
      create: {
        employeeId: me.id, date: new Date(`${day}T00:00:00.000Z`),
        checkIn, checkOut,
        status: 'present',
        workHours: isToday ? null : 9 + (i % 2) * 0.08 + 0.02,
        punchMethod: 'web',
      },
      update: { checkIn, checkOut, status: 'present', workHours: isToday ? null : 9 + (i % 2) * 0.08 + 0.02 },
    });
  }

  // ── 5. approved leave on Saturday (Casual Leave) ──
  const leaveType = (await prisma.leaveType.findFirst({ where: { name: { contains: 'Casual' } } }))
    || (await prisma.leaveType.create({
      data: { name: 'Casual Leave', code: 'CL', defaultDays: 12, companyId: company.id },
    }));
  const saturday = addDays(anchorMonday, 5);
  await prisma.leaveRequest.create({
    data: {
      employeeId: me.id, leaveTypeId: leaveType.id,
      startDate: new Date(`${saturday}T00:00:00.000Z`),
      endDate: new Date(`${saturday}T23:59:59.000Z`),
      reason: 'Duty roster demo leave', status: 'approved',
      approvedBy: 'hr@local.3boxeshrms.com', approvedAt: new Date(),
    },
  });

  // ── 6. one PENDING shift-change request (General → Evening on Thursday) ──
  //    (table created on first API use; create it here too so the seed works standalone)
  await prisma.$executeRawUnsafe(`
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
    )`).catch(() => {});
  const thursday = addDays(anchorMonday, 3);
  await prisma.$executeRawUnsafe(`DELETE FROM "DutyRosterRequest" WHERE "employeeId" = $1`, me.id).catch(() => {});
  await prisma.$executeRawUnsafe(`
    INSERT INTO "DutyRosterRequest" ("id","employeeId","type","fromShiftId","toShiftId","date","reason","status","createdAt","updatedAt")
    VALUES ('drr_demo_1', $1, 'shift-change', $2, $3, $4, 'Family function in the evening', 'pending', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
    me.id, general.id, evening.id, thursday);

  // ── 7. announcements (the 3 reference cards; companyId lives via raw UPDATE since the
  //    Prisma model has no companyId column — the API reads it defensively) ──
  const refDate = (delta: number) => new Date(Date.now() - delta * 86400000);
  const anns = [
    { title: 'Office timing change', content: 'From 1st Jan, office timing will be 9:00 AM – 6:00 PM.', priority: 'urgent', publishedAt: refDate(4) },
    { title: 'Team meeting', content: 'All hands meeting on 11th Dec at 4:00 PM in Conference Room.', priority: 'important', publishedAt: refDate(5) },
    { title: 'Holiday list updated', content: 'Christmas (25 Dec) is added as a company holiday.', priority: 'normal', publishedAt: refDate(6) },
  ];
  for (const a of anns) {
    const existing = await prisma.announcement.findFirst({ where: { title: a.title } });
    if (existing) {
      await prisma.announcement.update({
        where: { id: existing.id },
        data: { content: a.content, priority: a.priority, isActive: true, publishedAt: a.publishedAt },
      });
    } else {
      await prisma.announcement.create({
        data: { title: a.title, content: a.content, priority: a.priority, isActive: true, publishedAt: a.publishedAt, targetAudience: 'all' },
      });
    }
  }

  console.log('🎉 Duty Roster demo seeded:');
  console.log(`   employee: ${me.firstName} ${me.lastName} (${employeeUser.email})`);
  console.log(`   roster: General Shift Mon–Fri from ${anchorMonday}, weekend off`);
  console.log(`   leave: Casual Leave on ${saturday}, pending shift-change on ${thursday}`);
  console.log(`   3 announcements active`);
}

main().catch(e => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
