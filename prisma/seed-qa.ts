/**
 * Local QA seed for the Recruitment → Preboarding → Employee workflow test.
 * Run AFTER prisma/seed-local.ts. Idempotent: upserts by email.
 *
 * Run: DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5433/postgres npx tsx prisma/seed-qa.ts
 */
import bcryptjs from 'bcryptjs';
import { PrismaClient } from '../src/generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

const connectionString = process.env.POSTGRES_PRISMA_URL || process.env.POSTGRES_URL || process.env.DATABASE_URL;
if (!connectionString) throw new Error('No database connection string found');

const adapter = new PrismaPg({ connectionString });
const prisma = new PrismaClient({ adapter });

const PASSWORD = 'QaTest@123';

async function main() {
  console.log('🌱 Seeding QA accounts...');

  const tenant = await prisma.tenant.findUnique({ where: { slug: 'local-dev' } });
  if (!tenant) throw new Error('Tenant local-dev not found — run seed-local.ts first');

  const group = await prisma.companyGroup.findFirst({ where: { tenantId: tenant.id } });
  if (!group) throw new Error('Company group not found');
  const company = await prisma.company.findFirst({ where: { companyGroupId: group.id } });
  if (!company) throw new Error('Company not found');

  const pwHash = await bcryptjs.hash(PASSWORD, 10);

  const deptGeneral = await prisma.department.findFirst({ where: { companyId: company.id, name: 'General' } });
  if (!deptGeneral) throw new Error('General department not found — run seed-local.ts first');

  // ── Departments: Engineering (manager.eng head), Finance (manager.fin head) ──
  const deptEng = await prisma.department.upsert({
    where: { id: (await prisma.department.findFirst({ where: { companyId: company.id, name: 'Engineering' } }))?.id ?? 'new-eng' },
    update: {},
    create: { name: 'Engineering', code: 'ENG', companyId: company.id },
  });
  const deptFin = await prisma.department.upsert({
    where: { id: (await prisma.department.findFirst({ where: { companyId: company.id, name: 'Finance' } }))?.id ?? 'new-fin' },
    update: {},
    create: { name: 'Finance', code: 'FIN', companyId: company.id },
  });
  console.log('✓ Departments Engineering / Finance');

  // ── Designations ──
  const desigSrEng = await prisma.designation.upsert({
    where: { id: (await prisma.designation.findFirst({ where: { departmentId: deptEng.id, title: 'Senior Engineer' } }))?.id ?? 'new-sre' },
    update: {},
    create: { title: 'Senior Engineer', departmentId: deptEng.id, level: 3 },
  });
  const desigEng = await prisma.designation.upsert({
    where: { id: (await prisma.designation.findFirst({ where: { departmentId: deptEng.id, title: 'Software Engineer' } }))?.id ?? 'new-eng-d' },
    update: {},
    create: { title: 'Engineer', departmentId: deptEng.id, level: 4 },
  });
  const desigFin = await prisma.designation.upsert({
    where: { id: (await prisma.designation.findFirst({ where: { departmentId: deptFin.id, title: 'Finance Analyst' } }))?.id ?? 'new-fin-d' },
    update: {},
    create: { title: 'Finance Analyst', departmentId: deptFin.id, level: 4 },
  });
  const desigGeneralist = await prisma.designation.upsert({
    where: { id: (await prisma.designation.findFirst({ where: { departmentId: deptGeneral.id, title: 'Generalist' } }))?.id ?? 'new-gen-d' },
    update: {},
    create: { title: 'Generalist', departmentId: deptGeneral.id, level: 4 },
  });

  // ── QA users + employee rows ──
  const usersData = [
    { email: 'tenantadmin@qa.local', name: 'Tanvi Kulkarni', role: 'tenant_admin', firstName: 'Tanvi', lastName: 'Kulkarni', employeeCode: 'EMP010', departmentId: deptGeneral.id, designationId: desigGeneralist.id },
    { email: 'hr@qa.local', name: 'Divya Sharma', role: 'admin', firstName: 'Divya', lastName: 'Sharma', employeeCode: 'EMP011', departmentId: deptGeneral.id, designationId: desigGeneralist.id },
    { email: 'finance@qa.local', name: 'Rahul Iyer', role: 'finance_admin', firstName: 'Rahul', lastName: 'Iyer', employeeCode: 'EMP012', departmentId: deptGeneral.id, designationId: desigGeneralist.id },
    { email: 'manager.eng@qa.local', name: 'Vikram Desai', role: 'manager', firstName: 'Vikram', lastName: 'Desai', employeeCode: 'EMP013', departmentId: deptEng.id, designationId: desigSrEng.id },
    { email: 'manager.fin@qa.local', name: 'Sneha Patil', role: 'manager', firstName: 'Sneha', lastName: 'Patil', employeeCode: 'EMP014', departmentId: deptFin.id, designationId: desigFin.id },
    { email: 'recruiter1@qa.local', name: 'Arjun Nair', role: 'recruiter', firstName: 'Arjun', lastName: 'Nair', employeeCode: 'EMP015', departmentId: deptGeneral.id, designationId: desigGeneralist.id },
    { email: 'recruiter2@qa.local', name: 'Meera Joshi', role: 'recruiter', firstName: 'Meera', lastName: 'Joshi', employeeCode: 'EMP016', departmentId: deptGeneral.id, designationId: desigGeneralist.id },
    { email: 'interviewer1@qa.local', name: 'Karthik Suresh', role: 'employee', firstName: 'Karthik', lastName: 'Suresh', employeeCode: 'EMP017', departmentId: deptEng.id, designationId: desigEng.id, isInterviewer: true },
    { email: 'interviewer2@qa.local', name: 'Priya Raghavan', role: 'employee', firstName: 'Priya', lastName: 'Raghavan', employeeCode: 'EMP018', departmentId: deptEng.id, designationId: desigEng.id, isInterviewer: true },
  ];

  for (const u of usersData) {
    const user = await prisma.user.upsert({
      where: { email: u.email },
      update: { password: pwHash, role: u.role, status: 'active', isInterviewer: (u as any).isInterviewer ?? false },
      create: { email: u.email, password: pwHash, name: u.name, role: u.role, status: 'active', tenantId: tenant.id, isInterviewer: (u as any).isInterviewer ?? false },
    });
    const emp = await prisma.employee.findFirst({ where: { email: u.email } });
    const empData = {
      employeeId: u.employeeCode,
      firstName: u.firstName,
      lastName: u.lastName,
      email: u.email,
      userId: user.id,
      companyId: company.id,
      departmentId: (u as any).departmentId ?? deptGeneral.id,
      designationId: (u as any).designationId ?? desigGeneralist.id,
      dateOfJoining: new Date('2025-04-01'),
    };
    if (emp) {
      await prisma.employee.update({ where: { id: emp.id }, data: empData as any });
    } else {
      await prisma.employee.create({ data: empData as any });
    }
    console.log(`✓ ${u.email} (${u.role})`);
  }

  // ── Department heads ──
  const engHead = await prisma.user.findUnique({ where: { email: 'manager.eng@qa.local' } });
  const finHead = await prisma.user.findUnique({ where: { email: 'manager.fin@qa.local' } });
  const engHeadEmp = engHead ? await prisma.employee.findFirst({ where: { userId: engHead.id } }) : null;
  const finHeadEmp = finHead ? await prisma.employee.findFirst({ where: { userId: finHead.id } }) : null;
  if (engHeadEmp) await prisma.department.update({ where: { id: deptEng.id }, data: { headId: engHeadEmp.id } });
  if (finHeadEmp) await prisma.department.update({ where: { id: deptFin.id }, data: { headId: finHeadEmp.id } });
  console.log('✓ Department heads set');

  // ── Vendor company + vendor users ──
  const hrUser = await prisma.user.findUnique({ where: { email: 'hr@qa.local' } });
  const vendor = await prisma.vendorCompany.upsert({
    where: { id: (await prisma.vendorCompany.findFirst({ where: { name: 'VerifySafe Background Checks' } }))?.id ?? 'new-vendor' },
    update: { status: 'active', createdById: hrUser?.id },
    create: {
      name: 'VerifySafe Background Checks',
      email: 'contact@verifysafe.local',
      phone: '+91-90000-11111',
      address: 'Pune, Maharashtra, India',
      supportedChecks: JSON.stringify(['identity', 'address', 'education', 'employment', 'criminal', 'reference']),
      status: 'active',
      createdById: hrUser?.id,
    },
  });
  console.log('✓ VendorCompany VerifySafe');

  await prisma.vendorUser.upsert({
    where: { email: 'vendor.admin@vendorqa.local' },
    update: { passwordHash: pwHash, status: 'active', vendorCompanyId: vendor.id },
    create: { vendorCompanyId: vendor.id, email: 'vendor.admin@vendorqa.local', name: 'Ramesh Kulkarni', role: 'vendor_admin', status: 'active', passwordHash: pwHash },
  });
  await prisma.vendorUser.upsert({
    where: { email: 'vendor.emp@vendorqa.local' },
    update: { passwordHash: pwHash, status: 'active', vendorCompanyId: vendor.id },
    create: { vendorCompanyId: vendor.id, email: 'vendor.emp@vendorqa.local', name: 'Sunita Verma', role: 'vendor_employee', status: 'active', passwordHash: pwHash },
  });
  await prisma.vendorUser.upsert({
    where: { email: 'vendor.pending@vendorqa.local' },
    update: { status: 'pending', vendorCompanyId: vendor.id, passwordHash: null },
    create: { vendorCompanyId: vendor.id, email: 'vendor.pending@vendorqa.local', name: 'Pending User', role: 'vendor_employee', status: 'pending', passwordHash: null },
  });
  console.log('✓ Vendor users (admin / employee / pending)');

  // ── Ensure recruitment workflow config row does not override defaults ──
  const cfgCount = await (prisma as any).recruitmentWorkflowConfig?.count?.({ where: { tenantId: tenant.id } }) ?? 0;
  console.log(`✓ RecruitmentWorkflowConfig rows for tenant: ${cfgCount} (defaults used when none)`);

  console.log('\n🎉 QA seed complete! All passwords: QaTest@123 (candidates/vendors use their own)');
  console.log('   Tenant admin : tenantadmin@qa.local');
  console.log('   HR (tier 1)  : hr@qa.local');
  console.log('   Finance      : finance@qa.local');
  console.log('   Mgr Eng      : manager.eng@qa.local');
  console.log('   Mgr Fin      : manager.fin@qa.local');
  console.log('   Recruiters   : recruiter1@qa.local (assign) / recruiter2@qa.local (unassigned)');
  console.log('   Interviewers : interviewer1@qa.local / interviewer2@qa.local');
  console.log('   Vendor admin : vendor.admin@vendorqa.local  employee: vendor.emp@vendorqa.local');
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(async () => { await prisma.$disconnect(); });
