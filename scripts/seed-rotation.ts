/**
 * Seed the Shift Rotation demo data so screen 1 matches the uploaded
 * reference: an Evening + Night shift trio complement, ~40 demo employees
 * across departments, and the 8 rotation patterns. Idempotent: skips
 * anything that already exists.
 * Run: DATABASE_URL=... bunx tsx scripts/seed-rotation.ts
 */
import { PrismaClient } from '/home/z/my-project/hrms-src/src/generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

const cs = process.env.DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5433/postgres';
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: cs }) });

const FIRST = ['Arun', 'Priya', 'Rahul', 'Sneha', 'Vikram', 'Anita', 'Suresh', 'Meena', 'Rajesh', 'Kavita',
  'Amit', 'Divya', 'Karthik', 'Lakshmi', 'Naveen', 'Pooja', 'Ravi', 'Shalini', 'Deepak', 'Nithya'];
const LAST = ['Kumar', 'Sharma', 'Reddy', 'Iyer', 'Patel', 'Nair', 'Rao', 'Gupta', 'Menon', 'Joshi'];

async function main() {
  const company = await prisma.company.findFirst({ where: { name: 'TechCorp Global' } });

  // ── 0. create the ShiftRotation table (same DDL the API uses on first use) ──
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "ShiftRotation" (
      "id" TEXT PRIMARY KEY,
      "companyId" TEXT NOT NULL,
      "name" TEXT NOT NULL,
      "branchId" TEXT,
      "departmentId" TEXT,
      "grade" TEXT,
      "applyTo" TEXT NOT NULL DEFAULT 'all',
      "employeeIds" TEXT,
      "rotationType" TEXT NOT NULL DEFAULT 'fixed',
      "rotateEvery" TEXT NOT NULL DEFAULT 'Weekly',
      "shiftIds" TEXT NOT NULL,
      "effectiveFrom" TEXT,
      "effectiveTo" TEXT,
      "workingDays" TEXT,
      "autoRotation" BOOLEAN NOT NULL DEFAULT true,
      "notifyEmployees" BOOLEAN NOT NULL DEFAULT true,
      "status" TEXT NOT NULL DEFAULT 'active',
      "remarks" TEXT,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`);

  if (!company) throw new Error('TechCorp Global not found');

  // ── 1. shift trio (Morning exists; add Evening + Night) ──
  const morning = await prisma.shift.findFirst({ where: { companyId: company.id, name: { contains: 'Morning' } } });
  const evening = await prisma.shift.upsert({
    where: { id: 'demo_evening_shift' },
    update: {},
    create: {
      id: 'demo_evening_shift', companyId: company.id,
      name: 'Evening Shift', code: 'E', type: 'fixed',
      startTime: '13:00', endTime: '21:00', crossMidnight: false,
    },
  } as never);
  const night = await prisma.shift.upsert({
    where: { id: 'demo_night_shift' },
    update: {},
    create: {
      id: 'demo_night_shift', companyId: company.id,
      name: 'Night Shift', code: 'N', type: 'fixed',
      startTime: '21:00', endTime: '05:00', crossMidnight: true,
    },
  } as never);
  const m = morning || await prisma.shift.upsert({
    where: { id: 'demo_morning_shift' },
    update: {},
    create: {
      id: 'demo_morning_shift', companyId: company.id,
      name: 'Morning Shift', code: 'M', type: 'fixed',
      startTime: '09:00', endTime: '17:00', crossMidnight: false,
    },
  } as never);
  console.log('shifts ready: M=%s E=%s N=%s', m.name, evening.name, night.name);

  // ── 2. demo employees (40 across the company's departments) ──
  const departments = await prisma.department.findMany({ where: { companyId: company.id } });
  const designations = await prisma.designation.findMany({
    where: { department: { companyId: company.id } },
  });
  const branches = await prisma.branch.findMany({ where: { companyId: company.id } });
  const hq = branches.find(b => /Hyderabad/i.test(b.name)) || branches[0];

  let made = 0;
  for (let i = 0; i < 40; i++) {
    const empCode = `EMP-ROT-${String(i + 1).padStart(3, '0')}`;
    const existing = await prisma.employee.findUnique({ where: { employeeId: empCode } });
    if (existing) continue;
    const dept = departments[i % departments.length];
    const desg = designations.find(d => d.departmentId === dept.id) || designations[i % Math.max(1, designations.length)];
    if (!desg) break;
    const first = FIRST[i % FIRST.length];
    const last = LAST[i % LAST.length];
    await prisma.employee.create({
      data: {
        employeeId: empCode,
        firstName: first, lastName: last,
        email: `${first.toLowerCase()}.${last.toLowerCase()}${i}@rotdemo.com`,
        departmentId: dept.id, designationId: desg.id, branchId: hq?.id || null,
        dateOfJoining: new Date('2025-06-01'),
        status: 'active',
      },
    });
    made++;
  }
  console.log('employees created:', made);

  // ── 3. the 8 rotation patterns (as on the uploaded screen 1) ──
  const ops = departments.find(d => /Operations/i.test(d.name)) || departments[0];
  const engineering = departments.find(d => /Engineering/i.test(d.name)) || departments[0];
  const qa = departments.find(d => /Quality/i.test(d.name)) || departments[0];
  const admin = departments.find(d => /Administration/i.test(d.name)) || departments[0];
  const hr = departments.find(d => /Human Resources/i.test(d.name)) || departments[0];
  const rnd = departments.find(d => /Research/i.test(d.name)) || departments[0];

  const allEmps = await prisma.employee.findMany({
    where: { department: { companyId: company.id }, status: 'active' },
    select: { id: true },
  });
  const pick = (n: number, from = 0) => allEmps.slice(from, from + n).map(e => e.id);

  const patterns: Array<Record<string, unknown>> = [
    { name: 'Plant Operations – Weekly Rotation', departmentId: ops.id, grade: 'Grade A', rotateEvery: 'Weekly', rotationType: 'fixed', shiftIds: [m.id, evening.id, night.id], effectiveFrom: '2027-01-04', status: 'active' },
    { name: 'Warehouse Night Cycle', departmentId: ops.id, grade: 'Grade B', rotateEvery: 'Fortnightly', rotationType: 'fixed', shiftIds: [night.id, m.id], effectiveFrom: '2026-10-01', effectiveTo: '2027-03-31', status: 'active', employees: pick(14, 28) },
    { name: 'Support Desk 24×7', departmentId: hr.id, grade: 'Grade C', rotateEvery: 'Weekly', rotationType: 'flexible', shiftIds: [m.id, evening.id, night.id], effectiveFrom: '2026-08-15', status: 'active', employees: pick(8, 14) },
    { name: 'Security Guard Rotation', departmentId: admin.id, grade: 'Grade C', rotateEvery: 'Weekly', rotationType: 'fixed', shiftIds: [m.id, night.id], effectiveFrom: '2026-06-01', status: 'active' },
    { name: 'IT Helpdesk Shifts', departmentId: engineering.id, grade: 'Grade A', rotateEvery: 'Monthly', rotationType: 'fixed', shiftIds: [m.id, evening.id], effectiveFrom: '2026-09-01', status: 'active', employees: pick(6, 22) },
    { name: 'Festive Season Cover', departmentId: qa.id, grade: 'Grade B', rotateEvery: 'Daily', rotationType: 'fixed', shiftIds: [m.id, evening.id], effectiveFrom: '2026-12-20', effectiveTo: '2027-01-05', status: 'active' },
    { name: 'Maintenance Crew Rotation', departmentId: rnd.id, grade: 'Grade B', rotateEvery: 'Custom', rotationType: 'flexible', shiftIds: [m.id, evening.id, night.id], effectiveFrom: null, status: 'draft' },
    { name: 'Q2 Assembly Line', departmentId: ops.id, grade: 'Grade B', rotateEvery: 'Weekly', rotationType: 'fixed', shiftIds: [m.id, evening.id, night.id], effectiveFrom: '2026-04-01', effectiveTo: '2026-09-30', status: 'active' },
  ];

  for (const p of patterns) {
    const existing = await prisma.$queryRawUnsafe(
      `SELECT id FROM "ShiftRotation" WHERE "companyId" = '${company.id}' AND name = '${(p.name as string).replace(/'/g, "''")}' LIMIT 1`
    ).catch(() => [] as Array<{ id: string }>);
    if (existing && (existing as Array<{ id: string }>).length > 0) continue;
    const employeeIds = (p.employees as string[] | undefined) || [];
    await prisma.$executeRawUnsafe(`
      INSERT INTO "ShiftRotation"
        ("id", "companyId", "name", "branchId", "departmentId", "grade", "applyTo", "employeeIds",
         "rotationType", "rotateEvery", "shiftIds", "effectiveFrom", "effectiveTo", "workingDays",
         "autoRotation", "notifyEmployees", "status", "remarks", "createdAt", "updatedAt")
      VALUES ('rot${Math.random().toString(36).slice(2, 12)}', '${company.id}', '${(p.name as string).replace(/'/g, "''")}',
              NULL, '${p.departmentId}', '${p.grade}', 'all', '${employeeIds.join(',') || ''}',
              '${p.rotationType}', '${p.rotateEvery}', '${(p.shiftIds as string[]).join(',')}',
              ${p.effectiveFrom ? `'${p.effectiveFrom}'` : 'NULL'}, ${p.effectiveTo ? `'${p.effectiveTo}'` : 'NULL'},
              'Mon,Tue,Wed,Thu,Fri', true, true, '${p.status}', NULL, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    `);
    console.log('seeded pattern:', p.name);
  }
  console.log('ROTATION_SEEDED');
}

main().catch(e => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
