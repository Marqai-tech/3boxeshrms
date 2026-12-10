/**
 * Seed the LOCAL dev database for the Shift Assignments screens.
 *
 * Recreates the reference images:
 *   - Tenant "TechCorp Global" (slug test-marqaitech — the local-dev tenant
 *     the login route resolves for localhost) + dedicated TenantDatabase row
 *     pointing at the local postgres so getDb() routes there.
 *   - Company TechCorp Global + Bengaluru HQ branch.
 *   - Departments: Engineering (Arjun Mehta, 42 emp), Human Resources
 *     (Priya Nair, 12), Finance & Accounts (Rohit Sharma, 18), Sales &
 *     Marketing (Neha Kapoor, 35), Operations (Vikram Rao, 64), Customer
 *     Support (Ananya Iyer, 28) — exactly the 6 rows the calendar shows.
 *   - Shifts: Morning 09:00-18:00 (GEN), General 09:30-18:30, Finance
 *     09:00-17:30, Sales 10:00-19:00, Bengaluru Ops 06:00-14:00, Evening
 *     14:00-22:00 — the six time windows the calendar cells show.
 *   - Tenant-admin user madhuri@marqaitech.com / MarqAI@2026 (same creds as
 *     the deployed test tenant so the flow matches production).
 *
 * Idempotent: wipes the tenant's companies first, then re-creates.
 */
import bcrypt from 'bcryptjs';
import { PrismaClient } from '../src/generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

const CONNECTION =
  process.env.POSTGRES_PRISMA_URL || process.env.POSTGRES_URL || process.env.DATABASE_URL || 'postgresql://postgres@127.0.0.1:5433/postgres';
const adapter = new PrismaPg({ connectionString: CONNECTION });
const prisma = new PrismaClient({ adapter });

const TENANT_SLUG = 'test-marqaitech';
const ADMIN_EMAIL = 'madhuri@marqaitech.com';
const ADMIN_PASSWORD = 'MarqAI@2026';

async function main() {
  console.log('🌱 Seeding local Shift-Assignments preview database…');

  // ── clean previous run ──
  const oldTenant = await prisma.tenant.findUnique({ where: { slug: TENANT_SLUG } });
  if (oldTenant) {
    const groups = await prisma.companyGroup.findMany({ where: { tenantId: oldTenant.id } });
    for (const g of groups) {
      const companies = await prisma.company.findMany({ where: { companyGroupId: g.id } });
      for (const c of companies) {
        // employees of this company (scalar companyId — no relation, query directly)
        await prisma.employee.deleteMany({ where: { companyId: c.id } });
        await prisma.shift.deleteMany({ where: { companyId: c.id } });
        await prisma.designation.deleteMany({ where: { departmentId: { in: (await prisma.department.findMany({ where: { companyId: c.id }, select: { id: true } })).map(x => x.id) } } });
        await prisma.department.deleteMany({ where: { companyId: c.id } });
        await prisma.branch.deleteMany({ where: { companyId: c.id } });
        await prisma.company.delete({ where: { id: c.id } }).catch(() => {});
      }
      await prisma.companyGroup.delete({ where: { id: g.id } }).catch(() => {});
    }
    await prisma.user.deleteMany({ where: { tenantId: oldTenant.id } });
    await prisma.tenantDatabase.deleteMany({ where: { tenant: { slug: TENANT_SLUG } } });
    await prisma.tenant.delete({ where: { id: oldTenant.id } });
  }
  await prisma.user.deleteMany({ where: { email: ADMIN_EMAIL } });

  // ── tenant + dedicated DB record (local postgres) ──
  const tenant = await prisma.tenant.create({
    data: {
      name: 'Marq AI Tech — TechCorp Global',
      slug: TENANT_SLUG,
      plan: 'enterprise',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      status: 'active',
    },
  });
  await prisma.tenantDatabase.create({
    data: {
      tenantId: tenant.id,
      databaseName: 'local_shift_assignments',
      connectionString: CONNECTION,
      isActive: true,
    },
  });
  console.log('✓ Tenant + TenantDatabase (local postgres)');

  const group = await prisma.companyGroup.create({ data: { name: 'TechCorp Global Group', tenantId: tenant.id } });
  const company = await prisma.company.create({
    data: {
      name: 'TechCorp Global',
      code: 'TCG',
      companyGroupId: group.id,
      country: 'IN',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      status: 'active',
    },
  });
  const branch = await prisma.branch.create({
    data: {
      name: 'Bengaluru HQ',
      code: 'BLR',
      companyId: company.id,
      city: 'Bengaluru',
      state: 'Karnataka',
      country: 'India',
      status: 'active',
    },
  });
  console.log('✓ Company + Branch (Bengaluru HQ)');

  // ── the 6 reference departments ──
  const deptSpecs = [
    { name: 'Engineering', code: 'ENG', headFirst: 'Arjun', headLast: 'Mehta', employees: 42, shift: '09:00-18:00' },
    { name: 'Human Resources', code: 'HR', headFirst: 'Priya', headLast: 'Nair', employees: 12, shift: '09:30-18:30' },
    { name: 'Finance & Accounts', code: 'FIN', headFirst: 'Rohit', headLast: 'Sharma', employees: 18, shift: '09:00-17:30' },
    { name: 'Sales & Marketing', code: 'SAL', headFirst: 'Neha', headLast: 'Kapoor', employees: 35, shift: '10:00-19:00' },
    { name: 'Operations', code: 'OPS', headFirst: 'Vikram', headLast: 'Rao', employees: 64, shift: '06:00-14:00' },
    { name: 'Customer Support', code: 'CS', headFirst: 'Ananya', headLast: 'Iyer', employees: 28, shift: '14:00-22:00' },
  ] as const;

  const deptIds: string[] = [];
  let headUser: { id: string; firstName: string; lastName: string } | null = null;
  for (const d of deptSpecs) {
    // Head employee first (so headId can reference it)
    const headDesignation = await prisma.designation.create({
      data: { title: `${d.name} Head`, department: { create: { name: `${d.name} tmp`, code: `${d.code}-TMP`, companyId: company.id, status: 'inactive' } }, level: 5 },
    }).catch(() => null);
    // create dept, then head employee, then link
    const dept = await prisma.department.create({
      data: { name: d.name, code: d.code, companyId: company.id, branchId: branch.id, status: 'active' },
    });
    if (headDesignation) {
      await prisma.designation.update({ where: { id: headDesignation.id }, data: { departmentId: dept.id } }).catch(() => {});
    }
    const [sh, sm] = d.shift.split(':');
    const [eh, em] = d.shift.split('-')[1].split(':');
    const head = await prisma.employee.create({
      data: {
        employeeId: `EMP-${d.code}`,
        firstName: d.headFirst,
        lastName: d.headLast,
        email: `${d.headFirst.toLowerCase()}.${d.headLast.toLowerCase()}@techcorp.com`,
        companyId: company.id,
        departmentId: dept.id,
        designationId: headDesignation?.id || null,
        branchId: branch.id,
        dateOfJoining: new Date('2023-04-01'),
        status: 'active',
      },
    });
    await prisma.department.update({ where: { id: dept.id }, data: { headId: head.id } });
    deptIds.push(dept.id);
    if (d.name === 'Engineering') headUser = { id: head.id, firstName: d.headFirst, lastName: d.headLast };
    // bulk of the roster (non-User employees) — count minus the head
    const rest = Math.max(0, d.employees - 1);
    for (let i = 0; i < rest; i++) {
      await prisma.employee.create({
        data: {
          employeeId: `EMP-${d.code}-${String(i + 1).padStart(3, '0')}`,
          firstName: `${d.code}`,
          lastName: `Member ${i + 1}`,
          email: `${d.code.toLowerCase()}.member${i + 1}@techcorp.com`,
          companyId: company.id,
          departmentId: dept.id,
          branchId: branch.id,
          dateOfJoining: new Date('2024-06-01'),
          status: 'active',
        },
      }).catch(() => {});
    }
    console.log(`✓ Department ${d.name} — head ${d.headFirst} ${d.headLast}, ${d.employees} employees`);
  }

  // ── the 6 reference shifts ──
  const shiftSpecs = [
    { name: 'Morning Shift', code: 'GEN', type: 'fixed', startTime: '09:00', endTime: '18:00', status: 'active' },
    { name: 'General Shift', code: 'GEN2', type: 'fixed', startTime: '09:30', endTime: '18:30', status: 'active' },
    { name: 'Finance Shift', code: 'FIN', type: 'fixed', startTime: '09:00', endTime: '17:30', status: 'active' },
    { name: 'Sales Shift', code: 'SAL', type: 'fixed', startTime: '10:00', endTime: '19:00', status: 'active' },
    { name: 'Bengaluru Ops Shift', code: 'OPS', type: 'fixed', startTime: '06:00', endTime: '14:00', status: 'active' },
    { name: 'Evening Shift', code: 'EVE', type: 'fixed', startTime: '14:00', endTime: '22:00', status: 'active' },
  ] as const;
  const shiftIds: string[] = [];
  for (const s of shiftSpecs) {
    const created = await prisma.shift.create({
      data: { name: s.name, code: s.code, type: s.type, startTime: s.startTime, endTime: s.endTime, breakDuration: 60, graceTime: 15, status: s.status, companyId: company.id },
    });
    shiftIds.push(created.id);
  }
  console.log('✓ 6 shifts (09:00-18:00 … 14:00-22:00)');

  // ── tenant admin user ──
  const pwHash = await bcrypt.hash(ADMIN_PASSWORD, 10);
  const admin = await prisma.user.create({
    data: {
      email: ADMIN_EMAIL,
      password: pwHash,
      name: 'Madhuri Tenant Admin',
      role: 'tenant_admin',
      status: 'active',
      tenantId: tenant.id,
    },
  });
  // link as an Engineering employee so department scoping resolves
  if (headUser) {
    await prisma.employee.update({
      where: { id: headUser.id },
      data: { userId: admin.id },
    }).catch(() => {});
  }
  console.log(`✓ Tenant admin ${ADMIN_EMAIL} / ${ADMIN_PASSWORD}`);
  console.log('🎯 Seed complete — login at http://localhost:3000/login');
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(async () => { await prisma.$disconnect(); });
