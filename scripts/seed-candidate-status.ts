// One-off: set varied pipeline statuses on the already-seeded candidate rows
// so the demo shows every stage. Fresh DBs get these from ensureSeed instead.
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();

const map: Record<string, string> = {
  "aarav.mehta@example.com": "screening",
  "diya.kapoor@example.com": "interview",
  "rohan.iyer@example.com": "applied",
  "sneha.reddy@example.com": "interview",
  "karthik.rao@example.com": "applied",
  "meera.nair@example.com": "shortlisted",
  "arjun.das@example.com": "shortlisted",
  "ishita.bose@example.com": "hired",
};

for (const [email, status] of Object.entries(map)) {
  await db.candidate.updateMany({ where: { email }, data: { status } });
}
console.log("candidate statuses set:", Object.keys(map).length);
await db.$disconnect();
