// Minimal local seed — just enough to log in and render the restyled screens:
// one tenant, one user (tenant_admin), password MarqAI@2026 (bcrypt hash from seed-demo).
import { PrismaClient } from '../src/generated/prisma/client';
import bcryptjs from 'bcryptjs';
import { PrismaPg } from '@prisma/adapter-pg';

const connectionString = process.env.DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5433/postgres';
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
const hash = (s: string) => bcryptjs.hash(s, 10);
const DEMO_PASSWORD = 'MarqAI@2026';

async function main() {
  const pwHash = await hash(DEMO_PASSWORD, 10);

  const tenant = await prisma.tenant.create({
    data: { name: '3 Boxes HRMS Demo', slug: '3boxes-hrms-demo', status: 'active', plan: 'pro' },
  }).catch(() => prisma.tenant.findFirst({ where: { slug: '3boxes-hrms-demo' } }));

  const company = await prisma.company.create({
    data: { name: 'MarqAI Tech Group', tenantId: tenant.id, status: 'active' },
  }).catch(() => prisma.company.findFirst());

  const user = await prisma.user.create({
    data: {
      email: 'marqshaik@gmail.com',
      password: pwHash,
      name: 'Madhuri N',
      role: 'tenant_admin',
      status: 'active',
      tenantId: tenant.id,
    },
  }).catch(() => prisma.user.findUnique({ where: { email: 'marqshaik@gmail.com' } }));

  console.log('seeded:', { tenant: tenant.slug, company: company.name, user: user.email });
}

main()
  .then(() => prisma.$disconnect())
  .catch((e) => { console.error(e); prisma.$disconnect(); process.exit(1); });
