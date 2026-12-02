/**
 * Local preview users seed — complements prisma/seed-demo.ts when the full
 * demo seed cannot run to completion (schema drift in later sections).
 * Creates the login accounts against the already-created demo tenant.
 *
 * Run: DATABASE_URL=... npx tsx prisma/seed-local-users.ts
 */
import bcryptjs from 'bcryptjs';
import { PrismaClient } from '../src/generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error('DATABASE_URL is required');

const adapter = /localhost|127\.0\.0\.1/i.test(connectionString)
  ? new PrismaPg({ connectionString })
  : undefined;
const prisma = new PrismaClient(adapter ? { adapter } : undefined);

const TENANT_SLUG = process.env.TEST_TENANT_SLUG || '3boxes-hrms-demo';
const DEMO_PASSWORD = 'MarqAI@2026'; // same as prisma/seed-demo.ts

async function main() {
  const tenant = await prisma.tenant.findUnique({ where: { slug: TENANT_SLUG } });
  if (!tenant) throw new Error(`Tenant ${TENANT_SLUG} not found — run seed-demo.ts first`);

  const pwHash = await bcryptjs.hash(DEMO_PASSWORD, 12);

  const upsertUser = (email: string, name: string, role: string) =>
    prisma.user.upsert({
      where: { email },
      update: { password: pwHash, tenantId: tenant.id, role, status: 'active' },
      create: { email, password: pwHash, name, role, status: 'active', tenantId: tenant.id },
    });

  const admin = await upsertUser('tenantadmin@3boxeshrms.com', 'Tenant Admin', 'tenant_admin');
  await upsertUser('hradmin@3boxeshrms.com', 'HR Admin', 'admin');
  const empUser = await upsertUser('employee@3boxeshrms.com', 'Demo Employee', 'employee');
  await upsertUser('superadmin@3boxeshrms.com', 'Super Admin', 'super_admin');
  console.log('users ready:', admin.email, empUser.email);

  // One employee so employee-linked screens and dropdowns have data.
  // Lookup goes designation-first: some departments carry no designation rows.
  const desg = await prisma.designation.findFirst({
    where: { department: { company: { companyGroup: { tenantId: tenant.id } } } },
    select: { id: true, departmentId: true },
  });

  if (desg) {
    const existing = await prisma.employee.findUnique({ where: { employeeId: 'EMP-0001' } });
    if (!existing) {
      await prisma.employee.create({
        data: {
          employeeId: 'EMP-0001',
          firstName: 'Demo',
          lastName: 'Employee',
          email: empUser.email,
          departmentId: desg.departmentId,
          designationId: desg.id,
          dateOfJoining: new Date('2026-01-05'),
          userId: empUser.id,
          status: 'active',
        },
      });
      console.log('employee EMP-0001 created');
    } else {
      console.log('employee EMP-0001 already exists');
    }
  } else {
    console.log('no designation found — skipped employee row');
  }

  console.log('LOCAL_USERS_SEEDED');
}

main()
  .catch((e) => {
    console.error('Seed error:', e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
