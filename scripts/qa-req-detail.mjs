import { PrismaClient } from '../src/generated/prisma/client.js';
import { PrismaPg } from '@prisma/adapter-pg';
const adapter = new PrismaPg({ connectionString: 'postgresql://postgres:postgres@127.0.0.1:5433/postgres' });
const prisma = new PrismaClient({ adapter });
const req = await prisma.requisition.findFirst({ where: { requisitionId: 'REQ-0001' } });
if (req) {
  const { id, approvalTiers, interviewPlan, ...rest } = req;
  console.log('REQ FIELDS:', JSON.stringify(rest, null, 1));
  console.log('APPROVAL TIERS:', approvalTiers);
  console.log('INTERVIEW PLAN:', interviewPlan);
  const hist = await prisma.approvalHistory.findMany({ where: { requisitionId: id }, select: { action: true, actorName: true, createdAt: true, comments: true } });
  console.log('HISTORY:', JSON.stringify(hist));
}
await prisma.$disconnect();
