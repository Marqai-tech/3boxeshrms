/**
 * Seed the local DB with shifts that exercise the new Standard Time Zone
 * field + all four time-of-day buckets (morning/afternoon/evening/night),
 * plus departments for the department filter. Also promotes the HR user to
 * tenant_admin (the role that sees the "+ Add Shift" wizard entry point).
 *
 * Run: DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5433/postgres npx tsx scripts/seed-shifts-tz.ts
 */
import { PrismaClient } from '../src/generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL! });
const prisma = new PrismaClient({ adapter });

async function main() {
  const company = await prisma.company.findFirst({ where: { name: 'Local Dev Company' } });
  if (!company) throw new Error('Local Dev Company not found — run prisma/seed-local.ts first');

  // promote HR to tenant_admin (isAdmin gate for the + Add Shift wizard)
  await prisma.user.updateMany({ where: { email: 'hr@local.3boxeshrms.com' }, data: { role: 'tenant_admin' } });

  // departments for the department filter
  for (const name of ['Human Resources', 'Engineering', 'Sales']) {
    const id = `seed-dept-${name.replace(/\s+/g, '-').toLowerCase()}`;
    await prisma.department.upsert({
      where: { id },
      create: { id, name, companyId: company.id, status: 'active' },
      update: { name, companyId: company.id },
    });
  }

  // shifts covering all four time-of-day buckets + several timezones
  const data = [
    { name: 'Morning Shift (IST)', code: 'MO-1', type: 'fixed', startTime: '06:00', endTime: '14:00', timezone: 'Asia/Kolkata', crossMidnight: false, breakDuration: 60 },
    { name: 'General Day (Office)', code: 'GEN-D', type: 'fixed', startTime: '09:30', endTime: '18:30', timezone: 'Asia/Kolkata', crossMidnight: false, breakDuration: 60 },
    { name: 'Afternoon Support (GST)', code: 'AF-G', type: 'fixed', startTime: '13:00', endTime: '21:00', timezone: 'Asia/Dubai', crossMidnight: false, breakDuration: 45 },
    { name: 'Evening Shift (IST)', code: 'EV-1', type: 'flexible', startTime: '17:30', endTime: '01:30', timezone: 'Asia/Kolkata', crossMidnight: true, breakDuration: 45 },
    { name: 'Night Shift (London)', code: 'NGT-L', type: 'fixed', startTime: '22:00', endTime: '06:00', timezone: 'Europe/London', crossMidnight: true, breakDuration: 45 },
    { name: 'Late Night (NY)', code: 'LN-NY', type: 'fixed', startTime: '23:30', endTime: '07:30', timezone: 'America/New_York', crossMidnight: true, breakDuration: 30, status: 'inactive' },
  ];

  for (const s of data) {
    await prisma.shift.upsert({
      where: { id: `seed-shift-${s.code}` },
      create: { id: `seed-shift-${s.code}`, companyId: company.id, status: 'active', graceTime: 15, nightAllowanceApplicable: s.name.toLowerCase().includes('night'), ...s },
      update: { ...s, companyId: company.id },
    });
  }

  const tz = await prisma.shift.findMany({ where: { companyId: company.id }, select: { name: true, timezone: true, startTime: true } });
  console.log(`Seeded ${tz.length} shifts:`);
  tz.forEach(s => console.log(`  ${s.name.padEnd(26)} tz=${(s.timezone || '—').padEnd(18)} start=${s.startTime}`));
  console.log('Departments:', (await prisma.department.count({ where: { companyId: company.id } })));
}

main().catch((e) => { console.error(e.message); process.exit(1); }).finally(() => prisma.$disconnect());
