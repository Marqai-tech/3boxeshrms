// Local-verification seed — richer than seed-minimal: tenant → group → company,
// department (with head), designation, a fully-approved requisition, a live job
// posting and an application, so the four changed screens render with data:
//   • Post Jobs: Create Job button + Applicants view (job + application)
//   • Requisitions: hiring-manager dropdown + new Post Jobs deep-link
// Run: DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5433/postgres npx tsx prisma/seed-verify.ts
import { PrismaClient } from '../src/generated/prisma/client';
import bcryptjs from 'bcryptjs';
import { PrismaPg } from '@prisma/adapter-pg';

const connectionString = process.env.DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5433/postgres';
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
const DEMO_PASSWORD = 'MarqAI@2026';

async function main() {
  const pwHash = await bcryptjs.hash(DEMO_PASSWORD, 10);

  const tenant = (await prisma.tenant.findFirst({ where: { slug: '3boxes-hrms-demo' } }))
    || (await prisma.tenant.create({ data: { name: '3 Boxes HRMS Demo', slug: '3boxes-hrms-demo' } }));

  // tenant → companyGroup → company (schema relation order)
  const group = (await prisma.companyGroup.findFirst({ where: { tenantId: tenant.id } }))
    || (await prisma.companyGroup.create({ data: { name: 'MarqAI Group', tenantId: tenant.id } }));

  const company = (await prisma.company.findFirst({ where: { companyGroupId: group.id } }))
    || (await prisma.company.create({ data: { name: 'MarqAI Tech Group', companyGroupId: group.id } }));

  // HR user (tenant_admin) — the person operating the screens
  let hr = await prisma.user.findUnique({ where: { email: 'marqshaik@gmail.com' } });
  if (!hr) {
    hr = await prisma.user.create({
      data: { email: 'marqshaik@gmail.com', password: pwHash, name: 'Madhuri N', role: 'tenant_admin', tenantId: tenant.id },
    });
  }

  // A department head — the hiring-manager list needs at least one
  let head = await prisma.user.findUnique({ where: { email: 'head.engineering@marqaitech.com' } });
  if (!head) {
    head = await prisma.user.create({
      data: { email: 'head.engineering@marqaitech.com', password: pwHash, name: 'Ravi Kumar', role: 'manager', tenantId: tenant.id },
    });
  }

  let dept = await prisma.department.findFirst({ where: { name: 'Engineering', companyId: company.id } });
  if (!dept) {
    dept = await prisma.department.create({ data: { name: 'Engineering', code: 'ENG', companyId: company.id } });
  }
  const designation = (await prisma.designation.findFirst({ where: { title: 'QA Engineer', departmentId: dept.id } }))
    || (await prisma.designation.create({ data: { title: 'QA Engineer', departmentId: dept.id, level: 3 } }));

  // employee row for the head so departments.headId resolves to a userId
  let headEmp = await prisma.employee.findFirst({ where: { userId: head.id } });
  if (!headEmp) {
    headEmp = await prisma.employee.create({
      data: {
        employeeCode: 'ENG001',
        firstName: 'Ravi',
        lastName: 'Kumar',
        email: 'head.engineering@marqaitech.com',
        departmentId: dept.id,
        designationId: designation.id,
        dateOfJoining: new Date('2024-01-15'),
        userId: head.id,
        isManagement: true,
      },
    }).catch(() => null);
  }
  if (headEmp) {
    await prisma.department.update({ where: { id: dept.id }, data: { headId: headEmp.id } }).catch(() => {});
  }

  // A fully-approved requisition (budget_approved) so the Post Jobs screen has
  // an assigned requisition and the Requisitions screen shows an approved row.
  let req = await prisma.requisition.findFirst({ where: { requisitionId: 'REQ-2026-0001' } });
  if (!req) {
    req = await prisma.requisition.create({
      data: {
        requisitionId: 'REQ-2026-0001',
        positionType: 'new',
        numberOfOpenings: 2,
        employmentType: 'full-time',
        priority: 'high',
        approvalStatus: 'budget_approved',
        status: 'approved',
        skillsRequired: 'Selenium, API testing, SQL',
        experienceRequired: '3-5 years',
        qualification: 'B.Tech',
        salaryBudget: '9-12 LPA',
        expectedJoiningDate: new Date('2027-01-15'),
        companyId: company.id,
        departmentId: dept.id,
        designationId: designation.id,
        hiringManagerId: head.id,
      },
    });
  }

  // A LIVE job posting + one application (with a resume) for the Applicants view
  let job = await prisma.jobPosting.findFirst({ where: { title: 'QA Engineer — Automation' } });
  if (!job) {
    job = await prisma.jobPosting.create({
      data: {
        title: 'QA Engineer — Automation',
        position: 'QA Engineer — Automation',
        departmentId: dept.id,
        location: 'Bengaluru',
        type: 'full-time',
        experience: '3-5 years',
        salary: '9-12 LPA',
        description: 'About the company\n\nRole Review\n\nWhat you will do',
        requirements: 'Selenium, API testing, SQL',
        status: 'open',
        vacancies: 2,
      },
    });
  }
  await prisma.requisition.update({ where: { id: req.id }, data: { jobPostingId: job.id, status: 'in_progress' } }).catch(() => {});

  const existingApp = await prisma.jobApplication.findFirst({ where: { jobPostingId: job.id } });
  if (!existingApp) {
    await prisma.jobApplication.create({
      data: {
        jobPostingId: job.id,
        candidateName: 'Asha Verma',
        candidateEmail: 'asha.verma@example.com',
        candidatePhone: '+919876543210',
        source: 'website',
        status: 'applied',
        expectedSalary: '10 LPA',
        notes: 'Strong Selenium background; notice period 30 days.',
        resume: 'data:application/pdf;base64,JVBERi0xLj',
      },
    });
  }

  console.log('verify-seed done:', {
    tenant: tenant.slug, company: company.name, hr: hr.email, head: head.email,
    dept: dept.name, job: job.title, req: req.requisitionId,
  });
}

main()
  .then(() => prisma.$disconnect())
  .catch((e) => { console.error(e); prisma.$disconnect(); process.exit(1); });
