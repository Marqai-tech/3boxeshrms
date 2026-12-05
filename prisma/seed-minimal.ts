// Minimal local seed — just enough to log in and verify the requisitions +
// Post Jobs screens locally: one tenant/company/user (tenant_admin) plus a
// couple of departments with heads so the Hiring-manager dropdown has data.
import { PrismaClient } from '../src/generated/prisma/client';
import bcryptjs from 'bcryptjs';
import { PrismaPg } from '@prisma/adapter-pg';

const connectionString = process.env.DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5433/postgres';
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
const DEMO_PASSWORD = 'MarqAI@2026';

async function main() {
  const pwHash = await bcryptjs.hash(DEMO_PASSWORD, 10);

  const tenant = (await prisma.tenant.findFirst({ where: { slug: '3boxes-hrms-demo' } }))
    || (await prisma.tenant.create({ data: { name: '3 Boxes HRMS Demo', slug: '3boxes-hrms-demo', status: 'active', plan: 'pro' } }));

  const company = (await prisma.company.findFirst({ where: { tenantId: tenant.id } }))
    || (await prisma.company.create({ data: { name: 'MarqAI Tech Group', tenantId: tenant.id, status: 'active' } }));

  let user = await prisma.user.findUnique({ where: { email: 'marqshaik@gmail.com' } });
  if (!user) {
    user = await prisma.user.create({
      data: { email: 'marqshaik@gmail.com', password: pwHash, name: 'Madhuri N', role: 'tenant_admin', status: 'active', tenantId: tenant.id },
    });
  }

  console.log('seeded:', { tenant: tenant.slug, company: company.name, user: user.email });
}

main()
  .then(() => prisma.$disconnect())
  .catch((e) => { console.error(e); prisma.$disconnect(); process.exit(1); });
