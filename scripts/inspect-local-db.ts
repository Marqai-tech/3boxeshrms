/**
 * Inspect the local embedded-postgres DB (127.0.0.1:5433) — quick check of
 * users / employees / shifts / rosters so the duty-roster seed can be
 * targeted at the right company + employee login.
 */
import { PrismaClient } from '../src/generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

const cs = process.env.DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5433/postgres';
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: cs }) });

async function main() {
  const users = await prisma.user.findMany({ select: { id: true, email: true, role: true }, take: 15 });
  console.log('── users:');
  for (const u of users) console.log(`   ${u.email} | ${u.role} | ${u.id}`);

  const employees = await prisma.employee.findMany({
    select: { id: true, firstName: true, lastName: true, userId: true, companyId: true, branchId: true, status: true },
    take: 12,
  });
  console.log('── employees:');
  for (const e of employees) console.log(`   ${e.firstName} ${e.lastName} | userId=${e.userId} | status=${e.status} | companyId=${e.companyId}`);

  const companies = await prisma.company.findMany({ select: { id: true, name: true }, take: 5 });
  console.log('── companies:', JSON.stringify(companies));

  const shifts = await prisma.shift.findMany({ select: { id: true, name: true, startTime: true, endTime: true, breakDuration: true, graceTime: true, status: true } });
  console.log('── shifts:');
  for (const s of shifts) console.log(`   ${s.name} | ${s.startTime}-${s.endTime} | break=${s.breakDuration}m grace=${s.graceTime}m | ${s.status}`);

  const rosters = await prisma.rotationalRoster.findMany({ select: { id: true, name: true, startDate: true, isActive: true }, take: 8 });
  console.log('── rotational rosters:', rosters.length);
  for (const r of rosters) console.log(`   ${r.name} | from ${r.startDate?.toISOString?.().slice(0, 10)} | active=${r.isActive}`);

  const assignments = await prisma.employeeRosterAssignment.findMany({ take: 8 });
  console.log('── roster assignments:', assignments.length);

  const announcements = await prisma.announcement.findMany({ select: { id: true, title: true, priority: true, isActive: true }, take: 8 });
  console.log('── announcements:');
  for (const a of announcements) console.log(`   ${a.title} | ${a.priority} | active=${a.isActive}`);

  const branches = await prisma.branch.findMany({ select: { id: true, name: true, companyId: true }, take: 8 });
  console.log('── branches:', JSON.stringify(branches));

  const leaveTypes = await prisma.leaveType.findMany({ select: { id: true, name: true }, take: 8 });
  console.log('── leave types:', JSON.stringify(leaveTypes));
}

main().catch(e => { console.error(e.message); process.exit(1); }).finally(() => prisma.$disconnect());
