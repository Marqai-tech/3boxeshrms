import { PrismaClient } from '../src/generated/prisma/client.js';
import { PrismaPg } from '@prisma/adapter-pg';
const adapter = new PrismaPg({ connectionString: 'postgresql://postgres:postgres@127.0.0.1:5433/postgres' });
const prisma = new PrismaClient({ adapter });
const u = await prisma.user.findUnique({ where: { email: 'qa.candidate@candidate.local' }, select: { email: true, role: true, status: true, emailVerified: true } });
console.log('USER:', JSON.stringify(u));
const pu = await prisma.candidatePortalUser.findFirst({ where: { email: 'qa.candidate@candidate.local' }, select: { email: true, status: true, emailVerified: true, verificationToken: true } });
console.log('PORTAL USER:', JSON.stringify(pu));
await prisma.$disconnect();
