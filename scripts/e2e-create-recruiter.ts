// Local E2E setup: creates a recruiter login (user + employee row) in the
// local dev database so the Assign-Recruiter flow can be tested end to end.
// Usage: DATABASE_URL=... npx tsx scripts/e2e-create-recruiter.ts
import { PrismaClient } from '../src/generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

async function main() {
  const connectionString = process.env.DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5433/postgres';
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const tenant = await db.tenant.findFirst({ where: { slug: '3boxes-hrms-demo' } });
  if (!tenant) throw new Error('seed tenant missing — run prisma/seed-verify.ts first');
  const company = await db.company.findFirst({ where: { name: 'MarqAI Tech Group' } });
  if (!company) throw new Error('seed company missing');
  const dept = await db.department.findFirst({ where: { name: 'Engineering', companyId: company.id } });
  if (!dept) throw new Error('seed department missing');

  // A recruiter login (role 'recruiter') — the requisition assignment target.
  let recruiter = await db.user.findFirst({ where: { email: 'recruiter.sara@marqaitech.com' } });
  if (!recruiter) {
    recruiter = await db.user.create({
      data: {
        email: 'recruiter.sara@marqaitech.com',
        password: 'MarqAI@2026',
        name: 'Sara Recruiter',
        role: 'recruiter',
        status: 'active',
        tenantId: tenant.id,
      },
    });
    console.log('recruiter user created:', recruiter.email);
  } else {
    console.log('recruiter user exists:', recruiter.email);
  }

  // Employee row (so the employees API lists them with a linked user).
  const designation = await db.designation.findFirst({ where: { departmentId: dept.id } });
  let emp = await db.employee.findFirst({ where: { email: 'recruiter.sara@marqaitech.com' } });
  if (!emp) {
    emp = await db.employee.create({
      data: {
        employeeId: 'REC-001',
        firstName: 'Sara',
        lastName: 'Recruiter',
        email: 'recruiter.sara@marqaitech.com',
        departmentId: dept.id,
        designationId: designation?.id,
        companyId: company.id,
        dateOfJoining: new Date('2026-11-01'),
        userId: recruiter.id,
        status: 'active',
      },
    });
    console.log('recruiter employee created:', emp.employeeId);
  } else {
    console.log('recruiter employee exists:', emp.employeeId);
  }

  // A PENDING requisition (approvalStatus 'pending') so the Approve flow can
  // be tested: HR approves it → 'hr_approved' → Finance approves → fully
  // approved → assign recruiter → recruiter posts the job.
  const existing = await db.requisition.findFirst({ where: { requisitionId: 'REQ-2026-0002' } });
  if (!existing) {
    const designation = await db.designation.findFirst({ where: { departmentId: dept.id } });
    const head = await db.user.findFirst({ where: { email: 'head.engineering@marqaitech.com' } });
    await db.requisition.create({
      data: {
        requisitionId: 'REQ-2026-0002',
        positionType: 'new',
        numberOfOpenings: 1,
        employmentType: 'full-time',
        priority: 'medium',
        approvalStatus: 'pending',
        status: 'open',
        skillsRequired: 'React, TypeScript, Next.js',
        experienceRequired: '2-4 years',
        qualification: 'B.Tech',
        salaryBudget: '6-9 LPA',
        companyId: company.id,
        departmentId: dept.id,
        designationId: designation?.id,
        hiringManagerId: head?.id,
      },
    });
    console.log('pending requisition REQ-2026-0002 created');
  } else {
    console.log('pending requisition exists:', existing.requisitionId, existing.approvalStatus);
  }

  await db.$disconnect();
}

main().catch((e) => { console.error(e); process.exit(1); });
