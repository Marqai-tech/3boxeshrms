import { PrismaClient } from '../src/generated/prisma/client.js';
import { PrismaPg } from '@prisma/adapter-pg';
const adapter = new PrismaPg({ connectionString: 'postgresql://postgres:postgres@127.0.0.1:5433/postgres' });
const prisma = new PrismaClient({ adapter });
const jp = await prisma.jobPosting.findFirst({ where: { id: 'cmxczxpa30000b1ptli70j8yj' }, select: { title: true, interviewPlan: true, status: true } });
console.log('JP PLAN:', JSON.stringify(jp));
await prisma.$disconnect();
